const PAIR_STRINGS = { type: 'array', items: { type: 'string' } }
const PAIR_CRITERION_ID = { type: 'string', description: 'The bare criterion ID, such as C1, never its text.' }
// A criterion the run checks only against a stand-in, and how the user checks it against the real thing.
const PAIR_LIVE_CHECK = { type: 'object', properties: {
  criterion: PAIR_CRITERION_ID,
  check: { type: 'string', description: 'The command or action that checks the criterion against the real thing.' },
  reason: { type: 'string', description: 'Why the stand-in cannot show how the real thing behaves.' },
} }
const PAIR_SETUP_SCHEMA = strict({ type: 'object', properties: {
  ...SETUP_SCHEMA.properties,
  status: { type: 'string', enum: ['ok', 'dirty', 'needs-plan', 'needs-commit', 'needs-user', 'preflight', 'error'] },
  repositoryNotes: { type: 'string', description: 'Repository observations, proposed interpretations, and actual tool/configuration paths; never replacement requirements.' },
  questions: PAIR_STRINGS,
  head: { type: 'string', description: 'The original full base commit from init.head / run.json; never a later snapshot.' },
  unverifiable: { type: 'array', description: 'Criteria (supplied or written) that evidence available inside this run cannot fully meet; [] when every criterion can be checked.',
    items: { type: 'object', properties: { criterion: { type: 'string' }, reason: { type: 'string' },
      origin: { type: 'string', enum: ['supplied', 'written'], description: 'supplied: given in the task, criteria or a reference document, in substance; written: drafted by setup.' } } } },
  liveChecks: { type: 'array', description: 'Criteria the run can check only against a stand-in for something outside it that can behave differently (a network service, credentials, a certificate store, an external CLI\'s login); [] when there are none.',
    items: PAIR_LIVE_CHECK },
} })
// The spec review between setup and the first author turn: problems in the criteria, each settled
// by a reading (to the author) or only by the user (a stop).
const PAIR_SPEC_SCHEMA = strict({ type: 'object', properties: {
  summary: { type: 'string', description: 'Your verdict on the criteria, in one or two sentences.' },
  findings: { type: 'array', description: 'Problems in the criteria; [] when they hold together.', items: { type: 'object', properties: {
    criteria: { ...PAIR_STRINGS, description: 'The bare criterion IDs involved, such as C2; [] when no criterion states the requirement.' },
    statement: { type: 'string', description: 'What is wrong with the criteria.' },
    quoted: { ...PAIR_STRINGS, description: 'The exact words of each requirement involved.' },
    evidence: { type: 'string', description: 'A file:line, a quote from the task or a document, or a command and the real tail of its output.' },
    settle: { type: 'string', enum: ['reading', 'user'], description: 'reading: a reading inside the words of the task, documents and decisions settles it; user: only the user can.' },
    reading: { type: 'string', description: 'For settle reading: what the work should do. "" for user.' },
    question: { type: 'string', description: 'For settle user: the question for the user, saying what conflicts and giving the options you see. "" for reading.' },
    revisits: { type: 'string', description: 'For settle user: the ID of the user decision (Q1, …) this question returns to. "" for a new question, and for reading.' },
    leftOpen: { type: 'string', description: 'For a revisit: what that decision\'s answer leaves open. "" otherwise.' },
  } } },
} })
const PAIR_CONTRACT = { type: 'object', properties: {
  testRoots: { type: 'array', items: { type: 'object', properties: {
    path: { type: 'string' }, evidence: { type: 'string' },
  } } },
  checks: { type: 'array', items: { type: 'object', properties: {
    id: { type: 'string' }, criteria: PAIR_STRINGS,
    kind: { type: 'string', enum: ['test', 'gate', 'inspection'] },
    purpose: { type: 'string', enum: ['changed', 'preserved'] },
    scenario: { type: 'string' }, expected: { type: 'string' }, boundaries: { type: 'string' },
    file: { type: 'string' }, command: { type: 'string' }, fixtures: PAIR_STRINGS,
    inspection: { type: 'string' }, reason: { type: 'string' },
  } } },
} }
const PAIR_REPLAY_MAPPING = { type: 'array', items: { type: 'object', properties: {
  file: { type: 'string' }, command: { type: 'string' }, checkIds: PAIR_STRINGS, fixtures: PAIR_STRINGS,
} } }
const PAIR_REPLAY_RESULT = { type: 'object', properties: {
  base: { type: 'string' }, snapshot: { type: 'string' }, snapshotTree: { type: 'string' },
  testRoots: PAIR_STRINGS, mapping: PAIR_REPLAY_MAPPING,
  changes: { type: 'array', items: { type: 'object', properties: {
    status: { type: 'string' }, path: { type: 'string' }, previousPath: { type: 'string' },
  } } },
  exclusions: { type: 'array', items: { type: 'object', properties: {
    path: { type: 'string' }, reason: { type: 'string' },
  } } },
  records: { type: 'array', items: { type: 'object', properties: {
    side: { type: 'string', enum: ['base', 'final'] }, revision: { type: 'string' }, tree: { type: 'string' },
    file: { type: 'string' }, command: { type: 'string' }, checkIds: PAIR_STRINGS,
    attempted: { type: 'boolean' }, ran: { type: 'boolean' }, passed: { type: 'boolean' },
    hasExitCode: { type: 'boolean' }, exitCode: { type: 'integer', description: 'Meaningful only when hasExitCode is true.' },
    signal: { type: 'integer', description: 'Signal number, or zero if none.' }, timedOut: { type: 'boolean' },
    seconds: { type: 'number' }, log: { type: 'string' }, launchError: { type: 'string' },
    mutated: PAIR_STRINGS,
    reused: { type: 'boolean', description: 'A base execution reused from an earlier measurement with the same inputs.' },
  } } },
  elapsedSec: { type: 'number' },
} }

const PAIR_AUTHOR_SCHEMA = strict({ type: 'object', properties: {
  status: { type: 'string', enum: ['done', 'needs-user', 'blocked'] },
  summary: { type: 'string' }, design: { type: 'string' }, notes: { type: 'string' },
  testContract: PAIR_CONTRACT, replayMapping: PAIR_REPLAY_MAPPING,
  addressed: { type: 'array', items: { type: 'object', properties: {
    id: { type: 'string' }, action: { type: 'string', enum: ['changed', 'disputed'] }, response: { type: 'string' }, evidence: { type: 'string' },
  } } },
  readings: { type: 'array', description: 'New readings only: each place this turn\'s work reads a requirement, criterion or approved contract check other than literally; [] when it follows everything literally.',
    items: { type: 'object', properties: {
      requirement: { type: 'string', description: 'A criterion ID, or the requirement\'s own words in quotes.' },
      literal: { type: 'string', description: 'What the requirement literally says.' },
      reading: { type: 'string', description: 'How the work reads it.' }, reason: { type: 'string' },
    } } },
  liveChecks: { type: 'array', description: 'New entries only: criteria this turn\'s design or implementation makes rest on something outside the run that it checks only against a stand-in; [] otherwise.',
    items: PAIR_LIVE_CHECK },
  questions: { type: 'array', items: { type: 'string' } },
} })

const PAIR_REVIEW_SCHEMA = strict({ type: 'object', properties: {
  version: { type: 'string' }, complete: { type: 'boolean' }, summary: { type: 'string' },
  requiresDesignRevision: { type: 'boolean' },
  challenges: { type: 'array', items: { type: 'object', properties: {
    criterion: PAIR_CRITERION_ID, wrongImplementation: { type: 'string' }, rejectingCheckIds: PAIR_STRINGS,
  } } },
  findings: { type: 'array', items: { type: 'object', properties: {
    severity: SEVERITY, statement: { type: 'string' }, evidence: { type: 'string' },
    failure: { type: 'string', description: 'For a blocker or major finding: the concrete input or situation, and what goes wrong in it. Empty for a minor finding.' },
  } } },
  resolutions: { type: 'array', items: { type: 'object', properties: {
    id: { type: 'string' }, status: { type: 'string', enum: ['open', 'fixed', 'refuted'] }, evidence: { type: 'string' },
  } } },
  rulings: { type: 'array', description: 'Exactly one for each reading still proposed in the readings ledger; [] when none is.',
    items: { type: 'object', properties: {
      id: { type: 'string' }, ruling: { type: 'string', enum: ['accepted', 'rejected', 'needs-user'] }, evidence: { type: 'string' },
    } } },
  questions: { type: 'array', description: 'Only for a conflict only the user can settle; [] otherwise. A question stops the run.',
    items: { type: 'object', properties: {
      question: { type: 'string', description: 'The question, citing the finding or reading ID, with the options you see.' },
      quoted: { ...PAIR_STRINGS, description: 'The exact words of each requirement involved.' },
    } } },
  criteria: { type: 'array', items: { type: 'object', properties: {
    ...CHECK_SCHEMA.properties.criteria.items.properties, criterion: PAIR_CRITERION_ID,
  } } },
  suggestions: { type: 'array', items: { type: 'string' } },
} })

// A lens review (pairLensPass): findings through one lens, and nothing the main reviewer owns.
const PAIR_LENS_SCHEMA = strict({ type: 'object', properties: {
  version: PAIR_REVIEW_SCHEMA.properties.version, complete: PAIR_REVIEW_SCHEMA.properties.complete, summary: PAIR_REVIEW_SCHEMA.properties.summary,
  findings: PAIR_REVIEW_SCHEMA.properties.findings, suggestions: PAIR_REVIEW_SCHEMA.properties.suggestions,
} })

const PAIR_MEASURE_SCHEMA = strict({ type: 'object', properties: {
  status: { type: 'string', enum: ['done', 'error'] }, error: { type: 'string' },
  scratchError: { type: 'string', description: 'Why the disposable verification checkout failed; empty when it succeeded.' },
  snapshot: { type: 'object', properties: { ref: { type: 'string' }, tree: { type: 'string' }, diff: { type: 'string' } } },
  suite: { type: 'object', properties: { ran: { type: 'boolean' }, passed: { type: 'boolean' }, command: { type: 'string' },
    failureKind: { type: 'string' }, log: { type: 'string' },
    overrides: { type: 'array', description: 'The explicit env overrides from verification.json the gate ran with, sorted by name.',
      items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } } } } } },
  replay: PAIR_REPLAY_RESULT,
} })

// The native resume record and check (dark-factory resume-check), copied as printed.
const PAIR_RESUME_SCHEMA = strict({ type: 'object', properties: {
  status: { type: 'string', enum: ['ok', 'refused', 'error'] }, reason: { type: 'string' },
} })

// A judge on the panel (pairArbiterPrompt): rulings on stuck findings, answers to a stop's
// questions (the proposing judge), or checks of those answers (the checking judge).
const PAIR_ARBITER_SCHEMA = strict({ type: 'object', properties: {
  summary: { type: 'string', description: 'What you decided and why, in one or two sentences.' },
  rulings: { type: 'array', description: 'Exactly one for each finding you were asked to rule on; [] when none.', items: { type: 'object', properties: {
    id: { type: 'string' }, ruling: { type: 'string', enum: ['uphold', 'downgrade', 'dismiss'] },
    reason: { type: 'string', description: 'Why, with the evidence: a file:line, a probe and its output, or a quote from the task.' },
  } } },
  answers: { type: 'array', description: 'For the proposing judge: one for each question; [] otherwise.', items: { type: 'object', properties: {
    id: { type: 'string', description: 'The question ID, such as Q1.' },
    answer: { type: 'string', description: 'The decision the run follows.' },
    criterion: { type: 'string', description: 'For a question about a criterion: its rewritten text; "" otherwise, or to drop it.' },
    drop: { type: 'boolean', description: 'For a question about a criterion: true to drop it; false otherwise.' },
    confidence: { type: 'string', enum: ['high', 'low'], description: 'high only when the task, documents or code settle it, or every reasonable choice leads to the same work.' },
    reason: { type: 'string' },
  } } },
  checks: { type: 'array', description: 'For the checking judge: one for each proposed answer; [] otherwise.', items: { type: 'object', properties: {
    id: { type: 'string' }, agree: { type: 'boolean' }, reason: { type: 'string' },
  } } },
} })

// The implementation retro (rethink: true), after review and before the process retro: the author
// looks back on what it built, now that it knows what the design could not, and says what it would
// do differently. Rungs (PAIR_RUNGS) run from the simplest change to the most ambitious.
const PAIR_RETHINK_SCHEMA = strict({ type: 'object', properties: {
  summary: { type: 'string', description: 'One sentence: the main reason for your recommendation, without restating the rung.' },
  learnings: { type: 'array', description: 'What building it taught you that the design did not know; [] if nothing.', items: { type: 'object', properties: {
    learning: { type: 'string' }, evidence: { type: 'string', description: 'Where the run shows it: a turn label, finding ID, file:line or commit.' },
  } } },
  edgeCases: { type: 'array', description: 'Edge cases the design did not anticipate, which surfaced while building or in review; not the ones it planned for. [] if none.', items: { type: 'object', properties: {
    edgeCase: { type: 'string' }, foundIn: { type: 'string', description: 'Where it surfaced: a finding ID, a failed check, a reading, a probe or an author turn label.' },
    handled: { type: 'string', enum: ['structure', 'special-case', 'not-handled'], description: 'structure: the design absorbs it; special-case: a branch or patch added for it.' },
    where: { type: 'string', description: 'file:line, or "".' },
  } } },
  variations: { type: 'array', description: 'From the simplest to the most ambitious; omit a rung with nothing worth proposing.', items: { type: 'object', properties: {
    rung: { type: 'string', enum: PAIR_RUNGS }, title: { type: 'string' }, change: { type: 'string' },
    buys: { type: 'string', description: 'What it makes simpler, cleaner or easier to change, concretely.' },
    costs: { type: 'string' }, risks: { type: 'string' },
  } } },
  recommendation: { type: 'string', enum: PAIR_RUNGS },
  rebuild: { type: 'boolean', description: 'true only for restructure or redesign: build it again from scratch on the new spec.' },
  why: { type: 'string', description: 'Why this rung and not the one below it; for keep, why no change is worth making.' },
} })

// The fresh challenge of the author's implementation retro.
const PAIR_RETHINK_CHECK_SCHEMA = strict({ type: 'object', properties: {
  summary: { type: 'string', description: 'One sentence: the main reason for your recommendation, without restating the rung.' },
  objections: { type: 'array', description: 'Claims in the retro that the code or the run does not support; [] if none.', items: { type: 'object', properties: {
    claim: { type: 'string' }, objection: { type: 'string' }, evidence: { type: 'string' },
  } } },
  missed: { type: 'array', description: 'Learnings or edge cases the retro left out; [] if none.', items: { type: 'object', properties: {
    point: { type: 'string' }, evidence: { type: 'string' },
  } } },
  defects: { type: 'array', description: 'Behaviour the build gets wrong today, shown by a probe, the code or the record: not style, naming or a missing test. [] if none.', items: { type: 'object', properties: {
    defect: { type: 'string' }, evidence: { type: 'string', description: 'The probe and its output, or file:line.' },
  } } },
  recommendation: { type: 'string', enum: PAIR_RUNGS },
  rebuild: { type: 'boolean' },
  why: { type: 'string', description: 'Why this rung and not the one below it; for keep, why no change is worth making.' },
} })
