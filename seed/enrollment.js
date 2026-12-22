// Emulator only: one fake admitted family with an open enrollment checklist, a
// fake health staff member, and placeholder consent forms (one left unpublished).
export async function seedEnrollment({ db, Timestamp, FieldValue, family, applicant, step }) {
  await db.doc('staff/nurse@example.org').set({
    email: 'nurse@example.org', name: 'Health Staff (test)', roles: ['healthStaff'], external: false, active: true, accessEndsAt: null,
  });
  const forms = [['recordsRelease', 'Records release', true], ['aiData', 'AI and student data', false],
    ['media', 'Photos and media', false], ['trips', 'Off-site trips', false]];
  for (const [key, title, required] of forms) {
    const body = `TEST WORDING for "${title}". Not a real form.`;
    await db.doc(`consentForms/${key}/versions/1`).set({ title, body, version: 1, publishedBy: 'shay@example.org', publishedAt: Timestamp.now() });
    await db.doc(`consentForms/${key}`).set({ title, body, version: 1, minVersion: 1, required, updatedAt: Timestamp.now(), updatedBy: 'shay@example.org' });
  }
  await family('fam-santos', [{ name: 'Alex Santos', email: 'alex.santos@example.com', phone: '', relationship: 'Parent' }]);
  await applicant('app-santos', {
    familyId: 'fam-santos', firstName: 'Jamie', lastName: 'Santos', gradeApplyingFor: 9, cohort: '9-10', currentSchool: 'Example Middle School',
    birthday: '2012-08-14', receivedAt: Timestamp.now(),
    phases: {
      application: { steps: Object.fromEntries(['received', 'logged', 'times', 'secStudent', 'secFamily', 'secHistory', 'secStudentSA', 'secParentSA'].map((k) => [k, step()])) },
      round2: { steps: { transcripts: step() } },
      interview: { steps: { confirmed: step(), reminder: step(), completed: step(), notes: step() } },
      enrollment: { steps: { contractSent: step() } },
    },
    interview: { preferredTimes: [], confirmedAt: Timestamp.now(), interviewerEmails: [], status: 'completed' },
    decision: { value: 'admitted', released: true, releasedAt: Timestamp.now() },
  });
}
