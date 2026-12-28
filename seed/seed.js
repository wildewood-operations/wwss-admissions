#!/usr/bin/env node
// Seeds the LOCAL EMULATOR with fake staff and fake families. All names and
// emails are invented (example.org / example.com). Refuses to run against a
// real project.
//
//   npm run emulators        (in one terminal)
//   npm run seed             (in another)
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= '127.0.0.1:9199';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

const { initializeApp } = await import('firebase-admin/app');
const { getFirestore, Timestamp, FieldValue } = await import('firebase-admin/firestore');

const PROJECT = 'demo-wwss';
if (!PROJECT.startsWith('demo-')) throw new Error('Seed only runs against a demo- emulator project.');
initializeApp({ projectId: PROJECT });
const db = getFirestore();

const ts = (iso) => Timestamp.fromDate(new Date(iso));
const step = (status = 'done') => ({ status, at: Timestamp.now(), by: 'seed' });
const sections = (missing = []) => Object.fromEntries(
  ['secStudent', 'secFamily', 'secHistory', 'secStudentSA', 'secParentSA'].map((k) => [k, step(missing.includes(k) ? 'notStarted' : 'done')]),
);

await db.doc('settings/cycle').set({
  cycle: '2027-28', appDeadline: '2027-02-01', round2Deadline: '2027-02-15', aidApplicationDeadline: '2027-02-01', aidDeadline: '2027-02-15',
  lockTargetDate: '2027-03-01', vetoWindowHours: 48, admissionLocked: false, recsEnabled: false,
  emailSendingEnabled: false, decisionReleaseAt: '2027-03-10', depositDeadline: '2027-05-01',
  seatTargets: { '9-10': 10, '11-12': 10 },
  portalUrl: 'http://localhost:5173/portal.html', trackerUrl: 'http://localhost:5173/',
  admissionsInbox: 'admissions@example.org', aidReplyTo: 'financialaid@example.org',
}, { merge: true });

const staff = [
  ['shay@example.org', 'Shay (test)', ['admin'], false],
  ['josh@example.org', 'Josh (test)', ['admissionsComms', 'interviewer', 'reviewCommittee'], false],
  ['tara@example.org', 'Tara (test)', ['interviewer', 'headOfSchool', 'aidCommittee'], false],
  ['board.a@example.org', 'Board Member A (test)', ['reviewCommittee'], true],
];
for (const [email, name, roles, external] of staff) {
  await db.doc(`staff/${email}`).set({ email, name, roles, external, active: true, accessEndsAt: external ? ts('2027-03-15T23:59:00-05:00') : null });
}

async function family(id, guardians) {
  await db.doc(`families/${id}`).set({
    guardians, guardianEmails: guardians.map((g) => g.email), source: 'openHouse', createdAt: FieldValue.serverTimestamp(), archived: false,
  });
}
async function applicant(id, data) {
  await db.doc(`applicants/${id}`).set({
    priorSchools: [], iepOr504Shared: false, receivedVia: 'email', loggedBy: 'shay@example.org',
    round1Complete: false, fileComplete: false, missingItems: [], decision: { value: null, released: false },
    enrollment: { status: null }, assignedStaffIds: ['josh@example.org'], nextAction: '', tags: [],
    conflictEmails: [], archived: false, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    ...data,
    lastNameKey: String(data.lastName).toLowerCase().replace(/[^a-z]/g, ''),
  });
}
const times = [ts('2027-02-08T16:00:00-05:00'), ts('2027-02-10T16:00:00-05:00'), ts('2027-02-12T10:00:00-05:00')];

await family('fam-rivera', [{ name: 'Morgan Rivera', email: 'morgan.rivera@example.com', phone: '', relationship: 'Parent' }]);
await applicant('app-rivera', {
  familyId: 'fam-rivera', firstName: 'Avery', lastName: 'Rivera', gradeApplyingFor: 9, cohort: '9-10', currentSchool: 'Example Middle School',
  birthday: '2012-05-04', receivedAt: ts('2026-12-02T12:00:00-05:00'),
  phases: { inquiry: { steps: { received: step(), openHouse: step() } }, application: { steps: { received: step(), logged: step(), times: step(), ...sections() } } },
  interview: { preferredTimes: times, confirmedAt: null, interviewerEmails: [], status: 'pending' },
});

await family('fam-okafor', [
  { name: 'Jordan Okafor', email: 'jordan.okafor@example.com', phone: '', relationship: 'Parent' },
  { name: 'Sam Okafor', email: 'sam.okafor@example.com', phone: '', relationship: 'Parent' },
]);
await applicant('app-okafor', {
  familyId: 'fam-okafor', firstName: 'Riley', lastName: 'Okafor', gradeApplyingFor: 11, cohort: '11-12', currentSchool: 'Example High School',
  birthday: '2010-09-18', receivedAt: ts('2026-12-05T12:00:00-05:00'), tags: ['transfer'],
  phases: { application: { steps: { received: step(), logged: step(), times: step('notStarted'), ...sections(['secParentSA']) } } },
  interview: { preferredTimes: [], confirmedAt: null, interviewerEmails: [], status: 'pending' },
  nextAction: 'Ask for parent short answers', nextActionDue: '2027-01-10',
});

await family('fam-lindqvist', [{ name: 'Casey Lindqvist', email: 'casey.lindqvist@example.com', phone: '', relationship: 'Guardian' }]);
await applicant('app-lindqvist', {
  familyId: 'fam-lindqvist', firstName: 'Quinn', lastName: 'Lindqvist', preferredName: 'Q', gradeApplyingFor: 10, cohort: '9-10',
  currentSchool: 'Example Academy', birthday: '2011-01-22', receivedAt: ts('2026-11-20T12:00:00-05:00'),
  phases: {
    inquiry: { steps: { received: step(), infoSent: step() } },
    application: { steps: { received: step(), logged: step(), times: step(), ...sections() } },
    round2: { steps: { transcripts: step() } },
    interview: { steps: { confirmed: step(), reminder: step(), completed: step(), notes: step('inProgress') } },
  },
  interview: { preferredTimes: times, confirmedAt: times[0], interviewerEmails: ['tara@example.org', 'josh@example.org'], status: 'completed' },
});

await db.collection('notes').add({
  applicantId: 'app-lindqvist', familyId: 'fam-lindqvist', visibility: 'family', authorEmail: 'josh@example.org',
  body: 'Thanks for visiting! It was great to meet Q.', at: FieldValue.serverTimestamp(),
});

const { seedInquiries } = await import('./inquiries.js');
await seedInquiries(db, FieldValue);
const { seedEnrollment } = await import('./enrollment.js');
await seedEnrollment({ db, Timestamp, FieldValue, family, applicant, step });

console.log('Seeded settings, 5 staff, 4 fake families and 4 fake inquiries into the emulator.');
console.log('Sign in at http://localhost:5173 as shay@example.org (admin) or josh@example.org.');
console.log('Family portal: http://localhost:5173/portal.html as morgan.rivera@example.com, or alex.santos@example.com (admitted, enrolling)');
console.log('Health records role: nurse@example.org');
process.exit(0);
