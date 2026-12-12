// Email center (Phase 1 slice): outbox, drafts awaiting approval, and the sent log
// with a preview of exactly what the family received. Aid email never appears
// here for Josh: the query asks only for admissions/internal streams, and the
// rules refuse anything else.
import { collection, query, where, orderBy, limit, getDocs, doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state } from './staff.js';
import { fmtDateTime } from './shared/dates.js';
import { EMAIL_STATUS } from './labels.js';

const statusBadge = (s) => { const [label, cls] = EMAIL_STATUS[s] ?? [s, '']; return `<span class="badge ${cls}">${esc(label)}</span>`; };

export async function renderEmail(root) {
  root.dataset.view = 'email';
  const streams = ['admissions', 'internal'];
  const [queue, log] = await Promise.all([
    getDocs(query(collection(db, 'emailQueue'), where('stream', 'in', streams), orderBy('createdAt', 'desc'), limit(100))),
    getDocs(query(collection(db, 'emailLog'), where('stream', 'in', streams), orderBy('at', 'desc'), limit(100))),
  ]);
  if (root.dataset.view !== 'email') return;
  const q = queue.docs.map((d) => ({ id: d.id, ...d.data() }));
  const drafts = q.filter((m) => m.status === 'pendingApproval');
  const waiting = q.filter((m) => ['queued', 'approved', 'failed'].includes(m.status));
  const sent = log.docs.map((d) => ({ id: d.id, ...d.data() }));

  root.innerHTML = `<div style="max-width:1000px;margin:0 auto">
    <h2>Email</h2>
    ${state.settings.emailSendingEnabled ? '' : '<p class="panel small"><b>Sending is off.</b> Emails are prepared and logged as "Simulated" but not delivered. An admin turns sending on in Admin once the email provider and domain are set up.</p>'}
    <h3 style="margin-top:16px">Drafts Awaiting Approval (${drafts.length})</h3>
    ${drafts.length ? `${[...new Set(drafts.map((d) => d.template))].map((t) => `<button class="btn small primary" data-approve-all="${esc(t)}" style="margin:0 6px 8px 0">Approve all ${drafts.filter((d) => d.template === t).length} ${esc(t.replace(/([A-Z])/g, ' $1').toLowerCase())} drafts</button>`).join('')}${table(drafts, true)}` : '<p class="muted small">None.</p>'}
    <h3 style="margin-top:16px">Waiting to Send (${waiting.length})</h3>
    <p class="small muted">Family email waits out quiet hours (8 pm to 7 am).</p>
    ${waiting.length ? table(waiting, false) : '<p class="muted small">None.</p>'}
    <h3 style="margin-top:16px">Sent Log</h3>
    ${sent.length ? `<table class="board"><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th><th></th></tr></thead><tbody>
      ${sent.map((m) => `<tr><td class="small">${esc(fmtDateTime(m.at))}</td><td class="small">${esc((m.to ?? []).join(', '))}</td>
        <td>${esc(m.subject)}</td><td>${statusBadge(m.status)}</td>
        <td><button class="btn small" data-preview="${m.id}">Preview</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Nothing sent yet.</p>'}
    <div id="preview"></div>
  </div>`;

  $$('[data-approve]', root).forEach((b) => b.onclick = async () => {
    await updateDoc(doc(db, 'emailQueue', b.dataset.approve), { status: 'approved', approvedBy: state.email, approvedAt: serverTimestamp() });
    toast('Approved'); renderEmail(root);
  });
  $$('[data-approve-all]', root).forEach((b) => b.onclick = async () => {
    const list = drafts.filter((d) => d.template === b.dataset.approveAll);
    if (!confirm(`Approve and send all ${list.length} ${b.dataset.approveAll.replace(/([A-Z])/g, ' $1').toLowerCase()} drafts? They go out right away (or at 7 am if it's after 8 pm).`)) return;
    for (const d of list) await updateDoc(doc(db, 'emailQueue', d.id), { status: 'approved', approvedBy: state.email, approvedAt: serverTimestamp() });
    toast(`Approved ${list.length}`); setTimeout(() => renderEmail(root), 2500);
  });
  $$('[data-retry]', root).forEach((b) => b.onclick = async () => {
    await updateDoc(doc(db, 'emailQueue', b.dataset.retry), { status: 'queued', error: null, retriedBy: state.email });
    toast('Retrying'); setTimeout(() => renderEmail(root), 2500);
  });
  $$('[data-cancel]', root).forEach((b) => b.onclick = async () => {
    if (!confirm('Cancel this email?')) return;
    await updateDoc(doc(db, 'emailQueue', b.dataset.cancel), { status: 'cancelled', cancelledBy: state.email });
    renderEmail(root);
  });
  $$('[data-preview]', root).forEach((b) => b.onclick = () => {
    const m = sent.find((x) => x.id === b.dataset.preview);
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.style.cssText = 'width:100%;height:640px;border:1px solid var(--line);border-radius:10px;margin-top:12px;background:#fff';
    frame.srcdoc = m.html ?? '';
    $('#preview').replaceChildren(frame);
    frame.scrollIntoView({ behavior: 'smooth' });
  });
}

function table(rows, approvable) {
  return `<table class="board"><thead><tr><th>Created</th><th>Template</th><th>To</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map((m) => `<tr><td class="small">${esc(fmtDateTime(m.createdAt))}</td><td>${esc(m.template)}</td>
      <td class="small">${esc((m.to ?? []).join(', '))}</td><td>${statusBadge(m.status)}${m.error ? `<div class="small muted">${esc(m.error)}</div>` : ''}</td>
      <td>${approvable ? `<button class="btn small primary" data-approve="${m.id}">Approve</button>` : ''}${m.status === 'failed' ? `<button class="btn small primary" data-retry="${m.id}">Retry</button>` : ''}
        <button class="btn small" data-cancel="${m.id}">Cancel</button></td></tr>`).join('')}</tbody></table>`;
}
