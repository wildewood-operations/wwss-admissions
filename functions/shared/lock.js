// What still has to happen before admission decisions can be locked. The lock is
// what opens aid files, so nothing on the admission side may still be pending.
import { toDate } from './dates.js';

/** @returns {string[]} plain-language reasons; empty means it's safe to lock. */
export function lockBlockers(applicants, decisions, now = new Date()) {
  const live = applicants.filter((a) => !a.archived);
  if (!live.length) return ['There are no applicants yet.'];
  const out = [];
  for (const a of live) {
    const name = `${a.preferredName || a.firstName || ''} ${a.lastName || ''}`.trim();
    const d = decisions[a.id];
    if (!d?.final) { out.push(`${name}: no committee decision recorded`); continue; }
    const ends = toDate(d.vetoWindowEndsAt);
    if (!d.vetoedBy && (!ends || ends > now)) out.push(`${name}: the Head of School's veto window is still open`);
  }
  return out;
}
