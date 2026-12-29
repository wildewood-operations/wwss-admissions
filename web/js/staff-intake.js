// "New application" intake (spec section 6): attach the PDF, enter key fields,
// tick the section checklist. Saving creates the family portal account and the
// server sends the received / records release / missing-sections emails.
//
// Need-blind: there is deliberately NO financial aid question here. Families
// answer it in the portal, where Josh can't see the answer (spec 5.1).
import {
  doc, setDoc, addDoc, updateDoc, getDocs, collection, query, where, serverTimestamp, Timestamp, arrayUnion,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { db, storage } from './fb.js';
import { $, esc, toast } from './dom.js';
import { state } from './staff.js';
import { SECTION_STEPS, cohortFor, nameKey } from './shared/phases.js';
import { isoDay } from './shared/dates.js';

const guardianFields = (n, required) => `
  <fieldset class="panel" style="margin-bottom:12px"><legend>Parent / guardian ${n}${required ? '' : ' (optional)'}</legend>
    <div class="row">
      <label class="field"><span>Name</span><input type="text" name="g${n}name" ${required ? 'required' : ''}></label>
      <label class="field"><span>Email</span><input type="email" name="g${n}email" ${required ? 'required' : ''}></label>
    </div><div class="row">
      <label class="field"><span>Phone</span><input type="tel" name="g${n}phone"></label>
      <label class="field"><span>Relationship</span><input type="text" name="g${n}rel" placeholder="Mother, father, guardian…"></label>
    </div></fieldset>`;

export function renderIntake(root) {
  root.dataset.view = 'new';
  root.innerHTML = `<div class="panel" style="max-width:860px;margin:0 auto">
    <h2>New Application</h2>
    <p class="muted small">Takes about 3 minutes. Saving sends the family their portal invite and asks them to sign the records release.</p>
    <form id="intake">
      <div class="row">
        <label class="field"><span>Application PDF (scan or emailed PDF)</span><input type="file" name="pdf" accept="application/pdf,image/*" required></label>
        <label class="field" style="flex:0 1 160px"><span>Received via</span><select name="via"><option value="email">Email</option><option value="paper">Paper</option><option value="upload">Upload link</option></select></label>
        <label class="field" style="flex:0 1 170px"><span>Received on</span><input type="date" name="receivedOn" value="${isoDay()}" required></label>
      </div>
      <h3>Student</h3>
      <div class="row">
        <label class="field"><span>First name</span><input type="text" name="first" required></label>
        <label class="field"><span>Last name</span><input type="text" name="last" required></label>
        <label class="field"><span>Preferred name</span><input type="text" name="preferred"></label>
      </div><div class="row">
        <label class="field"><span>Birthday</span><input type="date" name="birthday" required></label>
        <label class="field"><span>Grade applying for</span><select name="grade" required><option value="">Choose…</option><option>9</option><option>10</option><option>11</option><option>12</option></select></label>
        <label class="field"><span>Current school</span><input type="text" name="school" required></label>
      </div><div class="row">
        <label class="field"><span>School records come from</span><select name="recordsFrom"><option value="school">The school or district</option><option value="family">The family (homeschool or no standard transcript)</option></select></label>
        <label class="field"><span>School's records email (you can add it later)</span><input type="email" name="schoolEmail" placeholder="Transcript request goes here once the release is signed"></label>
      </div>
      <h3>Family</h3>
      ${guardianFields(1, true)}${guardianFields(2, false)}
      <div class="row">
        <label class="field"><span>How they heard about us</span><select name="source">
          <option value="openHouse">Open house</option><option value="website">Website</option><option value="email">Email / phone</option><option value="referral">Referral</option>
          <option value="tutoringFamily">Wildewood tutoring family</option><option value="other">Other</option></select></label>
        <label class="check" style="flex:0 1 auto"><input type="checkbox" name="openHouse"> Attended the open house</label>
      </div>
      <h3>Three Preferred Tour and Interview Times</h3>
      <div class="row">${[1, 2, 3].map((i) => `<label class="field"><span>Choice ${i}</span><input type="datetime-local" name="t${i}"></label>`).join('')}</div>
      <h3>Sections Present on the Application</h3>
      <p class="small muted">Untick anything missing. The family is asked for it automatically.</p>
      ${SECTION_STEPS.map((s) => `<label class="check"><input type="checkbox" name="${s.key}" checked> ${esc(s.label.replace('Section: ', '').replace(/^./, (c) => c.toUpperCase()))}</label>`).join('')}
      <div id="dupes"></div>
      <div style="margin-top:16px;display:flex;gap:10px"><button class="btn primary" type="submit" id="save">Save and send invite</button>
        <a class="btn" href="#board">Cancel</a></div>
    </form></div>`;
  $('#intake').addEventListener('submit', onSubmit);
  const p = state.prefill;
  state.prefill = null;
  if (p) {
    const f = $('#intake');
    const set = (n, v) => { if (v !== undefined && v !== null && v !== '') f.elements[n].value = v; };
    set('first', p.studentFirst); set('last', p.studentLast); set('grade', p.grade);
    set('g1name', p.guardianName); set('g1email', p.email); set('g1phone', p.phone);
    if (p.source) set('source', p.source);
    f.elements.openHouse.checked = !!p.attendedOpenHouse;
    $('#intake').insertAdjacentHTML('afterbegin', `<p class="badge ok" style="display:block;padding:8px 10px">Filled in from the inquiry for ${esc(p.guardianName || p.email)}. Attach the application PDF and check the rest.</p>`);
  }
}

const val = (f, n) => (f.elements[n]?.value ?? '').trim();

function readForm(f) {
  const guardians = [1, 2].map((n) => ({
    name: val(f, `g${n}name`), email: val(f, `g${n}email`).toLowerCase(),
    phone: val(f, `g${n}phone`), relationship: val(f, `g${n}rel`), emailPrefs: { all: true },
  })).filter((g) => g.email);
  const times = [1, 2, 3].map((i) => val(f, `t${i}`)).filter(Boolean);
  return {
    first: val(f, 'first'), last: val(f, 'last'), preferred: val(f, 'preferred'), birthday: val(f, 'birthday'),
    grade: Number(val(f, 'grade')), school: val(f, 'school'), recordsFrom: val(f, 'recordsFrom'), schoolEmail: val(f, 'schoolEmail').toLowerCase(), via: val(f, 'via'), receivedOn: val(f, 'receivedOn'),
    source: val(f, 'source'), openHouse: f.elements.openHouse.checked, guardians, times,
    sections: Object.fromEntries(SECTION_STEPS.map((s) => [s.key, f.elements[s.key].checked])),
    file: f.elements.pdf.files[0],
  };
}

/**
 * Duplicate check: same student name, ignoring case, accents, spaces and punctuation
 * (also matching the preferred name). Same birthday = likely duplicate; a different
 * birthday is still flagged because it may be a typo. Plus any guardian email we know.
 */
async function findDuplicates(d) {
  const sameName = await getDocs(query(collection(db, 'applicants'), where('lastNameKey', '==', nameKey(d.last))));
  const first = nameKey(d.first);
  const students = sameName.docs.map((x) => ({ id: x.id, ...x.data() }))
    .filter((a) => [nameKey(a.firstName), nameKey(a.preferredName)].includes(first)
      || (d.preferred && nameKey(a.firstName) === nameKey(d.preferred)));
  const emails = d.guardians.map((g) => g.email);
  const fams = emails.length
    ? (await getDocs(query(collection(db, 'families'), where('guardianEmails', 'array-contains-any', emails)))).docs.map((x) => ({ id: x.id, ...x.data() }))
    : [];
  return { students, fams };
}

async function onSubmit(e) {
  e.preventDefault();
  const f = e.target;
  const d = readForm(f);
  const btn = $('#save');
  if (d.times.length && d.times.length < 3 && !confirm('Fewer than 3 interview times were given. The family will be asked for the rest. Continue?')) return;
  if (d.file && d.file.size > 25 * 1024 * 1024) { toast('That file is over 25 MB.'); return; }

  btn.disabled = true;
  try {
    const { students, fams } = await findDuplicates(d);
    if (students.length) {
      const s = students[0];
      const msg = s.birthday === d.birthday
        ? `${s.firstName} ${s.lastName} (same birthday) is already on the board. Save a second record anyway?`
        : `${s.firstName} ${s.lastName} is already on the board with a different birthday (${s.birthday} vs ${d.birthday}). It may be a typo. Save a second record anyway?`;
      if (!confirm(msg)) { btn.disabled = false; return; }
    }
    let familyId = null;
    if (fams.length) {
      const names = fams.map((x) => (x.guardians ?? []).map((g) => g.name).join(' & ')).join('; ');
      if (confirm(`A family with this guardian email already exists (${names}). Add this student to that family (a sibling)?\n\nCancel = create a separate family.`)) familyId = fams[0].id;
    }

    // 1. Family (new, or the sibling's existing family)
    if (!familyId) {
      const famRef = doc(collection(db, 'families'));
      familyId = famRef.id;
      await setDoc(famRef, {
        guardians: d.guardians, guardianEmails: d.guardians.map((g) => g.email),
        source: d.source, createdAt: serverTimestamp(), archived: false,
      });
    } else {
      await updateDoc(doc(db, 'families', familyId), { guardianEmails: arrayUnion(...d.guardians.map((g) => g.email)) });
    }

    // 2. Applicant. Creating it triggers the server: due date + emails.
    const appRef = doc(collection(db, 'applicants'));
    const step = (ok) => ({ status: ok ? 'done' : 'notStarted', at: serverTimestamp(), by: state.email });
    const now = serverTimestamp();
    await setDoc(appRef, {
      familyId, firstName: d.first, lastName: d.last, lastNameKey: nameKey(d.last), preferredName: d.preferred || null, birthday: d.birthday,
      gradeApplyingFor: d.grade, cohort: cohortFor(d.grade), currentSchool: d.school, priorSchools: [],
      recordsFrom: d.recordsFrom, schoolEmail: d.schoolEmail,
      iepOr504Shared: false, receivedVia: d.via, receivedAt: Timestamp.fromDate(new Date(`${d.receivedOn}T12:00:00`)),
      loggedBy: state.email,
      phases: {
        inquiry: { steps: { received: step(true), openHouse: { ...step(d.openHouse), status: d.openHouse ? 'done' : 'na' } } },
        application: {
          steps: {
            received: step(true), logged: step(true), times: step(d.times.length >= 3),
            ...Object.fromEntries(SECTION_STEPS.map((s) => [s.key, step(d.sections[s.key])])),
          },
        },
      },
      interview: {
        preferredTimes: d.times.map((t) => Timestamp.fromDate(new Date(t))),
        confirmedAt: null, interviewerEmails: [], status: 'pending',
      },
      round1Complete: false, fileComplete: false, missingItems: [],
      decision: { value: null, released: false }, enrollment: { status: null },
      assignedStaffIds: [state.email], nextAction: '', tags: [], conflictEmails: [],
      archived: false, createdAt: now, updatedAt: now,
    });

    // 3. The application PDF
    if (d.file) {
      const safe = d.file.name.replace(/[^\w.-]+/g, '_');
      const path = `families/${familyId}/applicants/${appRef.id}/application/${Date.now()}-${safe}`;
      await uploadBytes(ref(storage, path), d.file, { contentType: d.file.type || 'application/pdf' });
      const docRef = await addDoc(collection(db, 'documents'), {
        familyId, applicantId: appRef.id, category: 'application', storagePath: path, fileName: d.file.name,
        contentType: d.file.type, size: d.file.size, uploadedBy: state.email, at: serverTimestamp(), reviewStatus: 'accepted',
      });
      await updateDoc(appRef, { applicationPdfDocId: docRef.id });
    }

    await addDoc(collection(db, 'activity'), {
      applicantId: appRef.id, type: 'applicationLogged', detail: { via: d.via }, actorEmail: state.email, at: serverTimestamp(),
    });
    toast(`Logged ${d.first} ${d.last}. Invite and next steps are on their way.`, 5000);
    state.expanded = appRef.id;
    location.hash = '#board';
  } catch (err) {
    console.error(err);
    toast(`Not saved: ${err.message}`, 6000);
    btn.disabled = false;
  }
}
