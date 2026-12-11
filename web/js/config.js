// Firebase web config. These values are public by design (security is enforced by
// the rules), so they are safe to commit. Fill in the production values from the
// Firebase console (Project settings > Your apps) once the school's project exists.
export const PROD_CONFIG = {
  apiKey: 'REPLACE_ME',
  authDomain: 'REPLACE_ME.firebaseapp.com',
  projectId: 'REPLACE_ME',
  storageBucket: 'REPLACE_ME.firebasestorage.app',
  appId: 'REPLACE_ME',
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
