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

// "Choose From Google Drive" on the interview form. Both values are public by design:
// Google only accepts them from the live site's address. Never put a client secret here.
// Setup steps are in the README. The button stays hidden until both are filled in.
export const DRIVE_CONFIG = {
  clientId: '109621984029-uv932u54mb4m8ee8fgkdml0fj95g7pel.apps.googleusercontent.com',
  apiKey: 'AIzaSyCoBnZf-GU5v8Q_od_64TeqR124h4uX_0M',
  projectNumber: PROD_CONFIG.messagingSenderId,
};

export const FUNCTIONS_REGION = 'us-east1';
