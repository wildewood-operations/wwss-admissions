// Interview notes (Phase 3). Shared by the browser and Cloud Functions.
//
// The six habits are the Wildewood Core of Learning, as printed in the school's
// brochure. The QUESTIONS are deliberately not here: this repo and the site's
// JavaScript are public, so they live in /interviewGuide, which only staff can read.

export const HABITS = [
  { key: 'showUp', label: 'Show Up', meaning: 'Arrive ready, follow through, and be present.' },
  { key: 'seekTruth', label: 'Seek Truth', meaning: 'Follow the evidence and be honest about what you know.' },
  { key: 'seekProgress', label: 'Seek Progress', meaning: 'Get better, not perfect. Mistakes are part of learning.' },
  { key: 'buildTeam', label: 'Build a Team', meaning: 'One person\u2019s success never comes at another\u2019s expense.' },
  { key: 'workWithTeam', label: 'Work With Your Team', meaning: 'Communicate openly and honestly, kindly and directly.' },
  { key: 'seekClarity', label: 'Seek Clarity, Expect Complexity', meaning: 'Get clear on what\u2019s real; stay patient with what\u2019s messy.' },
];

export const SCORES = { 1: 'Not Yet Seen', 2: 'Starting to Show', 3: 'Clear', 4: 'Strong' };
/** Stored when a habit didn't come up. Left out of averages, so running out of time never lowers a score. */
export const NOT_REACHED = 0;

export const QUESTION_TYPES = { main: 'Main', disc: 'DiSC', open: 'Open-Ended', family: 'For the Family' };

// DiSC describes how someone likes to work. No style is better than another, so it is never scored.
export const PACE = { fast: 'Quick to Jump In', steady: 'Takes Time First' };
export const FOCUS = { task: 'Talks About the Task', people: 'Talks About People' };
export function discStyle(style) {
  return { 'fast.task': 'D (Dominance)', 'fast.people': 'i (Influence)', 'steady.people': 'S (Steadiness)', 'steady.task': 'C (Conscientiousness)' }[`${style?.pace}.${style?.focus}`] ?? null;
}

/** One note per interviewer per student. */
export const noteId = (applicantId, email) => `${applicantId}_${email}`;

export function guideProblems(guide) {
  const problems = [];
  for (const h of HABITS) {
    const qs = guide?.habits?.[h.key]?.questions ?? [];
    if (!qs.some((q) => q.type === 'main' && q.text?.trim())) problems.push(`${h.label} needs a main question`);
    if (qs.some((q) => !q.text?.trim() || !QUESTION_TYPES[q.type])) problems.push(`${h.label} has an empty question`);
  }
  return problems;
}

/**
 * What still has to be filled in before a note can be submitted. `answers` are the
 * ones already on file from Google Meet, which count as what was heard.
 */
export function noteProblems(note, answers = {}) {
  const problems = [];
  for (const h of HABITS) {
    const score = note?.scores?.[h.key];
    if (![0, 1, 2, 3, 4].includes(score)) problems.push(`${h.label}: choose a score, or "Didn't Get to It"`);
    else if (score !== NOT_REACHED && !note?.evidence?.[h.key]?.trim() && !answers?.[h.key]?.trim()) problems.push(`${h.label}: write what you heard`);
  }
  if (HABITS.every((h) => note?.scores?.[h.key] === NOT_REACHED)) problems.push('Score at least one habit');
  return problems;
}

/** Side-by-side scores. `talk` marks habits where interviewers are two or more points apart. */
export function summarize(notes) {
  const rows = HABITS.map((h) => {
    const scores = notes.map((n) => n.scores?.[h.key]).filter((s) => s >= 1);
    return {
      key: h.key, label: h.label,
      average: scores.length ? scores.reduce((x, y) => x + y, 0) / scores.length : null,
      talk: scores.length > 1 && Math.max(...scores) - Math.min(...scores) >= 2,
    };
  });
  const scored = rows.filter((r) => r.average !== null);
  return { rows, average: scored.length ? scored.reduce((x, r) => x + r.average, 0) / scored.length : null };
}

/** Checklist changes on the student's record after notes come in. */
export function interviewUpdates(applicant, notes) {
  const submitted = notes.filter((n) => n.status === 'submitted');
  const from = submitted.map((n) => n.interviewerEmail).sort();
  const steps = applicant?.phases?.interview?.steps ?? {};
  const expected = applicant?.interview?.interviewerEmails ?? [];
  const out = {};
  if (JSON.stringify(applicant?.interview?.notesFrom ?? []) !== JSON.stringify(from)) out.notesFrom = from;
  const set = {};
  const want = (key, status) => { if ((steps[key]?.status ?? 'notStarted') !== status) set[key] = status; };
  want('notes', !from.length ? 'notStarted' : expected.every((e) => from.includes(e)) ? 'done' : 'inProgress');
  if (from.length) want('completed', 'done');
  // Never undone here: staff may have asked outside the interview.
  if (submitted.some((n) => n.iepExplained)) want('iep', 'done');
  if (submitted.some((n) => n.referenceAsked)) want('reference', 'done');
  if (Object.keys(set).length) out.steps = set;
  return out;
}
