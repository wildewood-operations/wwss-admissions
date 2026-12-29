// Admin panels for the need-blind lock and the consent forms.
import {
  collection, doc, getDocs, onSnapshot, updateDoc, writeBatch, serverTimestamp,
} from 'firebase/firestore';
import { db } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { state } from './staff.js';
import { logActivity } from './staff-board.js';
import { PORTAL_FORMS, RELEASE } from './shared/enrollment.js';
import { lockBlockers } from './shared/lock.js';
import { CONSENT_DRAFTS } from './consent-drafts.js';

// ------------------------------------------------------------------ need-blind lock

export function renderLock(el) {
  const locked = state.settings.admissionLocked === true;
  el.innerHTML = `<h3>Need-Blind Lock</h3>
    <p class="small">${locked
    ? '<span class="badge ok">Locked</span> Votes, vetoes and decisions are frozen. The aid committee can open aid files for admitted students.'
    : '<span class="badge warn">Not locked</span> Voting and the veto are open. The aid committee can\'t open any aid file.'}</p>
    <button class="btn" id="lock-btn">${locked ? 'Unlock…' : 'Lock admission decisions…'}</button>
    <div id="lock-msg" class="small"></div>`;
  $('#lock-btn', el).onclick = async () => {
    try {
      if (locked) await unlock(); else await lock($('#lock-msg', el));
    } catch (e) { toast(`Not saved: ${e.message}`, 6000); }
  };
}

async function lock(msg) {
  const snap = await getDocs(collection(db, 'admissionDecisions'));
  const blockers = lockBlockers([...state.applicants.values()], Object.fromEntries(snap.docs.map((d) => [d.id, d.data()])));
  if (blockers.length) {
    msg.innerHTML = `<p><b>Can't lock yet:</b></p><ul>${blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`;
    return;
  }
  if (!confirm('Lock all admission decisions? No more votes, vetoes or changes. The aid committee can then open aid files for admitted students.')) return;
  await updateDoc(doc(db, 'settings/cycle'), { admissionLocked: true, unlockReason: '', lockedAt: serverTimestamp(), lockedBy: state.email });
  await logActivity(null, 'admissionLocked');
  toast('Admission decisions locked');
}

async function unlock() {
  const reason = prompt('Unlocking reopens votes and the veto after the aid committee may already have seen aid files. Why is it needed? (Logged, 10 characters or more)');
  if (reason === null) return;
  if (reason.trim().length < 10) { toast('Please write a fuller reason'); return; }
  await updateDoc(doc(db, 'settings/cycle'), { admissionLocked: false, unlockReason: reason.trim(), unlockedAt: serverTimestamp(), unlockedBy: state.email });
  await logActivity(null, 'admissionUnlocked', { reason: reason.trim() });
  toast('Unlocked. Aid files are closed to the aid committee again.');
}

// ------------------------------------------------------------------ consent forms

let forms = {};
let stop = null;

export function stopConsentForms() { stop?.(); stop = null; }

export function renderConsentForms(el) {
  el.innerHTML = `<h3>Consent Forms</h3>
    <p class="small muted">Families see a form only after you publish it. New wording always becomes a new version, and each signature keeps the version that was signed. Media, trips, transportation and AI consents are planned for Canopy.</p>
    <div id="cf-list"></div>`;
  stopConsentForms();
  stop = onSnapshot(collection(db, 'consentForms'), (s) => {
    forms = Object.fromEntries(s.docs.map((d) => [d.id, d.data()]));
    const list = $('#cf-list');
    if (!list) return;
    list.innerHTML = PORTAL_FORMS.map((f) => {
      const p = forms[f.key];
      return `<div class="need"><div>${esc(p?.title ?? f.label)}<div class="due">${p ? `Version ${esc(p.version)} · ${f.key === RELEASE ? 'Signed first, before transcripts are requested' : p.required ? 'Required to enroll' : 'Optional'}` : f.key === RELEASE ? 'Not published. No transcript can be requested until it is.' : 'Families can\'t see this yet'}</div></div>
        <div class="need-actions">${p ? '<span class="badge ok">Published</span>' : '<span class="badge warn">Draft</span>'}<button class="btn small" data-cf="${f.key}">Edit</button></div></div>`;
    }).join('');
    $$('[data-cf]', list).forEach((b) => b.onclick = () => editForm(b.dataset.cf));
  }, (e) => console.warn('consentForms', e.message));
}

function editForm(key) {
  const def = PORTAL_FORMS.find((f) => f.key === key);
  const p = forms[key];
  const d = document.createElement('dialog');
  d.className = 'form-dialog wide';
  d.innerHTML = `<form><h2>${esc(def.label)}</h2>
    ${p ? '' : '<p class="badge warn" style="display:block;white-space:normal;padding:8px 10px">This is starter wording. Fill in anything in [brackets] and have your attorney review it before you publish.</p>'}
    <label class="field"><span>Title families see</span><input type="text" name="title" required value="${esc(p?.title ?? def.label)}"></label>
    <label class="field"><span>Wording</span><textarea name="body" required rows="12">${esc(p?.body ?? CONSENT_DRAFTS[key])}</textarea></label>
    <label class="check ${key === RELEASE ? 'hidden' : ''}"><input type="checkbox" name="required" ${key === RELEASE || (p?.required ?? def.required) ? 'checked' : ''}> Required to enroll (families can't decline)</label>
    ${p ? '<label class="check"><input type="checkbox" name="resign"> If I changed the wording, ask families who already answered to sign again</label>' : ''}
    <div class="dialog-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${p ? 'Save' : 'Publish'}</button></div></form>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  $('[data-close]', d).onclick = () => d.close();
  d.showModal();
  const f = $('form', d);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const title = f.elements.title.value.trim();
    const body = f.elements.body.value.trim();
    if (/\[[^\]]+\]/.test(body)) { toast('Fill in the parts in [brackets] first', 5000); return; }
    const reworded = !p || p.title !== title || p.body !== body;
    const version = reworded ? (p?.version ?? 0) + 1 : p.version;
    const minVersion = !p ? 1 : reworded && f.elements.resign.checked ? version : p.minVersion;
    const batch = writeBatch(db);
    const ref = doc(db, 'consentForms', key);
    if (reworded) batch.set(doc(ref, 'versions', String(version)), { title, body, version, publishedBy: state.email, publishedAt: serverTimestamp() });
    batch.set(ref, { title, body, version, minVersion, required: f.elements.required.checked, updatedAt: serverTimestamp(), updatedBy: state.email });
    try {
      await batch.commit();
      toast(reworded ? `Published version ${version}` : 'Saved');
      d.close();
    } catch (err) { toast(`Not saved: ${err.message}`, 6000); }
  };
}
