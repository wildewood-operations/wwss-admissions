// Unit tests for the completeness badges. No emulator needed:
//   node --test tests/completeness.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeRound1Complete, computeFileComplete, computeMissingItems } from '../functions/shared/completeness.js';
import { shouldRequestTranscript, transcriptState, transcriptYears } from '../functions/shared/records.js';
import { buildPortal } from '../functions/shared/portal.js';
import { needsAttention } from '../functions/shared/attention.js';

const done = { status: 'done' };
const round1 = () => ({
  releaseSigned: true,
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
    assert.deepEqual(computeMissingItems(a, {}).map((m) => m.key), ['application.secHistory']);
  });
  it('recommendations are only requested when switched on', () => {
    assert.ok(!computeMissingItems(round1(), {}).some((m) => m.key === 'round2.recs'));
    assert.ok(computeMissingItems(round1(), { recsEnabled: true }).some((m) => m.key === 'round2.recs'));
  });
});

describe('Records release and transcripts', () => {
  const keys = (a) => computeMissingItems(a, {}).map((m) => m.key);
  const ready = (extra = {}) => ({ ...round1(), gradeApplyingFor: 10, schoolEmail: 'records@example.org', ...extra });
  it('the release is the first thing a family owes', () => {
    const a = ready({ releaseSigned: false }); a.phases.application.steps.secHistory = { status: 'notStarted' };
    assert.deepEqual(keys(a), ['round2.release', 'application.secHistory']);
  });
  it('no request goes to a school before the release is signed', () => {
    assert.equal(shouldRequestTranscript(ready({ releaseSigned: false })), false);
    assert.equal(shouldRequestTranscript(ready()), true);
  });
  it('waits for a school address, and asks only once', () => {
    assert.equal(transcriptState(ready({ schoolEmail: '' })), 'needsSchoolEmail');
    assert.equal(shouldRequestTranscript(withSteps(ready(), 'round2', { requested: done })), false);
  });
  it('a homeschool family sends its own records and no school is asked', () => {
    const a = ready({ recordsFrom: 'family' });
    assert.equal(shouldRequestTranscript(a), false);
    assert.deepEqual(keys(a), ['round2.transcripts']);
  });
  it('asks for grade 8 and every high school year so far', () => {
    assert.deepEqual([9, 10, 11, 12].map(transcriptYears), ['grade 8', 'grades 8 and 9', 'grades 8 through 10', 'grades 8 through 11']);
  });
  it('the portal never calls a file complete while the transcript is still coming', () => {
    const a = withSteps(withSteps(ready(), 'round2', { requested: done }), 'interview', { completed: done });
    assert.doesNotMatch(buildPortal('x', a).statusLine, /file is complete/);
    assert.match(buildPortal('x', withSteps(a, 'round2', { transcripts: done })).statusLine, /file is complete/);
  });
  it('the admin is told when a school address is missing', () => {
    const list = (o) => needsAttention([{ id: 'a', ...ready({ schoolEmail: '' }) }], [], {}, new Date(), o).map((x) => x.kind);
    assert.ok(list({ transcriptChecker: true }).includes('schoolEmailNeeded'));
    assert.ok(!list({}).includes('schoolEmailNeeded'));
  });
});

describe('Transcript waiting for the admin OK', () => {
  const waiting = () => withSteps(withSteps(round1(), 'round2', { transcripts: { status: 'inProgress' } }), 'interview', { completed: done });
  it('is not on the family\'s "still need" list', () =>
    assert.ok(!computeMissingItems(waiting(), {}).some((m) => m.key === 'round2.transcripts')));
  it('does not count toward File complete until OK\'d', () => assert.equal(computeFileComplete(waiting(), {}), false));
});
