// The Architecture tier's rules: its milestones (and each one's run args), report, facts and
// result. Pure, like the rest of lib/; the flow is src/architecture.js, and the rules every tier
// shares are in tiers.js.

// The milestones the final plan lists, made safe: each with a task, and each building only on
// milestones before it. A tier other than simple is feature: a milestone is new work, and one too
// big for a feature build is the sequencing review's to catch. The text is kept whole: task, criteria
// and what works become requirements of the milestone's own run and of the run-plan export, so only
// the report shortens them. A criterion is one line by contract (a setup lists each as one bullet),
// so criteria and what works keep every word with their whitespace, newlines included, collapsed; a
// task keeps its lines. A plan longer than MAX_MILESTONES keeps every milestone, and the report says
// so. A milestone with no task is left out (there is nothing to run): the ones after it are
// renumbered, each keeps the author's number as authored (the reviewers number milestones as the
// author's post does), and a dependency on one left out becomes a dependency on what it built on.
function planMilestones(list) {
  const all = Array.isArray(list) ? list : []
  const kept = all.map((m, i) => [m, i + 1]).filter(([m]) => m && String(m.task || '').trim())
  const number = new Map(kept.map(([, i], k) => [i, k + 1]))
  // The milestones (new numbers) that author's milestone i builds on, through any left out.
  const deps = (i, seen) => (all[i - 1] && Array.isArray(all[i - 1].after) ? all[i - 1].after : []).flatMap(x => {
    if (!Number.isInteger(x) || x < 1 || x >= i || seen.has(x)) return []
    seen.add(x)
    return number.has(x) ? [number.get(x)] : deps(x, seen)
  })
  return kept.map(([m, i], k) => ({
    n: k + 1, authored: i, title: criterionText(m.title) || `Milestone ${k + 1}`, task: String(m.task).trim(),
    criteria: (Array.isArray(m.criteria) ? m.criteria : []).map(criterionText).filter(Boolean),
    after: [...new Set(deps(i, new Set()))].sort((a, b) => a - b),
    tier: m.tier === 'simple' ? 'simple' : 'feature',
    working: criterionText(m.working),
  }))
}

// How many milestones the author listed that planMilestones left out for having no task.
function taskless(list) {
  return (Array.isArray(list) ? list : []).filter(m => !(m && String(m.task || '').trim())).length
}

// One item of a list in a task's text, whole: a line that continues is indented under its dash.
const listItem = t => `- ${String(t).trim().replace(/\n/g, '\n  ')}`

// The plan's number for the milestone a review finding names: reviewers number the milestones as
// the author's post does (authored). 0 for the plan as a whole, or a milestone left out.
function findingMilestone(S, c) {
  const m = c.milestone ? (S.milestones || []).find(m => (m.authored ?? m.n) === c.milestone) : null
  return m ? m.n : 0
}

// Review findings that still stand against milestone n of L's plan.
function milestoneFindings(S, L, n) {
  return S.ledger.filter(c => isStanding(S, c) && c.target === L && findingMilestone(S, c) === n)
}

// The user's own criteria, when the change itself was asked for: they describe the whole of the
// work the milestones build. Otherwise they are the design's.
function askedCriteria(S) {
  const original = S.factory && S.factory.args || S.raw
  return changeAsked(S) && Array.isArray(original.criteria) ? original.criteria.map(criterionText).filter(Boolean) : []
}

// A milestone's task, made to stand alone, with the final design as its reference document. With
// criteria, its draft criteria go in the text: a Factory run of its own gets no criteria, so its
// setup writes them. A run-plan task carries them as its criteria instead. The user's criteria for
// the whole work follow, labelled as such. A request of one line is named inline; a longer one (a
// groomed ticket, with headings and bullets) is quoted at the end, so its lines read as the
// request's, not as this milestone's own requirements.
function milestoneTask(S, m, design, findings, criteria) {
  const request = String(S.task ?? '').trim()
  const quoted = request.includes('\n')
  const lines = [m.task, '',
    `This is milestone ${m.n} of ${S.milestones.length} of a larger piece of work${quoted ? ', whose request is quoted at the end.' : `: ${request}`}`,
    `Its design is the reference document ${design}. Build this milestone only${m.after.length ? `; it builds on ${m.after.length === 1 ? 'milestone' : 'milestones'} ${listText(m.after.map(String))}, already done` : ''}.` +
      (m.working ? ` Once it lands: ${sentence(m.working)}` : '')]
  if (criteria && m.criteria.length) lines.push('', 'Draft acceptance criteria from the plan, to check against the code as it now is:', ...m.criteria.map(listItem))
  if (findings.length) lines.push('', 'Findings from the review of the plan that still stand against this milestone:', ...findings.map(c => listItem(c.statement)))
  const whole = askedCriteria(S)
  if (whole.length) lines.push('', 'Acceptance criteria of the whole piece of work, which the milestones meet together (not this milestone\'s own; check them only where this milestone bears on them):', ...whole.map(listItem))
  if (quoted) lines.push('', 'The request for the whole piece of work, quoted:', ...request.split('\n').map(l => `> ${l}`.trimEnd()))
  return lines.join('\n')
}

// The options a milestone's own run carries from this run's args: on the Codex host every one
// except what describes this run's task, so a new option isn't dropped.
function milestoneOptions(S) {
  const original = S.factory && S.factory.args || S.raw
  const own = new Set(['task', 'prompt', 'question', 'plan', 'mode', 'tier', 'tierConfirmed', 'noSplit', 'criteria', 'clarifications', 'brief', 'hostRunId'])
  return S.host === 'codex'
    ? Object.fromEntries(Object.entries(original).filter(([k, v]) => !own.has(k) && v !== undefined)) : {}
}

// The args that run one milestone as a factory run of its own: its task, the final design as its
// reference document, and the tier the plan gave it. The tier is confirmed and the task not split
// again, because this run already chose and split.
function milestoneArgs(S, m, design, findings) {
  return { ...milestoneOptions(S), task: milestoneTask(S, m, design, findings, true), plan: [design, ...S.plan], tier: m.tier, tierConfirmed: true, noSplit: true }
}

// The exported plan's run-plan limits, derived from what its tasks are documented to take, each at
// the high end of its range with half again as headroom (fix passes, panel turns, stand-ins, the
// goal stage's re-check): a simple milestone about 8-11 agent turns, so 17; a feature milestone
// 27-42, so 63; a grooming pass 2, so 3; the final acceptance, a council investigation, about 30-50,
// so 75. Live Factory feature runs took 46-59 turns. Minutes are 3 a turn, above every live run's
// rate (about 1.7-3.0 minutes a turn). One task's caps fit its largest task, the acceptance
// included; the plan's caps add every milestone, its grooming pass and the acceptance once. A
// retried attempt is not budgeted: the user edits limits in the file, or raises them on resume.
const PLAN_TURNS = { simple: 17, feature: 63, groom: 3, acceptance: 75 }
const PLAN_MIN_PER_TURN = 3
function milestoneLimits(ms) {
  const taskMaxTurns = Math.max(PLAN_TURNS.acceptance, ...ms.map(m => PLAN_TURNS[m.tier]))
  const maxTurns = ms.reduce((n, m) => n + PLAN_TURNS[m.tier] + PLAN_TURNS.groom, PLAN_TURNS.acceptance)
  const minutes = turns => Math.min(10080, turns * PLAN_MIN_PER_TURN)
  return { maxTurns, maxRunMin: minutes(maxTurns), maxAttempts: 2, taskMaxTurns, taskMaxRunMin: minutes(taskMaxTurns) }
}

// The milestone plan as a run-plan plan, to build every milestone in one /dark-factory:run-plan run
// instead of one Factory run at a time. Each milestone is a Factory task (m1, m2, ...) with what its
// own run would get: its task, the final design (in the defaults' plan), its confirmed tier, and its
// draft criteria as the task's criteria (what works once it lands, when it lists none). The final
// acceptance checks the work the plan was made for with this run's verification command: its
// criteria are single lines that point at the request, which its context quotes whole, and the
// user's own criteria when the change was asked for. Limits come from milestoneLimits. Checked with
// run-plan's own definition check, so a plan it would refuse is caught here: error is its reason, ''
// when it would accept the plan. file: where this run saves it, beside the design; launchFile: where
// it goes to run, since run-plan reads a plan only from inside the repository and outside .council.
function milestoneRunPlan(S, W) {
  const design = S.pos[W.L].post
  const id = `architecture-${S.run.runId}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64)
  const options = Object.fromEntries(Object.entries(milestoneOptions(S)).filter(([k]) => RUN_PLAN_OPTIONS.includes(k)))
  const ms = S.milestones || []
  const request = `The request this plan was made for, which the first acceptance criterion refers to:\n\n${String(S.task ?? '').trim()}`
  const plan = {
    version: 1, id,
    limits: milestoneLimits(ms),
    defaults: { ...options, plan: [design, ...S.plan] },
    tasks: ms.map(m => ({
      id: `m${m.n}`, title: m.title, task: milestoneTask(S, m, design, milestoneFindings(S, W.L, m.n), false),
      criteria: m.criteria.length ? m.criteria : m.working ? [m.working] : [],
      after: m.after.map(n => `m${n}`), workflow: 'factory', args: { tier: m.tier, tierConfirmed: true, noSplit: true },
    })),
    acceptance: {
      verify: S.verify,
      criteria: [`Together the milestones deliver the work the plan was made for, as the design ${design} describes; the request itself is quoted in full in the context.`, ...askedCriteria(S)],
      args: { context: [options.context, request].filter(Boolean).join('\n\n') },
    },
  }
  let error = ''
  try { runPlanDefinition(plan) } catch (e) { error = String(e && e.message || e).replace(/^run-plan: /, '') }
  return { plan, error, file: `${S.run.room}/run-plan.json`, launchFile: `${S.run.repoRoot}/${id}.plan.json` }
}

// The turn that saves the plan file and prints its hash. On the Codex host the runner writes the
// file and the turn only checks it; natively the turn writes it from the text given.
function planExportPrompt(S, file, text) {
  const run = `${S.cli} hash --file ${shq(file)}`
  if (S.host === 'codex') return `Check one file. The runtime wrote it to ${file}. Run this with the shell tool, exactly as written:
${run}
Do not change the file. The last line it prints is JSON: set hash to its "hash" and error to "". If the command fails, set hash to "" and error to what it printed. Do nothing else.`
  return `Save one file. With your file tool, write the text between the markers below to ${file}: exactly that text, every character as given, nothing added or left out. Then run this with the Bash tool, exactly as written:
${run}
The last line it prints is JSON: set hash to its "hash" and error to "". If a step fails, set hash to "" and error to what failed. Do nothing else.

=====BEGIN FILE=====
${text.replace(/\n+$/, '')}
=====END FILE=====`
}

// The run-plan export as the result carries it: valid when run-plan would accept the plan, and
// planFile once this run saved it; error is run-plan's reason for refusing it, or why it wasn't saved.
function runPlanExport(built, saved, saveError) {
  return { valid: !built.error, planFile: saved ? built.file : '', launchFile: built.launchFile, error: built.error || saveError || '', plan: built.plan }
}

// What the report says of it. Nothing when the plan lists no milestones: there is nothing to run.
function runPlanLine(S, x) {
  if (!x || !(S.milestones || []).length) return ''
  return x.planFile
    ? `- **Run-plan file:** ${x.planFile}, one task per milestone (${x.plan.tasks.map(t => t.id).join(', ')}), checked by run-plan's own validator. To build the whole plan in one /dark-factory:run-plan run instead of one milestone at a time, copy it to ${x.launchFile} first.`
    : x.valid
    ? `- **Run-plan file:** not saved (${oneLine(x.error, 200)}); runPlan.plan in the result holds the plan, which run-plan accepts.`
    : `- **Run-plan file:** not written: run-plan would refuse the plan (${oneLine(x.error, 300)}). The milestones can still be built one at a time.`
}

// How to build the milestones, for the orchestrator: one at a time with Factory, as always, or the
// whole plan with run-plan when the export is valid. The user picks; neither starts unasked.
function architectureNextSteps(S, x) {
  const one = `Those args hold the milestone's task with its draft criteria${askedCriteria(S).length ? ', the user\'s criteria for the whole work' : ''} and any review findings still open against it, the final design as its plan document, and the tier the plan gave it, confirmed. ` +
    'If the user settles an open finding or question first, put the answer in the task. ' +
    'Each run starts from HEAD and stops on a dirty tree, so present each result as usual and wait for the user to commit it before the next milestone starts. '
  const factory = S.host === 'codex' ? 'For each, write milestones[i].args to an args file and launch the runner. ' : 'For each: Workflow({name: "dark-factory:factory", args: milestones[i].args}). '
  if (!x || !x.valid) {
    return 'Then offer to build the milestones one at a time, in order. Don\'t start one unasked, and don\'t chain them: the user decides after each. ' + factory + one +
      (x ? `There is no run-plan file: run-plan would refuse the exported plan (runPlan.error: ${oneLine(x.error, 300)}). Say so in one sentence, with what would fix it. ` : '')
  }
  const launch = S.host === 'codex' ? `launch the runner with --workflow run-plan --plan-file ${shp(x.launchFile)}` : `Workflow({name: "dark-factory:run-plan", args: {planFile: "${x.launchFile}", repo: "${S.run.repoRoot}"}})`
  const l = x.plan.limits
  return 'Then offer the user two ways to build the milestones, and let the user pick; start neither unasked. ' +
    '(a) One at a time, in order, each as a Factory run of its own. Don\'t chain them yourself: the user decides after each. ' + factory + one +
    '(b) The whole plan in one run-plan run, the deliberate way to chain them: ' +
    (x.planFile ? `runPlan.planFile (${x.planFile}) holds` : 'runPlan.plan is') + ' a plan run-plan\'s own validator accepts, one Factory task per milestone (m1, m2, ...) with the same task, design and confirmed tier, ' +
    'its draft criteria as the task\'s criteria, and a final acceptance that runs this run\'s verification command. Run-plan reads a plan only from inside the repository and outside .council: ' +
    (x.planFile ? `copy it there first: \`cp ${shp(x.planFile)} ${shp(x.launchFile)}\`; ` : `it wasn't saved (runPlan.error), so if the user picks this, write runPlan.plan as JSON to ${x.launchFile} yourself; `) +
    `then ${launch}. ` +
    'Run-plan grooms each task, then builds them in order, committing each verified task on the current branch: the user\'s choice authorizes those commits. ' +
    `The plan's limits (${l.maxTurns} turns and ${l.maxRunMin} minutes in all, ${l.taskMaxTurns} turns and ${l.taskMaxRunMin} minutes a task) are sized from its milestones' tiers with headroom, not measured on this repository, and a retried attempt is not budgeted: say so, and that they can be changed in the ${x.planFile ? 'copy' : 'file'} before launching. ` +
    `If the user settles an open finding or question first, put the answer in that task's task text in the ${x.planFile ? 'copy' : 'file'}. `
}

// The request asked for the change itself, and got a plan: intake judged it too big for one
// feature, or a Feature run handed it up.
function changeAsked(S) {
  const f = S.factory || {}
  return !!f.escalation || !!(f.intake && f.intake.mode === 'implement')
}

// The Architecture tier's outcome lines in the retro's run facts.
function archFacts(S, o) {
  const oc = o.outcome, ms = S.milestones || []
  return [
    `- Design: ${oc.kind === 'consensus' ? `consensus on ${oc.W} in round ${oc.round}${oc.via === 'approval' ? ' by approval' : ''}` : `no consensus after ${plural(oc.round, 'round')}; the scorecard picked ${oc.W}`}, ` +
      `with up to ${plural(S.rounds, 'round')} allowed. No ratification: the review checks the milestone plan.`,
    `- Milestones: ${ms.length}${ms.length ? ` (${countsOf(ms, m => m.tier)})` : ''} by ${o.W.L}${o.audit && o.audit.fixPass ? `, revised ${o.audit.refix ? 'twice' : 'once'} after the review` : ''}.`,
  ].join('\n')
}

function milestoneLine(S, m, L) {
  const open = milestoneFindings(S, L, m.n)
  return `${m.n}. **${oneLine(m.title, 120)}** (${m.tier}${m.after.length ? `, after ${m.after.join(', ')}` : ''}): ${sentence(oneLine(m.task, 300))}` +
    (m.working ? ` Once it lands: ${sentence(oneLine(m.working, 200))}` : '') +
    ` Draft criteria: ${m.criteria.length ? m.criteria.map(c => oneLine(c, 140)).join('; ') : 'none'}.` +
    (open.length ? ` Still open: ${open.map(c => `[${c.id}] ${oneLine(c.statement, 160)}`).join('; ')}.` : '')
}

// `o`: {outcome, W, rows, ready, audit, runPlan}. rows: the designs' scorecard when the design was
// chosen; runPlan: the run-plan export (runPlanExport).
function architectureReport(S, o) {
  const { outcome, W, rows, audit } = o
  const { why, ending, rank } = chosenWhy(S, outcome, W, rows)
  const ms = S.milestones || []
  const merged = S.adoptions.filter(a => a.by === W.L && a.round === 'F')
  const plan = [`- **The final design:** ${S.pos[W.L].post}${audit.fixPass ? ', as revised after the review' : ''}.`]
  if (merged.length) plan.push(`- **Merged from the other designs:** ${merged.map(a => `${who(S, a.from)}: ${oneLine(a.idea, 160)}`).join('; ')}`)
  const over = ms.length > MAX_MILESTONES ? ` (more than the ${MAX_MILESTONES} the plan was asked for; none was left out)` : ''
  plan.push(ms.length ? `- **${plural(ms.length, 'milestone')}**${over}, each to be built by a factory run of its own:\n${ms.map(m => `  ${milestoneLine(S, m, W.L)}`).join('\n')}` : '- **Milestones:** the plan lists none.')
  const exported = runPlanLine(S, o.runPlan)
  if (exported) plan.push(exported)

  const fin = [`- **Readiness:** ${readinessText(o.ready)}`]
  if (changeAsked(S)) fin.push('- **Nothing was built:** the request asked for the change, and the factory judged it too big for one feature, so the milestones are the next step.')
  fin.push(`- **Neutral check of the final plan:** ${finalSummary(S, W.L)}`)
  if (S.declined.length) fin.push(`- **Declined:** ${S.declined.map(d => `${oneLine(d.ref, 80)}: ${oneLine(d.why, 160) || 'no reason given'}`).join('; ')}`)
  const open = S.ledger.filter(c => isStanding(S, c) && c.target === W.L)
    .map(c => `standing finding [${c.id}] from ${who(S, c.author)} (${c.severity}, ${c.status}${findingMilestone(S, c) ? `, milestone ${findingMilestone(S, c)}` : ''}): ${oneLine(c.statement, 200)}`)
  for (const q of S.questions.filter(q => !answered(S, q.id))) open.push(`assumption on [${q.id}] ${oneLine(q.text, 160)}: ${Object.entries(q.assumptions).map(([L, a]) => `${L} assumed ${oneLine(a, 120)}`).join('; ')}`)
  fin.push(open.length ? `- **Still open:**\n${open.map(x => `  - ${x}`).join('\n')}` : '- **Still open:** nothing.')

  const markdown = assumptionsSection(S) + [
    `### Design chosen: ${who(S, W.L)}\n\n${why.join('\n')}`,
    `### The designs\n\n${positionsSection(S, rows, W.L)}`,
    `### How the design debate went\n\n${roundsSection(S, outcome.round, ending)}`,
    `### The debates\n\n${debateSection(S, W.L)}`,
    `### The milestone plan\n\n${plan.join('\n')}`,
    `### How it turned out\n\n${fin.join('\n')}`,
  ].join('\n\n') + specSection(S) + auditSection(S, W, audit) + problemsSection(S)
  return {
    chosen: { seat: W.L, model: W.name, how: outcome.kind, round: outcome.round, rank, voters: outcome.voters,
      runnerUp: rows.find(r => r.seat !== W.L) ? rows.find(r => r.seat !== W.L).seat : null },
    debates: debates(S, W.L).length,
    markdown,
  }
}

// `o`: {outcome, W, rows, table, ready, audit, report, retro, runPlan}. routedResult or
// escalatedResult then adds how the tier was reached.
function architectureResult(S, o) {
  const { outcome, W, ready, audit, report, retro, runPlan } = o
  const design = S.pos[W.L].post
  const ms = S.milestones || []
  const asked = changeAsked(S)
  return {
    status: 'done', tier: 'architecture', mode: S.mode, task: S.task, runDir: S.run.runDir, room: S.run.room, refs: S.refs,
    report,
    design: {
      author: W.L, model: W.name, post: design,
      how: outcome.kind === 'consensus' ? `Consensus in round ${outcome.round}: ${outcome.voters.join(', ')} voted for ${W.L}'s design.` : `No consensus after ${plural(outcome.round, 'round')}. The scorecard picked ${W.L}'s design.`,
      votesByRound: S.votes,
    },
    milestones: ms.map(m => {
      const findings = milestoneFindings(S, W.L, m.n)
      return { ...m, findings: findings.map(c => ({ id: c.id, severity: c.severity, status: c.status, statement: c.statement })), args: milestoneArgs(S, m, design, findings) }
    }),
    ...(runPlan ? { runPlan } : {}),
    final: {
      author: W.L, model: W.name, post: design, check: finalSummary(S, W.L), readiness: ready, criteria: S.pos[W.L].criteria, revised: audit.fixPass,
      standingFindings: S.ledger.filter(c => isStanding(S, c) && c.target === W.L).map(c => ({ id: c.id, from: c.author, severity: c.severity, status: c.status, milestone: findingMilestone(S, c), statement: c.statement })),
    },
    scorecards: {
      positions: o.rows,
      seats: seatRows(S),
      markdown: `### The designs when one was chosen\n\n${o.table}\n\n### Final design (${W.L})\n\n${finalSummary(S, W.L)}\n\n### Seats\n\n${seatTable(S)}`,
    },
    spec: specResult(S),
    audit: auditResult(S, audit),
    seats: reveal(S),
    ledger: { claims: S.ledger.length, byStatus: S.ledger.reduce((m, c) => { m[c.status] = (m[c.status] || 0) + 1; return m }, {}) },
    notes: S.notes,
    retro,
    forTheOrchestrator:
      `${ready.state === 'ready' ? '' : `The milestone plan is ${ready.state.toUpperCase()} (final.readiness: ${[...ready.blocked, ...ready.incomplete].join('; ')}). Say so at the top of your summary, before anything else. `}` +
      (asked ? 'The user asked for the change itself, but the factory judged the work too big for one feature, so nothing in the repository changed: the milestones are the next step. Say so first, in one sentence. ' : '') +
      (S.spec.assumptions.length
        ? `Before any work began, the council assumed ${plural(S.spec.assumptions.length, 'answer')} to questions about the request that only the user can settle (spec.assumptions; report.markdown opens with them). ` +
          'The plan is built on them, so list them next, each as a question the user can answer yes or no. If one is wrong, the fix is a new run with the answer in the task or the context. '
        : '') +
      `${plural(S.seats.length, 'seat')} designed the work blind and debated the designs; ${W.L}'s design was chosen, and its author wrote the final design, merging in the best of the others, and broke it into ${plural(ms.length, 'milestone')}. ` +
      `Reviewers who never saw the debate then reviewed the plan (${listText(S.auditors.map(a => a.lens))})${audit.fixPass ? `, and the author revised it ${audit.refix ? 'twice' : 'once'} for what they upheld` : ''}. ` +
      'You present this; you do not re-decide it, and you do not relay it unread. Read the final design yourself and spot-check its load-bearing claims about the code before repeating them. ' +
      'Then give the user, in this order: ' +
      '(1) a summary in your own words: a short paragraph on what the task was, whose design was chosen (by model) and why (report.markdown\'s "Design chosen" section), ' +
      'what the other designs proposed and what was merged from them, and what the review found and how it was settled; then the design debates as a short list, one line each on what was argued and how it was settled ' +
      '(from "The debates"; say so if there were none); ' +
      '(2) report.markdown, computed from the ledger. Keep its facts, seats and rulings as they are; you may tighten the wording; (3) scorecards.markdown; ' +
      '(4) what your spot-check found, including anything you disagree with; ' +
      `(5) the milestones (milestones[]) as a short numbered list: each one's title, tier, the milestones it builds on, and what works once it lands${retro && retro.markdown ? '; (6) last, retro.markdown as it is: notes on the workflow, not the user\'s project, so don\'t act on them unless the user asks' : ''}. ` +
      architectureNextSteps(S, ms.length ? runPlan : null) +
      `Keep this run's directory until the milestones are done, since each milestone run reads the design from ${design}: \`${S.cli} cleanup --run-dir ${shp(S.run.runDir)}\` (without --all) removes the worktrees and keeps the room. ` +
      'Run `git status` in the main tree to confirm no seat touched it. ' +
      `Token use of every model, the workflow's own Claude agents included: \`${S.cli} usage --run-dir ${shp(S.run.runDir)}\`.`,
  }
}
