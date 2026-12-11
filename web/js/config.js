// Firebase web config. These values are public by design (security is enforced by
// the rules), so they are safe to commit. Production project: wwss-admissions
// (created Dec 11, 2026; Firebase console > Project settings > Your apps).
export const PROD_CONFIG = {
  apiKey: 'AIzaSyATnpHwpCfbphv6E5xKlSfNvEDgR9hLt_E',
  authDomain: 'wwss-admissions.firebaseapp.com',
  projectId: 'wwss-admissions',
  storageBucket: 'wwss-admissions.firebasestorage.app',
  messagingSenderId: '109621984029',
  appId: '1:109621984029:web:7858a4ac0ca9731510fff4',
};

// Local development talks to the Firebase emulators with a demo project:
// nothing leaves your computer.
export const USE_EMULATORS = ['localhost', '127.0.0.1'].includes(location.hostname);

export const EMULATOR_CONFIG = {
  apiKey: 'demo-key',
  authDomain: 'demo-wwss.firebaseapp.com',
  projectId: 'demo-wwss',
  storageBucket: 'demo-wwss.appspot.com',
  appId: 'demo-app',
};

export const FUNCTIONS_REGION = 'us-east1';
