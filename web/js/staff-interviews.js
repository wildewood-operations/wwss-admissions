// Interview notes: a list of booked interviews, the form each interviewer fills
// in while talking with the family, and the side-by-side view once notes are in.
import { collection, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state } from './staff.js';
import { logActivity } from './staff-board.js';
import { personName } from './labels.js';
import { fmtDateTime } from './shared/dates.js';
import { readMeetFile } from './meet-file.js';
import { chooseFromDrive, driveReady, loadDrive } from './meet-drive.js';
import { readMeetNotes, mayBeSensitive } from './shared/meet-notes.js';
import { HABITS, SCORES, NOT_REACHED, QUESTION_TYPES, PACE, FOCUS, discStyle, noteId, noteProblems, summarize } from './shared/interview.js';

const AUTOSAVE_MS = 1500;
const nameOf = (a) => `${a.preferredName || a.firstName || ''} ${a.lastName || ''}`.trim();
const isMine = (a) => state.has('interviewer') && (a.interview?.interviewerEmails ?? []).includes(state.email);
const locked = () => state.settings.admissionLocked === true;

// The page being shown. Live data re-renders every view often, so an open page is
// left alone: redrawing it would wipe out what someone is typing.
let open = null; // { aid, root, stop?, timer?, dirty?, editing? }

export function stopInterviews() {
  if (!open) return;
  if (open.editing && open.dirty && state.me) save(open, 'draft').catch(() => toast('Your last change to the interview notes was not saved', 6000));
  clearTimeout(open.timer);
  open.stop?.();
  open.stopRecord?.();
  open = null;
}

export function renderInterviews(root) {
  const aid = decodeURIComponent((location.hash.split('/')[1] ?? ''));
  if (open && open.aid === aid && root.contains(open.el)) return;
  stopInterviews();
  root.dataset.view = 'interviews';
  if (!aid) { renderList(root); return; }
  const a = state.applicants.get(aid);
  if (!a) {
    root.innerHTML = '<div class="iv"><p><a href="#interviews">← All Interviews</a></p><p class="muted">Loading… If this stays here, this student isn\'t on your list.</p></div>';
    return;
  }
  root.innerHTML = '<div class="iv"><p class="muted">Loading…</p></div>';
  open = { aid, el: root.firstElementChild };
  mount(open, a).catch((e) => { if (open?.aid === aid) open.el.innerHTML = `<p><a href="#interviews">← All Interviews</a></p><p>These notes couldn't be opened: ${esc(e.message)}</p>`; });
}

// ------------------------------------------------------------------ list

function renderList(root) {
  const rows = [...state.applicants.values()].filter((a) => !a.archived && a.interview?.confirmedAt)
    .sort((x, y) => x.interview.confirmedAt.toMillis() - y.interview.confirmedAt.toMillis());
  root.innerHTML = `<div class="iv"><h2>Interviews</h2>
    <p class="muted small">Every question connects to the Wildewood Core of Learning. Each interviewer fills in their own notes, and sees the other person's only after submitting.</p>
    ${rows.length ? `<table class="board"><thead><tr><th>Student</th><th>Interview</th><th>Notes In</th><th></th></tr></thead><tbody>${rows.map((a) => {
    const from = a.interview.notesFrom ?? [];
    const who = a.interview.interviewerEmails ?? [];
    const mineNeeded = isMine(a) && !from.includes(state.email) && !locked();
    return `<tr><td><span class="name">${esc(nameOf(a))}</span><div class="small muted">Grade ${esc(a.gradeApplyingFor)}</div></td>
      <td>${esc(fmtDateTime(a.interview.confirmedAt))}</td>
      <td>${who.length ? who.map((e) => `<span class="badge ${from.includes(e) ? 'ok' : ''}">${esc(personName(e, state.staff))}${from.includes(e) ? ' ✓' : ''}</span>`).join('') : '<span class="small muted">No interviewers set</span>'}</td>
      <td><a class="btn small ${mineNeeded ? 'primary' : ''}" href="#interviews/${esc(a.id)}">${mineNeeded ? 'Take Notes' : 'Open'}</a></td></tr>`;
  }).join('')}</tbody></table>` : '<div class="panel"><p>No interviews are booked yet. They show up here once a time is confirmed on the Board.</p></div>'}</div>`;
}

// ------------------------------------------------------------------ open one student

async function mount(page, a) {
  const [guide, mine] = await Promise.all([
    getDoc(doc(db, 'interviewGuide/current')).then((s) => s.data() ?? null),
    isMine(a) ? getDocs(query(collection(db, 'interviewNotes'), where('applicantId', '==', a.id), where('interviewerEmail', '==', state.email))).then((s) => s.docs[0]?.data() ?? null) : null,
  ]);
  if (open !== page) return; // moved on while loading
  page.guide = guide;
  page.record = null;
  if (isMine(a) && mine?.status !== 'submitted' && !locked()) renderForm(page, a, guide, mine ?? {});
  else watchNotes(page, a);
  // Answers from Google Meet can arrive while someone is typing, so only those spots are redrawn.
  page.stopRecord = onSnapshot(doc(db, 'interviewRecords', a.id), (s) => { page.record = s.data() ?? null; showRecord(page, a); }, () => {});
}

const heading = (a) => `<p><a href="#interviews">← All Interviews</a></p>
  <h2>${esc(nameOf(a))}</h2><p class="muted small">Grade ${esc(a.gradeApplyingFor)} · ${esc(a.currentSchool ?? '')}${a.interview?.confirmedAt ? ` · ${esc(fmtDateTime(a.interview.confirmedAt))}` : ''}</p>`;

// ------------------------------------------------------------------ the form

const radios = (name, options, value) => `<div class="iv-pick">${options.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" ${String(value) === String(v) ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('')}</div>`;

function habitCard(h, g, note) {
  const qs = (g?.questions ?? []).map((q) => `<li><span class="badge ${q.type === 'disc' ? 'disc' : q.type === 'main' ? 'ok' : ''}">${esc(QUESTION_TYPES[q.type] ?? '')}</span>
    ${esc(q.text)}${q.followUp ? `<div class="small muted">Follow up: ${esc(q.followUp)}</div>` : ''}</li>`).join('');
  return `<section class="panel iv-card" data-habit="${h.key}"><h3>${esc(h.label)}</h3><p class="small muted">${esc(h.meaning)}</p>
    ${qs ? `<ul class="iv-qs">${qs}</ul>` : '<p class="small">No questions yet. The admin adds them in Admin, under Interview Questions.</p>'}
    ${g?.strong || g?.growing ? `<details class="small"><summary>What to Listen For</summary><p><b>Strong:</b> ${esc(g.strong ?? '')}</p><p><b>Still growing:</b> ${esc(g.growing ?? '')}</p></details>` : ''}
    <div data-said="${h.key}"></div>
    <label class="field"><span>Your Notes</span><textarea name="ev-${h.key}" rows="3" placeholder="Anything you want to remember">${esc(note.evidence?.[h.key] ?? '')}</textarea></label>
    <div class="small muted">Score</div>${radios(`sc-${h.key}`, [...Object.entries(SCORES).map(([k, v]) => [k, `${k} ${v}`]), [NOT_REACHED, "Didn't Get to It"]], note.scores?.[h.key])}</section>`;
}

function renderForm(page, a, guide, note) {
  page.editing = true;
  page.guideVersion = guide?.version ?? 0;
  page.el.innerHTML = `${heading(a)}
    <form id="iv-form" autocomplete="off">
      <div class="panel iv-card"><h3>Before You Start</h3>
        ${guide?.opening ? `<p class="iv-say">${esc(guide.opening)}</p>` : ''}
        <ul class="small"><li>Ask every <b>Main</b> question. Use the others as time allows.</li>
          <li>Score what they told you, not how smoothly they said it. Being shy, nervous or slow to answer isn't a low score.</li>
          <li>Leave out health details, diagnoses, religion, immigration and money. If a family brings up financial aid, say admissions will follow up, and don't write it here. The committee reads these notes.</li></ul></div>
      <div class="panel iv-card" data-meet></div>
      ${HABITS.map((h) => habitCard(h, guide?.habits?.[h.key], note)).join('')}
      <section class="panel iv-card"><h3>How They Like to Work (DiSC)</h3>
        <p class="small muted">Never scored. No style is better than another. It helps us teach and welcome this student. Go by their answers to the DiSC questions.</p>
        <div class="small muted">Pace</div>${radios('pace', [...Object.entries(PACE), ['', 'Not Sure']], note.style?.pace ?? '')}
        <div class="small muted" style="margin-top:8px">Focus</div>${radios('focus', [...Object.entries(FOCUS), ['', 'Not Sure']], note.style?.focus ?? '')}
        <p class="small" id="iv-style"></p>
        <label class="field"><span>What Would Help Them Do Well Here?</span><textarea name="styleNotes" rows="2">${esc(note.styleNotes ?? '')}</textarea></label></section>
      <section class="panel iv-card"><h3>Wrap Up</h3>
        ${guide?.closing ? `<p class="iv-say">${esc(guide.closing)}</p>` : ''}
        <label class="check"><input type="checkbox" name="referenceAsked" ${note.referenceAsked ? 'checked' : ''}> Asked for a teacher, coach or mentor reference</label>
        <label class="field"><span>Reference Name and How to Reach Them</span><input type="text" name="referenceContact" value="${esc(note.referenceContact ?? '')}"></label>
        <label class="check"><input type="checkbox" name="iepExplained" ${note.iepExplained ? 'checked' : ''}> Explained how to share an IEP or 504 plan, if they have one (don't write the details here)</label>
        <label class="field"><span>Anything Else the Committee Should Know</span><textarea name="overall" rows="3">${esc(note.overall ?? '')}</textarea></label></section>
      <div class="iv-bar"><span class="small" id="iv-status" role="status">${note.status ? 'Draft saved' : 'Saves as you type. Only you can see a draft.'}</span>
        <span class="small muted" id="iv-count"></span><button class="btn primary">Submit Notes</button></div>
    </form>`;
  const form = $('#iv-form', page.el);
  const refresh = () => {
    const n = collect(page);
    const style = discStyle(n.style);
    $('#iv-style', page.el).innerHTML = style ? `Leans <b>${esc(style)}</b>. A starting point, not a test result.` : '';
    $('#iv-count', page.el).textContent = `${Object.keys(n.scores).length} of ${HABITS.length} habits scored`;
  };
  refresh();
  const changed = () => {
    page.dirty = true;
    refresh();
    status(page, navigator.onLine ? 'Saving…' : 'No internet. Keep this page open and it will save when you\'re back online.');
    clearTimeout(page.timer);
    page.timer = setTimeout(() => save(page, 'draft').catch((e) => status(page, `Not saved: ${e.message}`)), AUTOSAVE_MS);
  };
  form.addEventListener('input', changed);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const problems = noteProblems(collect(page), page.record?.answers);
    if (problems.length) { alert(`Before you submit:\n\n${problems.map((p) => `• ${p}`).join('\n')}`); return; }
    if (!confirm('Submit these notes? You can\'t change them afterward unless the admin sends them back. You\'ll then see the other interviewer\'s notes, if they\'re in.')) return;
    clearTimeout(page.timer);
    const btn = $('.iv-bar button', page.el);
    btn.disabled = true;
    try {
      await save(page, 'submitted');
      page.editing = false;
      toast('Notes submitted');
      watchNotes(page, state.applicants.get(page.aid) ?? a);
    } catch (err) { btn.disabled = false; status(page, `Not submitted: ${err.message}`); }
  };
}

const status = (page, text) => { const el = $('#iv-status', page.el); if (el) el.textContent = text; };

function collect(page) {
  const f = $('#iv-form', page.el).elements;
  const scores = {}; const evidence = {};
  for (const h of HABITS) {
    if (f[`sc-${h.key}`].value !== '') scores[h.key] = Number(f[`sc-${h.key}`].value);
    evidence[h.key] = f[`ev-${h.key}`].value.trim();
  }
  return {
    scores, evidence, style: { pace: f.pace.value || null, focus: f.focus.value || null }, styleNotes: f.styleNotes.value.trim(),
    overall: f.overall.value.trim(), referenceAsked: f.referenceAsked.checked, referenceContact: f.referenceContact.value.trim(), iepExplained: f.iepExplained.checked,
  };
}

async function save(page, newStatus) {
  const data = {
    ...collect(page), applicantId: page.aid, interviewerEmail: state.email, status: newStatus, guideVersion: page.guideVersion,
    updatedAt: serverTimestamp(), ...(newStatus === 'submitted' ? { submittedAt: serverTimestamp() } : {}),
  };
  page.dirty = false;
  try { await setDoc(doc(db, 'interviewNotes', noteId(page.aid, state.email)), data); } catch (e) { page.dirty = true; throw e; }
  if (!page.dirty) status(page, `Draft saved at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
}

window.addEventListener('beforeunload', (e) => { if (open?.editing && open.dirty) e.preventDefault(); });

// ------------------------------------------------------------------ answers from Google Meet

function canChangeRecord(page, a) {
  if (locked()) return false;
  return state.has('admin') || (isMine(a) && (page.editing || !page.record));
}

const meetPanel = (page, a) => {
  const r = page.record;
  const can = canChangeRecord(page, a);
  if (!r && !can) return '';
  return `<h3>Answers From Google Meet</h3>
    <p class="small muted">${r ? `Added by ${esc(personName(r.savedBy, state.staff))}. Shown under each habit${page.editing ? ', and shared with the other interviewer' : ''}.`
    : 'After the call, add the Google Meet transcript here. What the student said is filled in under each habit, and you check it before it saves. Scores stay up to you.'}</p>
    ${can ? `<button type="button" class="btn small ${r ? '' : 'primary'}" data-meet-open>${r ? 'Change the Answers' : 'Add Google Meet Notes'}</button>` : ''}`;
};

function showRecord(page, a) {
  if (open !== page) return;
  if (!page.editing) { page.redraw?.(); return; }
  for (const h of HABITS) {
    const said = page.record?.answers?.[h.key];
    $(`[data-said="${h.key}"]`, page.el).innerHTML = said ? `<div class="small muted">What They Said (Google Meet)</div><div class="iv-said">${esc(said)}</div>` : '';
  }
  fillMeetPanel(page, a);
}

function fillMeetPanel(page, a) {
  const el = $('[data-meet]', page.el);
  if (!el) return;
  el.innerHTML = meetPanel(page, a);
  el.classList.toggle('hidden', !el.innerHTML);
  const b = $('[data-meet-open]', el);
  if (b) b.onclick = () => openMeet(page, a);
}

function openMeet(page, a) {
  const d = document.createElement('dialog');
  d.className = 'form-dialog wide';
  const had = page.record?.answers;
  d.innerHTML = `<form><h2>Google Meet Notes: ${esc(nameOf(a))}</h2>
    <fieldset><legend>Add the Meeting</legend>
      <p class="small">${driveReady ? 'Pick the transcript from your Google Drive. The tracker can only open the file you pick. Or download it as Microsoft Word from Google Docs and choose that file.' : 'Open the transcript in Google Docs, choose <b>File, Download, Microsoft Word</b>, then pick that file here.'} The full transcript works better than Google's short summary.</p>
      <p>${driveReady ? '<button type="button" class="btn small primary" data-drive>Choose From Google Drive</button> ' : ''}<label class="btn small">Choose a File<input type="file" class="hidden" data-file accept=".docx,.txt,.md"></label> <span class="small muted" data-fname></span></p>
      <details class="small"><summary>Or Paste the Text</summary><label class="field"><span>Meeting Text</span><textarea rows="4" data-paste></textarea></label><p><button type="button" class="btn small" data-read>Fill In the Answers</button></p></details>
      <p class="small muted">The file is read on this computer. Only the answers you save below are kept.</p></fieldset>
    <div data-review class="${had ? '' : 'hidden'}">
      <p class="small" data-result role="status"></p>
      <p class="small">Read through each answer and fix anything in the wrong place. Take out health, diagnoses, religion, immigration and money.</p>
      ${HABITS.map((h) => `<label class="field" data-box="${h.key}"><span>${esc(h.label)}</span><textarea rows="3" name="${h.key}">${esc(had?.[h.key] ?? '')}</textarea><span class="small iv-flag hidden">May mention health, money or another private topic. Check before saving.</span></label>`).join('')}
      <div data-unplaced></div>
      <label class="check"><input type="checkbox" name="agreed" ${had ? 'checked' : ''}> The family knew Google Meet was taking notes and said yes</label>
    </div>
    <p class="small" data-err role="alert" style="color:var(--danger)"></p>
    <div class="dialog-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary ${had ? '' : 'hidden'}" data-save>Save Answers</button></div></form>`;
  document.body.append(d);
  const f = $('form', d);
  let extra = [];
  const flag = () => HABITS.forEach((h) => $('.iv-flag', $(`[data-box="${h.key}"]`, d)).classList.toggle('hidden', !mayBeSensitive(f.elements[h.key].value)));
  const showExtra = () => {
    $('[data-unplaced]', d).innerHTML = extra.length ? `<details><summary>Not Placed (${extra.length})</summary><p class="small muted">Small talk, the family's questions, or answers that didn't match a question. Anything left here isn't saved.</p>
      ${extra.map((t, i) => `<div class="iv-extra"><div class="small">${esc(t)}</div><select data-move="${i}" aria-label="Move this to a habit"><option value="">Leave Out</option>${HABITS.map((h) => `<option value="${h.key}">${esc(h.label)}</option>`).join('')}</select></div>`).join('')}</details>` : '';
  };
  const fill = (text) => {
    $('[data-err]', d).textContent = '';
    const staffNames = (a.interview?.interviewerEmails ?? []).concat(state.email).map((e) => personName(e, state.staff));
    const r = readMeetNotes(text, page.guide, staffNames);
    if (r.kind === 'empty') { $('[data-err]', d).textContent = "There's no text in that file."; return; }
    if (HABITS.some((h) => f.elements[h.key].value.trim()) && !confirm('Replace the answers below with the ones from this meeting?')) return;
    for (const h of HABITS) f.elements[h.key].value = r.answers[h.key] ?? '';
    extra = r.unplaced;
    const n = Object.keys(r.answers).length;
    $('[data-result]', d).innerHTML = `<b>Filled in ${n} of ${HABITS.length} habits.</b>${r.kind === 'notes' ? ' This looks like a summary, not a transcript, so more may need placing by hand.' : ''}${n < HABITS.length ? ` Not found: ${esc(HABITS.filter((h) => !r.answers[h.key]).map((h) => h.label).join('; '))}. Look under Not Placed, or at the end of the answer before it.` : ''}`;
    $('[data-review]', d).classList.remove('hidden'); $('[data-save]', d).classList.remove('hidden');
    f.elements.agreed.checked = false;
    flag(); showExtra();
    if (n < HABITS.length) $('[data-unplaced] details', d)?.setAttribute('open', '');
  };
  $('[data-file]', d).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    $('[data-fname]', d).textContent = file.name;
    try { fill(await readMeetFile(file)); } catch (err) { $('[data-err]', d).textContent = err.message; }
    e.target.value = '';
  };
  // Google's file picker can't be clicked while this pop-up is open, so step aside for it.
  let aside = false;
  const stepAside = async (run) => {
    aside = true;
    d.close();
    try { return await run(); } finally {
      aside = false;
      if (open === page && d.isConnected) d.showModal(); else d.remove();
    }
  };
  if (driveReady) {
    loadDrive().catch(() => {});
    const b = $('[data-drive]', d);
    b.onclick = async () => {
      $('[data-err]', d).textContent = '';
      b.disabled = true;
      try {
        const got = await chooseFromDrive(state.email, stepAside);
        if (got && d.isConnected) { $('[data-fname]', d).textContent = got.name; fill(got.text); }
      } catch (err) { $('[data-err]', d).textContent = err.message; }
      b.disabled = false;
    };
  }
  $('[data-read]', d).onclick = () => fill($('[data-paste]', d).value);
  d.addEventListener('input', flag);
  d.addEventListener('change', (e) => {
    const s = e.target.closest('[data-move]');
    if (!s?.value) return;
    const box = f.elements[s.value];
    box.value = [box.value.trim(), extra[s.dataset.move]].filter(Boolean).join('\n');
    extra.splice(Number(s.dataset.move), 1);
    flag(); showExtra();
    $('[data-unplaced] details', d)?.setAttribute('open', '');
  });
  d.addEventListener('close', () => { if (!aside && !d.open) d.remove(); });
  $('[data-close]', d).onclick = () => d.close();
  flag();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('[data-err]', d);
    const answers = Object.fromEntries(HABITS.map((h) => [h.key, f.elements[h.key].value.trim()]).filter(([, v]) => v));
    if (!f.elements.agreed.checked) { err.textContent = 'Check the box to confirm the family agreed to note-taking.'; return; }
    if (!Object.keys(answers).length && !had) { err.textContent = 'There are no answers to save yet.'; return; }
    const btn = $('[data-save]', d);
    btn.disabled = true;
    try {
      await setDoc(doc(db, 'interviewRecords', a.id), { applicantId: a.id, answers, familyAgreed: true, guideVersion: page.guide?.version ?? 0, savedBy: state.email, savedAt: serverTimestamp() });
      d.close();
      toast('Answers saved');
      logActivity(a.id, 'interviewRecordSaved').catch(() => {});
    } catch (x) { btn.disabled = false; err.textContent = `Not saved: ${x.message}`; }
  };
  d.showModal();
}

// ------------------------------------------------------------------ submitted notes, side by side

function watchNotes(page, a) {
  page.stop?.();
  page.stop = onSnapshot(query(collection(db, 'interviewNotes'), where('applicantId', '==', a.id), where('status', '==', 'submitted')), (s) => {
    const notes = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((x, y) => x.interviewerEmail.localeCompare(y.interviewerEmail));
    page.redraw = () => { renderNotes(page, a, notes); fillMeetPanel(page, a); };
    page.redraw();
  }, () => { page.el.innerHTML = `${heading(a)}<div class="panel"><p>You don't have access to these interview notes.</p></div>`; });
}

function renderNotes(page, a, notes) {
  const who = (e) => esc(personName(e, state.staff));
  const waiting = (a.interview?.interviewerEmails ?? []).filter((e) => !notes.some((n) => n.interviewerEmail === e));
  const wait = waiting.length ? `<p class="small muted">Still waiting for: ${waiting.map(who).join(', ')}</p>` : '';
  const said = page.record?.answers;
  const meet = '<div class="panel iv-card" data-meet></div>';
  if (!notes.length && said) {
    page.el.innerHTML = `${heading(a)}${meet}${wait}<div class="panel">${HABITS.map((h) => `<h3>${esc(h.label)}</h3><p class="iv-ev">${esc(said[h.key] || 'Didn\'t come up')}</p>`).join('')}</div>`;
    return;
  }
  if (!notes.length) { page.el.innerHTML = `${heading(a)}${meet}<div class="panel"><p>No interview notes have been submitted yet.</p>${wait}</div>`; return; }
  const sum = summarize(notes);
  const avg = (n) => (n === null ? '–' : n.toFixed(1));
  const col = (html) => (said ? `<td class="small">${html}</td>` : '');
  page.el.innerHTML = `${heading(a)}${meet}${wait}
    <div class="iv-scroll"><table class="board iv-table"><thead><tr><th>Core of Learning</th>${said ? '<th>What They Said</th>' : ''}${notes.map((n) => `<th>${who(n.interviewerEmail)}</th>`).join('')}<th>Average</th></tr></thead><tbody>
      ${sum.rows.map((r) => `<tr><td><b>${esc(r.label)}</b>${r.talk ? '<br><span class="badge warn">Far Apart: Talk It Over</span>' : ''}</td>${col(`<div class="iv-ev iv-long">${esc(said?.[r.key] ?? '–')}</div>`)}
        ${notes.map((n) => { const s = n.scores?.[r.key]; return `<td>${s ? `<b>${s}</b> ${esc(SCORES[s])}` : '<span class="muted">Didn\'t get to it</span>'}<div class="small iv-ev">${esc(n.evidence?.[r.key] ?? '')}</div></td>`; }).join('')}
        <td><b>${avg(r.average)}</b></td></tr>`).join('')}
      <tr><td><b>Overall</b></td>${col('')}${notes.map((n) => `<td class="small iv-ev">${esc(n.overall || '–')}</td>`).join('')}<td><b>${avg(sum.average)}</b> of 4</td></tr>
      <tr><td><b>How They Like to Work</b><div class="small muted">DiSC. Not scored, and not a reason to admit or turn down.</div></td>${col('')}
        ${notes.map((n) => `<td class="small">${esc(discStyle(n.style) ? `Leans ${discStyle(n.style)}` : 'Not sure')}<div class="iv-ev">${esc(n.styleNotes ?? '')}</div></td>`).join('')}<td></td></tr>
      <tr><td><b>Reference</b></td>${col('')}${notes.map((n) => `<td class="small">${esc(n.referenceContact || (n.referenceAsked ? 'Asked, no name yet' : 'Not asked'))}</td>`).join('')}<td></td></tr>
      ${state.has('admin') && !locked() ? `<tr><td></td>${col('')}${notes.map((n) => `<td><button class="btn small" data-reopen="${esc(n.id)}">Send Back for Changes</button></td>`).join('')}<td></td></tr>` : ''}
    </tbody></table></div>`;
  $$('[data-reopen]', page.el).forEach((b) => b.onclick = async () => {
    if (!confirm('Send these notes back so the interviewer can change them? The change is logged.')) return;
    try {
      await updateDoc(doc(db, 'interviewNotes', b.dataset.reopen), { status: 'draft' });
      await logActivity(a.id, 'interviewNotesReopened');
      toast('Sent back');
    } catch (e) { toast(`Not saved: ${e.message}`, 6000); }
  });
}
