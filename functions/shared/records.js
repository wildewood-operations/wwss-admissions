// Records release and transcripts (decided Dec 29, 2026). Parents sign the
// release first; only then does the server ask the school for the transcript.
// A student without a standard transcript (homeschool, decided case by case)
// has recordsFrom: 'family' and the family sends the plan and progress reports.
import { isDone, stepStatus } from './phases.js';

export const recordsFrom = (applicant) => (applicant?.recordsFrom === 'family' ? 'family' : 'school');

/** Every high school year so far plus grade 8. Applicants to grade 9 only have grade 8. */
export function transcriptYears(grade) {
  const last = Number(grade) - 1;
  if (!(last > 8)) return 'grade 8';
  return last === 9 ? 'grades 8 and 9' : `grades 8 through ${last}`;
}

/** Where the transcript stands: what staff and the family portal both show. */
export function transcriptState(applicant) {
  const status = stepStatus(applicant, 'round2', 'transcripts');
  if (['done', 'na'].includes(status)) return 'done';
  if (status === 'inProgress') return 'checking';
  if (!applicant?.releaseSigned) return 'needsRelease';
  if (recordsFrom(applicant) === 'family') return 'needsFamily';
  if (isDone(applicant, 'round2', 'requested')) return 'requested';
  return applicant?.schoolEmail ? 'readyToRequest' : 'needsSchoolEmail';
}

/** The one gate for emailing a school. `applicant.releaseSigned` is worked out by the server. */
export const shouldRequestTranscript = (applicant) => transcriptState(applicant) === 'readyToRequest';
