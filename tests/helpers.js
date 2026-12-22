// Shared fixtures for the rules tests. All people and families here are fake.
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, Timestamp } from 'firebase/firestore';

export const PROJECT_ID = 'demo-wwss';

export const P = {
  shay: 'shay@example.org',
  josh: 'josh@example.org',
  tara: 'tara@example.org',
  mark: 'mark@example.org',
  boardA: 'board.a@example.org',
  expired: 'expired@example.org',
  outsider: 'outsider@example.org',
  nurse: 'nurse@example.org',
  parentA: 'parent.a@example.com',
  parentB: 'parent.b@example.com',
};

const future = () => Timestamp.fromMillis(Date.now() + 30 * 864e5);
const past = () => Timestamp.fromMillis(Date.now() - 864e5);

export async function makeEnv() {
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
}

/** A signed-in user. mfa=true simulates a second-factor sign-in. */
export function as(env, who, { mfa = false, verified = true } = {}) {
  const token = { email: who, email_verified: verified };
  if (mfa) token.firebase = { sign_in_provider: 'emailLink', sign_in_second_factor: 'totp' };
  return env.authenticatedContext(who.replace(/[^a-z]/g, ''), token);
}

export async function seed(env, { locked = false } = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (path, data) => setDoc(doc(db, path), data);
    const staff = (email, roles, extra = {}) =>
      put(`staff/${email}`, { email, name: email, roles, active: true, accessEndsAt: null, ...extra });

    await staff(P.shay, ['admin']);
    await staff(P.josh, ['admissionsComms', 'interviewer', 'reviewCommittee']);
    await staff(P.tara, ['interviewer', 'headOfSchool', 'aidCommittee']);
    await staff(P.mark, ['aidCommittee'], { external: true, accessEndsAt: future() });
    await staff(P.boardA, ['reviewCommittee'], { external: true, accessEndsAt: future() });
    await staff(P.nurse, ['healthStaff']);
    await staff(P.expired, ['reviewCommittee'], { external: true, accessEndsAt: past() });

    await put('settings/cycle', { cycle: '2027-28', admissionLocked: locked, recsEnabled: false });

    await put('families/famA', { guardianEmails: [P.parentA] });
    await put('families/famB', { guardianEmails: [P.parentB] });

    await put('applicants/appA', {
      familyId: 'famA', firstName: 'Ada', lastName: 'Test', fileComplete: true,
      interview: { interviewerEmails: [P.tara] }, conflictEmails: [],
    });
    await put('applicants/appB', {
      familyId: 'famB', firstName: 'Ben', lastName: 'Test', fileComplete: false,
      interview: { interviewerEmails: [] }, conflictEmails: [P.boardA],
    });
    await put('applicants/appC', {
      familyId: 'famB', firstName: 'Cy', lastName: 'Test', fileComplete: true,
      interview: { interviewerEmails: [] }, conflictEmails: [],
    });
    await put('portal/appA', { familyId: 'famA', status: 'received' });
    await put('portal/appB', { familyId: 'famB', status: 'received' });

    await put('documents/docA', { familyId: 'famA', applicantId: 'appA', category: 'transcript' });
    await put('documents/docB', { familyId: 'famB', applicantId: 'appB', category: 'transcript' });
    await put('documents/recA', { familyId: 'famA', applicantId: 'appA', category: 'recommendation' });
    await put('documents/iepA', { familyId: 'famA', applicantId: 'appA', category: 'iep' });

    await put('aidFiles/appA', { familyId: 'famA', aidInterest: true });
    await put('aidFiles/appC', { familyId: 'famB', aidInterest: true });
    await put('aidDocuments/aidDocA', { familyId: 'famA', applicantId: 'appA', category: 'tax' });

    await put('admissionDecisions/appA', { majority: 'admitted', final: 'admitted', vetoWindowEndsAt: future() });
    await put('admissionDecisions/appC', { majority: 'notAdmitted', final: 'notAdmitted', vetoWindowEndsAt: future() });

    await put('notes/internalA', { applicantId: 'appA', familyId: 'famA', visibility: 'internal', body: 'x', authorEmail: P.josh });
    await put('notes/familyA', { applicantId: 'appA', familyId: 'famA', visibility: 'family', body: 'x', authorEmail: P.josh });

    await put('emailQueue/admA', { stream: 'admissions', status: 'pendingApproval' });
    await put('emailQueue/aidA', { stream: 'aid', status: 'pendingApproval' });
    await put('emailLog/aidLogA', { stream: 'aid' });
    await put('activity/act1', { actorEmail: P.josh, type: 'note' });
  });
}
