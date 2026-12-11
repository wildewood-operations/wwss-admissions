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
export function renderSignIn(root, { title, intro, sendLink, emulatorLinkFor }) {
  root.innerHTML = `
    <div class="panel signin">
      <img class="logo" src="img/logo-stacked.png" alt="Wildewood Secondary School">
      <h2>${esc(title)}</h2>
      <p class="muted">${esc(intro)}</p>
      <form id="signin-form">
        <label class="field"><span>Email address</span><input type="email" id="signin-email" required autocomplete="email"></label>
        <button class="btn primary" type="submit">Email me a sign-in link</button>
      </form>
      <p id="signin-msg" class="small"></p>
    </div>`;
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
