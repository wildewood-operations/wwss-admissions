// Enrollment checklist: what an admitted family still has to do after the
// decision is released. Used by Cloud Functions (to write /enrollments), the
// family portal and the staff Enrollment page, so all three always agree.
//
// Privacy: /enrollments only ever says "done" or "to do". What is IN a health
// record lives in /healthRecords and /enrollmentDocuments, which only the
// family and staff with the healthStaff role can read.
import { stepStatus } from './phases.js';

export const HEALTH_ITEMS = [
  { key: 'immunizations', label: 'Immunization record', upload: true },
  { key: 'physical', label: 'Physical exam form', upload: true },
  { key: 'allergies', label: 'Allergies' },
  { key: 'contacts', label: 'Emergency contacts' },
  { key: 'medication', label: 'Medication forms', upload: true },
];

/** `required` is only the starting value; the admin sets it per form when publishing. */
export const CONSENT_FORMS = [
  { key: 'recordsRelease', label: 'Records release', required: true },
  { key: 'aiData', label: 'AI and student data', required: false },
  { key: 'media', label: 'Photos and media', required: false },
  { key: 'trips', label: 'Off-site trips', required: false },
  { key: 'transportation', label: 'Transportation', required: false },
];

const ADMITTED = ['admitted', 'admittedWithAid'];

/** The checklist opens only once an admitted family's decision has been released. */
export function enrollmentIsOpen(applicant) {
  return applicant?.decision?.released === true && ADMITTED.includes(applicant.decision.value) && applicant.archived !== true;
}

const millis = (t) => t?.toMillis?.() ?? (t?.seconds != null ? t.seconds * 1000 : 0);

/** The family's most recent answer to one form. Every answer is kept; the latest counts. */
export function latestConsent(consents, key) {
  return consents.filter((c) => c.form === key).sort((a, b) => millis(b.signedAt) - millis(a.signedAt))[0] ?? null;
}

/**
 * 'notReady' (not published yet) | 'todo' | 'agreed' | 'declined'.
 * An answer to an old version still counts unless the admin asked for new
 * signatures (form.minVersion). Declining only settles an OPTIONAL form.
 */
export function consentStatus(form, consent) {
  if (!form) return 'notReady';
  if (!consent || consent.formVersion < (form.minVersion ?? 1)) return 'todo';
  if (consent.decision === 'declined') return form.required ? 'todo' : 'declined';
  return 'agreed';
}

export const contactIsFilled = (c) => !!(c?.name?.trim() && c?.phone?.trim());

/**
 * @param {object} data
 * @param {object} data.applicant  the applicant record (contract and deposit steps)
 * @param {object|null} data.health the family's /healthRecords answers
 * @param {object[]} data.docs      /enrollmentDocuments for this student
 * @param {object[]} data.consents  /consents for this student
 * @param {Object<string,object>} data.forms published /consentForms by key
 * @returns {{items: Object<string,'done'|'review'|'todo'|'notReady'>, healthDone:boolean, consentsDone:boolean, outstanding:number, complete:boolean}}
 */
export function enrollmentChecklist({ applicant, health = null, docs = [], consents = [], forms = {} }) {
  const usable = (kind) => docs.some((d) => d.kind === kind && d.reviewStatus !== 'needsChanges');
  const signed = stepStatus(applicant, 'enrollment', 'signed');
  const items = {
    contract: signed === 'done' || signed === 'na' ? 'done' : signed === 'inProgress' ? 'review' : 'todo',
    deposit: ['done', 'na'].includes(stepStatus(applicant, 'enrollment', 'deposit')) ? 'done' : 'todo',
    immunizations: usable('immunizations') ? 'done' : 'todo',
    physical: usable('physical') ? 'done' : 'todo',
    allergies: health && (health.allergiesNone === true || health.allergies?.trim()) ? 'done' : 'todo',
    contacts: (health?.contacts ?? []).filter(contactIsFilled).length >= 2 ? 'done' : 'todo',
    medication: health?.medicationNone === true || usable('medication') ? 'done' : 'todo',
  };
  for (const f of CONSENT_FORMS) {
    const s = consentStatus(forms[f.key], latestConsent(consents, f.key));
    items[`consent_${f.key}`] = s === 'agreed' || s === 'declined' ? 'done' : s;
  }
  const done = (keys) => keys.every((k) => items[k] === 'done');
  const outstanding = Object.values(items).filter((v) => v !== 'done').length;
  return {
    items,
    healthDone: done(HEALTH_ITEMS.map((h) => h.key)),
    consentsDone: done(CONSENT_FORMS.map((f) => `consent_${f.key}`)),
    outstanding,
    complete: outstanding === 0,
  };
}
