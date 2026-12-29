import { describe, it, before as beforeAll, beforeEach, after as afterAll } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, query, where, serverTimestamp, Timestamp, writeBatch,
} from 'firebase/firestore';
import { ref, uploadBytes, getBytes } from 'firebase/storage';
import { makeEnv, seed, as, P } from './helpers.js';

let env;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
const db = (who, opts) => as(env, who, opts).firestore();
const pdf = new Uint8Array([37, 80, 68, 70]);
const PDF = { contentType: 'application/pdf' };
const PATH = 'enrollment/famA/appA/health/shots.pdf';

/** appA is admitted with an open checklist; appC (family B) has none. */
beforeEach(async () => {
  await env.clearFirestore(); await env.clearStorage(); await seed(env);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const put = (p, d) => setDoc(doc(ctx.firestore(), p), d);
    await put('enrollments/appA', { applicantId: 'appA', familyId: 'famA', open: true, items: {} });
    await put('healthRecords/appA', { familyId: 'famA', allergies: 'x' });
    await put('enrollmentDocuments/h1', { applicantId: 'appA', familyId: 'famA', group: 'health', kind: 'physical', reviewStatus: 'received' });
    await put('enrollmentDocuments/c1', { applicantId: 'appA', familyId: 'famA', group: 'contract', kind: 'contract', reviewStatus: 'received' });
    await put('consentForms/recordsRelease', { title: 'R', body: 'r', version: 2, minVersion: 1, required: true });
    await put('consentForms/media', { title: 'M', body: 'm', version: 1, minVersion: 1, required: false });
    await put('consentForms/media/versions/1', { title: 'M', body: 'm', version: 1 });
    await put('consents/s1', { applicantId: 'appA', familyId: 'famA', form: 'media', decision: 'agreed' });
    await uploadBytes(ref(ctx.storage(), PATH), pdf, PDF);
  });
});

describe('Health records: only staff who need them', () => {
  const health = (who, d = {}) => setDoc(doc(db(who), 'healthRecords/appA'),
    { familyId: 'famA', allergiesNone: true, updatedBy: who, updatedAt: serverTimestamp(), ...d });
  const listHealth = (who, opts) => getDocs(query(collection(db(who, opts), 'enrollmentDocuments'), where('applicantId', '==', 'appA'), where('group', '==', 'health')));

  it('health staff read answers and forms', async () => {
    await assertSucceeds(getDoc(doc(db(P.nurse), 'healthRecords/appA')));
    await assertSucceeds(listHealth(P.nurse));
  });
  it('the family reads its own', () => assertSucceeds(getDoc(doc(db(P.parentA), 'healthRecords/appA'))));
  for (const [name, who] of [['admin without the role', P.shay], ['Josh', P.josh], ['Tara', P.tara], ['a reviewer', P.boardA], ['another family', P.parentB]]) {
    it(`${name} cannot read answers or forms`, async () => {
      await assertFails(getDoc(doc(db(who, { mfa: true }), 'healthRecords/appA')));
      await assertFails(getDoc(doc(db(who, { mfa: true }), 'enrollmentDocuments/h1')));
      await assertFails(listHealth(who, { mfa: true }));
    });
  }
  it('health staff cannot read applicants, contracts or consents', async () => {
    await assertFails(getDoc(doc(db(P.nurse), 'applicants/appA')));
    await assertFails(getDoc(doc(db(P.nurse), 'enrollmentDocuments/c1')));
    await assertFails(getDoc(doc(db(P.nurse), 'consents/s1')));
  });
  it('the family saves its own; another family cannot', async () => {
    await assertSucceeds(health(P.parentA));
    await assertFails(health(P.parentB));
    await assertFails(health(P.parentB, { familyId: 'famB' }));
  });
  it('nothing can be sent before the checklist opens', async () => {
    await assertFails(setDoc(doc(db(P.parentB), 'healthRecords/appC'), { familyId: 'famB', updatedBy: P.parentB }));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'enrollments/appA'), { open: false }));
    await assertFails(health(P.parentA));
  });
  it('nobody can fake the checklist', async () => {
    await assertFails(updateDoc(doc(db(P.parentA), 'enrollments/appA'), { complete: true }));
    await assertFails(updateDoc(doc(db(P.shay), 'enrollments/appA'), { complete: true }));
  });
});

describe('Enrollment uploads', () => {
  const add = (who, d = {}) => addDoc(collection(db(who), 'enrollmentDocuments'), {
    applicantId: 'appA', familyId: 'famA', group: 'health', kind: 'physical', storagePath: PATH, uploadedBy: who, reviewStatus: 'received', ...d,
  });
  it('the family adds a health form', () => assertSucceeds(add(P.parentA)));
  it('a health form cannot be filed as a contract', () => assertFails(add(P.parentA, { group: 'contract' })));
  it('an upload cannot point at someone else\'s file', async () => {
    await assertFails(add(P.parentA, { storagePath: 'aid/famB/appC/1040.pdf' }));
    await assertFails(add(P.parentA, { storagePath: 'enrollment/famB/appC/health/x.pdf' }));
  });
  it('only the admin opens and confirms a contract', async () => {
    const ok = (who) => updateDoc(doc(db(who), 'enrollmentDocuments/c1'), { reviewStatus: 'accepted', reviewedBy: who });
    await assertFails(getDoc(doc(db(P.josh), 'enrollmentDocuments/c1')));
    await assertFails(ok(P.josh)); await assertFails(ok(P.nurse)); await assertFails(ok(P.parentA));
    await assertSucceeds(getDoc(doc(db(P.shay), 'enrollmentDocuments/c1')));
    await assertSucceeds(ok(P.shay));
  });
  it('files: family uploads, staff never read directly, closed checklists refuse', async () => {
    const st = (who) => as(env, who).storage();
    await assertSucceeds(uploadBytes(ref(st(P.parentA), 'enrollment/famA/appA/contract/c.pdf'), pdf, PDF));
    await assertSucceeds(getBytes(ref(st(P.parentA), PATH)));
    await assertFails(uploadBytes(ref(st(P.parentB), 'enrollment/famB/appC/health/x.pdf'), pdf, PDF));
    for (const who of [P.nurse, P.shay, P.josh, P.parentB]) await assertFails(getBytes(ref(st(who), PATH)));
  });
});

describe('Consents', () => {
  const sign = (who, d = {}) => addDoc(collection(db(who), 'consents'), {
    applicantId: 'appA', familyId: 'famA', form: 'media', formVersion: 1, decision: 'agreed',
    signerName: 'Pat Example', signerEmail: who, signedAt: serverTimestamp(), ...d,
  });
  it('records signer, server time and current version', () => assertSucceeds(sign(P.parentA)));
  it('an optional form can be declined; a required one cannot', async () => {
    await assertSucceeds(sign(P.parentA, { decision: 'declined' }));
    await assertFails(sign(P.parentA, { form: 'recordsRelease', formVersion: 2, decision: 'declined' }));
    await assertSucceeds(sign(P.parentA, { form: 'recordsRelease', formVersion: 2 }));
  });
  it('refuses a wrong version, a made-up date, no name, or someone else\'s name on the login', async () => {
    await assertFails(sign(P.parentA, { form: 'recordsRelease', formVersion: 1 }));
    await assertFails(sign(P.parentA, { signedAt: Timestamp.fromMillis(Date.now() - 864e5) }));
    await assertFails(sign(P.parentA, { signerName: '' }));
    await assertFails(sign(P.parentA, { signerEmail: P.parentB }));
  });
  it('the records release can be signed before enrollment opens; other forms cannot', async () => {
    const early = { applicantId: 'appC', familyId: 'famB' };
    await assertSucceeds(sign(P.parentB, { ...early, form: 'recordsRelease', formVersion: 2 }));
    await assertFails(sign(P.parentB, early));
    await assertFails(sign(P.parentA, { ...early, form: 'recordsRelease', formVersion: 2 }));
    await assertFails(sign(P.parentA, { applicantId: 'appC', form: 'recordsRelease', formVersion: 2 }));
  });
  it('another family and staff cannot sign', async () => { await assertFails(sign(P.parentB)); await assertFails(sign(P.shay)); });
  it('signatures can never be changed or deleted', async () => {
    for (const who of [P.parentA, P.shay]) {
      await assertFails(updateDoc(doc(db(who), 'consents/s1'), { decision: 'declined' }));
      await assertFails(deleteDoc(doc(db(who), 'consents/s1')));
    }
  });
  it('admissions staff can see answers; reviewers cannot', async () => {
    await assertSucceeds(getDocs(query(collection(db(P.josh), 'consents'), where('applicantId', '==', 'appA'))));
    await assertFails(getDoc(doc(db(P.boardA), 'consents/s1')));
  });
});

describe('Consent form wording', () => {
  const publish = (who, { version = 2, body = 'new', keep = true } = {}) => {
    const d = db(who); const b = writeBatch(d);
    if (keep) b.set(doc(d, `consentForms/media/versions/${version}`), { title: 'M', body, version, publishedBy: who });
    b.set(doc(d, 'consentForms/media'), { title: 'M', body, version, minVersion: 1, required: false });
    return b.commit();
  };
  it('the admin publishes the next version', () => assertSucceeds(publish(P.shay)));
  it('Josh cannot', () => assertFails(publish(P.josh)));
  it('wording cannot change without a new saved version', async () => {
    await assertFails(publish(P.shay, { version: 1, keep: false }));
    await assertFails(publish(P.shay, { version: 1 }));
    await assertFails(publish(P.shay, { version: 2, keep: false }));
    await assertFails(publish(P.shay, { version: 5 }));
  });
});

describe('Need-blind: aid documents follow the same lock as aid files', () => {
  it('closed to the aid committee before lock, open after', async () => {
    await assertFails(getDoc(doc(db(P.mark, { mfa: true }), 'aidDocuments/aidDocA')));
    await env.clearFirestore(); await seed(env, { locked: true });
    await assertSucceeds(getDoc(doc(db(P.mark, { mfa: true }), 'aidDocuments/aidDocA')));
  });
});
