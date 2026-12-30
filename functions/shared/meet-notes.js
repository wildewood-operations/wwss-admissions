// Reads the text of a Google Meet transcript and files what the family said under
// the Core of Learning habit it answers. It works by finding the interview
// questions in the conversation, so it only copies words: nothing is rewritten,
// summarized or scored, and nothing leaves the browser.
import { HABITS } from './interview.js';

const STOP = new Set(`a about all am an and any are as at be been but by can could did do does doing dont for from get had has have he her his how i id if
  im in is it its just like me my not of on or our really she so some something than that thats the their them there they this to too up us was we were what whats
  when where which who whos why will with would you youd your youre tell talk thing time someone lets okay yeah`.split(/\s+/));
const words = (s) => String(s ?? '').toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
const stem = (w) => w.replace(/(ing|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? '' : m));
const keys = (s) => new Set(words(s).filter((w) => !STOP.has(w)).map(stem));

const MATCH = 0.5;
const TIMESTAMP = /^\W*\d{1,2}:\d{2}(:\d{2})?\W*$/;
const SPEAKER = /^(?:[[(]?\d{1,2}:\d{2}(?::\d{2})?[\])]?\s*)?(\p{Lu}[\p{L}\p{M}'’.()-]*(?: [\p{L}\p{M}'’.()-]+){0,4})\s*:\s+(\S.*)$/u;
const FAMILY_ASKS = /\b(any|have|your) questions?\b.*\b(for us|for me|about wildewood|about the school)\b|\bquestions? (do you have )?for us\b/i;
const SENSITIVE = /\b(diagnos\w*|adhd|autis\w*|dyslexi\w*|anxiety|depress\w*|medicat\w*|medicine|therap\w*|counsel\w*|psych\w*|disab\w*|iep|504|hospital\w*|suicid\w*|self.harm|financial aid|scholarship|afford|income|laid off|immigra\w*|visa|green card|church|mosque|temple|synagogue|religio\w*)\b/i;

/** True when text touches something the committee shouldn't be reading in these notes. */
export const mayBeSensitive = (text) => SENSITIVE.test(text ?? '');

function cleanLines(text) {
  return String(text ?? '').replace(/\r/g, '').replace(/\u00a0/g, ' ').split('\n')
    .map((l) => l.replace(/\*\*|__/g, '').replace(/\\([\\[\]().:!#*_-])/g, '$1').replace(/^\s*(#{1,6}|[*•-])\s+/, '').trim())
    .filter((l) => l && !TIMESTAMP.test(l));
}

/** Who said what. Empty when the text isn't a transcript. */
export function readTurns(text) {
  const lines = cleanLines(text);
  const seen = {};
  for (const l of lines) { const m = l.match(SPEAKER); if (m) seen[m[1]] = (seen[m[1]] ?? 0) + 1; }
  // Someone who speaks once could also be a stray "Note: ..." line, so ask for two.
  const isSpeaker = (n) => seen[n] >= 2;
  const turns = [];
  for (const l of lines) {
    if (/^(transcription ended|this editable transcript|meeting ended after)/i.test(l)) { if (turns.length) break; continue; }
    const m = l.match(SPEAKER);
    if (m && isSpeaker(m[1])) {
      const last = turns.at(-1);
      if (last?.speaker === m[1]) last.text += ` ${m[2]}`; else turns.push({ speaker: m[1], text: m[2] });
    } else if (turns.length) turns.at(-1).text += ` ${l}`;
  }
  return new Set(turns.map((t) => t.speaker)).size ? turns : [];
}

function targets(guide) {
  const out = [];
  for (const h of HABITS) {
    for (const q of guide?.habits?.[h.key]?.questions ?? []) {
      // People rarely read a question word for word, so its first sentence without the
      // examples ("like a...") is enough on its own.
      const short = (sentences(q.text)[0] ?? '').replace(/,\s*(like|such as)\b.*$/i, '');
      for (const text of new Set([q.text, short])) if (keys(text).size >= 2) out.push({ habit: h.key, keys: keys(text), of: q });
      // Follow-ups are short and sound alike, so one only counts right after its own question.
      if (keys(q.followUp).size >= 2) out.push({ habit: h.key, keys: keys(q.followUp), followUp: true });
    }
  }
  for (const s of sentences(guide?.closing)) if (keys(s).size >= 3) out.push({ habit: null, keys: keys(s) });
  // A word that appears in many questions says little about which one was asked.
  const count = {};
  for (const t of out) for (const k of t.keys) (count[k] ??= new Set()).add(t.of ?? t);
  for (const k of Object.keys(count)) count[k] = count[k].size;
  for (const t of out) { t.weight = (k) => 1 / count[k]; t.total = [...t.keys].reduce((n, k) => n + 1 / count[k], 0); }
  return out;
}
const sentences = (s) => String(s ?? '').match(/[^.?!]+[.?!]*/g)?.map((x) => x.trim()).filter(Boolean) ?? [];

function bestMatch(text, list, current = null) {
  const have = keys(text);
  let best = null;
  for (const t of list) {
    if (t.followUp && t.habit !== current) continue;
    const hit = [...t.keys].filter((k) => have.has(k));
    const score = hit.reduce((n, k) => n + t.weight(k), 0) / t.total;
    if (hit.length >= 2 && score >= MATCH && score > (best?.score ?? 0)) best = { habit: t.habit, score, keys: t.keys };
  }
  return best;
}

/** Splits a turn at each question asked. `habit` is undefined for words before the first one. */
function splitAtQuestions(text, list, current) {
  const parts = sentences(text);
  const out = [{ habit: undefined, said: [] }];
  for (let i = 0; i < parts.length; i++) {
    // A question can run over a few sentences. The first one has to be part of it.
    const first = keys(parts[i]);
    const hit = [1, 2, 3].filter((n) => i + n <= parts.length).map((n) => ({ n, m: bestMatch(parts.slice(i, i + n).join(' '), list, current) }))
      .find((x) => x.m && [...first].some((k) => x.m.keys.has(k)));
    if (hit) { current = hit.m.habit; out.push({ habit: current, said: [] }); i += hit.n - 1; }
    else if (FAMILY_ASKS.test(parts[i])) out.push({ habit: null, said: [] });
    else out.at(-1).said.push(parts[i]);
  }
  return out;
}

const sameName = (a, b) => {
  const [x, y] = [words(a), words(b)];
  return x.length > 0 && y.length > 0 && x[0] === y[0] && (x.length === 1 || y.length === 1 || x.at(-1) === y.at(-1));
};

/**
 * Returns { answers: {habit: text}, unplaced: [text], kind: 'transcript' | 'notes' | 'empty' }.
 * `staffNames` are the interviewers. Their words are left out of the answers.
 */
export function readMeetNotes(text, guide, staffNames = []) {
  const list = targets(guide);
  const answers = {};
  const unplaced = [];
  const file = (habit, line) => { if (habit) answers[habit] = answers[habit] ? `${answers[habit]}\n${line}` : line; else unplaced.push(line); };

  const turns = readTurns(text);
  if (turns.length) {
    const names = [...new Set(turns.map((t) => t.speaker))];
    let staff = names.filter((n) => staffNames.some((s) => sameName(s, n)));
    if (!staff.length) staff = names.filter((n) => turns.some((t) => t.speaker === n && splitAtQuestions(t.text, list).some((x) => x.habit)));
    const family = names.filter((n) => !staff.includes(n));
    let habit = null;
    for (const t of turns) {
      if (!staff.includes(t.speaker)) { file(habit, family.length > 1 ? `${t.speaker}: ${t.text}` : t.text); continue; }
      for (const part of splitAtQuestions(t.text, list, habit)) {
        if (part.habit !== undefined) habit = part.habit;
        // Everyone on one computer: the answers are in the same turn as the questions.
        if (!family.length && part.said.length) file(habit, part.said.join(' '));
      }
    }
    return { answers, unplaced, kind: 'transcript' };
  }

  // A written summary: go by Core of Learning headings if it has them, then by the questions.
  let under = null;
  const lines = cleanLines(text);
  for (const line of lines) {
    const plain = words(line).join(' ');
    const head = HABITS.find((h) => { const l = words(h.label).join(' '); return plain === l || plain === words(h.label.split(',')[0]).join(' '); });
    if (head) { under = head.key; continue; }
    file(under ?? bestMatch(line, list)?.habit ?? null, line);
  }
  return { answers, unplaced, kind: lines.length ? 'notes' : 'empty' };
}
