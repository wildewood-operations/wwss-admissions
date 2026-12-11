// Firebase initialization + passwordless email-link sign-in, shared by the staff
// tracker and the family portal.
import { initializeApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, sendSignInLinkToEmail,
  isSignInWithEmailLink, signInWithEmailLink, signOut, GoogleAuthProvider, signInWithPopup,
} from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { PROD_CONFIG, EMULATOR_CONFIG, USE_EMULATORS, FUNCTIONS_REGION } from './config.js';

export const app = initializeApp(USE_EMULATORS ? EMULATOR_CONFIG : PROD_CONFIG);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
export const functions = getFunctions(app, FUNCTIONS_REGION);

if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

const EMAIL_KEY = 'wwssEmailForSignIn';

export async function sendLink(email) {
  const url = location.origin + location.pathname;
  await sendSignInLinkToEmail(auth, email, { url, handleCodeInApp: true });
  localStorage.setItem(EMAIL_KEY, email);
}

/** Completes sign-in when the page was opened from an email link. */
export async function completeLinkSignIn() {
  if (!isSignInWithEmailLink(auth, location.href)) return false;
  let email = localStorage.getItem(EMAIL_KEY);
  // Opened on a different device than the one that asked for the link.
  if (!email) email = prompt('Please confirm your email address to finish signing in.');
  if (!email) return false;
  await signInWithEmailLink(auth, email, location.href);
  localStorage.removeItem(EMAIL_KEY);
  history.replaceState(null, '', location.pathname);
  return true;
}

/** Emulator only: fetch the sign-in link the Auth emulator "sent", for testing. */
export async function emulatorLinkFor(email) {
  if (!USE_EMULATORS) return null;
  const res = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${EMULATOR_CONFIG.projectId}/oobCodes`);
  const { oobCodes = [] } = await res.json();
  const mine = oobCodes.filter((c) => c.email === email && c.requestType === 'EMAIL_SIGNIN');
  return mine.length ? mine[mine.length - 1].oobLink : null;
}

/** "Sign in with Google": any Google account; access still depends on the staff list / guardian emails. */
export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export const watchAuth = (cb) => onAuthStateChanged(auth, cb);
export const logOut = () => signOut(auth);
export { USE_EMULATORS };
