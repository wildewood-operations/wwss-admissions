// Staff tracker: sign-in, role loading, live data and the view router.
import { doc, getDoc, collection, query, where, onSnapshot, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, sendLink, completeLinkSignIn, emulatorLinkFor, signInWithGoogle, watchAuth, logOut } from './fb.js';
import { $, $$, esc, initTheme, toggleTheme, renderSignIn, toast } from './dom.js';
import { renderBoard } from './staff-board.js';
import { renderIntake } from './staff-intake.js';
import { renderAttention } from './staff-attention.js';
import { renderEmail } from './staff-email.js';
import { renderAdmin } from './staff-admin.js';
import { renderInquiries } from './staff-inquiries.js';
import { renderEnrollment, stopEnrollment } from './staff-enrollment.js';
import { renderInterviews, stopInterviews } from './staff-interviews.js';
import { stopConsentForms } from './staff-admin-enrollment.js';
import { startIdleTimer } from './idle.js';

initTheme();

/** Shared, live state for every view. */
export const state = {
  user: null, email: null, me: null, roles: [],
  settings: {}, applicants: new Map(), staff: [], expanded: null,
  listeners: [],
  has(...roles) { return roles.some((r) => this.roles.includes(r)); },
};

const root = $('#app');
const VIEWS = { board: renderBoard, inquiries: renderInquiries, new: renderIntake, attention: renderAttention, email: renderEmail, enrollment: renderEnrollment, interviews: renderInterviews, admin: renderAdmin };

// Someone who only handles health records sees the Enrollment page and nothing else.
const healthOnly = () => state.roles.length > 0 && state.roles.every((r) => r === 'healthStaff');

function route() {
  if (!state.me) return;
  let view = (location.hash || '#board').slice(1).split('/')[0];
  const link = $(`#nav a[data-view="${view}"]`);
  const allowed = link && (!link.dataset.roles || state.has(...link.dataset.roles.split(',')));
  if (!allowed) view = healthOnly() ? 'enrollment' : 'board';
  if (view !== 'enrollment') stopEnrollment();
  if (view !== 'admin') stopConsentForms();
  if (view !== 'interviews') stopInterviews();
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  (VIEWS[view] || renderBoard)(root);
}
window.addEventListener('hashchange', route);
export const rerender = () => route();

function subscribe() {
  state.listeners.forEach((u) => u());
  state.listeners = [];
  const on = (q, cb) => state.listeners.push(onSnapshot(q, cb, (err) => console.warn('listener', err.code, err.message)));

  on(doc(db, 'settings/cycle'), (s) => { state.settings = s.data() ?? {}; route(); });
  on(collection(db, 'staff'), (s) => { state.staff = s.docs.map((d) => ({ id: d.id, ...d.data() })); });

  // Each role sees only what the rules allow, so each role runs its own query.
  const sources = [];
  if (state.has('admin', 'admissionsComms')) sources.push(collection(db, 'applicants'));
  else {
    if (state.has('reviewCommittee', 'headOfSchool')) sources.push(query(collection(db, 'applicants'), where('fileComplete', '==', true)));
    if (state.has('interviewer')) sources.push(query(collection(db, 'applicants'), where('interview.interviewerEmails', 'array-contains', state.email)));
  }
  const bySource = sources.map(() => new Map());
  sources.forEach((q, i) => on(q, (snap) => {
    bySource[i] = new Map(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
    state.applicants = new Map(bySource.flatMap((m) => [...m]));
    route();
  }));
}

async function start(user) {
  state.user = user;
  state.email = user.email.toLowerCase();
  const snap = await getDoc(doc(db, 'staff', state.email)).catch(() => null);
  const me = snap?.data();
  const active = me?.active && (!me.accessEndsAt || me.accessEndsAt.toMillis() > Date.now());
  if (!active) {
    root.innerHTML = `<div class="panel signin"><h2>No Staff Access</h2>
      <p>${esc(state.email)} isn't set up as Wildewood admissions staff, or the access has ended.
      Families should use the <a href="portal.html">family portal</a>.</p>
      <button class="btn" id="out">Sign out</button></div>`;
    $('#out').onclick = () => logOut();
    return;
  }
  state.me = me;
  state.roles = me.roles ?? [];
  $('#topbar').classList.remove('hidden');
  $('#chips').classList.toggle('hidden', healthOnly());
  $('#who').textContent = me.name || state.email;
  $$('#nav a[data-roles]').forEach((a) => a.classList.toggle('hidden', !state.has(...a.dataset.roles.split(','))));
  updateDoc(doc(db, 'staff', state.email), { lastLoginAt: serverTimestamp() }).catch(() => {});
  subscribe();
  route();

  // Auto sign-out after inactivity (default 30 minutes; Admin can change it).
  const cycle = (await getDoc(doc(db, 'settings/cycle')).catch(() => null))?.data() ?? {};
  state.stopIdle?.();
  state.stopIdle = startIdleTimer({
    minutes: Number(cycle.staffIdleMinutes) || 30,
    onWarn: (on) => (on ? toast('You\'ll be signed out in a minute because of inactivity. Move the mouse to stay signed in.', 60000) : toast('Still signed in', 1500)),
    onTimeout: () => { sessionStorage.setItem('wwssTimedOut', '1'); logOut(); },
  });
}

$('#theme').onclick = toggleTheme;
$('#signout').onclick = () => logOut();

completeLinkSignIn().catch((e) => toast(`Sign-in link problem: ${e.message}`, 6000));
watchAuth((user) => {
  if (user) { start(user); return; }
  state.me = null;
  state.stopIdle?.();
  state.listeners.forEach((u) => u());
  stopEnrollment();
  stopConsentForms();
  stopInterviews();
  $('#topbar').classList.add('hidden');
  $('#chips').classList.add('hidden');
  renderSignIn(root, {
    title: 'Wildewood Admissions: Staff Sign-In',
    intro: 'Staff and committee members sign in with a one-time link sent to their email.',
    sendLink, emulatorLinkFor, signInWithGoogle,
  });
  if (sessionStorage.getItem('wwssTimedOut')) {
    sessionStorage.removeItem('wwssTimedOut');
    $('.signin h2', root).insertAdjacentHTML('afterend', '<p class="badge warn" style="display:block;padding:8px 10px">You were signed out after a period of inactivity, to protect applicant information. Request a new link to continue.</p>');
  }
});
