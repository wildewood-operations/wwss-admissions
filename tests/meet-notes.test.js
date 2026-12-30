import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readTurns, readMeetNotes, mayBeSensitive } from '../functions/shared/meet-notes.js';
import { HABITS, noteProblems } from '../functions/shared/interview.js';

// Invented questions. The real ones are never in this repo.
const Q = {
  showUp: ['Describe a chore you finish even in terrible weather.', 'Who notices when you skip it?'],
  seekTruth: ['When did a museum exhibit surprise you?', ''],
  seekProgress: ['Which recipe did you ruin before getting it right?', ''],
  buildTeam: ['Who packs the best picnic in your neighborhood?', ''],
  workWithTeam: ['How do you share a tiny kitchen with a messy cook?', ''],
  seekClarity: ['Which riddle still bothers you after many months?', ''],
};
const guide = { closing: 'Thank you both. Decisions arrive by carrier pigeon in spring.', habits: Object.fromEntries(HABITS.map((h) => [h.key, { questions: [{ type: 'main', text: Q[h.key][0], followUp: Q[h.key][1] }] }])) };
const STAFF = ['Tara (test)', 'Josh Example'];
const meet = `Interview (2027-02-10 16:00 GMT-5) - Transcript
Attendees
Sky Sample, Tara Example
Transcript
00:00:00
Tara Example: Hi Sky! Welcome.
Sky Sample: Thanks, nice to meet you.
Tara Example: So, can you describe some chore that you finish even when the weather is terrible?
Sky Sample: Feeding the goats.
They get loud.
00:05:00
Tara Example: Ha, I bet.
Sky Sample: Every morning at six.
Tara Example: And who notices if you skip?
Sky Sample: The goats do.
Tara Example: Okay. Which riddle still bothers you after all these months?
Sky Sample: The one about the ship.
Tara Example: Do you have any questions for us?
Sky Sample: Is there a garden?
Transcription ended after 00:20:00`;

describe('Google Meet notes', () => {
  it('reads who said what, skipping timestamps and the header', () => {
    const t = readTurns(meet);
    assert.equal(t[0].speaker, 'Tara Example');
    assert.equal(t.at(-1).text, 'Is there a garden?');
    assert.ok(!JSON.stringify(t).includes('00:0'));
  });
  it("files the student's own words under the question asked, even when it's reworded or out of order", () => {
    const r = readMeetNotes(meet, guide, STAFF);
    assert.equal(r.kind, 'transcript');
    assert.deepEqual(r.answers, { showUp: 'Feeding the goats. They get loud.\nEvery morning at six.\nThe goats do.', seekClarity: 'The one about the ship.' });
  });
  it('small talk and family questions are set aside, not guessed at', () => {
    assert.deepEqual(readMeetNotes(meet, guide, STAFF).unplaced, ['Thanks, nice to meet you.', 'Is there a garden?']);
  });
  it('works out who the interviewer is when names do not match', () => {
    assert.deepEqual(readMeetNotes(meet, guide, []).answers, readMeetNotes(meet, guide, STAFF).answers);
  });
  it('a follow-up never pulls an answer away from another question', () => {
    const g = structuredClone(guide);
    g.habits.seekProgress.questions[0].followUp = 'Is the kitchen still messy?';
    const r = readMeetNotes('Tara Example: How do you share a tiny kitchen that is still messy with a cook?\nSky Sample: Labels.\nSky Sample: Lots.\nTara Example: Nice.', g, STAFF);
    assert.deepEqual(r.answers, { workWithTeam: 'Labels. Lots.' });
  });
  it('finds a question asked without its examples', () => {
    const g = structuredClone(guide);
    g.habits.workWithTeam.questions[0].text = 'How do you share a tiny kitchen, like in a cabin, a boat, a trailer or a dorm? What happens first?';
    assert.deepEqual(readMeetNotes(`${meet.replace('Which riddle still bothers you after all these months?', 'How would you share a tiny kitchen?')}`, g, STAFF).answers.workWithTeam, 'The one about the ship.');
  });
  it('labels speakers when more than one family member talks', () => {
    const r = readMeetNotes(`${meet.replace('Sky Sample: The goats do.', 'Sky Sample: The goats do.\nPat Sample: I notice too.\nPat Sample: Always.')}`, guide, STAFF);
    assert.match(r.answers.showUp, /Sky Sample: The goats do\.\nPat Sample: I notice too\. Always\./);
  });
  it('handles everyone sharing one computer', () => {
    const r = readMeetNotes('Tara Example: Which recipe did you ruin before getting it right? Pancakes, four times.\nTara Example: Which riddle still bothers you after many months? The ship one.', guide, STAFF);
    assert.deepEqual(r.answers, { seekProgress: 'Pancakes, four times.', seekClarity: 'The ship one.' });
  });
  it('reads a written summary by its Core of Learning headings', () => {
    const r = readMeetNotes('Summary of the call\n## Show Up\n- Feeds goats daily\n**Seek Clarity, Expect Complexity**\n- Wonders about a ship', guide, STAFF);
    assert.deepEqual(r, { answers: { showUp: 'Feeds goats daily', seekClarity: 'Wonders about a ship' }, unplaced: ['Summary of the call'], kind: 'notes' });
  });
  it('says so when there is nothing to read', () => assert.equal(readMeetNotes('  \n', guide).kind, 'empty'));
  it('points out health and money', () => {
    for (const s of ['I have ADHD', 'my IEP helps', "we can't afford it"]) assert.ok(mayBeSensitive(s), s);
    assert.ok(!mayBeSensitive('I feed the goats every day'));
  });
  it('an answer from Google Meet counts as what was heard, but never as a score', () => {
    const scores = Object.fromEntries(HABITS.map((h) => [h.key, 3]));
    const answers = Object.fromEntries(HABITS.map((h) => [h.key, 'Said so']));
    assert.deepEqual(noteProblems({ scores }, answers), []);
    assert.equal(noteProblems({}, answers).length, 6);
  });
});
