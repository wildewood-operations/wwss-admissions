// "Needs attention" queue (spec 7.8). Used by the staff board and the weekday
// digest email. Never includes aid items: this list is shown to Josh. Shay's
// aid queue is computed separately from /aidFiles (Phase 2).
import { daysUntil, fmtDate } from './dates.js';
import { isDone } from './phases.js';
import { transcriptState } from './records.js';

/**
 * @param {Array<{id:string}&object>} applicants  non-archived applicant docs with id
 * @param {Array<object>} pendingUploads           documents with reviewStatus 'received'
 * @param {object} settings                        settings/cycle
 * @param {Date}   now
 * @param {{transcriptChecker?: boolean}} opts      true for the admin: include transcripts waiting for an OK
 * @returns {Array<{applicantId?:string, kind:string, label:string, severity:'high'|'medium'|'low', sortKey:number}>}
 */
export function needsAttention(applicants, pendingUploads, settings = {}, now = new Date(), { transcriptChecker = false } = {}) {
  const items = [];
  const name = (a) => `${a.preferredName || a.firstName || ''} ${a.lastName || ''}`.trim();
  const appDays = daysUntil(settings.appDeadline, now);

  for (const a of applicants) {
    if (a.archived || a.decision?.value) continue;

    if (!a.round1Complete && appDays !== null && appDays <= 14) {
      items.push({
        applicantId: a.id, kind: 'round1Incomplete', severity: appDays <= 3 ? 'high' : 'medium', sortKey: appDays,
        label: `${name(a)}: application incomplete, ${appDays >= 0 ? `${appDays} days to ${fmtDate(settings.appDeadline)}` : 'past the deadline'}`,
      });
    }

    const due = a.round2?.extensionUntil || a.round2?.dueDate;
    const r2Days = daysUntil(due, now);
    if (a.missingItems?.length && r2Days !== null && r2Days <= 3) {
      items.push({
        applicantId: a.id, kind: 'round2Due', severity: r2Days < 0 ? 'high' : 'medium', sortKey: r2Days,
        label: `${name(a)}: ${a.missingItems.length} item(s) ${r2Days < 0 ? `overdue since ${fmtDate(due)}` : `due ${fmtDate(due)}`}`,
      });
    }

    const transcript = transcriptState(a);
    // Only the admin sets a student's school contact.
    if (transcriptChecker && transcript === 'needsSchoolEmail') {
      items.push({
        applicantId: a.id, kind: 'schoolEmailNeeded', severity: 'medium', sortKey: 40,
        label: `${name(a)}: release signed. Add the school's records email so the transcript request can go out`,
      });
    }
    if (transcript === 'requested' && r2Days !== null && r2Days <= 3) {
      items.push({
        applicantId: a.id, kind: 'transcriptLate', severity: r2Days < 0 ? 'high' : 'medium', sortKey: r2Days,
        label: `${name(a)}: the school hasn't sent the transcript yet (due ${fmtDate(due)})`,
      });
    }

    if (a.round1Complete && !a.interview?.confirmedAt && !isDone(a, 'interview', 'completed')) {
      items.push({
        applicantId: a.id, kind: 'interviewNotBooked', severity: 'medium', sortKey: 50,
        label: `${name(a)}: interview time not confirmed yet`,
      });
    }

    // A day's grace after the interview, while memories are fresh.
    const heldAt = a.interview?.confirmedAt?.toMillis?.();
    const waiting = (a.interview?.interviewerEmails ?? []).filter((e) => !(a.interview?.notesFrom ?? []).includes(e));
    if (heldAt && now.getTime() - heldAt > 864e5 && waiting.length && !isDone(a, 'interview', 'notes')) {
      items.push({
        applicantId: a.id, kind: 'interviewNotesMissing', severity: 'medium', sortKey: 45,
        label: `${name(a)}: interview notes still needed from ${waiting.length === 1 ? '1 interviewer' : `${waiting.length} interviewers`}`,
      });
    }

    if (a.nextActionDue && daysUntil(a.nextActionDue, now) <= 0) {
      items.push({
        applicantId: a.id, kind: 'nextActionDue', severity: 'low', sortKey: 60,
        label: `${name(a)}: ${a.nextAction || 'next action'} is due`,
      });
    }
  }

  const byId = Object.fromEntries(applicants.map((a) => [a.id, a]));
  for (const d of pendingUploads) {
    const a = byId[d.applicantId];
    if (!a) continue;
    if (d.category === 'transcript') {
      // Only the admin can OK a transcript, so only the admin sees these.
      if (transcriptChecker) {
        items.push({
          applicantId: d.applicantId, kind: 'transcriptToCheck', severity: 'medium', sortKey: 65,
          label: `${name(a)}: transcript waiting for your OK`,
        });
      }
      continue;
    }
    items.push({
      applicantId: d.applicantId, kind: 'uploadToReview', severity: 'low', sortKey: 70,
      label: `${name(a)}: new ${d.category} upload to review`,
    });
  }

  if (!settings.admissionLocked && settings.lockTargetDate) {
    const lockDays = daysUntil(settings.lockTargetDate, now);
    if (lockDays !== null && lockDays <= 21) {
      items.push({
        kind: 'lockCountdown', severity: lockDays <= 7 ? 'high' : 'medium', sortKey: lockDays,
        label: `${lockDays} days until the admission lock target (${fmtDate(settings.lockTargetDate)}). The aid committee needs about a week after the lock.`,
      });
    }
  }

  const rank = { high: 0, medium: 1, low: 2 };
  return items.sort((x, y) => rank[x.severity] - rank[y.severity] || x.sortKey - y.sortKey);
}
