// Builds the family-safe /portal/{applicantId} projection. Anything not copied
// here is invisible to families: internal notes, tags, next actions, assigned
// staff, conflicts, votes and interview notes never leave /applicants.
import { computeMissingItems } from './completeness.js';
import { isDone } from './phases.js';
import { fmtDate, fmtDateTime } from './dates.js';
import { enrollmentIsOpen } from './enrollment.js';

export const TRACKER = ['Application', 'Documents', 'Tour & Interview', 'Decision', 'Enroll'];


export function buildPortal(applicantId, a, settings = {}) {
  const missing = computeMissingItems(a, settings);
  const interviewAt = a.interview?.confirmedAt ?? null;
  const released = a.decision?.released === true;

  let stage = 0;
  if (missing.length === 0) stage = 1;
  if (missing.length === 0 && isDone(a, 'interview', 'completed')) stage = 2;
  if (released) stage = 3;
  const enrolling = enrollmentIsOpen(a);
  if (enrolling) stage = 4;
  if (a.enrollment?.status === 'enrolled') stage = 5;

  const round2Due = a.round2?.dueDate ?? settings.round2Deadline ?? null;
  let statusLine;
  if (a.enrollment?.status === 'enrolled') statusLine = 'Enrollment is complete. Welcome to Wildewood!';
  else if (enrolling) statusLine = 'Your admission decision is ready. Next: the enrollment checklist below.';
  else if (released) statusLine = 'Your admission decision is ready.';
  else if (missing.length && interviewAt) statusLine = `We received your application. Next: send the items below by ${fmtDate(round2Due)}, and your tour and interview on ${fmtDateTime(interviewAt)}.`;
  else if (missing.length) statusLine = `We received your application. Next: send the items below by ${fmtDate(round2Due)}.`;
  else if (interviewAt && !isDone(a, 'interview', 'completed')) statusLine = `Your file is complete. Next: your tour and interview on ${fmtDateTime(interviewAt)}.`;
  else if (isDone(a, 'interview', 'completed')) statusLine = 'Your file is complete and your interview is done. Decisions are released on March 10.';
  else statusLine = "Your file is complete. We're confirming one of the interview times you gave us.";

  return {
    applicantId,
    familyId: a.familyId,
    firstName: a.preferredName || a.firstName || '',
    lastName: a.lastName || '',
    gradeApplyingFor: a.gradeApplyingFor ?? null,
    stage,
    tracker: TRACKER,
    statusLine,
    missingItems: missing,
    round2DueDate: round2Due,
    extensionUntil: a.round2?.extensionUntil ?? null,
    interview: {
      preferredTimes: a.interview?.preferredTimes ?? [],
      confirmedAt: interviewAt,
      status: a.interview?.status ?? 'pending',
    },
    decision: released
      ? { value: a.decision.value, letterDocId: a.decision.letterDocId ?? null, releasedAt: a.decision.releasedAt ?? null }
      : null,
    archived: a.archived === true,
  };
}
