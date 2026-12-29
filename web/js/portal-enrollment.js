// The family side of enrollment: checklist card, health questions and consent
// signing. Shown only after an admitted decision is released (the server opens
// /enrollments). The forms are <dialog>s outside #app, so live updates that
// redraw the page never wipe what a parent is typing.
import {
  collection, doc, query, where, onSnapshot, addDoc, setDoc, serverTimestamp,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { db, storage } from './fb.js';
import { $, $$, esc, toast } from './dom.js';
import { fmtDate } from './shared/dates.js';
import { HEALTH_ITEMS, CONSENT_FORMS, RELEASE, latestConsent, consentStatus } from './shared/enrollment.js';

const E = { lists: new Map(), forms: {}, email: null };
const of = (name, k) => (E.lists.get(`${name}/${k.familyId}`) ?? []).filter((d) => d.applicantId === k.applicantId || d.id === k.applicantId);

export function watchEnrollment(familyIds, email, onChange) {
  E.email = email;
  E.lists.clear();
  const warn = (e) => console.warn('enrollment', e.code, e.message);
  const unsubs = [onSnapshot(collection(db, 'consentForms'), (s) => {
    E.forms = Object.fromEntries(s.docs.map((d) => [d.id, d.data()]));
    onChange();
  }, warn)];
  for (const fid of familyIds) {
    for (const name of ['enrollments', 'healthRecords', 'enrollmentDocuments', 'consents']) {
      unsubs.push(onSnapshot(query(collection(db, name), where('familyId', '==', fid)), (s) => {
        E.lists.set(`${name}/${fid}`, s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })));
        onChange();
      }, warn));
    }
  }
  return unsubs;
}

const BADGE = { done: ['ok', 'Done'], review: ['warn', 'Received, being checked'], notReady: ['', 'Coming soon'] };
const badge = (s) => (BADGE[s] ? `<span class="badge ${BADGE[s][0]}">${BADGE[s][1]}</span>` : '');
const uploadBtn = (kind, label = 'Upload') => `<label class="btn small">${label}<input type="file" class="hidden" data-enroll-upload="${kind}" accept="application/pdf,image/*,.docx"></label>`;
const row = (label, sub, right) => `<div class="need"><div><div>${label}</div>${sub ? `<div class="due">${sub}</div>` : ''}</div><div class="need-actions">${right}</div></div>`;

/** The records release: a card at the very top until it is signed, then a line under Documents. */
export function release(k) {
  const form = E.forms[RELEASE];
  const c = latestConsent(of('consents', k), RELEASE);
  const st = consentStatus(form, c);
  if (st === 'agreed') {
    return { top: '', line: `<div class="need"><div>${esc(form.title)}<div class="due">Signed by ${esc(c.signerName)}, ${esc(fmtDate(c.signedAt))}</div></div>
      <button class="btn small" data-consent="${RELEASE}">View</button></div>` };
  }
  return { line: '', top: `<div class="card start"><h2>Start Here: Records Release</h2>
    <p>${k.recordsFrom === 'family' ? 'Please read and sign this before anything else.' : `We need your signature before we can ask ${esc(k.firstName)}'s school for the transcript.`}</p>
    ${st === 'notReady' ? '<p class="small muted">This form is coming soon. Please check back.</p>'
    : `<button class="btn primary" data-consent="${RELEASE}">Read and Sign</button>`}</div>` };
}

/** Deposit terms stay hidden until the admin marks them final. */
function depositTerms(s) {
  if (s.depositTermsFinal !== true || !s.depositAmount) return 'The amount and how to pay are in your contract';
  return [`$${esc(Number(s.depositAmount).toLocaleString('en-US'))}`, 'counts toward tuition',
    s.depositRefundUntil ? `refundable until ${esc(fmtDate(s.depositRefundUntil))}` : ''].filter(Boolean).join(', ');
}

export function enrollmentCard(k, settings) {
  const e = of('enrollments', k)[0];
  if (!e?.open) return '';
  const docs = of('enrollmentDocuments', k);
  const health = of('healthRecords', k)[0];
  const consents = of('consents', k);
  // A returned upload's message shows until a newer copy of the same form arrives.
  const returned = (kind) => {
    const latest = docs.filter((d) => d.kind === kind).sort((a, b) => (b.at?.seconds ?? 0) - (a.at?.seconds ?? 0))[0];
    return latest?.reviewStatus === 'needsChanges'
      ? `<span style="color:var(--danger)">Please send a new copy${latest.reviewNote ? `: ${esc(latest.reviewNote)}` : ''}</span>` : '';
  };
  const s = e.items;
  const due = settings.depositDeadline ? `Due ${esc(fmtDate(settings.depositDeadline))}` : '';

  const healthRow = (h) => {
    if (h.key === 'allergies' || h.key === 'contacts') {
      return row(h.label, h.key === 'contacts' ? 'Two people we can call' : 'Or tell us there are none',
        `${badge(s[h.key])}<button class="btn small" data-health>${s[h.key] === 'done' ? 'Edit' : 'Fill in'}</button>`);
    }
    const none = h.key === 'medication' && health?.medicationNone === true;
    const sub = returned(h.key) || (none ? 'No medication at school' : h.key === 'medication' ? 'Only if your student takes medication at school' : '');
    return row(h.label, sub, `${badge(s[h.key])}${none ? '' : uploadBtn(h.key, s[h.key] === 'done' ? 'Add another' : 'Upload')}${
      h.key === 'medication' && s.medication !== 'done' ? '<button class="btn small" data-nomeds>None needed</button>' : ''}`);
  };

  const consentRow = (f) => {
    const form = E.forms[f.key];
    const c = latestConsent(consents, f.key);
    const st = consentStatus(form, c);
    if (st === 'notReady') return row(esc(f.label), '', badge('notReady'));
    const answered = st === 'agreed' || st === 'declined';
    const sub = answered
      ? `${st === 'agreed' ? 'Agreed' : 'Declined'} by ${esc(c.signerName)}, ${esc(fmtDate(c.signedAt))} (version ${esc(c.formVersion)})`
      : form.required ? 'Required to enroll' : 'Optional: you can agree or decline';
    return row(esc(form.title), sub, `${answered ? `<span class="badge ${st === 'agreed' ? 'ok' : ''}">${st === 'agreed' ? 'Agreed' : 'Declined'}</span>` : ''}
      <button class="btn small ${answered ? '' : 'primary'}" data-consent="${f.key}">${answered ? 'View or change' : 'Read and answer'}</button>`);
  };

  return `<div class="card" id="enrollment"><h2>Enrollment Checklist</h2>
    <p class="${e.complete ? 'allset' : 'small muted'}">${e.complete ? 'Everything is in. Thank you!' : `${e.outstanding} item${e.outstanding === 1 ? '' : 's'} left`}</p>
    <h3 class="group">Contract and Deposit</h3>
    ${row('Enrollment contract', returned('contract') || (s.contract === 'todo' ? 'We\'ll send you the contract. Sign it, then upload it here.' : ''),
    `${badge(s.contract)}${s.contract === 'todo' ? uploadBtn('contract', 'Upload signed copy') : ''}`)}
    ${row('Deposit', [due, s.deposit === 'done' ? '' : depositTerms(settings)].filter(Boolean).join('. '), badge(s.deposit) || '<span class="badge">Not received yet</span>')}
    <h3 class="group">Health Records</h3>
    <p class="small muted">Only staff responsible for student health can see these. They have no part in admission decisions.</p>
    ${HEALTH_ITEMS.map(healthRow).join('')}
    ${CONSENT_FORMS.length ? '<h3 class="group">Consent Forms</h3>' : ''}
    ${CONSENT_FORMS.some((f) => E.forms[f.key]?.required === false) ? '<p class="small muted">Declining an optional form never affects your student\'s enrollment.</p>' : ''}
    ${CONSENT_FORMS.map(consentRow).join('')}</div>`;
}

export function wireEnrollment(k) {
  $$('[data-consent]').forEach((b) => b.onclick = () => consentDialog(k, b.dataset.consent));
  const card = $('#enrollment');
  if (!card) return;
  $$('[data-enroll-upload]', card).forEach((i) => i.addEventListener('change', () => upload(k, i)));
  $$('[data-health]', card).forEach((b) => b.onclick = () => healthDialog(k));
  $('[data-nomeds]', card)?.addEventListener('click', () => saveHealth(k, { medicationNone: true }));
}

async function upload(k, input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) { toast('That file is over 25 MB. Try a smaller scan or photo.'); return; }
  const kind = input.dataset.enrollUpload;
  const group = kind === 'contract' ? 'contract' : 'health';
  const storagePath = `enrollment/${k.familyId}/${k.applicantId}/${group}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
  toast('Uploading…', 60000);
  try {
    await uploadBytes(ref(storage, storagePath), file, { contentType: file.type || 'application/octet-stream' });
    await addDoc(collection(db, 'enrollmentDocuments'), {
      familyId: k.familyId, applicantId: k.applicantId, group, kind, storagePath,
      fileName: file.name, contentType: file.type, size: file.size,
      uploadedBy: E.email, at: serverTimestamp(), reviewStatus: 'received',
    });
    toast('Uploaded. Thank you!');
  } catch (e) {
    console.error(e);
    toast(e.code === 'storage/unauthorized'
      ? 'That file type isn\'t accepted. Please use a PDF, JPG, PNG, HEIC or Word file.' : `Upload failed: ${e.message}`, 6000);
  }
}

function openDialog(html) {
  const d = document.createElement('dialog');
  d.className = 'form-dialog';
  d.innerHTML = html;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  $$('[data-close]', d).forEach((b) => b.onclick = () => d.close());
  d.showModal();
  return d;
}

async function saveHealth(k, changes) {
  const { id, ...now } = of('healthRecords', k)[0] ?? {};
  try {
    await setDoc(doc(db, 'healthRecords', k.applicantId), {
      ...now, ...changes, familyId: k.familyId, updatedAt: serverTimestamp(), updatedBy: E.email,
    });
    toast('Saved');
    return true;
  } catch (e) { toast(`Not saved: ${e.message}`, 6000); return false; }
}

function healthDialog(k) {
  const h = of('healthRecords', k)[0] ?? {};
  const contact = (i) => {
    const c = h.contacts?.[i] ?? {};
    return `<fieldset><legend>Emergency contact ${i + 1}</legend>
      <label class="field"><span>Name</span><input type="text" name="name${i}" value="${esc(c.name)}" required></label>
      <div class="row"><label class="field"><span>Relationship</span><input type="text" name="rel${i}" value="${esc(c.relationship)}"></label>
      <label class="field"><span>Phone</span><input type="tel" name="phone${i}" value="${esc(c.phone)}" required></label></div></fieldset>`;
  };
  const d = openDialog(`<form><h2>Health Information for ${esc(k.firstName)}</h2>
    <p class="small muted">Only staff responsible for student health can see this.</p>
    <label class="check"><input type="checkbox" name="none" ${h.allergiesNone ? 'checked' : ''}> No known allergies</label>
    <label class="field" id="h-all"><span>Allergies, reactions and what to do (include an EpiPen or inhaler)</span><textarea name="allergies" maxlength="4000">${esc(h.allergies)}</textarea></label>
    ${contact(0)}${contact(1)}
    <label class="check"><input type="checkbox" name="nomeds" ${h.medicationNone ? 'checked' : ''}> My student won't need any medication at school</label>
    <div class="dialog-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`);
  const f = $('form', d);
  const sync = () => { $('#h-all', d).classList.toggle('hidden', f.none.checked); f.allergies.required = !f.none.checked; };
  f.none.onchange = sync; sync();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const val = (n) => f.elements[n].value.trim();
    const ok = await saveHealth(k, {
      allergiesNone: f.none.checked, allergies: f.none.checked ? '' : val('allergies'), medicationNone: f.nomeds.checked,
      contacts: [0, 1].map((i) => ({ name: val(`name${i}`), relationship: val(`rel${i}`), phone: val(`phone${i}`) })),
    });
    if (ok) d.close();
  };
}

function consentDialog(k, key) {
  const form = E.forms[key];
  const last = latestConsent(of('consents', k), key);
  const d = openDialog(`<form><h2>${esc(form.title)}</h2>
    <p class="small muted">For ${esc(k.firstName)} ${esc(k.lastName)} · Version ${esc(form.version)} · ${key === RELEASE ? 'Required for every application' : form.required ? 'Required to enroll' : 'Optional'}</p>
    ${last ? `<p class="small">Current answer: <b>${last.decision === 'agreed' ? 'Agreed' : 'Declined'}</b> by ${esc(last.signerName)}, ${esc(fmtDate(last.signedAt))} (version ${esc(last.formVersion)})</p>` : ''}
    <div class="consent-text">${esc(form.body)}</div>
    <label class="check"><input type="radio" name="decision" value="agreed" required> I agree</label>
    ${form.required ? `<p class="small muted">Questions about this form? Email <a href="mailto:admissions@wildewoodschool.org">admissions@wildewoodschool.org</a> before signing.</p>`
    : '<label class="check"><input type="radio" name="decision" value="declined" required> I decline (this doesn\'t affect enrollment)</label>'}
    <label class="field"><span>Type your full name to sign (parent or guardian)</span><input type="text" name="signer" required minlength="3" maxlength="120" autocomplete="name"></label>
    <p class="small muted">We record your name, ${esc(E.email)}, today's date and the form version.</p>
    <div class="dialog-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Sign</button></div></form>`);
  const f = $('form', d);
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await addDoc(collection(db, 'consents'), {
        applicantId: k.applicantId, familyId: k.familyId, form: key, formVersion: form.version,
        decision: f.elements.decision.value, signerName: f.elements.signer.value.trim(), signerEmail: E.email, signedAt: serverTimestamp(),
      });
      toast('Signed. Thank you!');
      d.close();
    } catch (err) {
      toast(E.forms[key]?.version !== form.version
        ? 'This form was just updated. Please close it and read the new version.' : `Not saved: ${err.message}`, 6000);
    }
  };
}
