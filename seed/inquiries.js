// Fake inquiry families (open house RSVPs etc.). Imported by seed.js; also runnable alone:
//   node seed/inquiries.js
export const INQUIRIES = [
  { id: 'inq-brooks', guardianName: 'Taylor Brooks', email: 'taylor.brooks@example.com', phone: '', studentFirst: 'Jordan', studentLast: 'Brooks', grade: 9, source: 'openHouse', attendedOpenHouse: true },
  { id: 'inq-nguyen', guardianName: 'Alex Nguyen', email: 'alex.nguyen@example.com', phone: '', studentFirst: 'Kai', studentLast: 'Nguyen', grade: 11, source: 'openHouse', attendedOpenHouse: true },
  { id: 'inq-patel', guardianName: 'Devi Patel', email: 'devi.patel@example.com', phone: '', studentFirst: 'Arun', studentLast: 'Patel', grade: 10, source: 'website', attendedOpenHouse: false },
  { id: 'inq-rivera', guardianName: 'Morgan Rivera', email: 'morgan.rivera@example.com', phone: '', studentFirst: 'Avery', studentLast: 'Rivera', grade: 9, source: 'openHouse', attendedOpenHouse: true, status: 'applied', applicantId: 'app-rivera' },
];

export async function seedInquiries(db, FieldValue) {
  for (const { id, ...q } of INQUIRIES) {
    await db.doc(`inquiries/${id}`).set({ status: 'open', noReminders: false, notes: '', createdBy: 'seed', createdAt: FieldValue.serverTimestamp(), ...q });
  }
}

if (process.argv[1]?.endsWith('inquiries.js')) {
  process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
  const { initializeApp } = await import('firebase-admin/app');
  const { getFirestore, FieldValue } = await import('firebase-admin/firestore');
  initializeApp({ projectId: 'demo-wwss' });
  await seedInquiries(getFirestore(), FieldValue);
  console.log(`Seeded ${INQUIRIES.length} fake inquiries.`);
  process.exit(0);
}
