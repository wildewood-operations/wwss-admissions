// Cloud Functions for WWSS admissions (Phase 1 + the aid document viewer).
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentWritten, onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';

import { deriveApplicantFields, computeMissingItems } from './shared/completeness.js';
import { buildPortal } from './shared/portal.js';
import { needsAttention } from './shared/attention.js';
import { enrollmentChecklist, enrollmentIsOpen, latestConsent, consentStatus, RELEASE } from './shared/enrollment.js';
import { interviewUpdates } from './shared/interview.js';
import { recordsFrom, shouldRequestTranscript, transcriptYears } from './shared/records.js';
import { fmtDate, isoDay, addDays, inQuietHours } from './shared/dates.js';
import { BRAND, TEMPLATES, fill, bodyToHtml, bodyToText, wrapHtml } from './email/templates.js';
import { deliver } from './email/provider.js';

initializeApp();
const db = getFirestore();
setGlobalOptions({ region: 'us-east1', maxInstances: 5 });

const EMAIL_API_KEY = defineSecret('EMAIL_API_KEY');
const IS_EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';

// ---------------------------------------------------------------- helpers

async function getSettings() {
  const snap = await db.doc('settings/cycle').get();
  return {
    appDeadline: '2027-02-01',
    round2Deadline: '2027-02-15',
    aidApplicationDeadline: '2027-02-01',
    aidDeadline: '2027-02-15',
    lockTargetDate: '2027-03-01',
    vetoWindowHours: 24,
    recsEnabled: false,
    emailSendingEnabled: false,
    portalUrl: 'http://localhost:5173/portal.html',
    inquiryReminderDates: ['2027-01-18', '2027-01-25', '2027-01-30'],
    applicationUrl: '',
    trackerUrl: 'http://localhost:5173/',
    admissionsInbox: BRAND.admissionsEmail,
    ...(snap.exists ? snap.data() : {}),
  };
}

// The white logo, served from the same site as the portal (GitHub Pages in production).
function logoUrl(settings) {
  try { return new URL('img/logo-horizontal-white.png', settings.portalUrl).href; } catch { return null; }
}

function logActivity(applicantId, type, detail = {}, actorEmail = 'system') {
  return db.collection('activity').add({ applicantId, type, detail, actorEmail, at: FieldValue.serverTimestamp() });
}

function guardianInfo(family) {
  const guardians = family?.guardians ?? [];
  const to = guardians.map((g) => g.email).filter(Boolean);
  const names = guardians.map((g) => g.name).filter(Boolean);
  return { to, guardianNames: names.length ? names.join(' and ') : 'Families' };
}

/**
 * Adds a message to /emailQueue. Deterministic ids make retries idempotent:
 * a trigger that fires twice cannot send the same email twice.
 */
async function enqueue(templateKey, { id, to, vars = {}, applicantId = null, familyId = null, createdBy = 'system' }) {
  const override = (await db.doc(`emailTemplates/${templateKey}`).get()).data() ?? {};
  const tpl = { ...TEMPLATES[templateKey], ...override };
  const ref = id ? db.doc(`emailQueue/${id}`) : db.collection('emailQueue').doc();
  try {
    await ref.create({
      template: templateKey, stream: TEMPLATES[templateKey].stream, mode: tpl.mode,
      status: tpl.mode === 'auto' ? 'queued' : 'pendingApproval',
      to, vars, applicantId, familyId, createdBy, createdAt: FieldValue.serverTimestamp(),
    });
    return true;
  } catch (e) {
    if (e.code !== 6 /* ALREADY_EXISTS */) throw e;
    return false;
  }
}

/** The family's current, valid signature on the records release, or null. */
async function signedRelease(applicantId) {
  const [form, consents] = await Promise.all([
    db.doc(`consentForms/${RELEASE}`).get(), db.collection('consents').where('applicantId', '==', applicantId).get(),
  ]);
  const c = latestConsent(consents.docs.map((d) => d.data()), RELEASE);
  return consentStatus(form.data(), c) === 'agreed' ? c : null;
}

/** Emails the school. Only called when shouldRequestTranscript() says so, i.e. after the release is signed. */
async function requestTranscript(id, a, consent, settings) {
  // What the school reads must be the wording this parent actually signed.
  const signed = (await db.doc(`consentForms/${RELEASE}/versions/${consent.formVersion}`).get()).data();
  if (!signed) throw new Error(`Records release version ${consent.formVersion} is missing`);
  const plain = (s) => String(s ?? '').replace(/[[\]()*]/g, ''); // typed by families: no links or formatting
  const sent = await enqueue('transcriptRequest', {
    id: `${id}_transcriptRequest_${a.schoolEmail.replace(/[^a-z0-9]/gi, '_')}`,
    to: [a.schoolEmail], applicantId: id, familyId: a.familyId,
    vars: {
      studentName: plain(`${a.firstName} ${a.lastName}`), school: plain(a.currentSchool), years: transcriptYears(a.gradeApplyingFor),
      due: fmtDate(a.round2?.dueDate ?? settings.round2Deadline), signer: plain(consent.signerName),
      signedOn: `${fmtDate(consent.signedAt)}, ${isoDay(consent.signedAt.toDate()).slice(0, 4)}`, releaseText: signed.body,
    },
  });
  if (sent) await logActivity(id, 'transcriptRequested', { to: a.schoolEmail });
}

const studentSchool = (a) => a.currentSchool || "your student's school";

// ---------------------------------------------------------------- applicants

export const onApplicantWritten = onDocumentWritten('applicants/{id}', async (event) => {
  const id = event.params.id;
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after = event.data.after.exists ? event.data.after.data() : null;
  if (!after) {
    await Promise.all([db.doc(`portal/${id}`).delete(), db.doc(`enrollments/${id}`).delete()]);
    return;
  }

  const settings = await getSettings();
  const updates = {};
  const isNew = !before;

  if (isNew) {
    // Round 2 is requested the moment an application is logged (spec v0.4),
    // and late applicants still get at least two weeks.
    const twoWeeks = addDays(new Date(), 14);
    const dueDate = settings.round2Deadline > twoWeeks ? settings.round2Deadline : twoWeeks;
    updates.round2 = { ...(after.round2 ?? {}), dueDate, recsRequired: !!settings.recsEnabled };
    updates['phases.application.steps.inviteSent'] = { status: 'done', at: Timestamp.now(), by: 'system' };
  }

  // Never trust the stored flag: read the signature itself every time.
  const consent = await signedRelease(id);
  const received = after.receivedAt?.toDate?.();
  const current = {
    ...after, releaseSigned: !!consent, late: !!received && isoDay(received) > settings.appDeadline,
    round2: { ...(after.round2 ?? {}), ...(updates.round2 ?? {}) },
  };
  const setRound2 = (key, status) => {
    if ((after.phases?.round2?.steps?.[key]?.status ?? 'notStarted') === status) return;
    updates[`phases.round2.steps.${key}`] = { status, at: Timestamp.now(), by: 'system' };
    current.phases = { ...current.phases, round2: { steps: { ...(current.phases?.round2?.steps ?? {}), [key]: { status } } } };
  };
  setRound2('release', consent ? 'done' : 'notStarted');
  if (recordsFrom(after) === 'family') setRound2('requested', 'na');
  // A corrected school address, or a switch back to school records, needs a fresh request.
  else if (before && (before.schoolEmail !== after.schoolEmail || recordsFrom(before) === 'family')) setRound2('requested', 'notStarted');
  if (shouldRequestTranscript(current)) {
    await requestTranscript(id, current, consent, settings);
    setRound2('requested', 'done');
  }

  const derived = { ...deriveApplicantFields(current, settings), releaseSigned: current.releaseSigned, late: current.late };
  for (const [k, v] of Object.entries(derived)) {
    if (JSON.stringify(after[k]) !== JSON.stringify(v)) updates[k] = v;
  }
  const fcStep = derived.fileComplete ? 'done' : 'notStarted';
  if ((after.phases?.review?.steps?.fileComplete?.status ?? 'notStarted') !== fcStep) {
    updates['phases.review.steps.fileComplete'] = { status: fcStep, at: Timestamp.now(), by: 'system' };
  }

  // Only write when something changed, otherwise this trigger would loop.
  if (Object.keys(updates).length) {
    updates.updatedAt = FieldValue.serverTimestamp();
    await event.data.after.ref.update(updates);
  }

  const merged = { ...current, ...derived };
  await db.doc(`portal/${id}`).set(buildPortal(id, merged, settings));
  await syncEnrollment(id);

  if (!isNew) return;

  // ---- emails for a newly logged application
  const family = (await db.doc(`families/${after.familyId}`).get()).data();
  const { to, guardianNames } = guardianInfo(family);
  if (!to.length) return;
  const vars = {
    guardianNames, studentFirst: after.preferredName || after.firstName, grade: after.gradeApplyingFor,
    portalUrl: settings.portalUrl, round2Due: fmtDate(updates.round2.dueDate),
    lateNote: derived.late ? 'We are still accepting applications while seats are open. Because this one came in after our deadline, financial aid may be limited.' : '',
  };
  const common = { to, applicantId: id, familyId: after.familyId };

  await enqueue('applicationReceived', { ...common, id: `${id}_applicationReceived`, vars });

  const r2 = computeMissingItems(current, settings).filter((m) => m.key.startsWith('round2.'));
  await enqueue('round2Request', {
    ...common, id: `${id}_round2Request`,
    vars: { ...vars, round2Items: r2.map((m) => `- ${m.label}`).join('\n') || '- Nothing right now',
      transcriptNote: recordsFrom(current) === 'family'
        ? 'You can upload your homeschool plan and progress reports in the portal.'
        : `Once the release is signed, we'll ask ${studentSchool(current)} for the transcript (${transcriptYears(after.gradeApplyingFor)}). You don't need to send it.` },
  });

  const sections = computeMissingItems(current, settings).filter((m) => m.key.startsWith('application.'));
  if (sections.length) {
    await enqueue('missingSections', {
      ...common, id: `${id}_missingSections`,
      vars: { ...vars, missingList: sections.map((m) => `- ${m.label}`).join('\n') },
    });
  }
  await logActivity(id, 'round2Requested', { dueDate: updates.round2.dueDate });
  await linkInquiries(id, after, family);
});

// ---------------------------------------------------------------- enrollment

/**
 * Rebuilds /enrollments/{id} (done / to do only) from the applicant record,
 * health answers, uploads and consents. Runs in a transaction so two triggers
 * firing together can't leave a stale summary. Does nothing until the family's
 * admitted decision has been released.
 */
async function syncEnrollment(id) {
  await db.runTransaction(async (tx) => {
    const appRef = db.doc(`applicants/${id}`);
    const ref = db.doc(`enrollments/${id}`);
    const [appSnap, current] = await Promise.all([tx.get(appRef), tx.get(ref)]);
    const a = appSnap.data();
    if (!a) return;
    if (!enrollmentIsOpen(a)) {
      if (current.exists && current.data().open) tx.update(ref, { open: false });
      return;
    }
    const mine = (name) => tx.get(db.collection(name).where('applicantId', '==', id));
    const [health, docs, consents, forms] = await Promise.all([
      tx.get(db.doc(`healthRecords/${id}`)), mine('enrollmentDocuments'), mine('consents'), tx.get(db.collection('consentForms')),
    ]);
    const list = enrollmentChecklist({
      applicant: a, health: health.data() ?? null,
      docs: docs.docs.map((d) => d.data()), consents: consents.docs.map((d) => d.data()),
      forms: Object.fromEntries(forms.docs.map((d) => [d.id, d.data()])),
    });
    tx.set(ref, {
      applicantId: id, familyId: a.familyId, open: true,
      openedAt: current.data()?.openedAt ?? FieldValue.serverTimestamp(),
      firstName: a.preferredName || a.firstName || '', lastName: a.lastName || '', grade: a.gradeApplyingFor ?? null,
      items: list.items, outstanding: list.outstanding, complete: list.complete,
    });
    const updates = {};
    const status = list.healthDone ? 'done' : 'notStarted';
    if ((a.phases?.enrollment?.steps?.health?.status ?? 'notStarted') !== status) {
      updates['phases.enrollment.steps.health'] = { status, at: Timestamp.now(), by: 'system' };
    }
    if (Object.keys(updates).length) tx.update(appRef, updates);
  });
}

export const onHealthRecordWritten = onDocumentWritten('healthRecords/{id}', (event) => syncEnrollment(event.params.id));

export const onConsentSigned = onDocumentCreated('consents/{id}', async (event) => {
  const c = event.data.data();
  await syncEnrollment(c.applicantId);
  // Saving the applicant makes onApplicantWritten check the signature and ask the school.
  if (c.form === RELEASE) await db.doc(`applicants/${c.applicantId}`).update({ updatedAt: FieldValue.serverTimestamp() });
  await logActivity(c.applicantId, 'consentSigned', { form: c.form, decision: c.decision, version: c.formVersion }, c.signerEmail);
});

// Publishing a form (or making it optional) can change every open checklist.
export const onConsentFormPublished = onDocumentWritten('consentForms/{key}', async (event) => {
  if (event.params.key === RELEASE) {
    const live = await db.collection('applicants').where('archived', '==', false).get();
    for (const d of live.docs) await d.ref.update({ updatedAt: FieldValue.serverTimestamp() });
  }
  const open = await db.collection('enrollments').where('open', '==', true).get();
  for (const d of open.docs) await syncEnrollment(d.id);
});

/**
 * A contract upload waits for the admin ("in progress"); confirming it marks
 * "Contract signed" done. Health uploads count right away. Sending either one
 * back puts it on the family's list again and drafts a no-details email.
 */
export const onEnrollmentDocumentWritten = onDocumentWritten('enrollmentDocuments/{docId}', async (event) => {
  const d = event.data.after.data();
  if (!d) return;
  const before = event.data.before.exists ? event.data.before.data() : null;
  const isNew = !before;
  if (!isNew && before.reviewStatus === d.reviewStatus) return;
  const appRef = db.doc(`applicants/${d.applicantId}`);
  const a = (await appRef.get()).data();
  if (!a) return;

  if (d.group === 'contract') {
    const signed = a.phases?.enrollment?.steps?.signed?.status;
    const next = d.reviewStatus === 'accepted' ? 'done' : d.reviewStatus === 'needsChanges' ? 'notStarted' : 'inProgress';
    if (!(isNew && signed === 'done') && signed !== next) {
      await appRef.update({
        'phases.enrollment.steps.signed': { status: next, at: Timestamp.now(), by: d.reviewedBy ?? d.uploadedBy },
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
  await syncEnrollment(d.applicantId);

  // The activity log is visible to all of admissions, so health entries stay generic.
  const what = d.group === 'health' ? 'healthForm' : 'contract';
  if (isNew) await logActivity(d.applicantId, 'enrollmentUploaded', { what }, d.uploadedBy);
  else await logActivity(d.applicantId, d.reviewStatus === 'accepted' ? 'enrollmentAccepted' : 'enrollmentReturned', { what }, d.reviewedBy);

  if (d.reviewStatus === 'needsChanges') {
    const settings = await getSettings();
    const { to, guardianNames } = guardianInfo((await db.doc(`families/${d.familyId}`).get()).data());
    if (to.length) {
      await enqueue('enrollmentItemReturned', {
        id: `returned_${event.params.docId}`, to, applicantId: d.applicantId, familyId: d.familyId,
        vars: { guardianNames, studentFirst: a.preferredName || a.firstName, portalUrl: settings.portalUrl },
      });
    }
  }
});

// ---------------------------------------------------------------- uploads

const UPLOAD_STEP = { transcript: ['round2', 'transcripts'], iep: ['interview', 'iep'], recommendation: ['round2', 'recs'] };

export const onDocumentUploaded = onDocumentCreated('documents/{docId}', async (event) => {
  const d = event.data.data();
  const step = UPLOAD_STEP[d.category];
  const appRef = db.doc(`applicants/${d.applicantId}`);
  const applicant = (await appRef.get()).data();
  if (!applicant) return;

  if (step) {
    const [phase, key] = step;
    if (applicant.phases?.[phase]?.steps?.[key]?.status !== 'done') {
      // Transcripts wait for the admin's OK; other uploads count right away.
      const status = d.category === 'transcript' && d.reviewStatus !== 'accepted' ? 'inProgress' : 'done';
      await appRef.update({
        [`phases.${phase}.steps.${key}`]: { status, at: Timestamp.now(), by: d.uploadedBy },
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
  await logActivity(d.applicantId, 'documentUploaded', { category: d.category, docId: event.params.docId }, d.uploadedBy);

  const family = (await db.doc(`families/${d.familyId}`).get()).data();
  if (family?.guardianEmails?.includes(d.uploadedBy)) {
    const settings = await getSettings();
    await enqueue('uploadReceived', {
      id: `upload_${event.params.docId}`, to: [settings.admissionsInbox], applicantId: d.applicantId,
      vars: {
        uploader: d.uploadedBy, category: d.category, trackerUrl: settings.trackerUrl,
        studentName: `${applicant.firstName} ${applicant.lastName}`,
      },
    });
  }
});

/**
 * Transcript sign-off. When the admin OKs a transcript, the step is done (it
 * now counts toward File complete). When one is sent back, the step falls back
 * to whatever the applicant's other transcripts support.
 */
export const onDocumentReviewed = onDocumentUpdated('documents/{docId}', async (event) => {
  const before = event.data.before.data();
  const d = event.data.after.data();
  if (d.category !== 'transcript' || before.reviewStatus === d.reviewStatus) return;
  const appRef = db.doc(`applicants/${d.applicantId}`);
  const step = (status) => ({ 'phases.round2.steps.transcripts': { status, at: Timestamp.now(), by: d.reviewedBy || 'system' }, updatedAt: FieldValue.serverTimestamp() });

  if (d.reviewStatus === 'accepted') {
    await appRef.update(step('done'));
    await logActivity(d.applicantId, 'transcriptApproved', { docId: event.params.docId }, d.reviewedBy);
    return;
  }
  if (d.reviewStatus === 'needsChanges') {
    const others = (await db.collection('documents').where('applicantId', '==', d.applicantId).where('category', '==', 'transcript').get())
      .docs.filter((x) => x.id !== event.params.docId).map((x) => x.data().reviewStatus);
    if (others.includes('accepted')) return;
    await appRef.update(step(others.includes('received') ? 'inProgress' : 'notStarted'));
  }
});

// ---------------------------------------------------------------- email sending

async function sendQueued(ref) {
  const settings = await getSettings();
  // Claim the message in a transaction so two runs never send it twice.
  const msg = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const m = snap.data();
    if (!m || !['queued', 'approved'].includes(m.status)) return null;
    if (m.stream !== 'internal' && inQuietHours()) return null;
    tx.update(ref, { status: 'sending' });
    return m;
  });
  if (!msg) return;

  // "Email family" messages name the family; resolve guardians at send time.
  if (!msg.to?.length && msg.familyId) {
    const fam = (await db.doc(`families/${msg.familyId}`).get()).data();
    msg.to = fam?.guardianEmails ?? [];
    await ref.update({ to: msg.to });
  }
  if (!msg.to?.length) { await ref.update({ status: 'failed', error: 'No recipients' }); return; }

  try {
    const override = (await db.doc(`emailTemplates/${msg.template}`).get()).data() ?? {};
    const tpl = { ...TEMPLATES[msg.template], ...override };
    const isAid = msg.stream === 'aid';
    const replyTo = isAid ? BRAND.aidEmail : BRAND.admissionsEmail;
    const subject = fill(tpl.subject, msg.vars);
    const body = fill(tpl.body, msg.vars);
    const message = {
      to: msg.to,
      from: isAid ? `Wildewood Financial Aid <${BRAND.aidEmail}>` : `Wildewood Admissions <${BRAND.admissionsEmail}>`,
      replyTo, subject, text: bodyToText(body), html: wrapHtml(bodyToHtml(body), { replyTo, logoUrl: logoUrl(settings) }),
    };
    const result = await deliver(message, {
      enabled: settings.emailSendingEnabled === true && !IS_EMULATOR,
      provider: settings.emailProvider,
      apiKey: settings.emailProvider ? EMAIL_API_KEY.value() : null,
    });
    await db.collection('emailLog').add({
      queueId: ref.id, template: msg.template, stream: msg.stream, to: msg.to, subject,
      html: message.html, status: result.status, providerId: result.providerId,
      applicantId: msg.applicantId ?? null, at: FieldValue.serverTimestamp(),
    });
    await ref.update({ status: result.status, sentAt: FieldValue.serverTimestamp() });
  } catch (err) {
    console.error('email send failed', ref.id, err);
    await ref.update({ status: 'failed', error: String(err.message || err) });
  }
}

export const onEmailQueued = onDocumentWritten(
  { document: 'emailQueue/{id}', secrets: [EMAIL_API_KEY] },
  async (event) => {
    const after = event.data.after.exists ? event.data.after.data() : null;
    if (after && ['queued', 'approved'].includes(after.status)) await sendQueued(event.data.after.ref);
  },
);

// ---------------------------------------------------------------- interview notes

// Keeps the checklist in step with the notes. Interviewers can't edit the student's record themselves.
export const onInterviewNoteWritten = onDocumentWritten('interviewNotes/{id}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (before?.status === after?.status) return; // autosaves of a draft
  if (!before && after?.status === 'draft') return;
  const { applicantId, interviewerEmail } = after ?? before;
  const ref = db.doc(`applicants/${applicantId}`);
  await db.runTransaction(async (tx) => {
    const [a, notes] = await Promise.all([tx.get(ref), tx.get(db.collection('interviewNotes').where('applicantId', '==', applicantId))]);
    if (!a.exists) return;
    const { notesFrom, steps = {} } = interviewUpdates(a.data(), notes.docs.map((d) => d.data()));
    const updates = notesFrom ? { 'interview.notesFrom': notesFrom } : {};
    for (const [key, status] of Object.entries(steps)) updates[`phases.interview.steps.${key}`] = { status, at: Timestamp.now(), by: 'system' };
    if (Object.keys(updates).length) tx.update(ref, { ...updates, updatedAt: FieldValue.serverTimestamp() });
  });
  if (after?.status === 'submitted') await logActivity(applicantId, 'interviewNotesSubmitted', {}, interviewerEmail);
});

// Picks up anything held back by quiet hours.
export const sendHeldEmail = onSchedule(
  { schedule: 'every 15 minutes', timeZone: 'America/New_York', secrets: [EMAIL_API_KEY] },
  async () => {
    const snap = await db.collection('emailQueue').where('status', 'in', ['queued', 'approved']).limit(100).get();
    for (const doc of snap.docs) await sendQueued(doc.ref);
  },
);

// ---------------------------------------------------------------- daily digest

export const dailyDigest = onSchedule(
  { schedule: '30 7 * * 1-5', timeZone: 'America/New_York' },
  async () => {
    const settings = await getSettings();
    const applicants = (await db.collection('applicants').where('archived', '==', false).get())
      .docs.map((d) => ({ id: d.id, ...d.data() }));
    const uploads = (await db.collection('documents').where('reviewStatus', '==', 'received').get())
      .docs.map((d) => d.data());
    const commsItems = needsAttention(applicants, uploads, settings);
    const adminItems = needsAttention(applicants, uploads, settings, new Date(), { transcriptChecker: true });

    // Emails that failed to send. Aid failures go only to the admin (spec 5.1).
    const failed = (await db.collection('emailQueue').where('status', '==', 'failed').get()).docs.map((d) => d.data());
    const failedLine = (list) => (list.length
      ? [{ label: `${list.length} email(s) failed to send. Open Email in the tracker to see why and retry.` }] : []);

    const staff = await db.collection('staff').where('active', '==', true).get();
    for (const s of staff.docs) {
      const st = s.data();
      if (!st.roles?.some((r) => ['admin', 'admissionsComms'].includes(r))) continue;
      const mine = st.roles.includes('admin') ? failed : failed.filter((m) => m.stream !== 'aid');
      const items = [...failedLine(mine), ...(st.roles.includes('admin') ? adminItems : commsItems)];
      if (!items.length) continue;
      await enqueue('dailyDigest', {
        id: `digest_${isoDay()}_${s.id}`, to: [s.id],
        vars: {
          staffFirst: (st.name || '').split(' ')[0] || 'there', count: items.length,
          digestList: items.slice(0, 40).map((i) => `- ${i.label}`).join('\n'), trackerUrl: settings.trackerUrl,
        },
      });
    }
  },
);

// ---------------------------------------------------------------- aid document viewer

/** The signed-in staff member behind a callable request, or an error. */
async function activeStaff(req) {
  const token = req.auth?.token;
  if (!token?.email || !token.email_verified) throw new HttpsError('unauthenticated', 'Sign in first.');
  const email = token.email.toLowerCase();
  const staff = (await db.doc(`staff/${email}`).get()).data();
  const active = staff?.active && (!staff.accessEndsAt || staff.accessEndsAt.toMillis() > Date.now());
  if (!active) throw new HttpsError('permission-denied', 'No access.');
  return { email, staff, token };
}

async function fileForViewing(meta) {
  const [bytes] = await getStorage().bucket().file(meta.storagePath).download();
  return { contentType: meta.contentType || 'application/pdf', fileName: meta.fileName || 'document', base64: bytes.toString('base64') };
}

/**
 * The only way staff can open a signed contract (admin) or a health form
 * (healthStaff). Logs every view, like openAidDocument.
 */
export const openEnrollmentDocument = onCall({ maxInstances: 2 }, async (req) => {
  const { email, staff } = await activeStaff(req);
  const docId = String(req.data?.docId || '');
  if (!/^[\w-]+$/.test(docId)) throw new HttpsError('invalid-argument', 'Which document?');
  const meta = (await db.doc(`enrollmentDocuments/${docId}`).get()).data();
  if (!meta) throw new HttpsError('not-found', 'Document not found.');
  const role = { health: 'healthStaff', contract: 'admin' }[meta.group];
  if (!role || !staff.roles.includes(role)) throw new HttpsError('permission-denied', 'This document is not open to you.');
  if (!meta.storagePath.startsWith(`enrollment/${meta.familyId}/${meta.applicantId}/${meta.group}/`)) {
    throw new HttpsError('failed-precondition', 'This document has a bad file path.');
  }
  await db.collection('accessLog').add({
    by: email, enrollmentDocId: docId, group: meta.group, applicantId: meta.applicantId, action: 'view', at: FieldValue.serverTimestamp(),
  });
  return fileForViewing(meta);
});

// Must match aidEligibleDecision() in firestore.rules.
const AID_ELIGIBLE = ['admitted', 'admittedWithAid'];

/**
 * The only way staff can see an aid document's bytes. Checks the need-blind
 * gate, requires a second factor, logs the view, and returns the bytes for
 * in-browser display (no shareable URL is ever created).
 */
export const openAidDocument = onCall({ maxInstances: 2 }, async (req) => {
  const { email, staff, token } = await activeStaff(req);
  if (!token.firebase?.sign_in_second_factor) throw new HttpsError('permission-denied', '2-step verification is required for aid documents.');

  const aidDocId = String(req.data?.aidDocId || '');
  const meta = (await db.doc(`aidDocuments/${aidDocId}`).get()).data();
  if (!meta) throw new HttpsError('not-found', 'Document not found.');

  let allowed = staff.roles.includes('admin');
  if (!allowed && staff.roles.includes('aidCommittee')) {
    const settings = await getSettings();
    const decision = (await db.doc(`admissionDecisions/${meta.applicantId}`).get()).data();
    allowed = settings.admissionLocked === true && AID_ELIGIBLE.includes(decision?.final);
  }
  if (!allowed) throw new HttpsError('permission-denied', 'This aid file is not open to you.');

  const entry = { by: email, aidDocId, applicantId: meta.applicantId, action: 'view', at: FieldValue.serverTimestamp() };
  await db.collection('accessLog').add(entry);
  await db.collection('aidActivity').add({ ...entry, type: 'aidDocumentViewed' });
  return fileForViewing(meta);
});

// ---------------------------------------------------------------- inquiries

/**
 * When an application is logged, any open inquiry with one of the family's
 * guardian emails is marked "applied" and linked, and the applicant's Inquiry
 * phase is filled in (including open house attendance).
 */
async function linkInquiries(applicantId, applicant, family) {
  const emails = (family?.guardianEmails ?? []).slice(0, 30);
  if (!emails.length) return;
  const snap = await db.collection('inquiries').where('email', 'in', emails).get();
  if (snap.empty) return;
  let attended = false;
  for (const d of snap.docs) {
    const q = d.data();
    attended ||= q.attendedOpenHouse === true;
    if (q.status === 'open' || !q.applicantId) {
      await d.ref.update({ status: 'applied', applicantId, appliedAt: FieldValue.serverTimestamp() });
    }
  }
  const step = (status) => ({ status, at: Timestamp.now(), by: 'system' });
  await db.doc(`applicants/${applicantId}`).update({
    'phases.inquiry.steps.received': step('done'),
    'phases.inquiry.steps.infoSent': step('done'),
    ...(attended ? { 'phases.inquiry.steps.openHouse': step('done') } : {}),
    inquiryIds: snap.docs.map((d) => d.id),
  });
  await logActivity(applicantId, 'inquiryLinked', { count: snap.size });
}

/**
 * Prepares "applications are due" reminder DRAFTS for every open inquiry with an
 * email. Josh reviews and approves them in Email. One draft per family per date;
 * running it twice on the same day creates nothing new.
 */
async function prepareInquiryReminders(dateKey) {
  const settings = await getSettings();
  const snap = await db.collection('inquiries').where('status', '==', 'open').get();
  let created = 0;
  for (const d of snap.docs) {
    const q = d.data();
    if (!q.email || q.noReminders) continue;
    const before = (await db.doc(`emailQueue/remind_${dateKey}_${d.id}`).get()).exists;
    await enqueue('deadlineReminder', {
      id: `remind_${dateKey}_${d.id}`, to: [q.email],
      vars: {
        guardianName: q.guardianName || 'Families',
        studentFirst: q.studentFirst || 'your student',
        appDeadline: fmtDate(settings.appDeadline),
        applicationLink: settings.applicationUrl ? `[Download the application](${settings.applicationUrl})` : '',
      },
    });
    if (!before) created += 1;
  }
  return { created, open: snap.size };
}

// Runs every morning; acts only on the reminder dates set in Admin.
export const inquiryReminders = onSchedule(
  { schedule: '0 9 * * *', timeZone: 'America/New_York' },
  async () => {
    const settings = await getSettings();
    const today = isoDay();
    if ((settings.inquiryReminderDates ?? []).includes(today)) await prepareInquiryReminders(today);
  },
);

// "Prepare reminder drafts now" button on the Inquiries page.
export const prepareRemindersNow = onCall(async (req) => {
  const token = req.auth?.token;
  if (!token?.email || !token.email_verified) throw new HttpsError('unauthenticated', 'Sign in first.');
  const staff = (await db.doc(`staff/${token.email.toLowerCase()}`).get()).data();
  if (!staff?.active || !staff.roles?.some((r) => ['admin', 'admissionsComms'].includes(r))) {
    throw new HttpsError('permission-denied', 'Admissions staff only.');
  }
  return prepareInquiryReminders(isoDay());
});
