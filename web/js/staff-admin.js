// Admin (Shay): staff and roles, cycle dates and switches.
import { doc, setDoc, updateDoc, Timestamp, serverTimestamp } from 'firebase/firestore';
import { db } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state, rerender } from './staff.js';
import { renderInterviewGuide } from './staff-interview-guide.js';
import { renderLock, renderConsentForms } from './staff-admin-enrollment.js';

const ROLES = {
  admin: 'System admin',
  admissionsComms: 'Admissions communications',
  interviewer: 'Interviewer',
  reviewCommittee: 'Review committee',
  headOfSchool: 'Head of School (veto)',
  aidCommittee: 'Financial aid committee',
  learningSupport: 'Learning support (IEP / 504)',
  healthStaff: 'Health records',
};

export function renderAdmin(root) {
  root.dataset.view = 'admin';
  const s = state.settings;
  const staff = [...state.staff].sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id));
  root.innerHTML = `<div style="max-width:1000px;margin:0 auto">
    <h2>Admin</h2>
    <div class="panel" style="margin-bottom:16px">
      <h3>Cycle Settings (${esc(s.cycle ?? '2027-28')})</h3>
      <form id="cycle"><div class="row">
        <label class="field"><span>Applications due</span><input type="date" name="appDeadline" value="${esc(s.appDeadline ?? '2027-02-01')}"></label>
        <label class="field"><span>Round 2 due</span><input type="date" name="round2Deadline" value="${esc(s.round2Deadline ?? '2027-02-15')}"></label>
        <label class="field"><span>Aid application due</span><input type="date" name="aidApplicationDeadline" value="${esc(s.aidApplicationDeadline ?? '2027-02-01')}"></label>
        <label class="field"><span>Aid tax documents due</span><input type="date" name="aidDeadline" value="${esc(s.aidDeadline ?? '2027-02-15')}"></label>
        <label class="field"><span>Lock target</span><input type="date" name="lockTargetDate" value="${esc(s.lockTargetDate ?? '2027-03-01')}"></label>
        <label class="field"><span>Enrollment deposit due</span><input type="date" name="depositDeadline" value="${esc(s.depositDeadline ?? '')}"></label>
        <label class="field"><span>Veto window (hours)</span><input type="number" min="1" max="168" name="vetoWindowHours" value="${esc(s.vetoWindowHours ?? 24)}"></label>
      </div><div class="row">
        <label class="field"><span>Deposit amount ($)</span><input type="number" min="0" name="depositAmount" value="${esc(s.depositAmount ?? 500)}"></label>
        <label class="field"><span>Deposit refundable until</span><input type="date" name="depositRefundUntil" value="${esc(s.depositRefundUntil ?? '2027-06-01')}"></label>
        <label class="check" style="flex:1 1 260px"><input type="checkbox" name="depositTermsFinal" ${s.depositTermsFinal ? 'checked' : ''}> Deposit terms are final: show them to families</label>
      </div><div class="row">
        <label class="field"><span>Family portal URL</span><input type="text" name="portalUrl" value="${esc(s.portalUrl ?? '')}"></label>
        <label class="field"><span>Staff tracker URL</span><input type="text" name="trackerUrl" value="${esc(s.trackerUrl ?? '')}"></label>
        <label class="field"><span>Inquiry reminder dates (comma separated)</span><input type="text" name="inquiryReminderDates" value="${esc((s.inquiryReminderDates ?? ['2027-01-18', '2027-01-25', '2027-01-30']).join(', '))}"></label>
        <label class="field"><span>Application download link (for reminders)</span><input type="text" name="applicationUrl" value="${esc(s.applicationUrl ?? '')}" placeholder="https://…"></label>
      </div><div class="row">
        <label class="field" style="flex:0 1 170px"><span>Staff auto sign-out (minutes idle)</span><input type="text" inputmode="numeric" name="staffIdleMinutes" value="${esc(s.staffIdleMinutes ?? 30)}"></label>
        <label class="field"><span>Admissions inbox (upload alerts)</span><input type="email" name="admissionsInbox" value="${esc(s.admissionsInbox ?? 'admissions@wildewoodschool.org')}"></label>
      </div>
      <label class="check"><input type="checkbox" name="recsEnabled" ${s.recsEnabled ? 'checked' : ''}> Require recommendations in Round 2 (off: not advertised this cycle)</label>
      <label class="check"><input type="checkbox" name="emailSendingEnabled" ${s.emailSendingEnabled ? 'checked' : ''}> Actually deliver email (leave off until the provider and domain are set up)</label>
      <button class="btn primary" type="submit">Save settings</button></form>
    </div>
    <div class="panel" id="lock-panel" style="margin-bottom:16px"></div>
    <div class="panel" id="consent-panel" style="margin-bottom:16px"></div>
    <div class="panel" id="guide-panel" style="margin-bottom:16px"></div>
    <div class="panel">
      <h3>Staff and Committee Members</h3>
      <p class="small muted">Access is granted here by role, never by email domain. Board members are "external": set an access end date (after decision release).</p>
      <table class="board"><thead><tr><th>Person</th><th>Roles</th><th>Access</th><th></th></tr></thead><tbody>
      ${staff.map((p) => `<tr data-staff="${esc(p.id)}"><td><b>${esc(p.name ?? '')}</b><div class="small muted">${esc(p.id)}${p.external ? ' · external' : ''}</div></td>
        <td>${Object.entries(ROLES).map(([k, v]) => `<label class="check small"><input type="checkbox" data-role="${k}" ${(p.roles ?? []).includes(k) ? 'checked' : ''}> ${v}</label>`).join('')}</td>
        <td class="small"><label class="check"><input type="checkbox" data-active ${p.active ? 'checked' : ''}> Active</label>
          Ends <input type="date" data-ends value="${p.accessEndsAt ? p.accessEndsAt.toDate().toISOString().slice(0, 10) : ''}" style="width:auto">
          <div class="muted">${p.guidelinesAcceptedAt ? 'Guidelines accepted' : ''}</div></td>
        <td><button class="btn small" data-save>Save</button></td></tr>`).join('')}
      </tbody></table>
      <h3 style="margin-top:16px">Add a Person</h3>
      <form id="addstaff"><div class="row">
        <label class="field"><span>Name</span><input type="text" name="name" required></label>
        <label class="field"><span>Email they'll sign in with</span><input type="email" name="email" required></label>
        <label class="check" style="flex:0 1 auto"><input type="checkbox" name="external"> External (board member)</label>
      </div>
      <div>${Object.entries(ROLES).map(([k, v]) => `<label class="check small" style="display:inline-flex;margin-right:14px"><input type="checkbox" name="role" value="${k}"> ${v}</label>`).join('')}</div>
      <button class="btn primary" type="submit">Add</button></form>
    </div></div>`;

  renderLock($('#lock-panel'));
  renderConsentForms($('#consent-panel'));
  renderInterviewGuide($('#guide-panel'));

  $('#cycle').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const data = {};
    for (const k of ['appDeadline', 'round2Deadline', 'aidApplicationDeadline', 'aidDeadline', 'lockTargetDate', 'depositDeadline', 'portalUrl', 'trackerUrl', 'admissionsInbox']) data[k] = f.elements[k].value.trim();
    data.inquiryReminderDates = f.elements.inquiryReminderDates.value.split(',').map((x) => x.trim()).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
    data.applicationUrl = f.elements.applicationUrl.value.trim();
    data.staffIdleMinutes = Math.min(240, Math.max(5, Number(f.elements.staffIdleMinutes.value) || 30));
    data.vetoWindowHours = Math.min(168, Math.max(1, Number(f.elements.vetoWindowHours.value) || 24));
    data.depositAmount = Math.max(0, Number(f.elements.depositAmount.value) || 0);
    data.depositRefundUntil = f.elements.depositRefundUntil.value;
    data.depositTermsFinal = f.elements.depositTermsFinal.checked;
    data.recsEnabled = f.elements.recsEnabled.checked;
    data.emailSendingEnabled = f.elements.emailSendingEnabled.checked;
    if (data.emailSendingEnabled && !s.emailSendingEnabled
      && !confirm('This makes every Auto email go to real families. Is the email provider set up and the domain verified?')) return;
    await setDoc(doc(db, 'settings/cycle'), { ...data, updatedAt: serverTimestamp(), updatedBy: state.email }, { merge: true });
    toast('Settings saved');
  });

  $$('[data-staff]').forEach((tr) => $('[data-save]', tr).onclick = async () => {
    const roles = $$('[data-role]', tr).filter((c) => c.checked).map((c) => c.dataset.role);
    const ends = $('[data-ends]', tr).value;
    await updateDoc(doc(db, 'staff', tr.dataset.staff), {
      roles, active: $('[data-active]', tr).checked,
      accessEndsAt: ends ? Timestamp.fromDate(new Date(`${ends}T23:59:00`)) : null,
    });
    toast('Saved');
  });

  $('#addstaff').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const email = f.elements.email.value.trim().toLowerCase();
    const roles = [...f.querySelectorAll('[name=role]:checked')].map((c) => c.value);
    if (!roles.length) { toast('Pick at least one role'); return; }
    await setDoc(doc(db, 'staff', email), {
      email, name: f.elements.name.value.trim(), roles, active: true,
      external: f.elements.external.checked, accessEndsAt: null, createdAt: serverTimestamp(), createdBy: state.email,
    });
    toast(`Added ${email}. They can sign in with an email link now.`);
    rerender();
  });
}
