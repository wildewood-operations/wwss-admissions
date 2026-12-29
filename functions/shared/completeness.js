// Completeness badges and the family's "What we still need" list (spec section 5).
// Pure functions: no Firebase imports, so they run in the browser, in Cloud
// Functions, and in plain unit tests.
import { SECTION_STEPS, isDone, nameKey } from './phases.js';
import { recordsFrom, transcriptState } from './records.js';

/**
 * Round 1 complete = application received with all five sections and the
 * three preferred interview times. The question staff ask most in late January.
 */
export function computeRound1Complete(applicant) {
  return isDone(applicant, 'application', 'received')
    && SECTION_STEPS.every((s) => isDone(applicant, 'application', s.key))
    && isDone(applicant, 'application', 'times');
}

/**
 * File complete = what the review committee needs before it can vote.
 * The review committee sees this badge, so it must never depend on anything
 * about financial aid (spec 5.1). This function is only ever given the
 * applicant record and cycle settings, neither of which holds aid data.
 *
 * @param {object} applicant  the /applicants document
 * @param {object} settings   /settings/cycle (uses settings.recsEnabled)
 * @returns {boolean}
 */
export function computeFileComplete(applicant, settings = {}) {
  return computeRound1Complete(applicant)
    && isDone(applicant, 'round2', 'transcripts')
    && (!settings.recsEnabled || isDone(applicant, 'round2', 'recs'))
    && isDone(applicant, 'interview', 'completed');
}

/**
 * Items the family still owes, in the order the portal shows them.
 * Each: { key, label, upload: category|null, due: 'round2'|'application' }.
 * Only family-actionable items: interviews and decisions are not "missing".
 */
export function computeMissingItems(applicant, settings = {}) {
  const items = [];
  // Always first: nothing is requested from a school until this is signed.
  if (!applicant.releaseSigned) {
    items.push({ key: 'round2.release', label: 'Read and sign the records release', upload: null, due: 'round2' });
  }
  for (const s of SECTION_STEPS) {
    if (!isDone(applicant, 'application', s.key)) {
      items.push({
        key: `application.${s.key}`,
        label: `Application: ${s.label.replace('Section: ', '')} section`,
        upload: 'application', due: 'round2',
      });
    }
  }
  if (!isDone(applicant, 'application', 'times')) {
    items.push({ key: 'application.times', label: 'Three preferred tour and interview times', upload: null, due: 'round2' });
  }
  // A transcript waiting for the admin's OK ('inProgress') is not something the family owes.
  // The school sends transcripts; only a family without one owes us anything here.
  if (recordsFrom(applicant) === 'family' && !['done', 'checking'].includes(transcriptState(applicant))) {
    items.push({ key: 'round2.transcripts', label: 'Homeschool plan and progress reports you gave your district', upload: 'transcript', due: 'round2' });
  }
  if (settings.recsEnabled && !isDone(applicant, 'round2', 'recs')) {
    items.push({ key: 'round2.recs', label: 'Recommendation (sent by your recommender)', upload: null, due: 'round2' });
  }
  return items;
}

/** The fields the server derives and writes back onto each applicant. */
export function deriveApplicantFields(applicant, settings = {}) {
  const missing = computeMissingItems(applicant, settings);
  return {
    round1Complete: computeRound1Complete(applicant),
    fileComplete: computeFileComplete(applicant, settings),
    missingItems: missing.map((m) => m.key),
    lastNameKey: nameKey(applicant.lastName),
  };
}
