// The board: one row per applicant with phase dots, badges, filters and an
// expandable detail panel (modeled on the College Launch Dashboard).
import {
  doc, updateDoc, addDoc, collection, query, where, onSnapshot, orderBy, serverTimestamp, deleteField, Timestamp,
} from 'firebase/firestore';
import { ref, getBlob, uploadBytes } from 'firebase/storage';
import { db, storage } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state, rerender } from './staff.js';
import { PHASES, PHASE_BY_KEY, activeSteps, phaseStatus, stepStatus, progressPercent, DECISIONS } from './shared/phases.js';
import { computeMissingItems } from './shared/completeness.js';
import { recordsFrom, transcriptState, transcriptYears } from './shared/records.js';
import { fmtDate, fmtDateTime } from './shared/dates.js';
import { CATEGORY, activityText, personName } from './labels.js';

const filters = {
  q: '', grade: '', cohort: '', assigned: '', hasAction: false, missing: false,
  noInterview: false, round1: '', progress: '', archived: false, decision: '',
};

const nameOf = (a) => `${a.preferredName || a.firstName || ''} ${a.lastName || ''}`.trim();
const canEdit = () => state.has('admin', 'admissionsComms');

// ------------------------------------------------------------------ header chips

function renderChips(all) {
  const live = all.filter((a) => !a.archived);
  const n = (f) => live.filter(f).length;
  const chips = [
    ['Applicants', live.length, null],
    ['Round 1 Complete', n((a) => a.round1Complete), () => { filters.round1 = 'yes'; }],
    ['File Complete', n((a) => a.fileComplete), null],
    ['Missing Items', n((a) => a.missingItems?.length), () => { filters.missing = true; }],
    ['Interviews Booked', n((a) => a.interview?.confirmedAt), null],
    ['Decisions', n((a) => a.decision?.value), null],
    ['Enrolled', n((a) => a.enrollment?.status === 'enrolled'), null],
  ];
  const hidden = all.length - live.length;
  $('#chips').innerHTML = chips.map(([label, count], i) =>
    `<button class="chip" data-chip="${i}"><b>${count}</b>${esc(label)}</button>`).join('')
    + (hidden ? `<button class="chip ${filters.archived ? 'on' : ''}" data-chip="archived"><b>${hidden}</b>Withdrawn / Archived</button>` : '');
  $$('#chips [data-chip]').forEach((b) => b.onclick = () => {
    if (b.dataset.chip === 'archived') filters.archived = !filters.archived;
    else chips[b.dataset.chip][2]?.();
    location.hash = '#board';
    rerender();
  });
}

// ------------------------------------------------------------------ filters

function passes(a) {
  if (!!a.archived !== filters.archived) return false;
  if (filters.q) {
    const hay = `${nameOf(a)} ${a.firstName} ${a.currentSchool ?? ''} ${(a.tags ?? []).join(' ')}`.toLowerCase();
    if (!hay.includes(filters.q.toLowerCase())) return false;
  }
  if (filters.grade && String(a.gradeApplyingFor) !== filters.grade) return false;
  if (filters.cohort && a.cohort !== filters.cohort) return false;
  if (filters.assigned === 'me' && !(a.assignedStaffIds ?? []).includes(state.email)) return false;
  if (filters.assigned === 'none' && (a.assignedStaffIds ?? []).length) return false;
  if (filters.hasAction && !a.nextAction) return false;
  if (filters.missing && !a.missingItems?.length) return false;
  if (filters.noInterview && a.interview?.confirmedAt) return false;
  if (filters.round1 === 'yes' && !a.round1Complete) return false;
  if (filters.round1 === 'no' && a.round1Complete) return false;
  if (filters.decision === 'none' && a.decision?.value) return false;
  if (filters.decision && filters.decision !== 'none' && a.decision?.value !== filters.decision) return false;
  const p = progressPercent(a, state.settings);
  if (filters.progress === 'lt50' && p >= 50) return false;
  if (filters.progress === 'gte50' && p < 50) return false;
  return true;
}

function filterBar() {
  return `<div class="filters" id="filters">
    <input type="search" id="f-q" placeholder="Search name, school, tag…" value="${esc(filters.q)}">
    <select id="f-grade"><option value="">All grades</option>${[9, 10, 11, 12].map((g) => `<option ${filters.grade == g ? 'selected' : ''}>${g}</option>`).join('')}</select>
    <select id="f-cohort"><option value="">Both cohorts</option><option value="9-10" ${filters.cohort === '9-10' ? 'selected' : ''}>Grades 9–10</option><option value="11-12" ${filters.cohort === '11-12' ? 'selected' : ''}>Grades 11–12</option></select>
    <select id="f-round1"><option value="">Round 1: any</option><option value="yes" ${filters.round1 === 'yes' ? 'selected' : ''}>Round 1 complete</option><option value="no" ${filters.round1 === 'no' ? 'selected' : ''}>Round 1 incomplete</option></select>
    <select id="f-progress"><option value="">Any progress</option><option value="lt50" ${filters.progress === 'lt50' ? 'selected' : ''}>Under 50%</option><option value="gte50" ${filters.progress === 'gte50' ? 'selected' : ''}>50% or more</option></select>
    <select id="f-assigned"><option value="">Anyone assigned</option><option value="me" ${filters.assigned === 'me' ? 'selected' : ''}>Assigned to me</option><option value="none" ${filters.assigned === 'none' ? 'selected' : ''}>Unassigned</option></select>
    <select id="f-decision"><option value="">Any decision</option><option value="none" ${filters.decision === 'none' ? 'selected' : ''}>No decision yet</option>${Object.entries(DECISIONS).map(([k, v]) => `<option value="${k}" ${filters.decision === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <label class="check small"><input type="checkbox" id="f-hasAction" ${filters.hasAction ? 'checked' : ''}> Has next action</label>
    <label class="check small"><input type="checkbox" id="f-missing" ${filters.missing ? 'checked' : ''}> Missing items</label>
    <label class="check small"><input type="checkbox" id="f-noInterview" ${filters.noInterview ? 'checked' : ''}> Interview not booked</label>
    <button class="btn link small" id="f-clear">Clear</button>
  </div>`;
}

function wireFilters() {
  const bind = (id, key, prop = 'value') => {
    const el = $(`#f-${id}`);
    el.addEventListener(el.type === 'search' ? 'input' : 'change', () => { filters[key] = el[prop]; renderRows(); });
  };
  bind('q', 'q'); bind('grade', 'grade'); bind('cohort', 'cohort'); bind('round1', 'round1');
  bind('progress', 'progress'); bind('assigned', 'assigned'); bind('decision', 'decision');
  bind('hasAction', 'hasAction', 'checked'); bind('missing', 'missing', 'checked'); bind('noInterview', 'noInterview', 'checked');
  $('#f-clear').onclick = () => {
    Object.assign(filters, { q: '', grade: '', cohort: '', assigned: '', hasAction: false, missing: false, noInterview: false, round1: '', progress: '', decision: '' });
    rerender();
  };
}

// ------------------------------------------------------------------ board

export function renderBoard(root) {
  const all = [...state.applicants.values()];
  renderChips(all);
  if (root.dataset.view !== 'board') {
    root.dataset.view = 'board';
    root.innerHTML = `${filterBar()}<div id="board-wrap"></div>`;
    wireFilters();
  }
  renderRows();
}

function dotsFor(a) {
  return PHASES.map((p) => {
    const st = phaseStatus(a, p, state.settings);
    return `<button class="dot ${st}" data-dot="${p.key}" data-id="${a.id}" title="${esc(p.label)}: ${st}" aria-label="${esc(p.label)}"></button>`;
  }).join('');
}

function badgesFor(a) {
  const b = [];
  b.push(a.round1Complete ? '<span class="badge ok">Round 1 ✓</span>' : '<span class="badge warn">Round 1 incomplete</span>');
  if (a.fileComplete) b.push('<span class="badge ok">File complete</span>');
  if (a.missingItems?.length) b.push(`<span class="badge bad">${a.missingItems.length} missing</span>`);
  if (a.decision?.value) b.push(`<span class="badge">${esc(DECISIONS[a.decision.value] ?? a.decision.value)}</span>`);
  return b.join('');
}

function renderRows() {
  const wrap = $('#board-wrap');
  if (!wrap) return;
  const rows = [...state.applicants.values()].filter(passes)
    .sort((x, y) => (x.lastName ?? '').localeCompare(y.lastName ?? '') || (x.firstName ?? '').localeCompare(y.firstName ?? ''));

  // Aid-only members have no applicant list: need-blind keeps files closed until the lock.
  if (state.roles.length === 1 && state.has('aidCommittee')) {
    wrap.innerHTML = `<div class="panel"><h3>Financial Aid Files Aren't Open Yet</h3><p class="muted">Aid files stay closed until admission decisions are locked. They'll appear here once the financial aid pages are ready.</p></div>`;
    return;
  }
  if (!state.applicants.size) {
    wrap.innerHTML = `<div class="panel"><h3>No Applications Yet</h3><p class="muted">Applications are due Feb 1.
      ${state.has('admin') ? 'Log the first one with <a href="#new">New application</a>.' : ''}</p></div>`;
    return;
  }
  const keep = {};
  for (const id of ['d-note', 'd-next', 'd-nextdue', 'd-tags']) {
    const el = document.getElementById(id);
    if (el && (id === 'd-note' || el === document.activeElement)) keep[id] = el.value;
  }
  const focused = document.activeElement?.id;
  const staffName = (e) => state.staff.find((s) => s.id === e)?.name?.split(' ')[0] ?? e.split('@')[0];
  wrap.innerHTML = `<table class="board">
    <thead><tr><th>Student</th><th>Phases <span class="muted" style="text-transform:none">(${PHASES.map((p) => p.short).join(' · ')})</span></th><th>Progress</th><th>Next action</th><th>Tags / assigned</th></tr></thead>
    <tbody>${rows.map((a) => {
      const pct = progressPercent(a, state.settings);
      const open = state.expanded === a.id;
      return `<tr class="applicant ${open ? 'expanded' : ''}" data-row="${a.id}">
        <td><div class="name">${esc(nameOf(a))}</div>
          <div class="small muted">Grade ${esc(a.gradeApplyingFor)}${a.currentSchool ? ` · ${esc(a.currentSchool)}` : ''}</div>
          <div>${badgesFor(a)}</div></td>
        <td><div class="dots">${dotsFor(a)}</div></td>
        <td><div class="bar" title="${pct}%"><i style="width:${pct}%"></i></div><div class="small muted">${pct}%</div></td>
        <td class="small">${esc(a.nextAction ?? '')}${a.nextActionDue ? `<div class="muted">due ${esc(fmtDate(a.nextActionDue))}</div>` : ''}</td>
        <td>${(a.tags ?? []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
          <div class="small muted">${(a.assignedStaffIds ?? []).map(staffName).map(esc).join(', ')}</div></td>
      </tr>${open ? `<tr class="expanded"><td colspan="5">${detailHtml(a)}</td></tr>` : ''}`;
    }).join('')}</tbody></table>
    <p class="small muted">${rows.length} shown</p>`;

  $$('tr.applicant', wrap).forEach((tr) => tr.addEventListener('click', (e) => {
    if (e.target.closest('.dot')) return;
    state.expanded = state.expanded === tr.dataset.row ? null : tr.dataset.row;
    renderRows();
  }));
  $$('.dot', wrap).forEach((d) => d.addEventListener('click', (e) => { e.stopPropagation(); openPopover(d); }));
  if (state.expanded) wireDetail(state.applicants.get(state.expanded));
  for (const [id, v] of Object.entries(keep)) { const el = document.getElementById(id); if (el) el.value = v; }
  if (focused?.startsWith('d-')) document.getElementById(focused)?.focus();
}

// ------------------------------------------------------------------ step updates

async function setStep(a, phaseKey, stepKey, status) {
  await updateDoc(doc(db, 'applicants', a.id), {
    [`phases.${phaseKey}.steps.${stepKey}`]: { status, at: serverTimestamp(), by: state.email },
    updatedAt: serverTimestamp(),
  });
  await logActivity(a.id, 'stepChanged', { phase: phaseKey, step: stepKey, status });
}

export function logActivity(applicantId, type, detail = {}) {
  return addDoc(collection(db, 'activity'), { applicantId, type, detail, actorEmail: state.email, at: serverTimestamp() });
}

function stepsHtml(a, phase) {
  return activeSteps(phase, state.settings).map((s) => {
    const st = stepStatus(a, phase.key, s.key);
    // Only the admin can mark transcripts OK'd; everyone else sees the status.
    const ctl = canEdit() && !s.auto && !(phase.key === 'round2' && s.key === 'transcripts' && !state.has('admin'))
      ? `<select data-step="${phase.key}.${s.key}">${['notStarted', 'inProgress', 'done', 'na'].map((v) =>
        `<option value="${v}" ${v === st ? 'selected' : ''}>${{ notStarted: 'Not started', inProgress: 'In progress', done: 'Done', na: 'N/A' }[v]}</option>`).join('')}</select>`
      : `<span class="small muted">${st}</span>`;
    return `<div class="step"><span>${esc(s.label)}${s.optional ? ' <span class="opt">(optional)</span>' : ''}</span>${ctl}</div>`;
  }).join('');
}

function openPopover(dot) {
  document.querySelector('.popover')?.remove();
  const a = state.applicants.get(dot.dataset.id);
  const phase = PHASE_BY_KEY[dot.dataset.dot];
  const pop = document.createElement('div');
  pop.className = 'popover';
  pop.innerHTML = `<h4>${esc(phase.label)}: ${esc(nameOf(a))}</h4>${stepsHtml(a, phase)}`;
  document.body.append(pop);
  const r = dot.getBoundingClientRect();
  pop.style.top = `${window.scrollY + r.bottom + 6}px`;
  pop.style.left = `${Math.min(window.scrollX + r.left, window.scrollX + innerWidth - pop.offsetWidth - 12)}px`;
  wireStepSelects(pop, a);
  setTimeout(() => document.addEventListener('click', function close(e) {
    if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('click', close); }
  }), 0);
}

function wireStepSelects(container, a) {
  $$('select[data-step]', container).forEach((sel) => sel.addEventListener('change', async () => {
    const [p, s] = sel.dataset.step.split('.');
    try { await setStep(a, p, s, sel.value); toast('Saved'); } catch (e) { toast(`Not saved: ${e.message}`); }
  }));
}

// ------------------------------------------------------------------ detail panel

const sub = { id: null, docs: [], notes: [], activity: [], unsubs: [] };

function ensureDetailData(a) {
  if (sub.id === a.id) return;
  sub.unsubs.forEach((u) => u());
  Object.assign(sub, { id: a.id, docs: [], notes: [], activity: [], unsubs: [] });
  if (!canEdit()) return; // committee/interviewer detail views arrive in later phases
  const watch = (q, key) => sub.unsubs.push(onSnapshot(q, (s) => {
    sub[key] = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (state.expanded === a.id) renderRows();
  }, (e) => console.warn(key, e.message)));
  watch(query(collection(db, 'documents'), where('applicantId', '==', a.id)), 'docs');
  watch(query(collection(db, 'notes'), where('applicantId', '==', a.id)), 'notes');
  watch(query(collection(db, 'activity'), where('applicantId', '==', a.id), orderBy('at', 'desc')), 'activity');
}

const TRANSCRIPT = {
  needsRelease: ['warn', 'Waiting for the parent to sign the release'], needsFamily: ['warn', 'Waiting for the family\u2019s records'],
  needsSchoolEmail: ['bad', 'Add the school\u2019s records email'], readyToRequest: ['', 'Request is going out'],
  requested: ['warn', 'Requested from the school'], checking: ['warn', 'Received, waiting for your OK'], done: ['ok', 'Received and OK\u2019d'],
};

function recordsHtml(a) {
  const [cls, text] = TRANSCRIPT[transcriptState(a)];
  const home = recordsFrom(a) === 'family';
  return `<section><h3>School Records</h3>
    <p class="small">Records release: ${a.releaseSigned ? '<span class="badge ok">Signed</span>' : '<span class="badge warn">Not signed yet</span>'}<br>
      ${home ? 'Homeschool plan and progress reports' : `Transcript (${esc(transcriptYears(a.gradeApplyingFor))})`}: <span class="badge ${cls}">${esc(!state.has('admin') && cls === 'warn' ? text.replace('your OK', 'admin OK') : text)}</span></p>
    ${state.has('admin') ? `<div class="row"><label class="field"><span>Records come from</span><select id="d-from"><option value="school">The school or district</option><option value="family" ${home ? 'selected' : ''}>The family (homeschool)</option></select></label>
      <label class="field"><span>School's records email</span><input type="email" id="d-schoolemail" value="${esc(a.schoolEmail ?? '')}"></label></div>
      <button class="btn small" id="d-records">Save Records Details</button>` : ''}
    ${canEdit() ? '<label class="btn small">Add a Transcript We Received<input type="file" class="hidden" id="d-transcript" accept="application/pdf,image/*,.docx"></label>' : ''}</section>`;
}

function detailHtml(a) {
  ensureDetailData(a);
  const pct = progressPercent(a, state.settings);
  const missing = computeMissingItems(a, state.settings);
  const prefs = a.interview?.preferredTimes ?? [];
  const staffOpts = state.staff.filter((s) => s.active && !s.external)
    .map((s) => `<option value="${esc(s.id)}" ${(a.assignedStaffIds ?? []).includes(s.id) ? 'selected' : ''}>${esc(s.name || s.id)}</option>`).join('');
  const ts = (t) => (t?.toDate ? fmtDateTime(t) : '');
  const ed = canEdit();

  return `<div class="detail">
    <div>
      <section><div class="bar"><i style="width:${pct}%"></i></div><span class="small muted">${pct}% of required steps done</span></section>
      <section><h3>Phases</h3><div class="phase-grid">${PHASES.map((p) => `
        <div class="phase-card"><h5><span class="dot ${phaseStatus(a, p, state.settings)}" style="width:12px;height:12px"></span>${esc(p.label)}</h5>
        <ul>${activeSteps(p, state.settings).map((s) => `<li class="${stepStatus(a, p.key, s.key)}">${esc(s.label)}</li>`).join('')}</ul></div>`).join('')}
      </div>${ed ? '<p class="small muted">Click a dot on the row to change a step.</p>' : ''}</section>
      <section><h3>Still Needed from the Family</h3>${missing.length ? `<ul class="small">${missing.map((m) => `<li>${esc(m.label)}</li>`).join('')}</ul>` : '<p class="small">Nothing. Round 2 due ' + esc(fmtDate(a.round2?.dueDate)) + '.</p>'}
        <p class="small muted">Round 2 due ${esc(fmtDate(a.round2?.extensionUntil || a.round2?.dueDate))}${a.round2?.extensionUntil ? ' (extended)' : ''}</p>
        ${ed ? `<label class="small">Extend to <input type="date" id="d-ext" value="${esc(a.round2?.extensionUntil ?? '')}" style="width:auto"></label>` : ''}</section>
      ${recordsHtml(a)}
      <section><h3>Tour and Interview</h3>
        <p class="small">${a.interview?.confirmedAt ? `Confirmed: <b>${esc(fmtDateTime(a.interview.confirmedAt))}</b>` : 'Not confirmed yet.'}</p>
        ${state.has('admin') ? `
          <div class="small">${prefs.length ? prefs.map((t, i) => `<button class="btn small" data-confirm-pref="${i}" style="margin:2px 4px 2px 0">Confirm ${esc(fmtDateTime(t))}</button>`).join('') : '<span class="muted">The family gave no preferred times.</span>'}</div>
          <div class="small" style="margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            Other time: <input type="datetime-local" id="d-int-other" style="width:auto"><button class="btn small" id="d-int-confirm-other">Confirm</button>
            ${a.interview?.confirmedAt ? '<button class="btn link small" id="d-int-clear">Clear confirmed time</button>' : ''}</div>`
        : `<p class="small muted">Family's preferred times: ${prefs.length ? prefs.map((t) => esc(fmtDateTime(t))).join(' · ') : 'none given'}</p>`}
        ${a.interview?.confirmedAt ? `<a class="btn small" href="#interviews/${esc(a.id)}" style="display:inline-block;margin-top:8px;text-decoration:none">Interview Notes</a>` : ''}</section>
      ${ed ? `<section><h3>Next Action</h3>
        <div class="row"><input type="text" id="d-next" value="${esc(a.nextAction ?? '')}" placeholder="e.g. Call about missing transcript">
        <input type="date" id="d-nextdue" value="${esc(a.nextActionDue ?? '')}" style="flex:0 0 160px"></div>
        <div class="row" style="margin-top:8px"><select id="d-assign" multiple size="3">${staffOpts}</select>
        <input type="text" id="d-tags" value="${esc((a.tags ?? []).join(', '))}" placeholder="Tags, comma separated"></div>
        <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn primary" id="d-save">Save</button>
          <button class="btn" id="d-email">Email family</button>
          <button class="btn" id="d-archive">${a.archived ? 'Restore' : 'Withdraw / archive'}</button>
        </div></section>` : ''}
    </div>
    <div>
      <section><h3>Documents</h3>${!ed ? '<p class="small muted">Reading documents from this page isn\'t switched on for your role yet.</p>' : sub.docs.length ? `<ul class="small">${sub.docs.map((d) => `<li>
        <button class="btn link" data-open="${esc(d.storagePath ?? '')}">${esc(CATEGORY[d.category] ?? d.category)}: ${esc(d.fileName ?? 'file')}</button>
        <span class="muted">${esc(ts(d.at))}</span>
        ${d.reviewStatus === 'needsChanges' ? '<span class="badge bad">Sent back</span>' : ''}
        ${d.reviewStatus === 'accepted' ? `<span class="badge ok">${d.category === 'transcript' ? 'OK\u2019d' : 'Reviewed'}</span>` : ''}
        ${d.reviewStatus === 'received' && d.category !== 'transcript' ? '<span class="badge">New</span>' : ''}
        ${d.category === 'transcript' && d.reviewStatus === 'received' ? (state.has('admin') ? `<button class="btn small primary" data-ok="${d.id}">OK transcript</button>` : '<span class="badge warn">Waiting for admin OK</span>') : ''}
        ${ed && d.reviewStatus === 'received' && d.category !== 'transcript' ? `<button class="btn link" data-review="${d.id}">Mark reviewed</button>` : ''}
        ${ed && d.reviewStatus !== 'needsChanges' && d.category !== 'application' ? `<button class="btn link" data-needs="${d.id}">Needs changes</button>` : ''}
        ${d.reviewStatus === 'needsChanges' && d.reviewNote ? `<div class="small muted">Sent back: ${esc(d.reviewNote)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="small muted">None yet.</p>'}</section>
      ${ed ? `<section><h3>Notes</h3>
        ${sub.notes.sort((x, y) => (y.at?.seconds ?? 0) - (x.at?.seconds ?? 0)).map((n) => `<div class="note ${n.visibility}">
          ${esc(n.body)}<div class="small muted">${esc(personName(n.authorEmail, state.staff))} · ${esc(ts(n.at))} · ${n.visibility === 'family' ? 'Visible to family' : 'Internal'}</div></div>`).join('')}
        <textarea id="d-note" placeholder="Add a note…"></textarea>
        <div style="display:flex;gap:8px;margin-top:6px;align-items:center">
          <select id="d-vis" style="width:auto"><option value="internal">Internal only</option><option value="family">Visible to family</option></select>
          <button class="btn" id="d-addnote">Add note</button></div></section>
      <section><h3>Activity</h3><ul class="timeline">${sub.activity.map((x) => `<li><span class="muted">${esc(ts(x.at))}</span> · <b>${esc(personName(x.actorEmail, state.staff))}</b> · ${esc(activityText(x))}</li>`).join('') || '<li class="muted">Nothing yet.</li>'}</ul></section>` : ''}
    </div></div>`;
}

function wireDetail(a) {
  if (!a) return;
  // Files are fetched through the security rules on every view and shown from
  // memory (a blob: URL that only works in this browser tab and dies with it).
  // No permanent, shareable download link is ever created.
  $$('[data-open]').forEach((b) => b.onclick = async () => {
    const win = window.open('', '_blank'); // open now, before the await, so popup blockers allow it
    try {
      const blob = await getBlob(ref(storage, b.dataset.open));
      const url = URL.createObjectURL(blob);
      if (win) win.location.href = url; else location.assign(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      logActivity(a.id, 'documentViewed', { path: b.dataset.open.split('/').slice(-2).join('/') }).catch(() => {});
    } catch (e) {
      win?.close();
      toast(`Can't open: ${e.message}`);
    }
  });
  if (!canEdit()) return;
  $('#d-records')?.addEventListener('click', async () => {
    const input = $('#d-schoolemail');
    if (!input.reportValidity()) return;
    try {
      await updateDoc(doc(db, 'applicants', a.id), { recordsFrom: $('#d-from').value, schoolEmail: input.value.trim().toLowerCase(), updatedAt: serverTimestamp() });
      await logActivity(a.id, 'recordsUpdated');
      toast(a.releaseSigned ? 'Saved' : 'Saved. The request goes out once the release is signed.');
    } catch (e) { toast(`Not saved: ${e.message}`); }
  });
  $('#d-transcript')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { toast('That file is over 25 MB.'); return; }
    toast('Uploading\u2026', 60000);
    try {
      const path = `families/${a.familyId}/applicants/${a.id}/transcript/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
      await uploadBytes(ref(storage, path), file, { contentType: file.type || 'application/octet-stream' });
      await addDoc(collection(db, 'documents'), {
        familyId: a.familyId, applicantId: a.id, category: 'transcript', storagePath: path, fileName: file.name,
        contentType: file.type, size: file.size, uploadedBy: state.email, at: serverTimestamp(), reviewStatus: 'received',
      });
      toast('Added. It still needs the admin\u2019s OK.');
    } catch (err) { toast(`Not added: ${err.message}`, 6000); }
  });
  $$('[data-needs]').forEach((b) => b.onclick = async () => {
    const d = sub.docs.find((x) => x.id === b.dataset.needs);
    if (d.category === 'transcript' && recordsFrom(a) === 'school') {
      // The school has to fix this, so the family isn't emailed.
      const why = prompt('What is wrong with this transcript? This is saved as an internal note. Contact the school for a new copy.');
      if (!why?.trim()) return;
      await updateDoc(doc(db, 'documents', d.id), { reviewStatus: 'needsChanges', reviewNote: '', reviewedBy: state.email, reviewedAt: serverTimestamp() });
      await addDoc(collection(db, 'notes'), {
        applicantId: a.id, familyId: a.familyId, visibility: 'internal', authorEmail: state.email, at: serverTimestamp(),
        body: `Transcript "${d.fileName}" needs a new copy from the school: ${why.trim()}`,
      });
      await logActivity(a.id, 'documentNeedsChanges', { category: d.category, docId: d.id });
      toast('Marked. Ask the school for a new copy.');
      return;
    }
    const note = prompt(`What does the family need to fix about "${d.fileName}"? This message goes to the family by email and appears in their portal.`,
      d.category === 'transcript' ? 'The transcript is hard to read. Could you upload a clearer photo or a PDF?' : '');
    if (!note?.trim()) return;
    const label = { transcript: 'transcript', iep: 'IEP / 504 document', other: 'document' }[d.category] ?? 'document';
    await updateDoc(doc(db, 'documents', d.id), {
      reviewStatus: 'needsChanges', reviewNote: note.trim(), reviewedBy: state.email, reviewedAt: serverTimestamp(),
    });
    // The server puts the transcript back on the family's "What we still need" list.
    await addDoc(collection(db, 'notes'), {
      applicantId: a.id, familyId: a.familyId, visibility: 'family', authorEmail: state.email, at: serverTimestamp(),
      body: `About your ${label} "${d.fileName}": ${note.trim()}`,
    });
    await addDoc(collection(db, 'emailQueue'), {
      template: 'staffMessage', stream: 'admissions', mode: 'auto', status: 'queued', to: [],
      vars: {
        subject: `Please re-send ${nameOf(a)}'s ${label}`,
        body: `Hello,\n\nThank you for uploading ${nameOf(a)}'s ${label}. ${note.trim()}\n\nYou can upload a new copy in your family portal:\n\n[Open your family portal](${state.settings.portalUrl || ''})\n\nWarmly,\nThe Wildewood Admissions Team`,
      },
      applicantId: a.id, familyId: a.familyId, createdBy: state.email, createdAt: serverTimestamp(),
    });
    await logActivity(a.id, 'documentNeedsChanges', { category: d.category, docId: d.id });
    toast('Sent back to the family with your note');
  });
  $$('[data-ok]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try {
      await updateDoc(doc(db, 'documents', b.dataset.ok), { reviewStatus: 'accepted', reviewNote: '', reviewedBy: state.email, reviewedAt: serverTimestamp() });
      toast('Transcript OK\'d. It now counts toward File complete.');
    } catch (e) { b.disabled = false; toast(`Not saved: ${e.message}`); }
  });
  $$('[data-review]').forEach((b) => b.onclick = async () => {
    await updateDoc(doc(db, 'documents', b.dataset.review), { reviewStatus: 'accepted', reviewedBy: state.email, reviewedAt: serverTimestamp() });
    await logActivity(a.id, 'documentReviewed', { docId: b.dataset.review });
  });
  const confirmInterview = async (when) => {
    if (!confirm(`Confirm the tour and interview for ${nameOf(a)} on ${fmtDateTime(when)}? The family sees it in their portal right away.`)) return;
    await updateDoc(doc(db, 'applicants', a.id), {
      'interview.confirmedAt': Timestamp.fromDate(when), 'interview.status': 'confirmed',
      'interview.confirmedBy': state.email,
      // Every interviewer attends every interview (decided Dec 29, 2026).
      'interview.interviewerEmails': state.staff.filter((s) => s.active && (s.roles ?? []).includes('interviewer')).map((s) => s.id),
      'phases.interview.steps.confirmed': { status: 'done', at: serverTimestamp(), by: state.email },
      updatedAt: serverTimestamp(),
    });
    await logActivity(a.id, 'interviewConfirmed', { at: when.toISOString() });
    toast('Interview confirmed');
  };
  $$('[data-confirm-pref]').forEach((b) => b.onclick = () =>
    confirmInterview(a.interview.preferredTimes[Number(b.dataset.confirmPref)].toDate()));
  $('#d-int-confirm-other')?.addEventListener('click', () => {
    const v = $('#d-int-other').value;
    if (!v) { toast('Pick a date and time first'); return; }
    confirmInterview(new Date(v));
  });
  $('#d-int-clear')?.addEventListener('click', async () => {
    if (!confirm('Clear the confirmed time? The family will see "We\'re confirming one of the times you gave us" again.')) return;
    await updateDoc(doc(db, 'applicants', a.id), {
      'interview.confirmedAt': null, 'interview.status': 'pending',
      'phases.interview.steps.confirmed': { status: 'notStarted', at: serverTimestamp(), by: state.email },
      updatedAt: serverTimestamp(),
    });
    await logActivity(a.id, 'interviewCleared');
  });
  $('#d-ext')?.addEventListener('change', async (e) => {
    await updateDoc(doc(db, 'applicants', a.id), { 'round2.extensionUntil': e.target.value || deleteField() });
    await logActivity(a.id, 'extensionSet', { until: e.target.value || null });
    toast('Extension saved');
  });
  $('#d-save').onclick = async () => {
    await updateDoc(doc(db, 'applicants', a.id), {
      nextAction: $('#d-next').value.trim(),
      nextActionDue: $('#d-nextdue').value || null,
      assignedStaffIds: [...$('#d-assign').selectedOptions].map((o) => o.value),
      tags: $('#d-tags').value.split(',').map((t) => t.trim()).filter(Boolean),
      updatedAt: serverTimestamp(),
    });
    await logActivity(a.id, 'detailsUpdated');
    toast('Saved');
  };
  $('#d-archive').onclick = async () => {
    if (!confirm(a.archived ? 'Restore this applicant to the board?' : 'Mark this applicant as withdrawn / archived?')) return;
    await updateDoc(doc(db, 'applicants', a.id), { archived: !a.archived, updatedAt: serverTimestamp() });
    await logActivity(a.id, a.archived ? 'restored' : 'archived');
  };
  $('#d-addnote').onclick = async () => {
    const body = $('#d-note').value.trim();
    if (!body) return;
    await addDoc(collection(db, 'notes'), {
      applicantId: a.id, familyId: a.familyId, body, visibility: $('#d-vis').value, authorEmail: state.email, at: serverTimestamp(),
    });
    await logActivity(a.id, 'noteAdded', { visibility: $('#d-vis').value });
  };
  $('#d-email').onclick = () => emailFamily(a);
}

async function emailFamily(a) {
  const subject = prompt(`Subject of your email to ${nameOf(a)}'s family:`);
  if (!subject) return;
  const body = prompt('Message (it goes out with the Wildewood header and footer; replies come to admissions@):');
  if (!body) return;
  await addDoc(collection(db, 'emailQueue'), {
    template: 'staffMessage', stream: 'admissions', mode: 'auto', status: 'queued',
    to: [], // the sender looks up the family's guardian emails
    vars: { subject, body },
    applicantId: a.id, familyId: a.familyId, createdBy: state.email, createdAt: serverTimestamp(),
  });
  await logActivity(a.id, 'emailQueued', { subject });
  toast('Queued. Quiet hours (8 pm to 7 am) are respected.');
}
