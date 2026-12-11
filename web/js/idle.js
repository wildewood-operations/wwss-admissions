// Signs staff out after a period of inactivity (spec: protect aid and applicant
// data on shared or borrowed computers). Activity in any open tracker tab
// counts, because the timestamp is shared through localStorage.
const KEY = 'wwssLastActivity';
const EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'mousemove'];

export function startIdleTimer({ minutes, warnSeconds = 60, onWarn, onTimeout }) {
  let warned = false;
  let lastWrite = 0;
  const touch = () => {
    const now = Date.now();
    if (now - lastWrite > 5000) { localStorage.setItem(KEY, String(now)); lastWrite = now; }
    if (warned) { warned = false; onWarn?.(false); }
  };
  touch();
  EVENTS.forEach((e) => addEventListener(e, touch, { passive: true }));

  const timer = setInterval(() => {
    const idleMs = Date.now() - Number(localStorage.getItem(KEY) || Date.now());
    const limitMs = minutes * 60_000;
    if (idleMs >= limitMs) { stop(); onTimeout(); return; }
    if (!warned && idleMs >= limitMs - warnSeconds * 1000) { warned = true; onWarn?.(true); }
  }, 5000);

  function stop() {
    clearInterval(timer);
    EVENTS.forEach((e) => removeEventListener(e, touch));
  }
  return stop;
}
