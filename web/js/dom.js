// Small DOM helpers. All dynamic text goes through esc() so applicant-entered
// data can never inject HTML.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function toast(msg, ms = 3000) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el); }
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), ms);
}

export function initTheme() {
  const saved = localStorage.getItem('wwssTheme');
  const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
export function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('wwssTheme', next);
}

/** Renders the shared email-link sign-in card into `root`. */
export function renderSignIn(root, { title, intro, sendLink, emulatorLinkFor, signInWithGoogle }) {
  root.innerHTML = `
    <div class="panel signin">
      <img class="logo" src="img/logo-stacked.png" alt="Wildewood Secondary School">
      ${title.includes(': ') ? `<div class="eyebrow">${esc(title.split(': ')[0])}</div><h2>${esc(title.split(': ').slice(1).join(': '))}</h2>` : `<h2>${esc(title)}</h2>`}
      <p class="muted intro">${esc(intro)}</p>
      <form id="signin-form">
        <label class="field"><span>Email address</span><input type="email" id="signin-email" required autocomplete="email"></label>
        <button class="btn primary wide" type="submit">Email me a sign-in link</button>
      </form>
      ${signInWithGoogle ? `<div class="or small muted"><span>or</span></div>
      <button class="btn google" type="button" id="signin-google">
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/><path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.1 1.4-4.9 2.3-8.2 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>
        Sign in with Google</button>` : ''}
      <p id="signin-msg" class="small"></p>
    </div>`;
  $('#signin-google', root)?.addEventListener('click', async () => {
    const msg = $('#signin-msg', root);
    try {
      await signInWithGoogle();
    } catch (err) {
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return;
      msg.textContent = err.code === 'auth/popup-blocked'
        ? 'Your browser blocked the Google window. Allow pop-ups for this site, or use the email link above.'
        : `Couldn't sign in with Google: ${err.message}`;
    }
  });
  $('#signin-form', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#signin-email', root).value.trim().toLowerCase();
    const msg = $('#signin-msg', root);
    try {
      await sendLink(email);
      msg.innerHTML = `Check <b>${esc(email)}</b> for a sign-in link. You can close this tab.`;
      const link = await emulatorLinkFor?.(email);
      if (link) msg.innerHTML += `<br><span class="muted">Local test mode:</span> <a href="${esc(link)}">open the sign-in link</a>`;
    } catch (err) {
      msg.textContent = `Couldn't send the link: ${err.message}`;
    }
  });
}
