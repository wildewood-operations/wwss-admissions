// The admissions process (spec section 5). Shared by the browser and Cloud Functions,
// so it must stay plain ES-module JavaScript with no imports.
//
// Each applicant stores step progress at applicant.phases[phase].steps[step] =
// { status: 'done' | 'inProgress' | 'notStarted' | 'na', at, by }.
//
// The financial aid phase is deliberately NOT here: aid progress lives in
// /aidFiles so it can never appear on the review side of the board (spec 5.1).

export const PHASES = [
  {
    key: 'inquiry', label: 'Inquiry', short: 'Inq',
    steps: [
      { key: 'received', label: 'Inquiry received' },
      { key: 'infoSent', label: 'Info sent' },
      { key: 'openHouse', label: 'Open house attended', optional: true },
    ],
  },
  {
    key: 'application', label: 'Application (Round 1)', short: 'App',
    steps: [
      { key: 'received', label: 'Application received' },
      { key: 'logged', label: 'Logged' },
      { key: 'secStudent', label: 'Section: student information', section: true },
      { key: 'secFamily', label: 'Section: family information', section: true },
      { key: 'secHistory', label: 'Section: 8-year school history', section: true },
      { key: 'secStudentSA', label: 'Section: student short answers', section: true },
      { key: 'secParentSA', label: 'Section: parent short answers', section: true },
      { key: 'times', label: '3 preferred interview times' },
      { key: 'inviteSent', label: 'Family portal invite sent' },
    ],
  },
  {
    key: 'round2', label: 'Round 2 Materials', short: 'R2',
    steps: [
      { key: 'release', label: 'Records release signed', auto: true },
      { key: 'requested', label: 'Transcript requested from the school' },
      { key: 'transcripts', label: 'Transcripts received and OK\'d' },
      { key: 'recs', label: 'Recommendations received', onlyIf: 'recsEnabled' },
    ],
  },
  {
    key: 'interview', label: 'Tour and Interview', short: 'Int',
    steps: [
      { key: 'confirmed', label: 'Time confirmed' },
      { key: 'reminder', label: 'Reminder sent' },
      { key: 'completed', label: 'Tour and interview completed' },
      { key: 'notes', label: 'Interview notes entered' },
      { key: 'iep', label: 'IEP / 504 asked about (next step)' },
      { key: 'reference', label: 'Teacher or mentor reference asked for' },
    ],
  },
  {
    key: 'review', label: 'Review', short: 'Rev',
    steps: [
      { key: 'fileComplete', label: 'File complete', auto: true },
      { key: 'specialist', label: 'Outside specialist weighed in, if needed', optional: true },
      { key: 'votes', label: 'Committee votes in' },
      { key: 'decision', label: 'Committee decision recorded' },
      { key: 'veto', label: "Head of School veto window closed" },
      { key: 'locked', label: 'Decision locked' },
    ],
  },
  {
    key: 'decision', label: 'Decision', short: 'Dec',
    steps: [
      { key: 'prepared', label: 'Decision letter prepared' },
      { key: 'released', label: 'Released' },
      { key: 'viewed', label: 'Family viewed it' },
    ],
  },
  {
    key: 'enrollment', label: 'Enrollment', short: 'Enr',
    steps: [
      { key: 'contractSent', label: 'Enrollment contract sent' },
      { key: 'signed', label: 'Contract signed' },
      { key: 'deposit', label: 'Deposit received' },
      { key: 'health', label: 'Health records received', auto: true },
      { key: 'placement', label: 'Placement diagnostic done' },
      { key: 'plan', label: 'Payment plan chosen' },
      { key: 'welcome', label: 'Welcome / onboarding started' },
      { key: 'canopy', label: 'Handed to Canopy' },
    ],
  },
];

export const PHASE_BY_KEY = Object.fromEntries(PHASES.map((p) => [p.key, p]));

export const SECTION_STEPS = PHASE_BY_KEY.application.steps.filter((s) => s.section);

export const DECISIONS = {
  admitted: 'Admitted',
  admittedWithAid: 'Admitted with aid',
  waitlisted: 'Waitlisted',
  notAdmitted: 'Not admitted',
  withdrawn: 'Withdrawn',
};

export const ENROLLMENT = {
  enrolled: 'Enrolled', declined: 'Declined', deferred: 'Deferred', noResponse: 'No response',
};

/** Normalized name for duplicate checks: "O'Brien-Smith " and "obrien smith" match. */
export function nameKey(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
}

export function cohortFor(grade) {
  return Number(grade) <= 10 ? '9-10' : '11-12';
}

/** Steps that apply to this applicant under the current settings. */
export function activeSteps(phase, settings = {}) {
  return phase.steps.filter((s) => !s.onlyIf || settings[s.onlyIf]);
}

export function stepStatus(applicant, phaseKey, stepKey) {
  return applicant?.phases?.[phaseKey]?.steps?.[stepKey]?.status ?? 'notStarted';
}

export const isDone = (applicant, phaseKey, stepKey) =>
  ['done', 'na'].includes(stepStatus(applicant, phaseKey, stepKey));

/** 'done' | 'inProgress' | 'notStarted' for a phase dot. Optional steps never block 'done'. */
export function phaseStatus(applicant, phase, settings = {}) {
  const steps = activeSteps(phase, settings);
  const required = steps.filter((s) => !s.optional);
  const statuses = steps.map((s) => stepStatus(applicant, phase.key, s.key));
  if (required.every((s) => isDone(applicant, phase.key, s.key))) return 'done';
  if (statuses.some((s) => s === 'done' || s === 'inProgress')) return 'inProgress';
  return 'notStarted';
}

/** Overall progress percent across required steps of all phases. */
export function progressPercent(applicant, settings = {}) {
  let total = 0; let done = 0;
  for (const phase of PHASES) {
    for (const s of activeSteps(phase, settings)) {
      if (s.optional) continue;
      total += 1;
      if (isDone(applicant, phase.key, s.key)) done += 1;
    }
  }
  return total ? Math.round((done / total) * 100) : 0;
}
