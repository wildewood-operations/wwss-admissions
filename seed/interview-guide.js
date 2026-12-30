// Emulator only. Uses the private question file if this computer has one.
import { readFile } from 'node:fs/promises';
import { HABITS } from '../functions/shared/interview.js';

export async function seedInterviewGuide(db, Timestamp) {
  const file = new URL('../private/interview-guide.json', import.meta.url);
  const guide = await readFile(file, 'utf8').then(JSON.parse, () => ({
    opening: 'Placeholder welcome.', closing: 'Placeholder closing.',
    habits: Object.fromEntries(HABITS.map((h) => [h.key, {
      questions: [{ type: 'main', text: `Placeholder question about "${h.label}"`, followUp: '' }], strong: '', growing: '',
    }])),
  }));
  const data = { ...guide, version: 1, savedBy: 'shay@example.org', savedAt: Timestamp.now() };
  for (const d of (await db.collection('interviewGuide').get()).docs) await d.ref.delete();
  await db.doc('interviewGuide/v1').set(data);
  await db.doc('interviewGuide/current').set(data);
}
