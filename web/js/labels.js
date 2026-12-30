// Human-readable labels for the codes stored in the database, so staff never
// see internal names like "needsChanges" or "transcriptApproved".
import { PHASE_BY_KEY } from './shared/phases.js';
import { ALL_CONSENT_FORMS } from './shared/enrollment.js';

export const CATEGORY = {
  application: 'Application',
  transcript: 'Transcript',
  iep: 'IEP / 504',
  recommendation: 'Recommendation',
  other: 'Other document',
};

const ACTIVITY = {
  applicationLogged: 'Logged the application',
  detailsUpdated: 'Updated the details',
  documentUploaded: 'Uploaded',
  documentViewed: 'Opened',
  documentReviewed: 'Marked a document reviewed',
  documentNeedsChanges: 'Sent back',
  transcriptApproved: 'OK’d the transcript',
  aidDocumentViewed: 'Opened an aid document',
  emailQueued: 'Sent an email',
  extensionSet: 'Set an extension',
  inquiryLinked: 'Linked to the inquiry',
  interviewConfirmed: 'Confirmed the interview time',
  interviewCleared: 'Cleared the interview time',
  noteAdded: 'Added a note',
  stepChanged: 'Updated',
  consentSigned: 'Answered a consent form',
  enrollmentUploaded: 'Uploaded',
  enrollmentAccepted: 'Confirmed',
  enrollmentReturned: 'Sent back',
  healthRecordViewed: 'Opened the health records page',
  enrolled: 'Marked as enrolled',
  round2Requested: 'Sent the family their next steps',
  transcriptRequested: 'Asked the school for the transcript',
  interviewNotesSubmitted: 'Submitted interview notes',
  interviewRecordSaved: 'Added answers from Google Meet',
  interviewNotesReopened: 'Sent interview notes back for changes',
  recordsUpdated: 'Updated the records details',
};

const STATUS = { done: 'done', inProgress: 'in progress', notStarted: 'not started', na: 'N/A' };

/** "Requested Round 2 materials", "Uploaded a transcript", "Updated Interview: Time confirmed → done". */
export function activityText(x) {
  const d = x.detail ?? {};
  const base = ACTIVITY[x.type] ?? x.type.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase());
  if (x.type === 'stepChanged' && d.phase) {
    const phase = PHASE_BY_KEY[d.phase];
    const step = phase?.steps.find((s) => s.key === d.step);
    return `${base} ${phase?.label ?? d.phase}: ${step?.label ?? d.step} → ${STATUS[d.status] ?? d.status}`;
  }
  if (d.what) return `${base} ${d.what === 'contract' ? 'the enrollment contract' : 'a health form'}`;
  if (x.type === 'consentSigned') {
    const form = ALL_CONSENT_FORMS.find((f) => f.key === d.form)?.label ?? d.form;
    return `${d.decision === 'declined' ? 'Declined' : 'Agreed to'} ${form} (version ${d.version})`;
  }
  if (d.category && ['documentUploaded', 'documentViewed', 'documentNeedsChanges'].includes(x.type)) {
    const noun = (CATEGORY[d.category] ?? d.category).toLowerCase().replace('iep / 504', 'IEP / 504');
    return `${base} ${/^[aeiou]|^IEP/i.test(noun) ? 'an' : 'a'} ${noun}`;
  }
  return base;
}

/** Staff show by name; anyone else (families, "system") by their email or as Wildewood. */
export function personName(email, staff = []) {
  if (!email || email === 'system') return 'Wildewood (automatic)';
  return staff.find((s) => s.id === email || s.email === email)?.name || email;
}

export const EMAIL_STATUS = {
  draft: ['Draft', ''],
  queued: ['Queued', 'warn'],
  approved: ['Approved', 'warn'],
  sending: ['Sending', 'warn'],
  sent: ['Sent', 'ok'],
  simulated: ['Simulated', ''],
  failed: ['Failed', 'bad'],
  held: ['Held', 'warn'],
};

/** Title Case for headings: small words stay lowercase unless first. */
const SMALL = new Set(['a', 'an', 'and', 'the', 'of', 'to', 'for', 'from', 'in', 'on', 'at', 'by', 'or', 'with', 'vs']);
export function titleCase(s) {
  return s.replace(/[A-Za-z][\w'’]*/g, (w, i) => (i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1)));
}
