import { describe, it, before as beforeAll, beforeEach, after as afterAll } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { makeEnv, seed, as, P } from './helpers.js';

let env;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
const db = (who) => as(env, who).firestore();
const admin = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));

const id = (who, aid = 'appA') => `${aid}_${who}`;
const note = (who, status = 'draft', over = {}) => ({
  applicantId: 'appA', interviewerEmail: who, status, guideVersion: 1, scores: { showUp: 3 }, evidence: {}, updatedAt: serverTimestamp(),
  ...(status === 'submitted' ? { submittedAt: serverTimestamp() } : {}), ...over,
});
const put = (who, status, over) => admin((d) => setDoc(doc(d, 'interviewNotes', id(who)), note(who, status, over)));
const write = (who, status, over) => setDoc(doc(db(who), 'interviewNotes', id(who)), note(who, status, over));
const read = (who, of) => getDoc(doc(db(who), 'interviewNotes', id(of)));
const list = (who) => getDocs(query(collection(db(who), 'interviewNotes'), where('applicantId', '==', 'appA'), where('status', '==', 'submitted')));

describe('Interview notes', () => {
  beforeEach(async () => {
    await env.clearFirestore(); await seed(env);
    await admin((d) => updateDoc(doc(d, 'applicants/appA'), { 'interview.interviewerEmails': [P.tara, P.josh] }));
  });

  it('an interviewer saves a draft, then submits it', async () => {
    await assertSucceeds(write(P.tara, 'draft'));
    await assertSucceeds(write(P.tara, 'submitted'));
  });
  it('submitted notes are final', async () => {
    await put(P.tara, 'submitted');
    await assertFails(write(P.tara, 'draft'));
    await assertFails(write(P.tara, 'submitted'));
    await assertFails(deleteDoc(doc(db(P.tara), 'interviewNotes', id(P.tara))));
  });
  it("can't write as someone else, for a student they don't interview, or after the lock", async () => {
    await assertFails(setDoc(doc(db(P.tara), 'interviewNotes', id(P.josh)), note(P.josh)));
    await assertFails(setDoc(doc(db(P.tara), 'interviewNotes', id(P.tara, 'appC')), note(P.tara, 'draft', { applicantId: 'appC' })));
    await assertFails(write(P.boardA, 'draft'));
    await admin((d) => updateDoc(doc(d, 'settings/cycle'), { admissionLocked: true }));
    await assertFails(write(P.tara, 'draft'));
  });
  it('financial aid can never be recorded in them', () => assertFails(write(P.tara, 'draft', { aidInterest: true })));
  it('drafts are private, even from the admin', async () => {
    await put(P.tara, 'draft');
    await assertSucceeds(read(P.tara, P.tara));
    for (const who of [P.shay, P.josh, P.boardA]) await assertFails(read(who, P.tara));
  });
  it("an interviewer can't see the other's notes until their own are in", async () => {
    await put(P.josh, 'submitted');
    await assertFails(read(P.tara, P.josh)); await assertFails(list(P.tara));
    await put(P.tara, 'draft');
    await assertFails(list(P.tara));
    await put(P.tara, 'submitted');
    await assertSucceeds(read(P.tara, P.josh)); await assertSucceeds(list(P.tara));
  });
  it('the admin and committee read submitted notes', async () => {
    await put(P.tara, 'submitted');
    await assertSucceeds(list(P.shay)); await assertSucceeds(list(P.boardA));
  });
  it('a committee member with a conflict cannot', async () => {
    await put(P.tara, 'submitted');
    await admin((d) => updateDoc(doc(d, 'applicants/appA'), { conflictEmails: [P.boardA] }));
    await assertFails(list(P.boardA)); await assertFails(read(P.boardA, P.tara));
  });
  it('families, health staff and the aid committee cannot', async () => {
    await put(P.tara, 'submitted');
    for (const who of [P.parentA, P.nurse, P.mark, P.outsider]) await assertFails(read(who, P.tara));
  });
  it('only the admin sends notes back, and changes nothing else', async () => {
    await put(P.tara, 'submitted');
    const ref = (who) => doc(db(who), 'interviewNotes', id(P.tara));
    await assertFails(updateDoc(ref(P.josh), { status: 'draft' }));
    await assertFails(updateDoc(ref(P.shay), { status: 'draft', scores: { showUp: 4 } }));
    await assertFails(updateDoc(ref(P.shay), { scores: { showUp: 4 } }));
    await assertSucceeds(updateDoc(ref(P.shay), { status: 'draft' }));
  });
});

describe('Google Meet answers', () => {
  beforeEach(async () => {
    await env.clearFirestore(); await seed(env);
    await admin((d) => updateDoc(doc(d, 'applicants/appA'), { 'interview.interviewerEmails': [P.tara, P.josh] }));
  });
  const rec = (who, over = {}) => ({ applicantId: 'appA', answers: { showUp: 'Feeds the goats' }, familyAgreed: true, guideVersion: 1, savedBy: who, savedAt: serverTimestamp(), ...over });
  const add = (who, over, aid = 'appA') => setDoc(doc(db(who), 'interviewRecords', aid), rec(who, over));
  const get = (who) => getDoc(doc(db(who), 'interviewRecords/appA'));

  it('either interviewer or the admin adds them, and both see them right away', async () => {
    await assertSucceeds(get(P.tara));
    await assertSucceeds(add(P.tara)); await assertSucceeds(get(P.josh)); await assertSucceeds(add(P.josh)); await assertSucceeds(add(P.shay));
  });
  it('the family has to have agreed', async () => { await assertFails(add(P.tara, { familyAgreed: false })); });
  it('no scores, aid details or unknown habits', async () => {
    await assertFails(add(P.tara, { scores: { showUp: 4 } })); await assertFails(add(P.tara, { aidInterest: true })); await assertFails(add(P.tara, { answers: { income: 'x' } }));
  });
  it('nobody else can add them, and nothing changes after the lock', async () => {
    for (const who of [P.boardA, P.parentA, P.outsider, P.mark]) await assertFails(add(who));
    await assertFails(add(P.tara, { applicantId: 'appC' }, 'appC'));
    await admin((d) => updateDoc(doc(d, 'settings/cycle'), { admissionLocked: true }));
    await assertFails(add(P.tara)); await assertFails(add(P.shay));
  });
  it('can arrive after notes are in, but an interviewer cannot change what they already scored', async () => {
    await put(P.tara, 'submitted');
    await assertSucceeds(add(P.tara)); await assertFails(add(P.tara, { answers: { showUp: 'Changed' } })); await assertSucceeds(add(P.josh));
    await assertFails(deleteDoc(doc(db(P.shay), 'interviewRecords/appA')));
  });
  it('the committee reads them, except with a conflict; families and aid staff never do', async () => {
    await add(P.tara);
    await assertSucceeds(get(P.boardA));
    for (const who of [P.parentA, P.nurse, P.mark, P.outsider]) await assertFails(get(who));
    await admin((d) => updateDoc(doc(d, 'applicants/appA'), { conflictEmails: [P.boardA] }));
    await assertFails(get(P.boardA));
  });
});

describe('Interview questions', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); await admin((d) => setDoc(doc(d, 'interviewGuide/current'), { version: 1 })); });
  const get = (who) => getDoc(doc(db(who), 'interviewGuide/current'));
  it('interviewers, the committee and the admin can read them', async () => { for (const who of [P.shay, P.josh, P.tara, P.boardA]) await assertSucceeds(get(who)); });
  it('families and everyone else cannot', async () => { for (const who of [P.parentA, P.outsider, P.nurse, P.mark, P.expired]) await assertFails(get(who)); });
  it('only the admin changes them, and old versions are kept', async () => {
    await assertFails(setDoc(doc(db(P.josh), 'interviewGuide/current'), { version: 2 }));
    await assertSucceeds(setDoc(doc(db(P.shay), 'interviewGuide/v2'), { version: 2 }));
    await assertSucceeds(setDoc(doc(db(P.shay), 'interviewGuide/current'), { version: 2 }));
    await assertFails(setDoc(doc(db(P.shay), 'interviewGuide/v2'), { version: 3 }));
  });
});
