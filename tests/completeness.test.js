// Unit tests for the completeness badges. No emulator needed:
//   node --test tests/completeness.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeRound1Complete, computeFileComplete, computeMissingItems } from '../functions/shared/completeness.js';

const done = { status: 'done' };
const round1 = () => ({
  phases: {
    application: {
      steps: {
        received: done, logged: done, times: done,
        secStudent: done, secFamily: done, secHistory: done, secStudentSA: done, secParentSA: done,
      },
    },
  },
});
const withSteps = (a, phase, steps) => {
  a.phases[phase] = { steps: { ...(a.phases[phase]?.steps ?? {}), ...steps } };
  return a;
};
const fullFile = () => withSteps(withSteps(round1(), 'round2', { transcripts: done }), 'interview', { completed: done });

describe('Round 1 complete', () => {
  it('needs every section and the interview times', () => {
    assert.equal(computeRound1Complete(round1()), true);
    const a = round1(); a.phases.application.steps.secFamily = { status: 'notStarted' };
    assert.equal(computeRound1Complete(a), false);
  });
});

describe('File complete', () => {
  it('Round 1 + transcripts + interview done = complete', () =>
    assert.equal(computeFileComplete(fullFile(), { recsEnabled: false }), true));
  it('not complete without transcripts', () => {
    const a = withSteps(round1(), 'interview', { completed: done });
    assert.equal(computeFileComplete(a, {}), false);
  });
  it('not complete before the interview', () => {
    const a = withSteps(round1(), 'round2', { transcripts: done });
    assert.equal(computeFileComplete(a, {}), false);
  });
  it('not complete when Round 1 is incomplete', () => {
    const a = fullFile(); a.phases.application.steps.times = { status: 'notStarted' };
    assert.equal(computeFileComplete(a, {}), false);
  });
  it('recommendations count only when switched on', () => {
    assert.equal(computeFileComplete(fullFile(), { recsEnabled: true }), false);
    const a = withSteps(fullFile(), 'round2', { recs: done });
    assert.equal(computeFileComplete(a, { recsEnabled: true }), true);
  });
  it('aid status can never affect the badge the review committee sees', () => {
    const a = fullFile();
    a.aidApplicant = true; a.aid = { docsComplete: false };
    assert.equal(computeFileComplete(a, {}), true);
    const b = fullFile(); b.phases.interview.steps.completed = { status: 'notStarted' };
    b.aidApplicant = true; b.aid = { docsComplete: true };
    assert.equal(computeFileComplete(b, {}), false);
  });
});

describe('Missing items', () => {
  it('a missing section becomes a family request', () => {
    const a = round1(); a.phases.application.steps.secHistory = { status: 'notStarted' };
    assert.deepEqual(computeMissingItems(a, {}).map((m) => m.key), ['application.secHistory', 'round2.transcripts']);
  });
  it('recommendations are only requested when switched on', () => {
    assert.ok(!computeMissingItems(round1(), {}).some((m) => m.key === 'round2.recs'));
    assert.ok(computeMissingItems(round1(), { recsEnabled: true }).some((m) => m.key === 'round2.recs'));
  });
});

describe('Transcript waiting for the admin OK', () => {
  const waiting = () => withSteps(withSteps(round1(), 'round2', { transcripts: { status: 'inProgress' } }), 'interview', { completed: done });
  it('is not on the family\'s "still need" list', () =>
    assert.ok(!computeMissingItems(waiting(), {}).some((m) => m.key === 'round2.transcripts')));
  it('does not count toward File complete until OK\'d', () => assert.equal(computeFileComplete(waiting(), {}), false));
});
