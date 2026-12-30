// Admin panel for the interview questions. They are kept in the database, not in
// the code, because the code is public and families could read them ahead of time.
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state } from './staff.js';
import { HABITS, QUESTION_TYPES, guideProblems } from './shared/interview.js';

export async function renderInterviewGuide(el) {
  el.innerHTML = '<h3>Interview Questions</h3><p class="small muted">Loading…</p>';
  const guide = (await getDoc(doc(db, 'interviewGuide/current')).catch(() => null))?.data() ?? null;
  const count = HABITS.reduce((n, h) => n + (guide?.habits?.[h.key]?.questions?.length ?? 0), 0);
  el.innerHTML = `<h3>Interview Questions</h3>
    <p class="small muted">Grouped by the Core of Learning. Only staff and committee members can read these.</p>
    <div class="need"><div>${guide ? `${count} questions<div class="due">Version ${esc(guide.version)}</div>` : 'No questions yet<div class="due">Interviewers see an empty guide until you add some</div>'}</div>
      <div class="need-actions"><label class="btn small">Load from a File<input type="file" class="hidden" id="ig-file" accept="application/json,.json"></label><button class="btn small" id="ig-edit">Edit</button></div></div>`;
  $('#ig-edit', el).onclick = () => edit(el, guide, guide?.version ?? 0);
  $('#ig-file', el).onchange = async (e) => {
    try {
      const loaded = JSON.parse(await e.target.files[0].text());
      if (!loaded?.habits) throw new Error();
      edit(el, loaded, guide?.version ?? 0);
    } catch { toast('That file isn\'t an interview question file', 5000); }
    e.target.value = '';
  };
}

const row = (q = { type: 'main', text: '', followUp: '' }) => `<div class="ig-q">
  <select aria-label="Kind of question">${Object.entries(QUESTION_TYPES).map(([k, v]) => `<option value="${k}" ${q.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
  <div><textarea rows="2" data-text aria-label="Question" placeholder="Question">${esc(q.text ?? '')}</textarea>
    <input type="text" data-follow aria-label="Follow-up" placeholder="Follow-up (optional)" value="${esc(q.followUp ?? '')}"></div>
  <button type="button" class="btn link small" data-remove>Remove</button></div>`;

function edit(el, guide, version) {
  const d = document.createElement('dialog');
  d.className = 'form-dialog wide';
  d.innerHTML = `<form><h2>Interview Questions</h2>
    <p class="small muted">Nothing changes for interviewers until you save.</p>
    <label class="field"><span>What to Say at the Start</span><textarea name="opening" rows="3">${esc(guide?.opening ?? '')}</textarea></label>
    ${HABITS.map((h) => { const g = guide?.habits?.[h.key] ?? {}; return `<fieldset data-h="${h.key}"><legend>${esc(h.label)}</legend>
      <p class="small muted">${esc(h.meaning)}</p><div data-qs>${(g.questions?.length ? g.questions : [undefined]).map((q) => row(q)).join('')}</div>
      <p><button type="button" class="btn small" data-add>Add a Question</button></p>
      <label class="field"><span>What Strong Sounds Like</span><textarea data-strong rows="2">${esc(g.strong ?? '')}</textarea></label>
      <label class="field"><span>What Still Growing Sounds Like</span><textarea data-growing rows="2">${esc(g.growing ?? '')}</textarea></label></fieldset>`; }).join('')}
    <label class="field"><span>What to Say at the End</span><textarea name="closing" rows="3">${esc(guide?.closing ?? '')}</textarea></label>
    <p class="small" data-err role="alert" style="color:var(--danger)"></p>
    <div class="dialog-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save Questions</button></div></form>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) d.close();
    if (e.target.closest('[data-remove]')) e.target.closest('.ig-q').remove();
    if (e.target.closest('[data-add]')) $('[data-qs]', e.target.closest('fieldset')).insertAdjacentHTML('beforeend', row());
  });
  d.showModal();
  const f = $('form', d);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const next = {
      opening: f.elements.opening.value.trim(), closing: f.elements.closing.value.trim(), version: version + 1,
      habits: Object.fromEntries($$('fieldset', d).map((s) => [s.dataset.h, {
        questions: $$('.ig-q', s).map((q) => ({ type: $('select', q).value, text: $('[data-text]', q).value.trim(), followUp: $('[data-follow]', q).value.trim() })),
        strong: $('[data-strong]', s).value.trim(), growing: $('[data-growing]', s).value.trim(),
      }])),
      savedBy: state.email, savedAt: serverTimestamp(),
    };
    const problems = guideProblems(next);
    if (problems.length) { alert(problems.join('\n')); return; }
    // Each version is kept, so old notes can always be matched to the questions asked.
    const batch = writeBatch(db);
    batch.set(doc(db, 'interviewGuide', `v${next.version}`), next);
    batch.set(doc(db, 'interviewGuide/current'), next);
    try { await batch.commit(); toast(`Saved version ${next.version}`); d.close(); renderInterviewGuide($('#guide-panel') ?? el); } catch (err) { $('[data-err]', d).textContent = `Not saved: ${err.message}`; }
  };
}
