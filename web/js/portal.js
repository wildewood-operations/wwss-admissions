// Family portal (spec section 6). Families read only /portal (a family-safe copy
// made by the server), their own documents and family-visible notes.
import {
  collection, doc, query, where, onSnapshot, getDocs, addDoc, serverTimestamp,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { db, storage, sendLink, completeLinkSignIn, emulatorLinkFor, signInWithGoogle, watchAuth, logOut } from './fb.js';
import { $, $$, esc, toast, renderSignIn } from './dom.js';
import { fmtDate, fmtDateTime } from './shared/dates.js';
import { TRACKER } from './shared/portal.js';
import { watchEnrollment, enrollmentCard, wireEnrollment, release } from './portal-enrollment.js';

const root = $('#app');
const S = { email: null, settings: {}, families: [], students: new Map(), current: null, docs: new Map(), notes: new Map(), unsubs: [] };

const ADDRESS = '68 Vanderbilt Avenue, Norwood, MA';
const CONTACT = { email: 'admissions@wildewoodschool.org', phone: '(781) 670-7733' };
const FAMILY_CATS = ['application', 'transcript', 'iep', 'other'];
const AID_OPENS = 'January 15';

completeLinkSignIn().catch((e) => toast(`Sign-in link problem: ${e.message}`, 6000));
$('#signout').onclick = () => logOut();

watchAuth(async (user) => {
  S.unsubs.forEach((u) => u()); S.unsubs = [];
  if (!user) {
    $('#signout').classList.add('hidden');
    renderSignIn(root, {
      title: 'Family Portal',
      intro: 'Sign in with the email address you gave on your application. We\'ll email you a link; no password needed.',
      sendLink, emulatorLinkFor, signInWithGoogle,
    });
    return;
  }
  $('#signout').classList.remove('hidden');
  S.email = user.email.toLowerCase();
  const fams = await getDocs(query(collection(db, 'families'), where('guardianEmails', 'array-contains', S.email)));
  S.families = fams.docs.map((d) => d.id);
  if (!S.families.length) {
    root.innerHTML = `<div class="card"><h2>We Couldn't Find Your Application Yet</h2>
      <p>We set up your portal when we log your application. If you've sent it, it may still be on its way to us.
      Questions? Email <a href="mailto:${CONTACT.email}">${CONTACT.email}</a> or call ${CONTACT.phone}.</p>
      <p class="small muted">Signed in as ${esc(S.email)}.</p></div>`;
    return;
  }
  S.unsubs.push(onSnapshot(doc(db, 'settings/cycle'), (s) => { S.settings = s.data() ?? {}; render(); }));
  S.unsubs.push(...watchEnrollment(S.families, S.email, render));
  for (const fid of S.families) {
    S.unsubs.push(onSnapshot(query(collection(db, 'portal'), where('familyId', '==', fid)), (snap) => {
      snap.docs.forEach((d) => S.students.set(d.id, d.data()));
      render();
    }));
    S.unsubs.push(onSnapshot(query(collection(db, 'documents'), where('familyId', '==', fid), where('category', 'in', FAMILY_CATS)), (snap) => {
      S.docs.set(fid, snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      render();
    }));
    S.unsubs.push(onSnapshot(query(collection(db, 'notes'), where('familyId', '==', fid), where('visibility', '==', 'family')), (snap) => {
      S.notes.set(fid, snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      render();
    }));
  }
});

function render() {
  const kids = [...S.students.values()].filter((k) => !k.archived);
  if (!kids.length) return;
  if (!S.current || !S.students.has(S.current)) S.current = kids[0].applicantId;
  const k = S.students.get(S.current);
  const docs = (S.docs.get(k.familyId) ?? []).filter((d) => d.applicantId === k.applicantId);
  const notes = (S.notes.get(k.familyId) ?? []).filter((n) => n.applicantId === k.applicantId)
    .sort((a, b) => (b.at?.seconds ?? 0) - (a.at?.seconds ?? 0));
  const due = k.extensionUntil || k.round2DueDate;

  const enrolling = enrollmentCard(k, S.settings);
  const rel = release(k);
  const TRANSCRIPT = { needsSchoolEmail: 'We\'re getting ready to ask the school', readyToRequest: 'We\'re getting ready to ask the school', requested: 'Requested from the school', checking: 'Received, being checked', done: 'Received' };

  // A school transcript we sent back is ours to sort out, so the family just sees it being checked.
  const schoolsToFix = (d) => (d.category === 'transcript' && k.recordsFrom !== 'family' && d.reviewStatus === 'needsChanges' ? { ...d, reviewStatus: 'received' } : d);

  root.innerHTML = `
    ${kids.length > 1 ? `<div class="sibs">${kids.map((x) => `<button class="chip ${x.applicantId === k.applicantId ? 'on' : ''}" data-kid="${x.applicantId}">${esc(x.firstName)}</button>`).join('')}</div>` : ''}
    <h1 style="font-size:24px;margin:6px 0 12px">${esc(k.firstName)} ${esc(k.lastName)}</h1>

    ${rel.top}
    <div class="card"><h2>Your Application Status</h2>
      <div class="tracker">${TRACKER.map((t, i) => `<div class="${i < k.stage ? 'done' : i === k.stage ? 'current' : ''}"><i></i>${esc(t)}</div>`).join('')}</div>
      <p style="margin:6px 0 0">${esc(k.statusLine)}</p></div>

    ${enrolling}

    ${enrolling && !k.missingItems.length ? '' : `<div class="card"><h2>What We Still Need</h2>
      ${k.missingItems.length ? k.missingItems.map((m) => `<div class="need">
        <div><div>${esc(m.label)}</div><div class="due">Due ${esc(fmtDate(due))}</div></div>
        ${m.upload ? `<label class="btn primary" style="white-space:nowrap">Upload<input type="file" class="hidden" data-upload="${esc(m.upload === 'application' ? 'other' : m.upload)}" data-item="${esc(m.key)}" accept="application/pdf,image/*,.docx"></label>`
          : m.key === 'round2.release' ? '<span class="small muted">At the top of this page</span>'
          : `<span class="small muted">${m.key === 'application.times' ? `Reply to our email or write to ${CONTACT.email}` : ''}</span>`}
      </div>`).join('') : '<p class="allset">You\'re all set. Thank you!</p>'}
      ${TRANSCRIPT[k.transcript] ? `<div class="need"><div>${k.recordsFrom === 'family' ? 'Homeschool Records' : 'School Transcript'}</div><span class="badge ${k.transcript === 'done' ? 'ok' : ''}">${TRANSCRIPT[k.transcript]}</span></div>` : ''}
      ${k.missingItems.some((m) => m.upload) ? '<p class="small muted" style="margin-top:10px">A clear phone photo or a PDF is fine. Up to 25 MB per file.</p>' : ''}</div>`}

    <div class="card"><h2>Tour and Interview</h2>
      ${k.interview.confirmedAt ? `<p><b>${esc(fmtDateTime(k.interview.confirmedAt))}</b> (about one hour)</p>
        <p class="small">${esc(ADDRESS)}<br>You'll tour the campus and meet with our team as a family.</p>
        <p class="small"><a href="mailto:${CONTACT.email}?subject=${encodeURIComponent(`Reschedule: ${k.firstName} ${k.lastName}`)}">Need to reschedule?</a></p>`
        : `<p>We're confirming one of the times you gave us.</p>
          ${k.interview.preferredTimes.length ? `<p class="small muted">Your choices: ${k.interview.preferredTimes.map((t) => esc(fmtDateTime(t))).join(' · ')}</p>` : ''}`}</div>

    ${k.interviewDone && !k.decision ? `<div class="card"><h2>Next Step: Learning Support</h2>
      <p>If ${esc(k.firstName)} has an IEP or 504 plan, you can share it here. If not, there's nothing to do.</p>
      <label class="btn" style="display:inline-block">Upload IEP or 504 Plan<input type="file" class="hidden" data-upload="iep" accept="application/pdf,image/*,.docx"></label></div>` : ''}

    <div class="card"><h2>Financial Aid</h2>
      <p>Wildewood offers need-based financial aid through its own scholarship fund. Admission decisions are made without
      looking at whether a family applied for aid.</p>
      ${k.late ? '<p class="small">Because this application came in after our deadline, financial aid may be limited.</p>' : ''}
      <p class="small">Aid application due <b>${esc(fmtDate(S.settings.aidApplicationDeadline || '2027-02-01'))}</b><br>
      Tax documents due <b>${esc(fmtDate(S.settings.aidDeadline || '2027-02-15'))}</b></p>
      <p class="small muted">Financial aid documents: upload opens ${AID_OPENS}. Questions go to
      <a href="mailto:financialaid@wildewoodschool.org">financialaid@wildewoodschool.org</a>.</p></div>

    <div class="card"><h2>Documents</h2>
      ${rel.line}
      ${docs.length ? docs.map(schoolsToFix).map((d) => `<div class="need"><div>${esc(d.fileName ?? d.category)}
        <div class="due">${esc(({ application: 'Application', transcript: 'Transcript', iep: 'IEP / 504', other: 'Other document' })[d.category] ?? d.category)} · ${esc(fmtDate(d.at))}</div>
        ${d.reviewStatus === 'needsChanges' && d.reviewNote ? `<div class="due" style="color:var(--danger)">${esc(d.reviewNote)}</div>` : ''}</div>
        <span class="badge ${d.reviewStatus === 'needsChanges' ? 'bad' : 'ok'}">${d.reviewStatus === 'needsChanges' ? 'Needs attention' : d.reviewStatus === 'accepted' && d.category === 'transcript' ? 'Approved' : d.category === 'transcript' ? 'Received, being checked' : 'Received'}</span></div>`).join('')
        : '<p class="small muted">Nothing uploaded yet.</p>'}
      <label class="btn" style="margin-top:10px;display:inline-block">Upload something else<input type="file" class="hidden" data-upload="other" accept="application/pdf,image/*,.docx"></label></div>

    ${notes.length ? `<div class="card"><h2>Messages from Wildewood</h2>${notes.map((n) => `<div class="note family">${esc(n.body)}
      <div class="small muted">${esc(fmtDate(n.at))}</div></div>`).join('')}</div>` : ''}

    <div class="card"><h2>Contact</h2>
      <p><a href="mailto:${CONTACT.email}">${CONTACT.email}</a><br><a href="tel:+17816707733">${CONTACT.phone}</a></p>
      <p class="small muted">Signed in as ${esc(S.email)}</p></div>`;

  $$('[data-kid]').forEach((b) => b.onclick = () => { S.current = b.dataset.kid; render(); });
  wireEnrollment(k);
  $$('[data-upload]').forEach((input) => input.addEventListener('change', () => upload(k, input)));
}

async function upload(k, input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) { toast('That file is over 25 MB. Try a smaller scan or photo.'); return; }
  const category = input.dataset.upload;
  const safe = file.name.replace(/[^\w.-]+/g, '_');
  const path = `families/${k.familyId}/applicants/${k.applicantId}/${category}/${Date.now()}-${safe}`;
  toast('Uploading…', 60000);
  try {
    await uploadBytes(ref(storage, path), file, { contentType: file.type || 'application/octet-stream' });
    await addDoc(collection(db, 'documents'), {
      familyId: k.familyId, applicantId: k.applicantId, category, forItem: input.dataset.item ?? null,
      storagePath: path, fileName: file.name, contentType: file.type, size: file.size,
      uploadedBy: S.email, at: serverTimestamp(), reviewStatus: 'received',
    });
    toast('Uploaded. Thank you!');
  } catch (e) {
    console.error(e);
    toast(e.code === 'storage/unauthorized'
      ? 'That file type isn\'t accepted. Please use a PDF, JPG, PNG, HEIC or Word file.'
      : `Upload failed: ${e.message}`, 6000);
  }
}
