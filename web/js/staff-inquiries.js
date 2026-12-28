// Inquiries: families who are interested but haven't applied yet (open house
// RSVPs, website, email, referrals). Add one by hand or import a spreadsheet.
// When Shay logs an application with the same guardian email, the server marks
// the inquiry "applied" and links it automatically.
import {
  collection, onSnapshot, doc, setDoc, updateDoc, serverTimestamp, writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state } from './staff.js';
import { fmtDate } from './shared/dates.js';

const SOURCES = { openHouse: 'Open house', website: 'Website', email: 'Email / phone', referral: 'Referral', tutoringFamily: 'Wildewood tutoring family', other: 'Other' };
const STATUS = { open: 'Not yet applied', applied: 'Applied', notInterested: 'Not interested' };
const view = { filter: 'open', q: '', showAdd: false, importRows: null, importSource: 'openHouse', importAllAttended: false };
let inquiries = [];
let unsub = null;

export function renderInquiries(root) {
  root.dataset.view = 'inquiries';
  if (!unsub) {
    unsub = onSnapshot(collection(db, 'inquiries'), (s) => {
      inquiries = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (root.dataset.view === 'inquiries') draw(root);
    }, (e) => toast(`Couldn't load inquiries: ${e.message}`));
    state.listeners.push(() => { unsub?.(); unsub = null; });
  }
  draw(root);
}

const normEmail = (e) => String(e ?? '').trim().toLowerCase();

function stats() {
  const n = (f) => inquiries.filter(f).length;
  const applied = n((q) => q.status === 'applied');
  const total = inquiries.length;
  return {
    total, applied, open: n((q) => q.status === 'open'), notInterested: n((q) => q.status === 'notInterested'),
    openHouseNotApplied: n((q) => q.attendedOpenHouse && q.status === 'open'),
    rate: total ? Math.round((applied / total) * 100) : 0,
  };
}

function draw(root) {
  const s = stats();
  const shown = inquiries
    .filter((q) => view.filter === 'all' || q.status === view.filter)
    .filter((q) => !view.q || `${q.guardianName} ${q.studentFirst} ${q.studentLast} ${q.email}`.toLowerCase().includes(view.q.toLowerCase()))
    .sort((a, b) => (a.guardianName ?? '').localeCompare(b.guardianName ?? ''));
  const keepFocus = document.activeElement?.id;

  root.innerHTML = `<div style="max-width:1150px;margin:0 auto">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <h2 style="margin:0">Inquiries</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" id="i-add">${view.showAdd ? 'Close' : 'Add an inquiry'}</button>
        <label class="btn">Import a spreadsheet (CSV)<input type="file" id="i-file" accept=".csv,text/csv" class="hidden"></label>
        <button class="btn primary" id="i-remind" title="Creates one draft per family who hasn't applied. Nothing is sent until you approve them in Email.">Prepare Feb 1 reminder drafts</button>
      </div>
    </div>
    <p class="muted small">Families interested in Wildewood who haven't applied yet. When an application is logged with the same guardian email, the inquiry is marked "Applied" automatically.
      Reminder drafts are also prepared automatically on ${(state.settings.inquiryReminderDates ?? ['2027-01-18', '2027-01-25', '2027-01-30']).map(fmtDate).join(', ')}.</p>
    <div class="chips" style="padding:0;border:0;background:none;margin:10px 0">
      <span class="chip"><b>${s.total}</b>Inquiries</span>
      <span class="chip"><b>${s.applied}</b>Applied (${s.rate}%)</span>
      <span class="chip"><b>${s.open}</b>Not Yet Applied</span>
      <span class="chip"><b>${s.openHouseNotApplied}</b>At Open House, Not Yet Applied</span>
      <span class="chip"><b>${s.notInterested}</b>Not Interested</span>
    </div>
    ${view.showAdd ? addForm() : ''}
    ${view.importRows ? importPreview() : ''}
    <div class="filters">
      <input type="search" id="i-q" placeholder="Search name or email…" value="${esc(view.q)}">
      <select id="i-filter">${[['open', 'Not yet applied'], ['applied', 'Applied'], ['notInterested', 'Not interested'], ['all', 'All']].map(([k, v]) => `<option value="${k}" ${view.filter === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    </div>
    ${shown.length ? `<table class="board"><thead><tr><th>Parent / guardian</th><th>Student</th><th>Contact</th><th>Source</th><th>Status</th><th></th></tr></thead><tbody>
      ${shown.map((q) => `<tr>
        <td><b>${esc(q.guardianName || '—')}</b>${q.notes ? `<div class="small muted">${esc(q.notes)}</div>` : ''}</td>
        <td>${[q.studentFirst, q.studentLast].some(Boolean) ? esc([q.studentFirst, q.studentLast].filter(Boolean).join(' ')) : ''}${q.grade ? `<div class="small ${q.studentFirst || q.studentLast ? 'muted' : ''}">Grade ${esc(q.grade)}</div>` : ''}${!q.grade && !q.studentFirst && !q.studentLast ? '<span class="muted">—</span>' : ''}</td>
        <td class="small">${esc(q.email)}${q.phone ? `<br>${esc(q.phone)}` : ''}</td>
        <td class="small">${esc(SOURCES[q.source] ?? q.source ?? '')}${q.attendedOpenHouse ? '<br><span class="badge ok">Attended open house</span>' : ''}
          ${q.source === 'openHouse' && q.status !== 'applied' ? `<br><button class="btn link small" data-attended="${q.id}">${q.attendedOpenHouse ? 'Didn\'t come' : 'Mark as attended'}</button>` : ''}</td>
        <td><span class="badge ${q.status === 'applied' ? 'ok' : q.status === 'notInterested' ? '' : 'warn'}">${esc(STATUS[q.status])}</span>
          ${q.noReminders ? '<div class="small muted">no reminders</div>' : ''}</td>
        <td class="small" style="white-space:nowrap">
          ${q.status === 'applied' && q.applicantId ? `<button class="btn link" data-goto="${q.applicantId}">Open applicant</button>` : ''}
          ${q.status === 'open' ? `${state.has('admin') ? `<button class="btn link" data-apply="${q.id}">Log application</button>` : ''}
            <button class="btn link" data-status="${q.id}:notInterested">Not interested</button>` : ''}
          ${q.status === 'notInterested' ? `<button class="btn link" data-status="${q.id}:open">Reopen</button>` : ''}
          ${q.status === 'open' ? `<button class="btn link" data-noremind="${q.id}">${q.noReminders ? 'Resume reminders' : 'Stop reminders'}</button>` : ''}
        </td></tr>`).join('')}</tbody></table>`
      : `<div class="panel"><p class="muted">${inquiries.length ? 'No inquiries match.' : 'No inquiries yet. Add one, or import your open house RSVP list.'}</p></div>`}
  </div>`;
  wire(root);
  if (keepFocus) document.getElementById(keepFocus)?.focus();
}

function addForm() {
  return `<form class="panel" id="i-form" style="margin-bottom:14px">
    <div class="row">
      <label class="field"><span>Parent / guardian name</span><input type="text" name="guardianName" required></label>
      <label class="field"><span>Email</span><input type="email" name="email" required></label>
      <label class="field"><span>Phone</span><input type="tel" name="phone"></label>
    </div><div class="row">
      <label class="field"><span>Student first name</span><input type="text" name="studentFirst"></label>
      <label class="field"><span>Student last name</span><input type="text" name="studentLast"></label>
      <label class="field" style="flex:0 1 120px"><span>Grade</span><select name="grade"><option value=""></option><option>9</option><option>10</option><option>11</option><option>12</option></select></label>
      <label class="field"><span>How they heard about us</span><select name="source">${Object.entries(SOURCES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    </div>
    <label class="check"><input type="checkbox" name="attendedOpenHouse"> Attended the open house</label>
    <label class="field"><span>Notes</span><input type="text" name="notes" placeholder="e.g. Asked about the Grades 11–12 cohort"></label>
    <button class="btn primary" type="submit">Save inquiry</button></form>`;
}

function importPreview() {
  const rows = view.importRows;
  const known = new Set(inquiries.map((q) => normEmail(q.email)));
  const fresh = rows.filter((r) => r.email && !known.has(r.email));
  const dupes = rows.filter((r) => r.email && known.has(r.email)).length;
  const noEmail = rows.filter((r) => !r.email).length;
  return `<div class="panel" style="margin-bottom:14px">
    <h3>Import Preview</h3>
    <p class="small">${fresh.length} new familie(s) to add.${dupes ? ` ${dupes} already on the list (skipped).` : ''}${noEmail ? ` ${noEmail} row(s) without an email (skipped).` : ''}</p>
    <label class="small">These families came from <select id="i-imp-source" style="width:auto">${Object.entries(SOURCES).map(([k, v]) => `<option value="${k}" ${view.importSource === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <table class="board small" style="margin:10px 0"><thead><tr><th>Parent</th><th>Email</th><th>Phone</th><th>Student</th><th>Grade</th><th>Attended</th><th>Notes</th></tr></thead><tbody>
      ${fresh.slice(0, 8).map((r) => `<tr><td>${esc(r.guardianName)}</td><td>${esc(r.email)}</td><td>${esc(r.phone)}</td><td>${esc([r.studentFirst, r.studentLast].filter(Boolean).join(' '))}</td><td>${esc(r.grade)}</td><td>${r.attendedOpenHouse === null ? (view.importAllAttended ? 'yes' : '?') : r.attendedOpenHouse ? 'yes' : 'no'}</td><td>${esc(r.notes)}</td></tr>`).join('')}
    </tbody></table>${fresh.length > 8 ? `<p class="small muted">…and ${fresh.length - 8} more.</p>` : ''}
    ${rows.some((r) => r.attendedOpenHouse !== null) ? '<p class="small muted">Attendance is taken from the spreadsheet\'s "attended" column.</p>'
      : `<label class="check small"><input type="checkbox" id="i-imp-all" ${view.importAllAttended ? 'checked' : ''}> Everyone on this list came to the open house</label>
         <p class="small muted">Leave this unticked for an RSVP list. You can tick off who actually came afterwards, one family at a time.</p>`}
    <p class="small muted">Check that names and emails landed in the right columns.</p>
    <button class="btn primary" id="i-imp-go" ${fresh.length ? '' : 'disabled'}>Add ${fresh.length} familie(s)</button>
    <button class="btn" id="i-imp-cancel">Cancel</button></div>`;
}

function wire(root) {
  $('#i-add', root).onclick = () => { view.showAdd = !view.showAdd; draw(root); };
  $('#i-q', root).oninput = (e) => { view.q = e.target.value; draw(root); };
  $('#i-filter', root).onchange = (e) => { view.filter = e.target.value; draw(root); };

  $('#i-form', root)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const email = normEmail(f.elements.email.value);
    if (inquiries.some((q) => normEmail(q.email) === email)) { toast('That email is already on the inquiry list.'); return; }
    const g = (n) => f.elements[n].value.trim();
    await setDoc(doc(collection(db, 'inquiries')), {
      guardianName: g('guardianName'), email, phone: g('phone'), studentFirst: g('studentFirst'), studentLast: g('studentLast'),
      grade: g('grade') ? Number(g('grade')) : null, source: g('source'), attendedOpenHouse: f.elements.attendedOpenHouse.checked,
      notes: g('notes'), status: 'open', noReminders: false, createdAt: serverTimestamp(), createdBy: state.email,
    });
    view.showAdd = false;
    toast('Inquiry saved');
  });

  $('#i-file', root).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      view.importRows = mapRows(parseCsv(await file.text()));
      if (!view.importRows.length) toast('No rows found in that file.');
    } catch (err) { toast(`Couldn't read that file: ${err.message}`, 6000); }
    draw(root);
  };
  $('#i-imp-source', root)?.addEventListener('change', (e) => { view.importSource = e.target.value; });
  $('#i-imp-all', root)?.addEventListener('change', (e) => { view.importAllAttended = e.target.checked; draw(root); });
  $('#i-imp-cancel', root)?.addEventListener('click', () => { view.importRows = null; draw(root); });
  $('#i-imp-go', root)?.addEventListener('click', async () => {
    const known = new Set(inquiries.map((q) => normEmail(q.email)));
    const seen = new Set();
    const fresh = view.importRows.filter((r) => r.email && !known.has(r.email) && !seen.has(r.email) && seen.add(r.email));
    for (let i = 0; i < fresh.length; i += 400) {
      const batch = writeBatch(db);
      for (const r of fresh.slice(i, i + 400)) {
        batch.set(doc(collection(db, 'inquiries')), {
          ...r, attendedOpenHouse: r.attendedOpenHouse ?? view.importAllAttended,
          source: view.importSource, status: 'open', noReminders: false,
          createdAt: serverTimestamp(), createdBy: state.email, importedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    view.importRows = null;
    view.importAllAttended = false;
    toast(`Added ${fresh.length} familie(s)`);
  });

  $('#i-remind', root).onclick = async () => {
    if (!confirm('Prepare a reminder draft for every family who hasn\'t applied (except anyone marked "Stop reminders")? Nothing is sent until the drafts are approved in Email.')) return;
    try {
      const { data } = await httpsCallable(functions, 'prepareRemindersNow')();
      toast(`${data.created} new draft(s) ready to review in Email.`, 5000);
    } catch (err) { toast(`Couldn't prepare drafts: ${err.message}`, 6000); }
  };

  $$('[data-status]', root).forEach((b) => b.onclick = () => {
    const [id, status] = b.dataset.status.split(':');
    updateDoc(doc(db, 'inquiries', id), { status, updatedAt: serverTimestamp(), updatedBy: state.email });
  });
  $$('[data-attended]', root).forEach((b) => b.onclick = () => {
    const q = inquiries.find((x) => x.id === b.dataset.attended);
    updateDoc(doc(db, 'inquiries', q.id), { attendedOpenHouse: !q.attendedOpenHouse, updatedAt: serverTimestamp(), updatedBy: state.email });
  });
  $$('[data-noremind]', root).forEach((b) => b.onclick = () => {
    const q = inquiries.find((x) => x.id === b.dataset.noremind);
    updateDoc(doc(db, 'inquiries', q.id), { noReminders: !q.noReminders, updatedAt: serverTimestamp() });
  });
  $$('[data-goto]', root).forEach((b) => b.onclick = () => { state.expanded = b.dataset.goto; location.hash = '#board'; });
  $$('[data-apply]', root).forEach((b) => b.onclick = () => {
    state.prefill = inquiries.find((x) => x.id === b.dataset.apply);
    location.hash = '#new';
  });
}

// ------------------------------------------------------------------ CSV

/** Parses CSV text (quoted fields, commas and newlines inside quotes). */
export function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** Maps spreadsheet columns to inquiry fields by their header names. */
export function mapRows(rows) {
  if (rows.length < 2) return [];
  const H = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...tests) => H.findIndex((h) => tests.some((t) => (t instanceof RegExp ? t.test(h) : h === t)));
  const col = {
    email: find(/e-?mail/),
    phone: find(/phone|mobile|cell/),
    grade: find(/grade/),
    attended: find(/attend|came|present|checked.?in/),
    notes: find(/note|comment|question/),
    studentFirst: find(/(student|child).*first|first.*(student|child)/),
    studentLast: find(/(student|child).*last|last.*(student|child)/),
    studentFull: find(/^(student|child)('?s)?( name)?$/),
    guardianFull: find(/^(parent|guardian|family)('?s)?( name)?$|^(parent|guardian).*name|^name$|^full name$/),
    guardianFirst: find(/^(parent |guardian )?first( name)?$/),
    guardianLast: find(/^(parent |guardian )?last( name)?$/),
  };
  const get = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');
  const yes = (v) => (v === '' ? null : /^(y|yes|true|x|1|attended|✓)$/i.test(v));
  return rows.slice(1).map((r) => {
    const studentFull = get(r, col.studentFull).split(/\s+/);
    const grade = get(r, col.grade).match(/\d+/)?.[0];
    return {
      guardianName: get(r, col.guardianFull) || [get(r, col.guardianFirst), get(r, col.guardianLast)].filter(Boolean).join(' '),
      email: normEmail(get(r, col.email)),
      phone: get(r, col.phone),
      studentFirst: get(r, col.studentFirst) || (col.studentFull >= 0 ? studentFull[0] : ''),
      studentLast: get(r, col.studentLast) || (col.studentFull >= 0 ? studentFull.slice(1).join(' ') : ''),
      grade: grade ? Number(grade) : null,
      attendedOpenHouse: col.attended >= 0 ? yes(get(r, col.attended)) : null,
      notes: get(r, col.notes),
    };
  });
}
