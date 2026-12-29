import { describe, it, before as beforeAll, beforeEach, after as afterAll } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, getDocs,
  serverTimestamp, Timestamp,
} from 'firebase/firestore';
import { makeEnv, seed, as, P } from './helpers.js';

let env;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

const db = (who, opts) => as(env, who, opts).firestore();

describe('Families are isolated from each other', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it('family A reads its own portal record', () =>
    assertSucceeds(getDoc(doc(db(P.parentA), 'portal/appA'))));
  it("family A cannot read family B's portal record", () =>
    assertFails(getDoc(doc(db(P.parentA), 'portal/appB'))));
  it("family A cannot read family B's family doc", () =>
    assertFails(getDoc(doc(db(P.parentA), 'families/famB'))));
  it("family A cannot read family B's documents", () =>
    assertFails(getDoc(doc(db(P.parentA), 'documents/docB'))));
  it("family A cannot read family B's aid file", () =>
    assertFails(getDoc(doc(db(P.parentA), 'aidFiles/appC'))));
  it('family A can query its own portal records by familyId', () =>
    assertSucceeds(getDocs(query(collection(db(P.parentA), 'portal'), where('familyId', '==', 'famA')))));
  it('family A cannot query every portal record', () =>
    assertFails(getDocs(collection(db(P.parentA), 'portal'))));
  it('families never read the internal applicant record', () =>
    assertFails(getDoc(doc(db(P.parentA), 'applicants/appA'))));
  it('an unverified email cannot act as a guardian', () =>
    assertFails(getDoc(doc(db(P.parentA, { verified: false }), 'portal/appA'))));
});

describe('Families cannot see internal material', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it('reads a family-visible note', () => assertSucceeds(getDoc(doc(db(P.parentA), 'notes/familyA'))));
  it('cannot read an internal note', () => assertFails(getDoc(doc(db(P.parentA), 'notes/internalA'))));
  it('cannot read a recommendation letter', () => assertFails(getDoc(doc(db(P.parentA), 'documents/recA'))));
  it('cannot read votes', () => assertFails(getDocs(query(collection(db(P.parentA), 'votes'), where('applicantId', '==', 'appA')))));
  it('cannot read admission decisions before release', () =>
    assertFails(getDoc(doc(db(P.parentA), 'admissionDecisions/appA'))));
  it('cannot read interview notes', () =>
    assertFails(getDocs(query(collection(db(P.parentA), 'interviewNotes'), where('applicantId', '==', 'appA')))));
});

describe('Family uploads', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  const meta = (over = {}) => ({
    familyId: 'famA', applicantId: 'appA', category: 'other',
    uploadedBy: P.parentA, reviewStatus: 'received', ...over,
  });
  it('can record an upload for their own student', () =>
    assertSucceeds(setDoc(doc(db(P.parentA), 'documents/new1'), meta())));
  it('cannot send a transcript unless they are the source (homeschool)', async () => {
    const send = () => setDoc(doc(db(P.parentA), 'documents/newT'), meta({ category: 'transcript' }));
    await assertFails(send());
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'applicants/appA'), { recordsFrom: 'family' }));
    await assertSucceeds(send());
  });
  it("cannot attach a document to another family's student", () =>
    assertFails(setDoc(doc(db(P.parentA), 'documents/new2'), meta({ applicantId: 'appB' }))));
  it('cannot upload a recommendation (recommenders use their own link)', () =>
    assertFails(setDoc(doc(db(P.parentA), 'documents/new3'), meta({ category: 'recommendation' }))));
  it('cannot mark their own upload as accepted', () =>
    assertFails(setDoc(doc(db(P.parentA), 'documents/new4'), meta({ reviewStatus: 'accepted' }))));
});

describe('Outsiders cannot get staff access', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it('outsider cannot read applicants', () => assertFails(getDoc(doc(db(P.outsider), 'applicants/appA'))));
  it('outsider cannot make themselves staff', () =>
    assertFails(setDoc(doc(db(P.outsider), `staff/${P.outsider}`), { roles: ['admin'], active: true })));
  it('a guardian cannot make themselves staff', () =>
    assertFails(setDoc(doc(db(P.parentA), `staff/${P.parentA}`), { roles: ['admissionsComms'], active: true })));
  it('staff cannot grant themselves new roles', () =>
    assertFails(updateDoc(doc(db(P.josh), `staff/${P.josh}`), { roles: ['admin'] })));
  it('staff can record their committee-guidelines acknowledgment', () =>
    assertSucceeds(updateDoc(doc(db(P.boardA), `staff/${P.boardA}`), { guidelinesAcceptedAt: serverTimestamp() })));
  it('a board member past accessEndsAt is locked out', () =>
    assertFails(getDoc(doc(db(P.expired), 'applicants/appA'))));
  it('admin can add staff', () =>
    assertSucceeds(setDoc(doc(db(P.shay), 'staff/new@example.org'), { roles: ['interviewer'], active: true })));
});

describe('Need-blind: review side never sees aid (spec 5.1)', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it('Josh cannot read an aid file', () => assertFails(getDoc(doc(db(P.josh), 'aidFiles/appA'))));
  it('Josh cannot read aid document metadata', () => assertFails(getDoc(doc(db(P.josh), 'aidDocuments/aidDocA'))));
  it('a board reviewer cannot read an aid file', () => assertFails(getDoc(doc(db(P.boardA), 'aidFiles/appA'))));
  it('Josh cannot see aid emails in the queue', () => assertFails(getDoc(doc(db(P.josh), 'emailQueue/aidA'))));
  it('Josh can see admissions emails in the queue', () => assertSucceeds(getDoc(doc(db(P.josh), 'emailQueue/admA'))));
  it('Josh cannot see aid emails in the sent log', () => assertFails(getDoc(doc(db(P.josh), 'emailLog/aidLogA'))));
  it('Josh cannot approve an aid email', () =>
    assertFails(updateDoc(doc(db(P.josh), 'emailQueue/aidA'), { status: 'approved' })));
  it('Josh cannot re-label an aid email as admissions', () =>
    assertFails(updateDoc(doc(db(P.josh), 'emailQueue/admA'), { stream: 'aid' })));
  it('aid status can never be written onto the applicant record', () =>
    assertFails(updateDoc(doc(db(P.josh), 'applicants/appA'), { aidApplicant: true })));
  it('a reviewer cannot read the aid access log or aid activity', async () => {
    await assertFails(getDocs(collection(db(P.boardA), 'accessLog')));
    await assertFails(getDocs(collection(db(P.boardA), 'aidActivity')));
  });
  it('a reviewer cannot read aid fund settings', () =>
    assertFails(getDoc(doc(db(P.boardA), 'aidSettings/fund'))));
});

describe('Need-blind: aid order of operations (spec 5.1)', () => {
  describe('before lock', () => {
    beforeEach(async () => { await env.clearFirestore(); await seed(env, { locked: false }); });

    it('Shay (admin, with 2-step) can check aid documents', () =>
      assertSucceeds(getDoc(doc(db(P.shay, { mfa: true }), 'aidFiles/appA'))));
    it('Shay without 2-step is refused', () =>
      assertFails(getDoc(doc(db(P.shay), 'aidFiles/appA'))));
    it('Tara (aid committee) cannot open aid files before lock', () =>
      assertFails(getDoc(doc(db(P.tara, { mfa: true }), 'aidFiles/appA'))));
    it('Mark (aid committee) cannot open aid files before lock', () =>
      assertFails(getDoc(doc(db(P.mark, { mfa: true }), 'aidFiles/appA'))));
    it('aid committee cannot read applicants before lock', () =>
      assertFails(getDoc(doc(db(P.mark, { mfa: true }), 'applicants/appA'))));
  });

  describe('after lock', () => {
    beforeEach(async () => { await env.clearFirestore(); await seed(env, { locked: true }); });

    it('aid committee opens an ADMITTED student\'s aid file', () =>
      assertSucceeds(getDoc(doc(db(P.mark, { mfa: true }), 'aidFiles/appA'))));
    it('aid committee never opens a NOT-ADMITTED student\'s aid file', () =>
      assertFails(getDoc(doc(db(P.mark, { mfa: true }), 'aidFiles/appC'))));
    it("aid committee does not open a WAITLISTED student's aid file (Q6: admitted only)", async () => {
      await env.withSecurityRulesDisabled((ctx) =>
        updateDoc(doc(ctx.firestore(), 'admissionDecisions/appC'), { final: 'waitlisted' }));
      await assertFails(getDoc(doc(db(P.mark, { mfa: true }), 'aidFiles/appC')));
    });
    it('aid committee still needs 2-step', () =>
      assertFails(getDoc(doc(db(P.mark), 'aidFiles/appA'))));
    it('aid committee can enter an award', () =>
      assertSucceeds(updateDoc(doc(db(P.mark, { mfa: true }), 'aidFiles/appA'), { award: 5000, reviewedBy: P.mark })));
    it('aid committee cannot change aid interest', () =>
      assertFails(updateDoc(doc(db(P.mark, { mfa: true }), 'aidFiles/appA'), { aidInterest: false })));
    it('aid committee sees decisions but not review votes', async () => {
      await assertSucceeds(getDoc(doc(db(P.mark, { mfa: true }), 'admissionDecisions/appA')));
      await assertFails(getDocs(query(collection(db(P.mark, { mfa: true }), 'votes'), where('applicantId', '==', 'appA'))));
    });
    it('reviewers still cannot see aid after lock', () =>
      assertFails(getDoc(doc(db(P.boardA), 'aidFiles/appA'))));
  });
});

describe('Families declare aid interest in the portal', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it('family A declares interest for its own student', () =>
    assertSucceeds(updateDoc(doc(db(P.parentA), 'aidFiles/appA'), { aidInterest: false })));
  it('family B declares interest for a new aid file', () =>
    assertSucceeds(setDoc(doc(db(P.parentB), 'aidFiles/appB'), { familyId: 'famB', aidInterest: true })));
  it("family A cannot create an aid file for family B's student", () =>
    assertFails(setDoc(doc(db(P.parentA), 'aidFiles/appB'), { familyId: 'famA', aidInterest: true })));
  it('a family cannot write its own award', () =>
    assertFails(updateDoc(doc(db(P.parentA), 'aidFiles/appA'), { award: 99999 })));
});

describe('Committee voting', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  const vote = (who, applicantId, v = 'admit') =>
    setDoc(doc(db(who), `votes/${applicantId}_${who}`), { applicantId, memberEmail: who, vote: v });

  it('a reviewer votes on a complete file', () => assertSucceeds(vote(P.boardA, 'appA')));
  it('a reviewer cannot vote on an incomplete file', () => assertFails(vote(P.josh, 'appB')));
  it('a reviewer cannot vote on a file they flagged as a conflict', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      updateDoc(doc(ctx.firestore(), 'applicants/appC'), { conflictEmails: [P.boardA] }));
    await assertFails(vote(P.boardA, 'appC'));
  });
  it('a reviewer cannot vote as someone else', () =>
    assertFails(setDoc(doc(db(P.boardA), `votes/appA_${P.josh}`), { applicantId: 'appA', memberEmail: P.josh, vote: 'admit' })));
  it("others' votes stay hidden until you've voted", async () => {
    await vote(P.josh, 'appA');
    const q = () => getDocs(query(collection(db(P.boardA), 'votes'), where('applicantId', '==', 'appA')));
    await assertFails(q());
    await vote(P.boardA, 'appA');
    await assertSucceeds(q());
  });
  it('no voting after lock', async () => {
    await env.clearFirestore(); await seed(env, { locked: true });
    await assertFails(vote(P.boardA, 'appA'));
  });
});

describe("Tara's veto and the lock", () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  const veto = (who, reason = 'Concerns noted in interview about fit.') =>
    updateDoc(doc(db(who), 'admissionDecisions/appA'), {
      vetoedBy: who, vetoReason: reason, vetoedAt: serverTimestamp(), final: 'notAdmitted',
    });

  it('Tara can veto before lock, with a reason', () => assertSucceeds(veto(P.tara)));
  it('a veto needs a written reason', () => assertFails(veto(P.tara, 'no')));
  it('nobody else can veto', () => assertFails(veto(P.josh)));
  it('veto closes when the window ends', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      updateDoc(doc(ctx.firestore(), 'admissionDecisions/appA'), { vetoWindowEndsAt: Timestamp.fromMillis(Date.now() - 1000) }));
    await assertFails(veto(P.tara));
  });
  it('after lock, decisions are frozen, even for the admin', async () => {
    await env.clearFirestore(); await seed(env, { locked: true });
    await assertFails(veto(P.tara));
    await assertFails(updateDoc(doc(db(P.shay), 'admissionDecisions/appA'), { final: 'waitlisted' }));
  });
  it('unlocking requires a written reason', async () => {
    await env.clearFirestore(); await seed(env, { locked: true });
    await assertFails(updateDoc(doc(db(P.shay), 'settings/cycle'), { admissionLocked: false }));
    await assertSucceeds(updateDoc(doc(db(P.shay), 'settings/cycle'),
      { admissionLocked: false, unlockReason: 'Recording error on one decision' }));
  });
  it('only the admin can lock', () =>
    assertFails(updateDoc(doc(db(P.josh), 'settings/cycle'), { admissionLocked: true })));
});

describe('Role scoping on staff side', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it('Josh reads every applicant', () => assertSucceeds(getDocs(collection(db(P.josh), 'applicants'))));
  it('a reviewer reads complete files', () => assertSucceeds(getDoc(doc(db(P.boardA), 'applicants/appA'))));
  it('a reviewer cannot read an incomplete file', () => assertFails(getDoc(doc(db(P.boardA), 'applicants/appB'))));
  it('a reviewer can list complete files', () =>
    assertSucceeds(getDocs(query(collection(db(P.boardA), 'applicants'), where('fileComplete', '==', true)))));
  it('an interviewer reads applicants they interview', () => assertSucceeds(getDoc(doc(db(P.tara), 'applicants/appA'))));
  it('IEP documents are restricted from reviewers', () => assertFails(getDoc(doc(db(P.boardA), 'documents/iepA'))));
  it('Tara can see IEP documents', () => assertSucceeds(getDoc(doc(db(P.tara), 'documents/iepA'))));
  it('a reviewer reads transcripts of complete files', () => assertSucceeds(getDoc(doc(db(P.boardA), 'documents/docA'))));
  it('reviewers cannot read internal notes', () => assertFails(getDoc(doc(db(P.boardA), 'notes/internalA'))));
});

describe('Activity log is append-only', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it('staff append entries as themselves', () =>
    assertSucceeds(addDoc(collection(db(P.josh), 'activity'), { actorEmail: P.josh, type: 'note', at: serverTimestamp() })));
  it('staff cannot write entries as someone else', () =>
    assertFails(addDoc(collection(db(P.josh), 'activity'), { actorEmail: P.shay, type: 'note' })));
  it('nobody edits the log', () => assertFails(updateDoc(doc(db(P.shay), 'activity/act1'), { type: 'x' })));
  it('nobody deletes from the log', () => assertFails(deleteDoc(doc(db(P.shay), 'activity/act1'))));
  it('families cannot read the log', () => assertFails(getDoc(doc(db(P.parentA), 'activity/act1'))));
});

describe('Queries the app makes', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });

  it("family lists its own documents (recommendations excluded)", () =>
    assertSucceeds(getDocs(query(collection(db(P.parentA), 'documents'),
      where('familyId', '==', 'famA'), where('category', 'in', ['application', 'transcript', 'iep', 'other'])))));
  it('family lists its family-visible messages', () =>
    assertSucceeds(getDocs(query(collection(db(P.parentA), 'notes'),
      where('familyId', '==', 'famA'), where('visibility', '==', 'family')))));
  it('family finds its family record by email', () =>
    assertSucceeds(getDocs(query(collection(db(P.parentA), 'families'), where('guardianEmails', 'array-contains', P.parentA)))));
  it("Josh lists an applicant's documents, notes and activity", async () => {
    await assertSucceeds(getDocs(query(collection(db(P.josh), 'documents'), where('applicantId', '==', 'appA'))));
    await assertSucceeds(getDocs(query(collection(db(P.josh), 'notes'), where('applicantId', '==', 'appA'))));
    await assertSucceeds(getDocs(query(collection(db(P.josh), 'activity'), where('applicantId', '==', 'appA'))));
  });
  it('Josh reads the staff directory; families cannot', async () => {
    await assertSucceeds(getDocs(collection(db(P.josh), 'staff')));
    await assertFails(getDocs(collection(db(P.parentA), 'staff')));
  });
  it('Josh lists uploads waiting for review', () =>
    assertSucceeds(getDocs(query(collection(db(P.josh), 'documents'), where('reviewStatus', '==', 'received')))));
  it('Josh lists admissions email but must filter out aid', async () => {
    await assertSucceeds(getDocs(query(collection(db(P.josh), 'emailQueue'), where('stream', 'in', ['admissions', 'internal']))));
    await assertFails(getDocs(collection(db(P.josh), 'emailQueue')));
  });
});

describe('Inquiries (interested families who have not applied)', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });
  const inq = { email: 'lead@example.com', guardianName: 'Lead Parent', status: 'open' };

  it('Josh adds and reads inquiries', async () => {
    await assertSucceeds(setDoc(doc(db(P.josh), 'inquiries/i1'), inq));
    await assertSucceeds(getDocs(collection(db(P.josh), 'inquiries')));
  });
  it('a board reviewer cannot read inquiries', () => assertFails(getDocs(collection(db(P.boardA), 'inquiries'))));
  it('the aid committee cannot read inquiries', () => assertFails(getDocs(collection(db(P.mark, { mfa: true }), 'inquiries'))));
  it('families cannot read inquiries', () => assertFails(getDocs(collection(db(P.parentA), 'inquiries'))));
  it('an inquiry needs a valid status', () =>
    assertFails(setDoc(doc(db(P.josh), 'inquiries/i2'), { ...inq, status: 'maybe' })));
});

describe('Transcript sign-off (admin only)', () => {
  beforeEach(async () => { await env.clearFirestore(); await seed(env); });
  const ok = { reviewStatus: 'accepted', reviewedBy: P.shay };

  it('Shay can OK a transcript', () => assertSucceeds(updateDoc(doc(db(P.shay), 'documents/docA'), ok)));
  it('Josh cannot OK a transcript', () => assertFails(updateDoc(doc(db(P.josh), 'documents/docA'), { ...ok, reviewedBy: P.josh })));
  it('Josh can still send a transcript back', () =>
    assertSucceeds(updateDoc(doc(db(P.josh), 'documents/docA'), { reviewStatus: 'needsChanges', reviewNote: 'Blurry, please re-send' })));
  it('Josh cannot upload a transcript already marked OK', () =>
    assertFails(setDoc(doc(db(P.josh), 'documents/t2'), { familyId: 'famA', applicantId: 'appA', category: 'transcript', reviewStatus: 'accepted' })));
  it('Josh can mark other documents reviewed', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'documents/oth'), { familyId: 'famA', applicantId: 'appA', category: 'other', reviewStatus: 'received' }));
    await assertSucceeds(updateDoc(doc(db(P.josh), 'documents/oth'), { reviewStatus: 'accepted' }));
  });
  it('Josh cannot mark the transcripts step done on the board', () =>
    assertFails(updateDoc(doc(db(P.josh), 'applicants/appA'), { 'phases.round2.steps.transcripts': { status: 'done' } })));
  it('Shay can mark the transcripts step done (e.g. a paper transcript)', () =>
    assertSucceeds(updateDoc(doc(db(P.shay), 'applicants/appA'), { 'phases.round2.steps.transcripts': { status: 'done' } })));
  const newApp = { familyId: 'famA', firstName: 'New', lastName: 'Student', fileComplete: false };
  it('Shay can log an application', () =>
    assertSucceeds(setDoc(doc(db(P.shay), 'applicants/appNew'), newApp)));
  it('Josh cannot log an application', () =>
    assertFails(setDoc(doc(db(P.josh), 'applicants/appNew'), newApp)));
  it('aid status cannot be written when logging an application, even by Shay', () =>
    assertFails(setDoc(doc(db(P.shay), 'applicants/appNew'), { ...newApp, aidInterest: true })));
  it('only the admin sets which school gets the transcript request', async () => {
    for (const change of [{ schoolEmail: 'x@example.org' }, { recordsFrom: 'family' }]) {
      await assertFails(updateDoc(doc(db(P.josh), 'applicants/appA'), change));
      await assertSucceeds(updateDoc(doc(db(P.shay), 'applicants/appA'), change));
    }
  });
  it('Josh can still edit other steps', () =>
    assertSucceeds(updateDoc(doc(db(P.josh), 'applicants/appA'), { 'phases.interview.steps.iep': { status: 'done' } })));
});
