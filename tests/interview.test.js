import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HABITS, discStyle, guideProblems, noteProblems, summarize, interviewUpdates } from '../functions/shared/interview.js';
import { needsAttention } from '../functions/shared/attention.js';

const all = (v) => Object.fromEntries(HABITS.map((h) => [h.key, v]));
const note = (over = {}) => ({ interviewerEmail: 'a@x', status: 'submitted', scores: all(3), evidence: all('Said so'), ...over });

describe('Interview notes', () => {
  it('needs a score and evidence for every habit', () => {
    assert.deepEqual(noteProblems(note()), []);
    assert.equal(noteProblems({}).length, 6);
    assert.equal(noteProblems(note({ evidence: { ...all('x'), showUp: ' ' } })).length, 1);
  });
  it("accepts \"didn't get to it\" without evidence, but not for everything", () => {
    assert.deepEqual(noteProblems(note({ scores: { ...all(3), showUp: 0 }, evidence: { ...all('x'), showUp: '' } })), []);
    assert.equal(noteProblems(note({ scores: all(0) })).length, 1);
  });
  it('averages scores, ignores habits not reached, and flags big gaps', () => {
    const s = summarize([note({ scores: { ...all(4), showUp: 0 } }), note({ scores: { ...all(4), showUp: 2, seekTruth: 2 } })]);
    const row = (k) => s.rows.find((r) => r.key === k);
    assert.deepEqual([row('showUp').average, row('showUp').talk], [2, false]);
    assert.deepEqual([row('seekTruth').average, row('seekTruth').talk], [3, true]);
  });
  it('DiSC never changes a score', () => {
    const a = summarize([note({ style: { pace: 'fast', focus: 'task' } })]);
    assert.deepEqual(a, summarize([note({ style: { pace: 'steady', focus: 'people' } })]));
    assert.match(discStyle({ pace: 'steady', focus: 'people' }), /^S/);
    assert.equal(discStyle({ pace: 'fast', focus: null }), null);
  });
  it('requires a main question for every habit', () => {
    assert.equal(guideProblems({ habits: { showUp: { questions: [{ type: 'disc', text: 'x' }] } } }).length, 6);
    assert.deepEqual(guideProblems({ habits: all({ questions: [{ type: 'main', text: 'x' }] }) }), []);
  });
  it('marks the checklist done only when every interviewer has submitted', () => {
    const a = { interview: { interviewerEmails: ['a@x', 'b@x'] } };
    const one = interviewUpdates(a, [note(), note({ interviewerEmail: 'b@x', status: 'draft' })]);
    assert.deepEqual([one.notesFrom, one.steps], [['a@x'], { notes: 'inProgress', completed: 'done' }]);
    const both = interviewUpdates(a, [note({ iepExplained: true }), note({ interviewerEmail: 'b@x', referenceAsked: true })]);
    assert.deepEqual(both.steps, { notes: 'done', completed: 'done', iep: 'done', reference: 'done' });
  });
  it('reminds staff a day after an interview when notes are missing', () => {
    const now = new Date('2027-02-10T12:00:00Z');
    const a = (h, notesFrom = []) => [{ id: 'x', firstName: 'A', interview: { confirmedAt: { toMillis: () => now - h * 36e5 }, interviewerEmails: ['a@x', 'b@x'], notesFrom } }];
    const has = (list) => needsAttention(list, [], {}, now).some((i) => i.kind === 'interviewNotesMissing');
    assert.deepEqual([has(a(2)), has(a(30)), has(a(30, ['a@x', 'b@x']))], [false, true, false]);
  });
});
