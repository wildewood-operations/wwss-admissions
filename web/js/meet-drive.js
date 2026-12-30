// "Choose From Google Drive" for interview notes. Uses the drive.file permission,
// so the tracker can only open a file someone picks, never the rest of their Drive.
// The permission isn't kept: it's asked for again each time and lives in memory.
import { DRIVE_CONFIG, USE_EMULATORS } from './config.js';
import { readMeetFile } from './meet-file.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DOC = 'application/vnd.google-apps.document';
const TYPES = [DOC, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain', 'text/markdown'].join(',');

/** Hidden on the live site until the Google settings are filled in. */
export const driveReady = USE_EMULATORS || Boolean(DRIVE_CONFIG.clientId && DRIVE_CONFIG.apiKey);

const script = (src) => new Promise((resolve, reject) => {
  const s = Object.assign(document.createElement('script'), { src, async: true, onload: resolve });
  s.onerror = () => { s.remove(); reject(new Error("Google Drive couldn't be reached. Check your internet, or choose a file instead.")); };
  document.head.append(s);
});

let loading;
/** Call this early: browsers block Google's window if it opens too long after the click. */
export function loadDrive() {
  if (window.google?.picker && window.google?.accounts?.oauth2) return Promise.resolve();
  if (USE_EMULATORS) return Promise.reject(new Error("Google Drive isn't connected on the test copy. Choose a file or paste the text instead."));
  loading ??= Promise.all([
    script('https://accounts.google.com/gsi/client'),
    script('https://apis.google.com/js/api.js').then(() => new Promise((callback, onerror) => window.gapi.load('picker', { callback, onerror }))),
  ]).catch((e) => { loading = null; throw e; });
  return loading;
}

function askPermission(email) {
  const { oauth2 } = window.google.accounts;
  return new Promise((resolve, reject) => {
    oauth2.initTokenClient({
      client_id: DRIVE_CONFIG.clientId, scope: SCOPE, login_hint: email,
      callback: (r) => {
        if (r.error || !oauth2.hasGrantedAllScopes(r, SCOPE)) reject(new Error("Google didn't get permission to open the file. Try again and choose Allow, or choose a file instead."));
        else resolve(r.access_token);
      },
      error_callback: (e) => {
        if (e?.type === 'popup_closed') resolve(null);
        else reject(new Error('Your browser blocked the Google window. Allow pop-ups for this site and try again.'));
      },
    }).requestAccessToken({ prompt: '' });
  });
}

function pick(token) {
  const p = window.google.picker;
  const view = (label) => new p.DocsView(p.ViewId.DOCS).setMimeTypes(TYPES).setMode(p.DocsViewMode.LIST).setLabel(label);
  return new Promise((resolve, reject) => {
    const picker = new p.PickerBuilder()
      .addView(view('Recent')).addView(view('Shared With Me').setOwnedByMe(false))
      .setTitle('Choose the Google Meet Transcript')
      .setOAuthToken(token).setDeveloperKey(DRIVE_CONFIG.apiKey).setAppId(DRIVE_CONFIG.projectNumber)
      .setCallback((data) => {
        const action = data[p.Response.ACTION];
        if (action === p.Action.PICKED) { const f = data[p.Response.DOCUMENTS][0]; resolve({ id: f[p.Document.ID], name: f[p.Document.NAME], type: f[p.Document.MIME_TYPE] }); }
        else if (action === p.Action.CANCEL) resolve(null);
        else if (action === 'error') reject(new Error("Google Drive couldn't open. Choose a file instead."));
        else return;
        picker.dispose();
      })
      .build();
    picker.setVisible(true);
  });
}

async function download({ id, name, type }, token) {
  const base = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`;
  const url = type === DOC ? `${base}/export?mimeType=${encodeURIComponent('text/plain')}` : `${base}?alt=media&supportsAllDrives=true`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Google Drive wouldn't open that file (${res.status}). Download it and choose the file instead.`);
  if (type === DOC) return res.text();
  return readMeetFile(new File([await res.blob()], name));
}

/**
 * Lets someone pick one file and returns { name, text }, or null if they back out.
 * `aroundPicker` wraps the picker, so the page can get its own pop-up out of the way.
 */
export async function chooseFromDrive(email, aroundPicker = (run) => run()) {
  await loadDrive();
  const token = await askPermission(email);
  if (!token) return null;
  const file = await aroundPicker(() => pick(token));
  return file && { name: file.name, text: await download(file, token) };
}
