// A run whose task builds on changes absent from HEAD measures its baseline without them, and its
// reviewers check out a tree that lacks them; applying them in the worktree also fails in the
// sandbox. Setup stops before creating the run, so the user commits them and reruns.
const PAIR_FROM_HEAD_RULE = 'Before step 2 creates the run, check that the work starts from HEAD. Stop when the task, the context or a reference document tells the author to apply a patch, diff, stash or saved snapshot before starting, or says the work to fix or extend is uncommitted (for example "fix the review findings in my uncommitted change"): return status "needs-commit", with error naming those changes and quoting the words that show it, and empty values elsewhere. The worktrees, the baseline and every review start from HEAD, so the run would measure and review code without them. When the task only calls the work uncommitted, check `git status --short` first: if it lists no tracked changes and HEAD\'s code already has the work, it was committed after the task was written, so continue and say so in repositoryNotes. Work already in history does not count (a commit, a branch, or an earlier change the task names), nor do reference documents, committed or not, which the author and reviewer read by path, nor a patch or diff given only to read rather than to apply first.'

function pairSetupPrompt(S) {
  return setupPrompt(S) + '\n\nPair also requires head: copy the full original commit from the helper init output (head), or run.json. Do not use a later author commit or snapshot. This identity will be checked against every baseline replay.\n' + PAIR_FROM_HEAD_RULE + '\nKeep the original task unchanged, including in TASK.md. Return repositoryNotes with observations from HEAD, configuration/tool paths, and proposed interpretations of outdated wording. These are proposals for the author and reviewer to check, not replacement requirements. Explicit user decisions and required plan filenames override the default separate-test-file preference. If substantive requirements conflict, return status needs-user with precise questions immediately. Leave questions=[] when none remain.\nYou own the criteria you write: word each one so evidence inside this run can check it, by a test, the gate, or inspection of the code. When the deliverable is text bound for a system with a hard size or format limit that the task names or implies (a Jira field holds at most 32,767 characters; a GitHub issue or pull request body, 65,536), write that limit as a criterion with its number and the check for it (for example `wc -c` on the file), so the author meets it from the first draft instead of finding it late. A limitation that the task or a reference document explicitly accepts is not a gap: write the criterion to match what it accepts, cite where it says so, and leave it out of unverifiable. List in unverifiable only the criteria that you have established cannot be fully met with evidence available inside this run, with origin supplied when the task, criteria or a reference document states the criterion in substance, and written when you drafted it and no checkable wording keeps its intent: anything that needs downstream, post-delivery, production or live-service evidence, or a capability the author and reviewer lack. Give the criterion ID and the reason. If a tool or capability a criterion needs might be missing, check it with one command first (for example `php -m | grep -i pcov` for a coverage driver, or run the target itself), and list the criterion only when that check shows it is missing, citing the command and its output in the reason. Doubt alone ("may not be runnable") is not a reason: record it in repositoryNotes. The verification gate and the test replays run in the helper\'s measurement, outside your sandbox: a check that fails only inside your own sandbox (a refused port bind, socket or network call, or a denied tool) does not make a criterion unverifiable. Record that in repositoryNotes instead. Return unverifiable=[] when every criterion can be checked here.\nList in liveChecks each criterion that the run can check only against a stand-in for something outside it, where the real thing can behave differently: a network service, credentials, the machine\'s certificate store or another platform-specific resource, an external CLI\'s login. Give the criterion ID, the command or action that checks it against the real thing, and why the stand-in can\'t show it. Don\'t list such a criterion in unverifiable: the run still checks it with the stand-in, and the user runs the live check before delivery. Return liveChecks=[] when there are none.' + (pairDecisionsBlock(S) && `\nThis setup runs again because ${S.pair.decisions.some(d => d.by === 'panel') ? 'questions the run asked were answered' : 'the user answered questions the run asked'}, listed below: write the acceptance criteria so that they follow every answer.\n${pairDecisionsBlock(S)}`)
}

// The user's answers to the run's questions, from a stop this run continued past. Empty without
// any, so every prompt before the first answered stop has the same bytes with and without answers.
function pairDecisionsBlock(S) {
  return pairUserDecisionsBlock(S) + pairPanelBlock(S)
}

function pairUserDecisionsBlock(S) {
  const decisions = (S.pair?.decisions || []).filter(d => d.by !== 'panel')
  if (!decisions.length) return ''
  return `\n# Explicit user decisions\n\nThe user answered ${decisions.length === 1 ? 'this question' : 'these questions'} during the run. ` +
    `${decisions.length === 1 ? 'The answer overrides' : 'The answers override'} setup observations and readings for the rest of the run. ` +
    `The reviewer resolves any finding a decision settles under its existing ID.\n` +
    decisions.map(d => `- ${d.id} (about ${d.about}; asked in ${d.label}): ${d.question} Answer: ${d.answer}` +
      `${typeof d.criterion === 'string' ? ` ${d.about} now reads: ${d.criterion}` : d.drop === true ? ` ${d.about} was dropped.` : d.implement === true ? ' The user chose to start the implementation with the open design findings carried into code review as open items.' : ''}`).join('\n') + '\n'
}

// What the panel settled in place of a stop (pairSettle, pairArbitrate): answers to questions, and
// rulings on stuck findings. Empty without any, so every prompt before the panel's first decision
// has the same bytes with the panel on or off.
function pairPanelBlock(S) {
  const p = S.pair, decisions = (p?.decisions || []).filter(d => d.by === 'panel'), ruled = (p?.findings || []).filter(f => f.arbiter)
  if (!decisions.length && !ruled.length) return ''
  const answers = decisions.length ? `\nThe run did not stop for ${decisions.length === 1 ? 'this question' : 'these questions'}: an independent panel answered, one judge proposing and another checking, and the user reads ${decisions.length === 1 ? 'the answer' : 'the answers'} in the report. ` +
    `${decisions.length === 1 ? 'It binds' : 'They bind'} the rest of the run as a user's answer would, overriding setup observations and readings. The reviewer resolves any finding a decision settles under its existing ID.\n` +
    decisions.map(d => `- ${d.id} (about ${d.about}; asked in ${d.label}): ${d.question} Answer: ${d.answer}` +
      `${typeof d.criterion === 'string' ? ` ${d.about} now reads: ${d.criterion}` : d.drop === true ? ` ${d.about} was dropped.` : ''}`).join('\n') + '\n' : ''
  const rulings = ruled.length ? `\nWhen the review was stuck, an independent panel ruled on ${ruled.length === 1 ? 'this finding' : 'these findings'}. The rulings bind the rest of the run. A dismissed finding is closed: don't reopen it, file it again in other words, or hold a criterion unmet on it alone. A finding made minor no longer holds the work. An upheld finding stands as filed, for the author to fix and the reviewer to check.\n` +
    ruled.map(f => `- ${f.id} (${f.arbiter.ruling === 'dismiss' ? 'dismissed' : f.arbiter.ruling === 'downgrade' ? `made minor, was ${f.arbiter.from}` : 'upheld'}): ${oneLine(f.statement, 300)} Panel: ${f.arbiter.reasons.map(r => `${r.judge}: ${oneLine(r.reason, 300)}`).join(' ')}`).join('\n') + '\n' : ''
  return `\n# Decided by the panel\n${answers}${rulings}`
}

// The spec findings a reading settles, for the author to answer in its readings ledger and the
// reviewer to rule on there. Empty without any, so a run with a clean spec review has the same
// prompts as one without a spec review.
function pairSpecBlock(S, role) {
  const fs = pairSpecFindings(S)
  if (!fs.length) return ''
  const one = fs.length === 1
  const intro = role === 'author'
    ? `Before any work began, an independent reviewer read the criteria against the task, its documents and the code, and found ${one ? 'this problem' : 'these problems'}. Answer ${one ? 'it' : 'each'} in readings, citing its ID in requirement (for example "${fs[0].id}, C1"), with what the work does about it: the proposed reading, or another the task's words allow, with the reason. The reviewer rules on each reading like any other. Where a finding has no proposed reading and none inside the task's words settles it, return needs-user with the question instead.`
    : `Before any work began, a spec review read the criteria against the task, its documents and the code, and found ${one ? 'this problem' : 'these problems'}. The author answers ${one ? 'it' : 'each'} in the readings ledger under its ID. Rule on those readings like any other; a reading that answers a spec finding may also rest on the code the finding cites. That ruling settles the spec finding: resolutions name only review findings, never a spec finding's ID. A spec finding no reading in the ledger answers is unresolved: file it as a finding.`
  return `\n# Spec review findings\n\n${intro}\n` + fs.map(f => [`- ${f.id}${f.criteria.length ? ` (about ${f.criteria.join(', ')})` : ''}: ${f.statement}`,
    ...(f.quoted.length ? [`  Requirements as written: ${f.quoted.join('; ')}`] : []), ...(f.evidence ? [`  Evidence: ${f.evidence}`] : []),
    f.reading ? `  Proposed reading: ${f.reading}` : f.question ? `  No reading settles it, the spec reviewer found: ${f.question}` : '  No reading proposed.',
    ...(f.repeats ? [`  It repeats ${f.repeats}, which the user answered above; read it by that answer.`] : [])].join('\n')).join('\n') + '\n'
}

// The rules a Pair run holds the work to, as the spec reviewer checks the criteria against them.
function pairStageRules(S) {
  return [
    `- The author works in its own git worktree, checked out from HEAD, and changes nothing outside it until delivery.${pairDesigned(S) ? ' It designs first: the design and its test contract are reviewed before any code is written.' : ' This run has no design stage: the author writes the deliverable and its test contract together.'}`,
    '- Every criterion is covered by a test, by the verification command, or by a named inspection. Each test file and fixture lives under a test root: a test directory the base project already uses, never a production directory or the repository root.',
    '- Tests that depend on new code go in their own files, apart from the tests of behaviour that must stay the same, unless the user or a plan names the files.',
    '- The added and modified test files and fixtures are replayed on the original base revision, without the production, configuration or dependency changes, and on the final snapshot. A test of changed behaviour is expected to fail on base and pass at the end; a test of preserved behaviour passes on both.',
    `- ${S.verify ? 'The verification command runs on the final snapshot and must pass. ' : ''}A specified exception or error message is asserted exactly. Tests, criteria and the verification configuration are never weakened to obtain a pass.`,
  ].join('\n')
}

// The spec review, after setup and before the first author turn (pairSpecReview). One fresh
// reviewer reads the criteria against the task, its documents, the run's rules and the code, and
// sorts each problem into one a reading settles (to the author) and one only the user can (a stop).
function pairSpecPrompt(S) {
  const given = Array.isArray(S.raw.criteria) && S.raw.criteria.length, decided = !!S.pair.decisions.length
  return `You are reviewing the acceptance criteria of a pair run before its author starts. One author will ${pairDesigned(S) ? 'design the task below and then implement it' : 'do the task below'}, and an independent reviewer will hold every version to these criteria. When two requirements can't both hold, the run otherwise finds out only after one or more design reviews and then stops for the user, so find such problems now. This is a short read of the criteria against the task, its documents and the code, not a design review: don't attempt or design the task, and don't modify anything.

# Task

${S.task}
${goalBriefBlock(S)}${refsBlock(S)}${S.context ? `\n# Context from the user\n\n${S.context}\n` : ''}
# Acceptance criteria (${given ? 'given by the user' : 'written by setup from the task and the code'})

${specCriteria(S)}

# Verification command

${S.verify ? `\`${S.verify}\`, run from the root of a worktree. At the starting commit it ${S.baselineOk ? 'passes' : `fails: ${oneLine(S.baselineNote, 300)}`}.` : '(none)'}
${pairDecisionsBlock(S)}
# Setup observations and proposals (not requirements)

${S.repositoryNotes || '(none)'}

# The rules this run holds the work to

${pairStageRules(S)}

The repository is at ${S.run.repoRoot}, at the commit the author starts from. Read the code each criterion depends on, the reference documents and the repository instructions, and no more than that needs.

# What to look for

- Contradictions: two criteria that can't both hold as written, or a criterion that can't hold beside the task, a reference document, an explicit user decision or a rule above. Try to meet all of them at once on the hardest case they cover: a mechanism one criterion names against a limit another sets, a file one criterion fixes against a rule that needs another.
- Criteria wrong about the code: one that describes a function, file, option or behaviour that isn't there or works otherwise. Cite the file and line.
- Dropped requirements: something the task or a reference document requires that no criterion states, or that a criterion states more weakly. Quote it.
Don't ask for criteria the task doesn't call for, don't report preferences or wording, and don't judge whether a criterion can be checked inside the run: setup did that.

# Who settles each finding

- "reading": a reading inside the words of the task, the documents and the decisions settles it: an ambiguity with a conservative reading, a criterion that misdescribes the code but has an obvious correct reading, or a dropped requirement the work can simply meet. Put that reading in \`reading\`: what the work should do. The author answers each such finding in its readings ledger, and the reviewer rules on it there.
- "user": no such reading settles it: two requirements that can't both hold as written, or one that a fact you found makes impossible as written. Ask in \`question\`, saying what conflicts and giving the options you see, and set \`reading\` to "". The run stops and asks the user before the author starts, and setup then rewrites the criteria to the answer.
Choose "reading" whenever a reading keeps every requirement's intent.${decided ? ' The user\'s decisions above settle what they answer: don\'t ask again about anything they settle, only about a conflict they leave open, and then set `revisits` to the decision\'s ID and say in `leftOpen` what its answer leaves open. A question an answer already settles goes to the author, not the user.' : ''} In each finding, \`criteria\` lists the criterion IDs involved ([] when no criterion states the requirement), \`quoted\` the exact words of each requirement involved (a criterion, the task, a document or a rule above), and \`evidence\` a file:line, a quote, or a command and the real tail of its output.

An empty findings list is the right answer when the criteria hold together: don't pad it. In \`summary\`, give your verdict in one or two sentences.`
}

// The contract and mapping rules, shared by the design stage and by a run without one.
const PAIR_CONTRACT_RULES = `testRoots are repository-relative test directories, each with evidence from the base project's configuration or established layout. Never use '.' or designate a production directory as a test root. Each check needs a stable local id, criterion IDs in criteria, a concrete scenario (inputs/setup), expected observable outcome, and boundaries (or a reason none apply). For kind=test, supply purpose=changed or preserved, the planned file, a focused command run from repository root, and required fixtures, all files under those roots. For kind=gate, use purpose=preserved and the EXACT designated verification command, with file="" and fixtures=[]; explain which whole-suite requirement it checks. A gate is measured on the final snapshot and needs no replay mapping; it cannot replace changed-behavior tests or their baseline evidence. For kind=inspection, give a concrete inspection and reason automation is unsuitable; leave test execution fields empty. Cover every criterion without inventing meaningless tests. When the change copies, mirrors or reimplements behaviour another function already has (argument checks, messages, edge cases), add a check that runs both on the same inputs side by side, including combinations of arguments, and asserts they behave the same; a list of the criterion's cases alone does not show they agree. When the task, a plan or a criterion specifies an exception or error message, the planned check asserts that exact message: equality on the caught message, a match anchored at both ends, or the framework's exact-equality form (in PHPUnit, assertSame on the caught exception's getMessage()). Substring matchers (PHPUnit's expectExceptionMessage among them) and unanchored or $-anchored patterns do not count, because they also accept a message with extra text.`
const PAIR_LAYOUT_RULES = 'Prefer separate files for tests depending on a new API so load-time failures cannot erase preserved evidence. Explicit user decisions or required plan filenames override this layout preference. In shared files, give distinct focused commands for changed and preserved checks and verify that the preserved selection can load on base; a designated-gate check can cover the final whole-suite obligation.'
const pairMappingRules = (checks, roots) => `one entry per test file/focused command, with file, command, checkIds from ${checks} executable checks, and fixtures. Isolate commands at least by file; never group multiple test files into a command. Include every kind=test check, including preserved behavior; omit kind=gate and inspection checks from replayMapping. Never use a directory as file. Validate every mapping against ${roots} test roots before returning. Omissions do not remove obligations.`
const PAIR_REPLAY_NOTE = 'The helper replays added/modified test files and fixtures from the snapshot onto the ORIGINAL base; production/config/dependency changes are excluded.'
// A claim corrected in one place and restated in another kept findings open for several rounds:
// the author fixes every place with the defect in the same pass.
const PAIR_EVERY_PLACE = 'Before you answer a finding, search the whole deliverable for every other place with the same defect: each restatement of a claim it corrects, each copy of the pattern or call it names. Fix them all and name the places in your response: a fix in one place while a restatement elsewhere stays wrong leaves the finding open.'
// A reading the author settles alone, in a handoff or a note, was never ruled on: every author turn
// lists its readings, and the next review accepts or rejects each one by ID.
const PAIR_READING_RULES = 'List in readings every place this turn\'s work reads a requirement, criterion or approved contract check other than literally: an exact list treated as a minimum, an ambiguity or open threshold you settled, two requirements you reconciled, or a contract setup you cannot build as written and check another way. Give the requirement (its criterion ID, or its words in quotes), what it literally says, your reading, and the reason. List only readings not already in the readings ledger; return readings=[] when the work follows everything literally. A reading only in your notes or the handoff is not reviewed: the reviewer rules on each listed reading in the next review. An accepted reading binds the rest of the run; a rejected one comes back as an open finding. Propose a reading only where the requirement\'s words allow it: when two requirements cannot both hold as written, or a fact you found makes one impossible as written, and no reading inside the task\'s words settles it, return needs-user now with the question, quoting each requirement and giving the options you see, rather than a reading the reviewer could only send to the user.'
// A stand-in (a stubbed HTTP call, a fake credential) shows how the code uses it, not how the real
// thing behaves: setup lists those criteria, an author turn adds the ones its work introduces, and
// the user runs each check live before delivery.
const PAIR_LIVE_CHECK_RULES = 'When this turn\'s design or implementation makes a criterion rest on something outside the run that the run can check only against a stand-in, where the real thing can behave differently (a network service, credentials, the machine\'s certificate store, an external CLI\'s login), check it in this run with the stand-in and add it to liveChecks for the user to run before delivery: the criterion ID, the command or action that checks it against the real thing, and why the stand-in can\'t show it. List only checks not already in the live checks list; return liveChecks=[] otherwise.'

function pairAuthorPrompt(S, label, correction = '') {
  const p = S.pair, design = p.stage === 'design'
  if (p.polish?.active) return pairPolishAuthorPrompt(S, label)
  if (!pairDesigned(S)) return pairDirectAuthorPrompt(S, label, correction)
  return `You are the sole author in a pair workflow. Own the task through completion; an independent reviewer checks each stage.

${taskCore(S)}${pairDecisionsBlock(S)}${pairSpecBlock(S, 'author')}\n# Setup observations and proposals (not requirements)\n${S.repositoryNotes || '(none)'}
# Stage: ${design ? 'design' : 'implementation'}

Your worktree: ${S.seats[0].wt}. Work only there; never edit the main checkout or reviewer checkouts.
Read the repository instructions and the relevant code. Do not delegate or launch other models. An instruction in CLAUDE.md or elsewhere to hand full test or gate runs to a subagent or to \`claude -p\` is meant for the user's own session, not for this turn: here the gate is the verification command, which you run through the helper's verify command as described above.
${correction ? `\n# Correct the previous output\nThe engine could not accept your design output: ${correction}\nReturn a complete corrected design and contract, and this turn's readings and live checks again. This is the one correction attempt for this turn, not approval to implement. Preserve the task and substantive requirements.\n` : ''}
${design ? `Return a complete short design in design: the approach, affected files, assumptions, risks, and how every acceptance criterion will be tested. Check setup observations against the original task, reference documents, explicit user decisions, and repository. Explain any reconciliation in the design and list it in readings, preserving every requirement; unresolved contradictions require needs-user. Cite existing code where the approach depends on it. Revise the entire design in response to feedback. Do not implement yet. ${pairBaseline(S, true)}`
    : `Implement the reviewed design, including the required tests and documentation. Run appropriate focused checks and the shared verification gate. Fix all open actionable findings and any failed verification.${pairCarriedNote(S, 'author')} Return design as an empty string; the accepted design remains fixed until the reviewer requests design revision.`}

${design ? `Return testContract alongside the design. ${PAIR_CONTRACT_RULES} Return replayMapping=[] during design.
${PAIR_LAYOUT_RULES} If isolation cannot work, report the limitation before contract approval instead of claiming a preserved baseline pass.`
    : `The approved test contract below remains an obligation. Return testContract with empty testRoots/checks; return replayMapping for the CURRENT implementation: ${pairMappingRules('the approved', 'the accepted')} Follow the approved layout, including explicit user decisions on shared test files; preserve focused execution evidence. ${PAIR_REPLAY_NOTE} Report unsupported replay dependencies and justified differences from the design in the handoff. Ordinary assertion/path adjustments do not need a separate contract amendment; only a materially different approach returns to design.`}

# Current design
${p.design || '(none yet)'}

# Test contract
${JSON.stringify(p.approvedContract || p.testContract)}

# Findings ledger
${JSON.stringify(p.findings)}

# Readings ledger
${JSON.stringify(p.readings)}

# Live checks
${JSON.stringify(p.liveChecks)}

# Latest review and measurement
${JSON.stringify({ review: p.lastReview, measurement: p.measurement })}
${pairMeasurementRecord(S) ? `The measurement leaves out what each execution printed: read it in ${pairMeasurementRecord(S)}, where every replay record and the suite carry the tail of their output, or in the logs they name.\n` : ''}
# Author continuity
${p.author?.notes || '(first author turn)'}

For each open finding, return one entry in addressed: its ID, with action changed and the change made in response, or action disputed and an evidence-backed disagreement. You cannot close a finding yourself. ${PAIR_EVERY_PLACE} If a finding needs a user decision, return needs-user now with its existing ID and question; do not spend another author turn restating the conflict. Do not weaken tests, criteria, or the verification configuration to obtain a pass. If the task requires a user decision, return status needs-user and specific questions; if execution is blocked, return blocked with the reason in summary. Otherwise return done.
${PAIR_READING_RULES}
${PAIR_LIVE_CHECK_RULES}
Save each script or command file whose output supports a claim (a probe, a coverage or equivalence check) under ${S.run.room}/${label}/probes/, not in /tmp or $TMPDIR, which are cleared after the run, and cite it by that path. Have each probe take the checkout it inspects as an argument instead of naming your worktree, so the reviewer can rerun it on its own checkout. Start each probe file's name with \`probe-\` so it cannot shadow a standard-library or project module, and run Python probes with \`python3 -I\`.
Write a concise handoff at ${S.run.room}/${label}/A.md (create the directory). Include the ${design ? 'full design' : 'change summary and actual checks'}, responses to findings, and important remaining work. Return private notes sufficient for a fresh author context to continue. Keep implementation and design artifacts inside this run until delivery.`
}

// The author's prompt when the run has no design stage: the first turn writes the deliverable and
// its test contract, and every turn after it keeps both current.
function pairDirectAuthorPrompt(S, label, correction = '') {
  const p = S.pair
  return `You are the sole author in a pair workflow. Own the task through completion; an independent reviewer checks each version.

${taskCore(S)}${pairDecisionsBlock(S)}${pairSpecBlock(S, 'author')}\n# Setup observations and proposals (not requirements)\n${S.repositoryNotes || '(none)'}
# Stage: implementation (this run has no design stage)

Your worktree: ${S.seats[0].wt}. Work only there; never edit the main checkout or reviewer checkouts.
Read the repository instructions and the relevant code. Do not delegate or launch other models. An instruction in CLAUDE.md or elsewhere to hand full test or gate runs to a subagent or to \`claude -p\` is meant for the user's own session, not for this turn: here the gate is the verification command, which you run through the helper's verify command as described above.
${correction ? `\n# Correct the previous output\nThe engine could not accept your test contract, replay mapping or readings: ${correction}\nReturn a complete corrected testContract and replayMapping for the current implementation, and this turn's readings and live checks again, changing the worktree only where the correction needs it. This is the one correction attempt for this turn. Preserve the task and substantive requirements.\n` : ''}
This run skips the design stage: write the deliverable itself, not a design or a plan for it, including the required tests and documentation; the reviewer reviews the measured result directly. Check setup observations against the original task, reference documents, explicit user decisions, and repository; explain any reconciliation in the handoff and list it in readings, preserving every requirement; unresolved contradictions require needs-user. Run appropriate focused checks and the shared verification gate. Fix all open actionable findings and any failed verification; when the latest review says the approach itself must change, change it in this turn. Return design as an empty string.

Return testContract for the CURRENT deliverable: the checks the reviewer holds it to. ${PAIR_CONTRACT_RULES} When the deliverable is a document or a plan, its criteria are usually checked by kind=inspection, and testRoots may be empty when no check is kind=test. Every file:line, code snippet, literal and call chain such a document states or prescribes is a claim: confirm each one against HEAD, with a saved probe where reading is not enough, before handoff. Keep that evidence (claim checks, traces, probe output) in the handoff and probes, not in the deliverable, unless the task asks for it there: the reviewer reviews the deliverable, and analysis inside it is more text to review. The contract is yours to keep current: return it whole every turn, extended or corrected where findings call for it, never weakened to obtain a pass. ${PAIR_LAYOUT_RULES} If isolation cannot work, report the limitation in the handoff instead of claiming a preserved baseline pass.
Return replayMapping for the CURRENT implementation: ${pairMappingRules("your contract's", "your contract's")} ${PAIR_REPLAY_NOTE} Report unsupported replay dependencies in the handoff.

# Test contract
${p.approvedContract ? JSON.stringify(p.approvedContract) : '(none yet)'}

# Findings ledger
${JSON.stringify(p.findings)}

# Readings ledger
${JSON.stringify(p.readings)}

# Live checks
${JSON.stringify(p.liveChecks)}

# Latest review and measurement
${JSON.stringify({ review: p.lastReview, measurement: p.measurement })}
${pairMeasurementRecord(S) ? `The measurement leaves out what each execution printed: read it in ${pairMeasurementRecord(S)}, where every replay record and the suite carry the tail of their output, or in the logs they name.\n` : ''}
# Author continuity
${p.author?.notes || '(first author turn)'}

For each open finding, return one entry in addressed: its ID, with action changed and the change made in response, or action disputed and an evidence-backed disagreement. You cannot close a finding yourself. ${PAIR_EVERY_PLACE} If a finding needs a user decision, return needs-user now with its existing ID and question; do not spend another author turn restating the conflict. Do not weaken tests, criteria, or the verification configuration to obtain a pass. If the task requires a user decision, return status needs-user and specific questions; if execution is blocked, return blocked with the reason in summary. Otherwise return done.
${PAIR_READING_RULES}
${PAIR_LIVE_CHECK_RULES}
Save each script or command file whose output supports a claim (a probe, a coverage or equivalence check) under ${S.run.room}/${label}/probes/, not in /tmp or $TMPDIR, which are cleared after the run, and cite it by that path. Have each probe take the checkout it inspects as an argument instead of naming your worktree, so the reviewer can rerun it on its own checkout. Start each probe file's name with \`probe-\` so it cannot shadow a standard-library or project module, and run Python probes with \`python3 -I\`.
Write a concise handoff at ${S.run.room}/${label}/A.md (create the directory). Include the change summary and actual checks, responses to findings, and important remaining work. Return private notes sufficient for a fresh author context to continue. Keep implementation artifacts inside this run until delivery.`
}

function pairReviewPrompt(S, label, checkout, correction = null, native = false) {
  if (S.pair.polish?.active) return pairPolishReviewPrompt(S, label, checkout, correction, native)
  const p = S.pair, design = p.stage === 'design', designed = pairDesigned(S), challenged = pairChallengesDue(S)
  const tag = pairReviewTag(S)
  return `You are the independent reviewer in a pair workflow. This is a fresh review context. You did not author the work. Review the current artifact yourself, using repository evidence, and verify every proposed finding resolution. Resolve existing findings under their current IDs in both design and code reviews; never refile an unresolved issue under a new ID.

${taskCore(S)}${pairDecisionsBlock(S)}${pairSpecBlock(S, 'reviewer')}\n# Setup observations and proposals (not requirements)\n${S.repositoryNotes || '(none)'}
# Review stage: ${p.stage}
Version: ${pairVersion(S)}
Return that exact version. Return complete=true only after examining the entire current artifact and every acceptance criterion, including regressions introduced by fixes.
${correction ? `\n# Correct the previous structured review\n${correction.error}\nThis is one correction attempt for this artifact. Preserve substantive criticisms, findings, and resolutions; correct the invalid structured fields. Do not invent rejecting checks or convert rejection into approval. The prior submission was:\n${JSON.stringify(correction.review)}\n` : ''}

Repository checkout to inspect: ${checkout}
${hostMaterializationNote(S, label, tag, checkout, native)}
This checkout is separate from the author's worktree. Do not edit the author's worktree, main checkout, design, criteria, or verification configuration. You may run probes in your own checkout; assess the original snapshot, record the probe commands and results, and restore any tracked files you change. Save each probe script or command file under ${S.run.room}/review-${label}/probes/, not in /tmp or $TMPDIR, which are cleared after the run, and cite it by that path in your evidence. Start each probe file's name with \`probe-\` so it cannot shadow a standard-library or project module, and run Python probes with \`python3 -I\`. Never treat a passing probe on modified code as evidence about the reviewed snapshot. Do not delegate or launch models. Do not read the author's private notes or session history.${S.auditors[0]?.vendor === 'gemini' ? `\n${GEMINI_REVIEWER}` : ''}

${designed ? `# Design\n${p.design}\n\n` : ''}# Test contract
${JSON.stringify(p.approvedContract || p.testContract)}

${design ? `Independently check proposed reconciliations against the original task, reference documents, and explicit user decisions; setup notes cannot waive requirements. Check that the criteria cover the entire original request. Check the approach against the task and existing code: correctness, missing requirements, assumptions, alternatives that materially affect the outcome, scope, and planned test coverage. Where the change copies or mirrors behaviour from another function, require a side-by-side check that the two agree. Verify every proposed test root against the BASE repository configuration/layout and its cited evidence; naming a directory does not make it a test root. Reject production roots and missing concrete outcomes/boundaries. Check that every planned test and fixture is a regular file under an accepted root and each focused command is executable by the replay helper. Shared files are allowed when required by the user or plan: inspect focused selection and base loadability. Prefer separate files otherwise. Whole-suite preservation must use kind=gate with the exact designated command, never a directory in a file mapping. Gate evidence establishes final-suite success, not a changed-behavior baseline failure. Each criterion is met only if the design explains how it will be satisfied and checked; assess it met when the design satisfies it apart from minor findings.
${pairChallengeRules(true)} ${pairBaseline(S)}`
    : `${designed ? 'Review the implementation and tests against the task and approved design.' : `Review the implementation and tests against the task. This run has no design stage, so no one has reviewed the test contract above: review it here as part of the artifact. Verify every test root against the BASE repository configuration/layout and its cited evidence, check that the contract covers the entire original request and every criterion, and ${challenged ? `file a finding for each gap. No review has challenged this contract yet. ${pairChallengeRules(false)}` : 'judge for each criterion whether its checks would reject a plausible wrong implementation; file a finding for each gap.'} Inspection checks must name a concrete inspection; perform each one yourself.`} Inspect the whole diff at ${p.measurement.snapshot.diff}, not only the latest fixes. ${pairReviewScope(S)} Look for incorrect behavior, regressions, missing requirements, and tests that would miss the defect. The neutral helper measured this exact snapshot. This summary leaves out what each execution printed: read that in the helper's full record, ${pairMeasurementRecord(S)}, where every replay record and the suite carry the tail of their output, and in the logs they name:
${JSON.stringify(p.measurement)}
Passing tests do not replace code review. Treat a failing or missing required check as unresolved.${pairInfrastructure(S).length ? ` This measurement could not run because of the environment, not the snapshot (${pairInfrastructure(S).join(' ')}). Readiness already reports that, and neither the author nor you can fix it: don't file a finding for it or reopen one about it. Assess a criterion that needs the missing results partial, with that reason in its note, and review the code on its merits.` : ''}
Interpret the raw replay records for each check from their output in that record, reading the logs when the tail is not enough. A base fatal at file level (including a missing new API), pass, timeout, or tool error is evidence to interpret, not an automatic red/green verdict. Records cover files/commands and associated check IDs; an aborted file does not prove individual assertions ran. Preserved behavior should pass on base; changed behavior passing there needs investigation. Distinguish the intended missing behavior from infrastructure failure using actual output. If inconclusive, reflect that in criterion assessments/findings rather than approving solely because a record exists. A base record with reused=true is the same execution as an earlier measurement's, carried over because its inputs were identical (base commit, command, test and fixture bytes, timeout and settings); it is not a new run.
Inspect every overlay exclusion and missing preserved-behavior signal. Compare actual assertions and coverage with the ${designed ? 'approved ' : ''}contract and report omissions or weakening through findings. Check that each mapped command really isolates its named file and executes its claimed checks. Attack the whole implementation for uncovered requirements, regressions, races, numeric mistakes, and defects introduced by fixes: the contract is a floor, not the review checklist. Where the change copies or mirrors behaviour from another function, run both on the same inputs beyond the listed cases, including combinations of arguments, and file any difference.${challenged ? '' : ' Return challenges=[] during code review.'}
That measurement is the gate result for this snapshot: don't rerun the verification command or the checks in it. Run only targeted probes, such as one test or one analyser on the changed files. Sandboxes can block the sockets that parallel workers use: if a probe fails that way, run the tool single-process.`}

${PAIR_SEVERITY}

# Findings and proposed responses
${JSON.stringify({ findings: p.findings, addressed: p.author.addressed })}

# Readings ledger
${JSON.stringify(p.readings)}
${pairLiveChecksNote(S)}
Use resolutions to update existing IDs: open if still actionable, fixed only after inspecting the correction, refuted only with evidence that the finding was mistaken. Give concrete evidence for every resolution. Reopen an old ID when its defect recurs. Missing resolutions leave findings open.${designed ? ' In design review, leave code findings open until the implementation is fixed; check that the revised design explains their correction.' : ''}${pairCarriedNote(S, 'reviewer')}${pairLensNote(S)} Add only genuinely new defects in findings; the engine assigns their IDs. When the same defect appears in more than one place (a claim restated, a pattern repeated, a call copied), file it once and list every place; resolve it fixed only after checking each one.${design ? ` ${PAIR_DESIGN_SEVERITY}` : ''} Put optional preferences and unrelated improvements in suggestions; do not manufacture findings to fill a quota.
In rulings, rule on every reading the ledger lists as proposed, exactly one ruling each, with evidence. Accept a reading only when it keeps the requirement's intent and the original task, reference documents or explicit user decisions support it; setup observations alone cannot. Reject it when the requirement can and must be met as written, citing what shows that; the engine files each rejected reading as a major finding. Rule needs-user only on a reading that one of your questions cites. Accepted readings are settled: hold the work to them and do not reopen them. Return rulings=[] when no reading is proposed.
Return a question in questions when a finding, new or existing, or a reading can be settled only by the user: two requirements that cannot both hold as written, or a requirement that a fact your evidence shows makes impossible as written, with no reading inside the task's words that settles it. Put the exact words of each requirement involved in quoted; in question, cite the finding or reading ID and give the options you see; say in summary what the user must decide. Keep any finding it concerns open as usual. A question stops the run and goes to the user at once, so ask it in the first review that can show the conflict, not after another round. Ordinary defects, missing evidence, unclear code and preferences are findings, never questions. Otherwise return questions=[].
Return an evidenced met/partial/unmet assessment for every acceptance criterion, exactly one each, with criterion set to its bare ID (C1, not the criterion's text); challenges name their criterion the same way. ${designed ? 'In code review, set requiresDesignRevision=true only if the implementation needs a materially different design; explain it in a finding. The engine will return the author to design review. In design review, keep that field false and express needed revisions as findings.' : 'This run has no design stage to return to: keep requiresDesignRevision false, and when the approach itself must change, say so in a finding; the author reworks it in the next implementation turn.'} Return complete=false if you cannot finish the review; an empty findings list is not approval in that case.`
}

// What a finding's severity means. Without it, imprecise wording was filed as major and a run's
// budget ran out on polish. A blocker or major names the failure it causes, or the engine files it
// as minor; minor findings never hold the work for a review round of their own (pairPolishDue).
// Its parts, for the lens prompt (pairLensPrompt): a lens assesses no criteria.
const PAIR_SEVERITY_SCALE = `Rate a finding by what goes wrong if it stays, not by how sure you are or how easy it is to fix. Ask whether someone using or building on this work would hit a real problem.
- blocker: the work does the wrong thing on the task's main path, breaks behaviour that worked before, loses data or opens a security hole; for a document or plan, it states something false that work built from it would rely on.
- major: the same on a plausible input or case; a requirement or criterion the work does not meet; changed behaviour that no check would catch.
- minor: anything else worth the author's time: wording, naming, style, a rare case, a check that could be tighter, polish.
Give every blocker and major finding a failure: the concrete input or situation, and what goes wrong in it. A finding that cannot name one is minor, and the engine files it as minor. Leave failure empty for a minor finding.`
const PAIR_SEVERITY_SCOPE = 'A problem the work neither introduced nor touched is out of scope unless the task requires fixing it. Preferences without a reason are suggestions, not findings. Finding nothing is a good outcome when it is true: an empty list from a careful review is worth more than a padded one.'
const PAIR_SEVERITY = `# Severity

${PAIR_SEVERITY_SCALE}
Minor findings never hold the work for a review round of their own: once only minor ones are open, every criterion is met and verification passes, the author gets one pass to fix or decline them, a short check confirms that pass, and what is left goes to the user. So assess a criterion partial or unmet only when a blocker or major finding, open or new in this review, or a failing required check shows what fails it; a criterion with only minor findings against it is met.
${PAIR_SEVERITY_SCOPE}`

// The author's evidence is not the deliverable: findings about a probe script or the analysis
// around a document kept two document runs reviewing for their whole budget.
function pairReviewScope(S) {
  return `The author's handoff, notes and probes under ${S.run.room} are evidence, not the deliverable: use and spot-check them, but a flaw in them is a finding only when it hides a defect in the deliverable or weakens a check the contract relies on. When the deliverable is a document or a plan, hold it to what its reader needs: a false claim, a missing requirement, or a step the reader would have to guess at. Analysis it carries is checked for the claims the rest relies on, not polished.`
}

// At design, minor findings don't hold the design: they stay open into the code stage. So design
// review spends its findings on what the design decides.
const PAIR_DESIGN_SEVERITY = 'Minor findings do not block design approval: they stay open, and code review checks them against the implementation. Blocker and major findings block design approval. At design, raise a new finding for a defect that affects an acceptance criterion, correctness or scope; leave benchmark, documentation and wording detail to code review unless a criterion depends on it.'

// Design findings still open at the code stage: minor ones the design was approved with, and any
// the user chose to carry into the implementation. Both participants hold them as code-stage items.
function pairCarriedNote(S, role) {
  const p = S.pair
  const ids = p.stage === 'code' && pairDesigned(S) ? pairOpen(S).filter(f => f.stage === 'design').map(f => f.id) : []
  if (!ids.length) return ''
  const list = ids.length === 1 ? `Design finding ${ids[0]} is` : `Design findings ${ids.join(', ')} are`
  return role === 'author'
    ? ` ${list} still open and carried into this implementation: fix each in the code, tests or documentation, or dispute it with evidence; the reviewer checks ${ids.length === 1 ? 'it' : 'them'} against the code.`
    : ` ${list} still open and carried into code review: resolve ${ids.length === 1 ? 'it' : 'each'} against the implementation, fixed once the code, tests or documentation address it, open otherwise.`
}

// Lens findings are the main reviewer's to resolve: a lens reviews each stage once and never
// checks the fix. Empty without any, so a run without lenses has the same prompts as before.
function pairLensNote(S) {
  const lensed = S.pair.findings.filter(f => f.lens)
  if (!lensed.length) return ''
  const names = [...new Set(lensed.map(f => f.lens))]
  return ` Findings with a lens field (${names.join(', ')}) came from a focused review through that lens, which reviewed this stage once and will not check the fix. Resolve them like any other finding, under their IDs, and don't refile them. For a blocker or major one, fixed needs the failure it names checked against the revised ${S.pair.stage === 'design' ? 'design' : 'snapshot'}: rerun its probe or one of your own, saved under your probes directory, and cite the result; refuted needs the concrete reason the lens's argument fails, not a judgement that the concern is small.`
}

// What each lens looks for, the evidence it needs, and its bar for blocker and major.
const PAIR_LENS_TEXT = {
  performance: `# Your lens: performance

Find where this change makes the work slower or heavier than the task can afford, or satisfy yourself that it doesn't:
- Complexity on the paths the task names: loops nested over inputs that grow, work repeated that could be done once, a linear scan where the data has an index or an order.
- I/O and calls: queries or requests in a loop (N+1), reading a whole file or table where a part would do, missing batching, work redone on every call that could be hoisted or cached.
- Memory: copies of large inputs, structures that grow without bound, results held longer than needed.
- Regressions: a path that was fast before the change and isn't now. Compare against the base revision.
- What the task asks: a stated size, latency or throughput, and the inputs the code will plausibly see. Read the callers, and any benchmarks the repository has, to judge what sizes are representative.

Evidence: a probe that times base against the snapshot on the same inputs, at two or more representative sizes, reported as ratios (sandbox timings are noisy, so absolute times prove little); or a complexity argument tied to file:line, with the input that triggers it. At the design stage, argue from the design and the code it builds on. Major: asymptotically worse than base, or than the task requires, on a plausible input, or a measured slowdown of 2x or more on a path the task names; blocker when it makes the main path unusable at a size the task names. A speedup you haven't measured, or a constant factor on a cold path, is a suggestion, not a finding.`,
  security: `# Your lens: security

Find how this change could be abused or could leak, or satisfy yourself that it can't:
- Untrusted input: every value the change reads from across a trust boundary (a user, a request, a file, the environment, another process), followed to where it is used: file paths (traversal, symlinks), shell commands, queries, templates, deserialisation, regular expressions (catastrophic backtracking), and sizes or counts (exhaustion).
- Authority: checks that are missing, run after the action, or can be bypassed; secrets or credentials that are logged, returned, written to disk or put in error messages; permissions on files the change creates.
- Failure: errors that fail open, partial writes left behind, temporary files in shared places, races between a check and its use.
- Dependencies and defaults: a new dependency, a weakened default, verification turned off.

Evidence: the concrete input or call sequence, the trust boundary it crosses, what it reaches, and the impact, shown by a probe in your checkout where you can. Major: an input a plausible caller or attacker controls reaches a dangerous use, or a secret reaches a place others can read; blocker when it does on the main path. A hardening idea with no input that reaches it is a suggestion.`,
  maintainability: `# Your lens: maintainability

Judge whether a strong maintainer of this codebase would merge this change as it is, not merely whether it works:
- Simplicity: look hardest for what could be deleted or reused: a helper the codebase already has, a branch that can't happen, a parameter nobody passes, a layer that only forwards, code duplicated within the change.
- Abstractions: at the right level, each earning its keep; no speculative generality, and no indirection a reader has to unwind for nothing.
- Fit: the codebase's own conventions, names, error handling and helpers. Read the neighbouring code before calling something inconsistent.
- Change tolerance: name one or two plausible next changes to this code (from the task, the history of the files it touches, or its obvious extension points), and trace what each would have to touch.

Evidence: the file:line the change duplicates or ignores, or the traced next change and the places it must touch. Major: a structure with a concrete consequence on a plausible next change or on the task's own requirements: a rule copied into places that will drift apart, an abstraction that forces every caller to repeat a check, a change the task implies that would have to touch many places. Duplication or a naming or style point without such a consequence is minor; taste is a suggestion.`,
  tests: `# Your lens: the tests

Judge whether the tests would catch this change breaking. Whether the work is right is the main reviewer's lens; yours is whether anything would notice if it weren't:
- At the design stage: for each acceptance criterion, a plausible wrong implementation that would pass every planned check. That gap is the finding.
- At the code stage, for executable code: in your checkout, break the change in the obvious ways (invert a condition, drop a branch, return early, move a boundary by one), and run the focused test meant to catch it, confirming it actually ran: a focused test against your own mutation is the targeted probe this lens needs, even when the gate also runs it. A break no test catches is a finding: give the edit and the real tail of the run, and restore the file.
- Coverage: each behaviour the change introduces or alters has a test that fails without it. Go through the diff hunk by hunk.
- Edges: cases the criteria and the code imply (empty, zero, boundary, error paths) that no test exercises.
- Quality: tests that assert implementation details, pass for the wrong reason, or depend on order, time or the environment.
For a document or plan, judge its inspection checks instead: an inspection that would pass a plainly wrong document.

Major: a wrong implementation, or a surviving break, on behaviour an acceptance criterion or the task requires. A gap on a rare case is minor.`,
  numerical: `# Your lens: numerical accuracy

Find inputs where this change computes the wrong number, or satisfy yourself that it doesn't:
- Cancellation: subtracting nearly equal quantities, an alternating series summed term by term, a formula exact in algebra that loses digits in floating point where an equivalent form (a rearrangement, a transformation, a recurrence run in its stable direction) keeps them.
- Range: intermediates that overflow or underflow although the result is representable (a factorial, a power, a product of terms), and integer edges (the most negative value, a product past the type's width, a silent conversion to float).
- Domain: zeros, poles, branch cuts and the boundaries where the code switches methods; large and small magnitudes, and both signs.
- Convergence: a fixed iteration count, an absolute tolerance where the result can be tiny or huge, a stopping rule a slowly converging or diverging input defeats.
- Special values: NaN, ±INF, −0 and subnormals, as inputs and as results, against what the task or the codebase says they should give.
- Tests: a tolerance looser than the error it should catch, or an expected value taken from the code under test rather than an independent source.
- Cost: accuracy bought with a much slower method (exact or arbitrary-precision arithmetic, far more terms or iterations) on inputs the task covers. Accuracy is the goal only to the tolerance; time a call at base and in this change on the slowest inputs you can find, and when the change is ten or more times slower, say so with the timings, in a finding of its own or with the finding that asks for the method. A fix you ask for should keep the cost of the inputs it doesn't need to change.

Evidence: for each input you name, the result next to an independent reference, and the relative error (or ULPs) against the tolerance the task, the documentation or the existing tests claim. A reference is an arbitrary-precision evaluation (python3 -I with mpmath or decimal, bcmath, bc), a published value, a closed form, or an identity or recurrence the true values satisfy; never the code under review. Check with one command which reference tools exist before relying on one, and say which you used. At the design stage, argue from the method the design chooses and the inputs the task names. Major: an input in the domain the task or the documentation covers where the error exceeds that tolerance (with none stated, where more than half the type's significant digits are lost), or NaN, INF or an exception where a finite result exists; blocker when it happens on inputs the task names. An error within tolerance, or outside the covered domain, is minor at most. A slowdown is minor, unless a call on inputs the task covers takes a second or more where base took milliseconds: that is major, since a caller can't use it.`,
  // The control arm for benchmarking lenses: the same pass, timing and ledger as a lens, with no
  // focus, so a lens is compared against an equal-cost extra review rather than against none.
  general: `# Your lens: a second general review

You have no particular lens: this is an independent second review of the stage, covering what the main reviewer covers, without its conclusions. Find where the work fails the task, or satisfy yourself that it doesn't:
- Correctness: the work against the task and every acceptance criterion, on the inputs and cases the task names and the plausible ones it implies.
- Regressions: behaviour that worked at the base revision and doesn't now, including anything a fix changed.
- Missing requirements: what the original task asks for that the work leaves out or does only in part.
- Tests: a plausible wrong implementation, or a defect in this one, that every planned or written check would pass.

Evidence: repository evidence for each finding: the file:line or design passage, the concrete input or situation, and what goes wrong, shown by a probe in your checkout where you can. At the design stage, argue from the design and the code it builds on. Major: a requirement or criterion the work does not meet, a regression, or a wrong result on a plausible input; blocker when it happens on the task's main path. A preference, or a concern with no input that shows it, is minor at most.`,
}

// A lens's review of the stage the main reviewer just approved (pairLensPass): fresh context, one
// lens, findings only. Built from the ledger as it stood before the pass, the same for every lens.
// name is the lens's own turn name (its checkout, probes and room directory).
function pairLensPrompt(S, a, name, checkout, native = false) {
  const p = S.pair, design = p.stage === 'design', designed = pairDesigned(S), tag = pairReviewTag(S)
  const accepted = p.readings.filter(r => r.status === 'accepted').map(({ id, requirement, reading }) => ({ id, requirement, reading }))
  const open = pairOpen(S).map(({ id, severity, statement, lens }) => ({ id, severity, statement, ...(lens ? { lens } : {}) }))
  return `You are a focused reviewer in a pair workflow, reviewing through one lens: ${a.lens}. This is a fresh review context. You did not author the work. The main reviewer has just approved this ${design ? 'design and its test contract' : 'measured snapshot'} against the task and its acceptance criteria. ${a.lens === 'general' ? 'Your job is an independent second look at the same work, for what the main reviewer may have missed.' : 'Your job is what a general review skims past in your lens.'} You review this stage once; the author then answers what you find, and the main reviewer checks each fix.

${taskCore(S)}${pairDecisionsBlock(S)}${accepted.length ? `\n# Accepted readings\nThe main reviewer accepted these readings of the requirements; they are settled.\n${JSON.stringify(accepted)}\n` : ''}
# Review stage: ${p.stage}
Version: ${pairVersion(S)}
Return that exact version. Return complete=true only after examining the whole ${design ? 'design and contract' : 'change'} through your lens.

Repository checkout to inspect: ${checkout}
${hostMaterializationNote(S, name, tag, checkout, native)}
This checkout is separate from the author's worktree. Do not edit the author's worktree, main checkout, design, criteria, or verification configuration. You may run probes in your own checkout; assess the original snapshot, record the probe commands and results, and restore any tracked files you change. Save each probe script or command file under ${S.run.room}/review-${name}/probes/, not in /tmp or $TMPDIR, and cite it by that path in your evidence. Start each probe file's name with \`probe-\` and run Python probes with \`python3 -I\`. Do not delegate or launch models. Do not read the author's private notes or session history.${a.vendor === 'gemini' ? `\n${GEMINI_REVIEWER}` : ''}

${designed ? `# Design\n${p.design}\n\n` : ''}# Test contract
${JSON.stringify(p.approvedContract || p.testContract)}

${design ? `Judge the design through your lens: what the approach, built as designed, would get wrong. Read the code it builds on. Focused probes are fine; don't run the full verification command.`
    : `Read the whole diff at ${p.measurement.snapshot.diff}. The neutral helper measured this exact snapshot and the main reviewer approved it; its full record is ${pairMeasurementRecord(S)}. Don't rerun the verification command or the checks in it: run only targeted probes. Sandboxes can block the sockets that parallel workers use: if a probe fails that way, run the tool single-process.`}

${PAIR_LENS_TEXT[a.lens]}

The approved test contract fixes which files hold the tests: the author implements that layout and the closing polish pass keeps it, so a minor finding about where tests live, or how they are split across files, can't be acted on. Put such a point in suggestions unless it is a blocker or major.

# Severity

${PAIR_SEVERITY_SCALE}
Minor findings never hold the work: the author gets one pass to fix or decline them before the run ends, so file one when it is worth the author's time, and don't raise its severity to be heard.
${PAIR_SEVERITY_SCOPE}

# Open findings
${JSON.stringify(open)}
These are already filed. Don't file a defect one of them already covers; file only what is new.

${a.lens === 'general' ? '' : 'Return findings through your lens only: correctness against the criteria, and every other concern, is the main reviewer\'s. '}Keep the scope to what the change introduced or touched, or what the task makes relevant: a problem that was already there, in code the change doesn't touch, is out of scope. Put optional improvements in suggestions. Return complete=false if you cannot finish the review.`
}

// The reviewer reads the live checks and leaves them alone: they are for the user to run, against
// the real thing, before delivery.
function pairLiveChecksNote(S) {
  const live = S.pair.liveChecks || []
  return live.length ? `\n# Live checks\n${JSON.stringify(live)}\nThese criteria are checked in this run only against a stand-in for something outside it, and the user runs each live check against the real thing before delivery. Assess them on the evidence inside this run, the stand-in included. Don't run the live checks (you have no network), and don't file the missing live result as a finding.\n` : ''
}

// The structured challenge a design review returns, and a code review without a design stage
// returns whenever the contract is new to review: for each criterion a plausible wrong
// implementation and the checks that reject it.
function pairChallengeRules(designed) {
  return `Return exactly one structured challenge per criterion in challenges: criterion, a substantive wrongImplementation, and rejectingCheckIds that resolve to contract checks covering that criterion: each cited check's criteria must include the challenged criterion (a check covering only C5 cannot reject a wrong implementation of C3). If no check rejects a plausible wrong implementation, return rejectingCheckIds=[] and raise an evidenced ${designed ? 'blocker or major finding, assess that criterion partial/unmet, or request design revision with the reason in summary' : 'blocker or major finding, or assess that criterion partial/unmet'}. Never cite a check you believe is ineffective just to fill the array. Approval requires a rejecting check for every challenge. Describe a plausible incorrect result and its rejecting inspection for non-code criteria. Judge whether the checks actually reject that implementation; valid IDs alone are insufficient.`
}

// The design stage needs no gate run: setup measured the base revision, or on the standalone
// runtime the runner did, outside any model's sandbox. Focused checks are another matter: without
// them a design author proved its tests through reflection and auto_prepend workarounds, and could
// show neither that a planned test fails on base nor that a filter selects the tests it names.
function pairBaseline(S, author = false) {
  if (!S.verify) return ''
  return `${S.runnerBaseline ? 'The runner ran the verification command on the base revision, outside any model\'s sandbox,' : 'Setup ran the verification command on the base revision,'} and it ${S.baselineOk ? 'passed' : `failed: ${S.baselineNote}`}. Don't run that full command during the design stage. ` +
    (author ? 'Focused checks that gather evidence for the design are fine: a single test file or filter, one analyser on the files in question, a probe, or prototype code run against the existing tests from a scratch copy in this turn\'s probes directory. Use them to show, for example, that a planned test fails on base or that a filter selects the intended tests, and cite them in the design. Change no tracked file in the worktree until implementation. '
      : 'Focused checks of a claim in the design are fine: a single test file or filter, one analyser on the files in question, or a probe in your own checkout. ') +
    'The design says which of the full command\'s checks the implementation must pass and how the new tests are checked.'
}

// The checkout's directory name under snap/ is its path's last part (a stand-in's has a suffix). A
// turn run by a CLI gets its checkout from seat-run (--checkout) before it starts; a native Claude
// turn has no transport to make it, so it creates the checkout as its first step.
function hostMaterializationNote(S, label, tag, checkout, native = false) {
  const cmd = `${S.cli} materialize --run-dir ${shq(S.run.runDir)} --seat A --label ${shq(tag)} --name ${shq(String(checkout).split('/').pop())}`
  return `${native ? `Nothing has created that checkout yet: create it first, with ${cmd}, which prints its path.` : `The run created that checkout before your turn; if it is missing, create it with ${cmd}.`} Inspect this checkout, not the main repository's working files.`
}

// --brief prints the result already in the output schema's shape, without what each execution
// printed (the job's status.json keeps it), so the transport copies about a third of the record.
function pairMeasurePrompt(S, label) {
  return `You are transporting a deterministic verification result for the pair workflow. Do not review, change, or judge the implementation. Run exactly:
${S.cli} measure --run-dir ${shq(S.run.runDir)} --seat A --label ${shq(label)} --replay-json ${shq(JSON.stringify(pairReplayRequest(S)))} --brief --max-wait 5
If status is running, poll ${S.cli} wait --run-dir ${shq(S.run.runDir)} --job ${shq(`measure-A-${label}`)} --brief --max-wait 5 until it finishes. Poll an active shell session before launching another command. Do not use sleep polling.
The finished result is one line of JSON in exactly the shape you return. Return it as printed: the same keys and values, including the whole replay object and every record, with nothing added, dropped, reformatted or summarized. Never interpret base failures. If the command fails without printing that result, return status error with the actual message in error and empty snapshot, suite and replay values. Do not substitute results from the live worktree or remove required checks.`
}

// A native stop's record of the state a resume must find: wt/A's HEAD and files, and the snapshot
// ref the run last measured ('base' before the first code measurement). It never overwrites an
// earlier record, so at a resume the replayed turn leaves the original record in place.
function pairStopRecordPrompt(S, stop, tag) {
  return pairResumeCommandPrompt(S, `${S.cli} resume-check --run-dir ${shq(S.run.runDir)} --stop ${stop} --snapshot ${shq(tag)} --record`)
}

// Just before a native run continues past an answered stop: refuses when HEAD, the checkout, wt/A
// or the snapshot ref moved since the stop, or when this stop was continued with other answers.
function pairResumeCheckPrompt(S, stop, tag, answers) {
  return pairResumeCommandPrompt(S, `${S.cli} resume-check --run-dir ${shq(S.run.runDir)} --stop ${stop} --snapshot ${shq(tag)} --answers ${shq(answers)}`)
}

function pairResumeCommandPrompt(S, cmd) {
  return `You are transporting a deterministic check for the pair workflow. Do not review, change, or judge anything. Make one Bash call, exactly as written:
${cmd}
It prints one line of JSON with status and reason. Return status and reason exactly as printed. If the command fails without printing that JSON, return status error with the actual message in reason.`
}

// The polish pass: the last review found only minor findings, with every criterion met and
// verification passing. The author gets one turn to fix or decline them, without a review round
// of their own; a short check of that turn follows, and the run ends.
function pairPolishAuthorPrompt(S, label) {
  const p = S.pair, from = p.polish.from
  const minors = pairOpen(S).filter(f => p.polish.minors.includes(f.id)).map(({ id, statement, evidence }) => ({ id, statement, evidence }))
  return `You are the sole author in a pair workflow. The last review (${from.label}) found no blocker or major defect in your work: every acceptance criterion is met and verification passes. Only minor findings are open. This is the polish pass: one turn to deal with them. A short check of this turn follows, and then the run ends.

${taskCore(S)}${pairDecisionsBlock(S)}
# Polish pass

Your worktree: ${S.seats[0].wt}. Work only there; never edit the main checkout or reviewer checkouts. Do not delegate or launch other models.
For each minor finding below, fix it if you agree, or decline it with a reason. A minor finding is advice: declining one is fine, and the user sees your reason. Return each in addressed: its ID, with action changed and what you changed, or action disputed and why you leave it. ${PAIR_EVERY_PLACE}
Change only what these findings need, and start no other work. Keep the test contract, the replay mapping, the test file layout and the verification configuration as they are. Decline a fix that needs more than a small change, and say so. Run focused checks on what you change and the shared verification gate.
The polished snapshot ships only if the check confirms it. If the polish breaks anything, the run delivers the snapshot reviewed before it, and this turn's work is set aside, so a risky fix is worth declining.

# Minor findings
${JSON.stringify(minors)}

# Test contract
${JSON.stringify(p.approvedContract || p.testContract)}

# Latest review and measurement
${JSON.stringify({ review: p.lastReview, measurement: p.measurement })}
${pairMeasurementRecord(S) ? `The measurement leaves out what each execution printed: read it in ${pairMeasurementRecord(S)}, or in the logs it names.\n` : ''}
# Author continuity
${p.author?.notes || '(none)'}

Return status done, or blocked with the reason in summary if you cannot work. Return design as an empty string, testContract with empty testRoots and checks, replayMapping exactly as the current one: ${JSON.stringify(p.replayMapping)}, and readings=[], liveChecks=[], questions=[].
Save any probe under ${S.run.room}/${label}/probes/, starting its name with \`probe-\`. Write a short handoff at ${S.run.room}/${label}/A.md (create the directory): what you changed and declined, and the checks you ran. Return private notes sufficient for a fresh author context to continue.`
}

function pairPolishReviewPrompt(S, label, checkout, correction = null, native = false) {
  const p = S.pair, from = p.polish.from, tag = pairReviewTag(S)
  const minors = p.findings.filter(f => p.polish.minors.includes(f.id))
  return `You are the independent reviewer in a pair workflow, checking its polish pass. This is a fresh review context. You did not author the work.

${taskCore(S)}${pairDecisionsBlock(S)}
# Polish check
Version: ${pairVersion(S)}
Return that exact version. Return complete=true only after checking every change the polish made and every acceptance criterion.
${correction ? `\n# Correct the previous structured review\n${correction.error}\nThis is one correction attempt. Preserve substantive findings and resolutions; correct the invalid structured fields. The prior submission was:\n${JSON.stringify(correction.review)}\n` : ''}
Repository checkout to inspect: ${checkout}
${hostMaterializationNote(S, label, tag, checkout, native)}
Do not edit the author's worktree, main checkout, criteria, or verification configuration. Save any probe under ${S.run.room}/review-${label}/probes/, starting its name with \`probe-\`, and run Python probes with \`python3 -I\`. Do not delegate or launch models. Do not read the author's private notes or session history.${S.auditors[0]?.vendor === 'gemini' ? `\n${GEMINI_REVIEWER}` : ''}

Review ${from.label} approved the snapshot ${from.ref}: every criterion met, verification passing, and only the minor findings below open. The author then made one polish pass on them. Check that pass, not the whole work again: the polish is the difference between ${from.diff} (the approved snapshot's diff from base) and ${p.measurement.snapshot.diff} (the polished one's)${S.auditors[0]?.vendor === 'gemini' ? '' : `, or git diff ${from.ref} ${p.measurement.snapshot.ref}`}.
- Resolve every minor finding below: fixed once the change addresses it in every place it names, open otherwise. Where the author declined one, leave it open, unless the reason shows the finding was mistaken: then refuted.
- File a new finding only for a blocker or major defect the polish itself introduced: something that worked in the approved snapshot and no longer does, with the failure it causes. Don't file minor findings, or anything the polish did not touch: this check ends the run. If the polish broke something, the run delivers the approved snapshot instead.
- Assess every acceptance criterion against the polished snapshot, exactly one each, under its bare ID, met unless a blocker or major defect the polish introduced, or a failing required check, shows it is not.
The neutral helper measured the polished snapshot; don't rerun the verification command. Its summary leaves out what each execution printed: read that in ${pairMeasurementRecord(S)}.
${JSON.stringify(p.measurement)}

# Minor findings and the author's responses
${JSON.stringify({ findings: minors, addressed: p.author.addressed })}

Return challenges=[], rulings=[], questions=[], requiresDesignRevision=false, and suggestions for anything else you noticed.`
}

// The panel (pairArbitrate, pairSettle): a judge in a fresh session who saw none of the run. For
// stuck findings it rules on each one blind (`ids`); for a stop's questions the proposing judge
// answers them, and the checking judge checks those answers (`proposal`) without seeing it rule.
function pairArbiterPrompt(S, judge, name, checkout, o, native = false) {
  const p = S.pair, design = p.stage === 'design', designed = pairDesigned(S), tag = pairReviewTag(S)
  const fs = (o.ids || []).map(id => p.findings.find(f => f.id === id))
  const replies = id => p.replies.filter(r => r.id === id).map(({ turn, action, response }) => ({ turn, action, response }))
  const why = { stall: 'Review has stalled: the author changed nothing more and the reviewer kept the findings below open.', design: 'The design used its review allowance without approval.',
    budget: 'The run used its review budget with the findings below still open.',
    rethink: 'Review passed the implementation below; then, in the implementation retro, a fresh challenger on the reviewer\'s model claimed the defects below, which review missed.' }[o.kind] || 'The run reached questions it would otherwise stop to ask the user.'
  const role = o.check ? 'check another judge\'s answers to the questions below' : o.questions?.length ? 'answer the questions below' : o.defects?.length ? 'rule on the defects below' : 'rule on the findings below'
  const settle = o.defects?.length ? 'A defect you uphold holds the delivery of this snapshot until it is fixed or the user accepts it; one you dismiss or make minor stays in the report and does not hold it. The user reads every decision in the report.'
    : 'Instead of stopping for the user, the run asks the panel to settle it, so that it can go on; the user reads every decision in the report and may overrule it.'
  return `You are a judge on an independent panel in a pair workflow, in a fresh context. You did not write or review the work. ${why} ${settle} Your job: ${role}. Decide on the evidence, and decide only where you are confident a careful engineer who knows the task would decide the same way.

${taskCore(S)}${pairDecisionsBlock(S)}
# Stage: ${p.stage}

Repository checkout to inspect: ${checkout}
${hostMaterializationNote(S, name, tag, checkout, native)}
Read the code, and run focused probes if they settle a point; restore any tracked file you change. Don't run the full verification command. Do not edit the author's worktree, the main checkout, the design, criteria or verification configuration. Do not delegate or launch models.${judge.vendor === 'gemini' ? `\n${GEMINI_REVIEWER}` : ''}

${designed ? `# ${design ? 'Design under review' : 'Approved design'}\n${p.design}\n\n` : ''}# Test contract
${JSON.stringify(p.approvedContract || p.testContract)}
${!design && p.measurement?.snapshot?.diff ? `\nThe change under review is the diff at ${p.measurement.snapshot.diff}; the neutral helper measured it:\n${JSON.stringify(p.measurement)}\n` : ''}
# Latest review
${JSON.stringify(p.lastReview ? { summary: p.lastReview.summary, criteria: p.lastReview.criteria } : null)}
${fs.length ? `
# Findings to rule on

${JSON.stringify(fs.map(f => ({ id: f.id, severity: f.severity, stage: f.stage, statement: f.statement, evidence: f.evidence, failure: f.failure || '', history: f.history, authorReplies: replies(f.id) })))}

Rule on each finding above, exactly one ruling each, by its ID, with your reason and the evidence it rests on (a file:line, a probe and its output, a quote from the task):
- uphold: the defect is real and, as rated, holds the work: the author must fix it.
- downgrade: the point is real but minor: nothing a user or the next change would hit; the author may fix or decline it.
- dismiss: the finding is mistaken, out of the task's scope, or already met, or the author's dispute is right.
The severity scale the reviewer rated by:
${PAIR_SEVERITY_SCALE.split('\nGive every')[0]}
${PAIR_SEVERITY_SCOPE.split(' Finding nothing')[0]}
The reviewer is not always right and the author is not always wrong: where the two disagree, weigh both on the evidence. Where you can't tell, uphold. Your fellow judge rules on the same findings without seeing your rulings; a finding is dismissed only when both of you dismiss it.
` : o.defects?.length ? `
# Defects to rule on

${JSON.stringify(o.defects)}

Rule on each defect above, exactly one ruling each, by its ID, with your reason and the evidence it rests on (a file:line, a probe and its output, a quote from the task). Check each against the checkout: rerun the challenger's probe where it gives one (any probe it kept is in ${pairRethinkPaths(S).check}), or write a focused probe of your own.
- uphold: the build gets this behaviour wrong today, within the task's scope, and a user or the next change would hit it: it must be fixed before delivery.
- downgrade: the point is real but minor: nothing a user or the next change would hit; it is reported and does not hold delivery.
- dismiss: the claim is mistaken (the code or a probe shows the behaviour is right), out of the task's scope, contradicted by a decision above, or about style, naming or a missing test rather than behaviour.
The challenger is one reviewer, and review passed without finding these: weigh its evidence, don't assume it. Where you can't tell, uphold. Your fellow judge rules on the same defects without seeing your rulings; a defect is dismissed only when both of you dismiss it.
` : 'Return rulings=[].\n'}${o.questions?.length ? `
# Questions the run would ask the user

${o.questions.map(q => `- ${q.id} (${q.kind}${q.about !== 'none' ? `, about ${q.about}` : ''}): ${q.question}`).join('\n')}
${p.stop ? `\nWhy the run would stop: ${p.stop}\n` : ''}${p.label ? `The author's latest handoff, if it exists: ${S.run.room}/${p.label}/A.md\n` : ''}${o.check ? `
Another judge proposed these answers:
${JSON.stringify(o.proposal)}

For each question, return one entry in checks: agree true when the proposed answer is one a careful engineer who knows the task would choose, keeps every requirement's intent, and is what the task's words and the code support best; otherwise false, with the answer you would give in reason. Return answers=[].`
    : `
For each question, return one entry in answers: the answer the run should follow, as a decision the author and reviewer can act on. Choose the reading that keeps every requirement's intent and changes least: where requirements conflict, prefer the one the task states most directly, and the safer behaviour where it is a matter of risk. ${o.questions.some(q => q.kind === 'criterion') ? 'For a question about a criterion the run cannot verify, give the rewritten criterion in criterion, so the run can check it, or set drop true to drop it; otherwise criterion "" and drop false. ' : 'Set criterion "" and drop false. '}Set confidence high only when the task, its documents or the code settle it, or every reasonable choice leads to the same work; set it low when the answer turns on what only the user knows (a preference, a business rule, a fact outside the repository), and that question goes to the user. Give your reason. Another judge checks each answer. Return checks=[].`}
` : 'Return answers=[] and checks=[].\n'}
Say in summary what you decided and why, in one or two sentences.`
}

// The implementation retro (rethink: true): the author, review over, looks back on what it built.
// It designed the work when it knew the least about it; now it knows what the design did not.
function pairRethinkPrompt(S, result, fresh = false) {
  const p = S.pair, m = p.measurement.snapshot, paths = pairRethinkPaths(S)
  return `You are the author in a pair workflow, and the build is finished${result.stopReason ? ` (${oneLine(result.stopReason, 300)})` : ': review passed'}. This is the implementation retro. You designed this work before you started on it, when you knew the least about it. Now you know what the design did not: the edge cases, the dead ends, what review found, what turned out harder or simpler than it looked. Look back on what you built and answer: if you implemented it again, what would you do differently? What did you learn? Which edge cases came up? How would you change the architecture to make it simpler, cleaner and more tolerant of change: deeper modules, fewer special cases, fewer leaky abstractions?

${taskCore(S)}${pairDecisionsBlock(S)}
# What you have
- Your worktree, ${S.seats[0].wt}, holding the reviewed implementation: the snapshot ${m.ref}, whose diff from base is ${m.diff}. Read it; don't change it. This turn changes no code.
- The run's record in ${S.run.room}: each author turn's handoff (<label>/A.md), each review (review-<label>/) and the probes.${fresh ? ' You start in a fresh context and remember none of the build: work from this record, the diff and the code.' : ' Use what you remember of the build as well.'}
- The approved design, the findings and readings ledgers, and how the run went, below.

# How to look
Ground every point in this run. A point you could make without having built this is general advice, not a learning: leave it out. The strongest evidence of what the design did not know: design revisions, findings that came back or were reopened, fixes that took more than one pass, and edge cases handled by a branch or patch added during review rather than by the structure. List only the edge cases the design did not anticipate: those that surfaced while you built it or in review (a finding, a failed check, a reading, a probe), each with where it surfaced. An edge case the design planned for is not a learning: leave it out. Say for each whether the structure absorbs it or a special case does.
Then propose variations, from the simplest to the most ambitious, on these rungs: keep (it is right as it is), cleanup (local changes inside the current structure), restructure (change one module's boundary or interface), redesign (a different architecture). Leave out a rung with nothing worth proposing. For each, say what changes, what it buys concretely, what it costs and what it risks. Keep every variation inside the task's scope: the most ambitious ones are where a second system grows past what the task needs.
Recommend one rung. Keep is often the right answer; say so when it is. In summary give the main reason for it in one sentence, without restating the rung; in why, say only why this rung and not the one below it (for keep, why no change is worth making). Set rebuild to true only for restructure or redesign, and only when what you learned would change module boundaries or interfaces, not just the code inside them: that kind of change is cheaper to build again from scratch on a better spec than to refactor into this code.

# Approved design
${p.approvedDesign || p.design || '(this run had no design stage)'}

# Findings ledger
${JSON.stringify(p.findings.map(({ id, stage, severity, status, statement, resolution }) => ({ id, stage, severity, status, statement, resolution })))}

# Readings ledger
${JSON.stringify(p.readings.map(({ id, requirement, reading, status }) => ({ id, requirement, reading, status })))}

# How the run went
${(S.story || []).map((line, i) => `${i + 1}. ${line}`).join('\n') || '(no record)'}

# Author continuity
${p.author?.notes || '(none)'}

# Save it
1. Write your retro at ${paths.retro} (create the directory), in prose a reader who skipped the run can follow.
2. Only if rebuild is true, write the spec for building it again at ${paths.brief}. Write it for an author who starts from the same base and has not seen this build: the goal (the task's, unchanged in scope), the design direction you would take and why, what you would avoid and why, every edge case above as an acceptance criterion, and the tests worth carrying over, by path in ${m.ref} (git show ${m.ref}:<path>), with the behaviour each one pins. Don't paste this build's code into it.
Return the retro in the fields. Change nothing outside ${paths.dir}. Do not delegate or launch other models.`
}

// The fresh challenge of the author's implementation retro, on a checkout of the reviewed snapshot.
function pairRethinkCheckPrompt(S, author, checkout, native = false) {
  const m = S.pair.measurement.snapshot, paths = pairRethinkPaths(S), tag = pairReviewTag(S)
  return `You challenge an implementation retro in a pair workflow. This is a fresh context; you did not author the work. The author built the task below and, with review over, looked back on it: what it learned, the edge cases it met, and what it would do differently, from keeping the build as it is to redesigning it. Your job is to test that retro against the code and the run's record.

${taskCore(S)}${pairDecisionsBlock(S)}
# What you have
- A checkout of the reviewed snapshot: ${checkout}. ${hostMaterializationNote(S, 'rethink', tag, checkout, native)} Its diff from base is ${m.diff}.
- The run's record in ${S.run.room}: each author handoff (<label>/A.md), each review (review-<label>/), the probes, and the author's retro at ${paths.retro}.
- The author's retro, as it returned it:
${JSON.stringify(author)}

# What to check
- Each learning, edge case and variation against the checkout and the record: object to every claim they do not support, with the evidence.
- Advice that would hold for any codebase is not a learning: object to it.
- Edge cases the retro lists that the design already planned for (the design turns' handoffs are in the record): those are not learnings; object to them.
- What the retro missed: edge cases or learnings the run shows and the retro leaves out, such as findings that came back, or branches in the diff added for one case.
- A variation that grows past the task's scope is the second-system effect: object to it.
- Defects: behaviour the build gets wrong today, such as a turn that should run and doesn't or a wrong result, as opposed to style, naming or an untested branch. Probe for them where the retro's claims or the diff suggest one, and list each in defects with its evidence. A defect means keep is not enough: it is fixed before the build is delivered.${author.rebuild ? `
- The author wants to build it again and wrote the spec for that at ${paths.brief}. Read it too: object to anything in it beyond the task's scope, a carried-over test that pins this build's mistake, and an edge case above it leaves out.` : ''}
Then give your own recommendation on the same rungs: keep, cleanup, restructure, redesign. Keep is often right. In summary give the main reason in one sentence, without restating the rung; in why, say only why this rung and not the one below it. Set rebuild to true only if you would build it again yourself: what was learned changes module boundaries or interfaces, and a second build from a new spec would beat refactoring this one.

Do not edit the checkout, the author's worktree or the main checkout. Save any probe under ${paths.check}/probes/, starting its name with \`probe-\`, and run Python probes with \`python3 -I\`. Do not delegate or launch models.${S.auditors[0]?.vendor === 'gemini' ? `\n${GEMINI_REVIEWER}` : ''}`
}
