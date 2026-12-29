// Enrollment page: every family with an open checklist. What you see depends on
// your role, and the security rules enforce the same split:
//   admissions staff   progress and consent answers (health shows as a count)
//   admin              also the signed contract (it holds tuition and aid amounts)
//   healthStaff        health answers and health forms
import {
  collection, doc, query, where, onSnapshot, updateDoc, serverTimestamp,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state } from './staff.js';
import { logActivity } from './staff-board.js';
import { fmtDate, fmtDateTime } from './shared/dates.js';
import { HEALTH_ITEMS, CONSENT_FORMS, latestConsent, consentStatus } from './shared/enrollment.js';

const V = { ready: false, list: [], forms: {}, open: null, docs: [], consents: [], health: null, unsubs: [], detail: [] };
const isHealth = () => state.has('healthStaff');
const isComms = () => state.has('admin', 'admissionsComms');
const warn = (e) => console.warn('enrollment', e.code, e.message);
const rows = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));

/** Stops every live listener. Called when leaving the page and at sign-out. */
export function stopEnrollment() {
  [...V.unsubs, ...V.detail].forEach((u) => u());
  Object.assign(V, { ready: false, list: [], open: null, docs: [], consents: [], health: null, unsubs: [], detail: [] });
}

export function renderEnrollment(root) {
  if (root.dataset.view !== 'enrollment') {
    root.dataset.view = 'enrollment';
    root.innerHTML = '<h2>Enrollment</h2><div id="enr"></div>';
  }
  if (!V.unsubs.length) {
    V.unsubs = [
      onSnapshot(query(collection(db, 'enrollments'), where('open', '==', true)), (s) => {
        V.ready = true; V.list = rows(s).sort((a, b) => a.lastName.localeCompare(b.lastName)); draw();
      }, warn),
      onSnapshot(collection(db, 'consentForms'), (s) => { V.forms = Object.fromEntries(s.docs.map((d) => [d.id, d.data()])); draw(); }, warn),
    ];
  }
  draw();
}

function openStudent(id) {
  V.detail.forEach((u) => u());
  Object.assign(V, { open: V.open === id ? null : id, docs: [], consents: [], health: null, detail: [] });
  if (V.open) {
    const byGroup = { health: [], contract: [] };
    const watchDocs = (group) => V.detail.push(onSnapshot(
      query(collection(db, 'enrollmentDocuments'), where('applicantId', '==', id), where('group', '==', group)),
      (s) => { byGroup[group] = rows(s); V.docs = [...byGroup.contract, ...byGroup.health]; draw(); }, warn));
    if (state.has('admin')) watchDocs('contract');
    if (isComms()) V.detail.push(onSnapshot(query(collection(db, 'consents'), where('applicantId', '==', id)), (s) => { V.consents = rows(s); draw(); }, warn));
    if (isHealth()) {
      watchDocs('health');
      V.detail.push(onSnapshot(doc(db, 'healthRecords', id), (s) => { V.health = s.data() ?? null; draw(); }, warn));
      logActivity(id, 'healthRecordViewed').catch(() => {});
    }
  }
  draw();
}

const pill = (s) => ({ done: '<span class="badge ok">Done</span>', review: '<span class="badge warn">To confirm</span>', notReady: '<span class="badge">Not published</span>' }[s] ?? '<span class="badge bad">Needed</span>');
const count = (e, keys) => {
  const n = keys.filter((k) => e.items[k] === 'done').length;
  return `<span class="badge ${n === keys.length ? 'ok' : 'warn'}">${n} of ${keys.length}</span>`;
};
const HEALTH_KEYS = HEALTH_ITEMS.map((h) => h.key);
const CONSENT_KEYS = CONSENT_FORMS.map((f) => `consent_${f.key}`);

function draw() {
  const el = $('#enr');
  if (!el) return;
  if (!V.ready) { el.innerHTML = '<p class="muted">Loading…</p>'; return; }
  if (!V.list.length) {
    el.innerHTML = '<div class="panel"><h3>No Open Checklists Yet</h3><p class="muted">A family\'s checklist opens on its own when an admitted decision is released.</p></div>';
    return;
  }
  const comms = isComms();
  const asksConsents = comms && CONSENT_FORMS.length > 0;
  const cols = comms ? (asksConsents ? 5 : 4) : 2;
  el.innerHTML = `<table class="board"><thead><tr><th>Student</th>${comms ? '<th>Contract</th><th>Deposit</th>' : ''}<th>Health records</th>${asksConsents ? '<th>Consents</th>' : ''}</tr></thead><tbody>
    ${V.list.map((e) => `<tr class="applicant ${V.open === e.id ? 'expanded' : ''}" data-enr="${esc(e.id)}">
      <td><div class="name">${esc(e.firstName)} ${esc(e.lastName)}</div><div class="small muted">Grade ${esc(e.grade)}</div>${comms && e.complete ? '<span class="badge ok">Checklist complete</span>' : ''}</td>
      ${comms ? `<td>${pill(e.items.contract)}</td><td>${pill(e.items.deposit)}</td>` : ''}
      <td>${count(e, HEALTH_KEYS)}</td>${asksConsents ? `<td>${count(e, CONSENT_KEYS)}</td>` : ''}</tr>
      ${V.open === e.id ? `<tr class="expanded"><td colspan="${cols}">${detail(e)}</td></tr>` : ''}`).join('')}</tbody></table>`;
  $$('[data-enr]', el).forEach((tr) => tr.onclick = () => openStudent(tr.dataset.enr));
  wire(el);
}

function docList(group, kinds) {
  const docs = V.docs.filter((d) => d.group === group).sort((a, b) => (b.at?.seconds ?? 0) - (a.at?.seconds ?? 0));
  if (!docs.length) return '<p class="small muted">No files yet.</p>';
  return `<ul class="small">${docs.map((d) => `<li><button class="btn link" data-view-doc="${esc(d.id)}">${esc(kinds[d.kind] ?? d.kind)}: ${esc(d.fileName)}</button>
    <span class="muted">${esc(fmtDateTime(d.at))}</span>
    ${d.reviewStatus === 'needsChanges' ? `<span class="badge bad">Sent back</span><div class="muted">${esc(d.reviewNote)}</div>`
    : `${d.reviewStatus === 'accepted' ? '<span class="badge ok">Confirmed</span>' : `<button class="btn small primary" data-accept="${esc(d.id)}">${group === 'contract' ? 'Confirm signed' : 'Mark reviewed'}</button>`}
      <button class="btn link" data-return="${esc(d.id)}">Send back</button>`}</li>`).join('')}</ul>`;
}

function detail(e) {
  const a = state.applicants.get(e.id);
  const h = V.health;
  const depositDone = e.items.deposit === 'done';
  const left = isComms() ? `<div>
    <section><h3>Contract</h3>${state.has('admin') ? docList('contract', { contract: 'Signed contract' })
    : `<p class="small">${pill(e.items.contract)} <span class="muted">Only the admin can open contracts, because they show tuition and aid amounts.</span></p>`}</section>
    <section><h3>Deposit</h3><button class="btn small" data-deposit="${depositDone ? 'notStarted' : 'done'}">${depositDone ? 'Undo: not received' : 'Mark deposit received'}</button></section>
    <section><h3>Enrollment</h3>${a?.enrollment?.status === 'enrolled' ? '<span class="badge ok">Enrolled</span>'
    : `<button class="btn small primary" data-enrolled ${e.complete ? '' : 'disabled'}>Mark enrolled</button> ${e.complete ? '' : `<span class="small muted">${e.outstanding} item(s) left</span>`}`}</section></div>` : '';

  const consents = isComms() && CONSENT_FORMS.length ? `<section><h3>Consents</h3><ul class="small">${CONSENT_FORMS.map((f) => {
    const form = V.forms[f.key];
    const c = latestConsent(V.consents, f.key);
    const st = consentStatus(form, c);
    const past = V.consents.filter((x) => x.form === f.key).length - 1;
    const word = { notReady: '<span class="badge">Not published</span>', todo: '<span class="badge bad">No answer</span>', agreed: '<span class="badge ok">Agreed</span>', declined: '<span class="badge warn">Declined</span>' }[st];
    return `<li>${esc(form?.title ?? f.label)} ${form ? `<span class="muted">(${form.required ? 'required' : 'optional'})</span>` : ''} ${word}
      ${c ? `<div class="muted">${c.decision === 'agreed' ? 'Agreed' : 'Declined'}, version ${esc(c.formVersion)}${form && c.formVersion < form.version ? ` (now on ${esc(form.version)})` : ''}. Signed by ${esc(c.signerName)} (${esc(c.signerEmail)}), ${esc(fmtDateTime(c.signedAt))}${past > 0 ? ` · ${past} earlier answer${past > 1 ? 's' : ''} on file` : ''}</div>` : ''}</li>`;
  }).join('')}</ul></section>` : '';

  const health = isHealth() ? `<section><h3>Health Records</h3>
    <p class="small"><b>Allergies:</b> ${h?.allergiesNone ? 'None known' : h?.allergies ? esc(h.allergies) : '<span class="muted">Not answered</span>'}</p>
    <p class="small"><b>Emergency contacts:</b> ${(h?.contacts ?? []).filter((c) => c.name).map((c) => `${esc(c.name)}${c.relationship ? ` (${esc(c.relationship)})` : ''}, ${esc(c.phone)}`).join(' · ') || '<span class="muted">Not answered</span>'}</p>
    <p class="small"><b>Medication at school:</b> ${h?.medicationNone ? 'None' : 'See forms below, if any'}</p>
    ${docList('health', { immunizations: 'Immunizations', physical: 'Physical', medication: 'Medication form' })}
    <p class="small muted">Every time a file is opened, it's logged.</p></section>`
    : `<section><h3>Health Records</h3><p class="small">${count(e, HEALTH_KEYS)} received. <span class="muted">Only people with the Health records role can see what's in them.</span></p></section>`;
  return `<div class="detail">${left}<div>${consents}${health}</div></div>`;
}

function wire(el) {
  const on = (sel, fn) => $$(sel, el).forEach((b) => b.onclick = async (ev) => {
    ev.stopPropagation();
    b.disabled = true;
    try { await fn(b); } catch (e) { toast(`Not saved: ${e.message}`, 5000); }
    b.disabled = false;
  });
  const review = (id, reviewStatus, reviewNote = '') => updateDoc(doc(db, 'enrollmentDocuments', id),
    { reviewStatus, reviewNote, reviewedBy: state.email, reviewedAt: serverTimestamp() });

  on('[data-view-doc]', async (b) => {
    const win = window.open('', '_blank'); // before the await, so popup blockers allow it
    try {
      const { data } = await httpsCallable(functions, 'openEnrollmentDocument')({ docId: b.dataset.viewDoc });
      const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: data.contentType }));
      if (win) win.location.href = url; else location.assign(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { win?.close(); toast(`Can't open: ${e.message}`, 5000); }
  });
  on('[data-accept]', async (b) => { await review(b.dataset.accept, 'accepted'); toast('Confirmed'); });
  on('[data-return]', async (b) => {
    const note = prompt('What should the family fix? They see this in their portal. The email they get only says that an item needs a new copy.');
    if (!note?.trim()) return;
    await review(b.dataset.return, 'needsChanges', note.trim());
    toast('Sent back to the family');
  });
  on('[data-deposit]', async (b) => {
    const status = b.dataset.deposit;
    await updateDoc(doc(db, 'applicants', V.open), {
      'phases.enrollment.steps.deposit': { status, at: serverTimestamp(), by: state.email }, updatedAt: serverTimestamp(),
    });
    await logActivity(V.open, 'stepChanged', { phase: 'enrollment', step: 'deposit', status });
  });
  on('[data-enrolled]', async () => {
    const e = V.list.find((x) => x.id === V.open);
    if (!confirm(`Mark ${e.firstName} ${e.lastName} as enrolled? The family's portal will say enrollment is complete.`)) return;
    await updateDoc(doc(db, 'applicants', V.open), { 'enrollment.status': 'enrolled', updatedAt: serverTimestamp() });
    await logActivity(V.open, 'enrolled');
    toast('Enrolled');
  });
  $$('.detail', el).forEach((d) => d.addEventListener('click', (e) => e.stopPropagation()));
}
