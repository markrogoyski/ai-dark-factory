function newPairState() {
  return { stage: 'design', design: '', approvedDesign: '', testContract: null, approvedContract: null,
    replayMapping: [], findings: [], readings: [], liveChecks: [], reviews: [], author: null, measurement: null, label: null, lastReview: null, signatures: [], stop: '', questions: [],
    // Every question the run asked (Q1, Q2, … across all its stops), the user's answers it took,
    // and how this stop can continue. See pairAsk and pairTakeAnswers.
    asked: [], decisions: [], resumable: false, skipRetro: false, fallback: false, setupAttempt: 0,
    // The author's reply to each finding it answered (pairIngestReplies).
    replies: [],
    // One entry per design review: new findings, design findings left open, and the design's size.
    designRounds: [],
    // The spec review after setup (pairIngestSpec): one pass per setup, and its findings S1, S2, …
    spec: { passes: [], findings: [] },
    // Each time the panel settled what would have stopped the run (pairArbitrate, pairSettle).
    arbitrations: [] }
}

// Pair decisions are shared by both hosts. Only the reviewer can close findings.
// A string task may also start with --no-design or --no-retro, among the other flags.
const PAIR_SWITCHES = { 'no-design': ['design', false], 'no-retro': ['retro', false], 'no-brief': ['brief', false], 'no-arbiter': ['arbiter', false], rethink: ['rethink', true] }
function parsePairArgs(args) {
  return parseArgs(args, PAIR_SWITCHES, { lenses: 'lenses' })
}

// design: false skips the design stage, for a task whose deliverable is itself a document or a
// plan: there the approved design is the deliverable, and writing and reviewing it twice paid for
// it twice. The first author turn then writes the deliverable and its test contract, and review
// starts at the measured snapshot. Factory never sets it.
function pairDesigned(S) {
  return S.pairOptions?.design !== false
}

function parsePairConfig(args) {
  const raw = parsePairArgs(args)
  for (const key of ['tier', 'seats', 'simple', 'panel', 'audit', 'roles', 'evidence']) {
    if (raw[key] !== undefined) throw new Error(`pair: ${key} is not a pair option; use author, reviewer, and maxReviews.`)
  }
  if (raw.mode && raw.mode !== 'implement') throw new Error('pair: this workflow delivers an implementation.')
  const author = parseSeat(raw.author || (raw.host === 'codex' ? 'astra' : 'opus'), raw.effort)
  const reviewer = parseSeat(raw.reviewer || (author.vendor === 'claude' ? 'astra' : 'opus'), raw.effort)
  const maxReviews = raw.maxReviews === undefined ? 8 : Number(raw.maxReviews)
  if (!Number.isSafeInteger(maxReviews) || maxReviews < 2 || maxReviews > 100) throw new Error('pair: maxReviews must be an integer from 2 to 100.')
  if (raw.design !== undefined && typeof raw.design !== 'boolean') throw new Error('pair: design must be true or false (--no-design in a string task).')
  const design = raw.design !== false
  if (raw.rethink !== undefined && typeof raw.rethink !== 'boolean') throw new Error('pair: rethink must be true or false (--rethink in a string task).')
  // The design's share of the budget: it may use up to maxReviews - 1, leaving at least one code
  // review; by default 3, or fewer when the budget is small, leaving two (a finding and its check).
  const designCap = Math.max(1, maxReviews - 1), designDefault = Math.min(3, Math.max(1, maxReviews - 2))
  const maxDesignReviews = raw.maxDesignReviews === undefined ? designDefault : Number(raw.maxDesignReviews)
  if (!Number.isSafeInteger(maxDesignReviews) || maxDesignReviews < 1 || maxDesignReviews > designCap)
    throw new Error(`pair: maxDesignReviews must be an integer from 1 to maxReviews - 1 (${designCap}).`)
  const spec = parsePairSpec(raw.spec, reviewer)
  const lenses = parsePairLenses(raw.lenses, reviewer)
  const judges = parsePairArbiter(raw.arbiter, author, reviewer)
  // The process retro is on unless retro: false (--no-retro in a string task), as in the other workflows.
  const config = parseConfig({ ...raw, mode: 'implement',
    simple: { implementer: author.key, reviewer: reviewer.key } }, { workflow: 'pair', tier: 'simple' })
  // Setup writes the criteria and the gate, and the run inherits their quality: Sonnet setup dropped
  // a stated criterion and stopped on a guess where Opus setup did neither. So setup runs on Opus,
  // except that a Codex (or Gemini) author on the standalone runtime sets up as itself. Effort is the
  // shared setup default unless the user chose one; then setup runs at the author's effort. Native
  // setup reads only the model and always runs at medium.
  const setupKey = config.host === 'codex' && author.vendor !== 'claude' ? author.key : 'opus'
  const setup = raw.effort === undefined ? parseSeat(setupKey, ROLE_EFFORT.setup) : setupKey === author.key ? author : parseSeat(setupKey, author.effort)
  // The Codex host's retro role, unless the run uses no CLI of its vendor: then Sonnet if a Claude
  // participant is there, else the author's model, so the retro adds no CLI the pair doesn't need.
  const used = [author.vendor, reviewer.vendor, setup.vendor]
  const retro = !config.roles.retro ? null : used.includes(config.roles.retro.vendor) ? config.roles.retro
    : parseSeat(used.includes('claude') ? 'sonnet' : author.key, ROLE_EFFORT.retro)
  // The goal stage (src/goal.js) runs as intake, which the standalone runner keeps read-only, on
  // setup's model. Factory's Pair never runs it: Factory settled the goal before routing.
  const intake = raw.brief === false ? null : parseSeat(setupKey, ROLE_EFFORT.intake)
  // Reuse setup, transport and the retro, without acquiring council roles or Simple escalation rules.
  return { ...config, raw, tier: 'pair', simple: null, panel: judges.map(j => hostSeat(config.host, j)), specReviewers: spec ? [{ ...hostSeat(config.host, spec), lens: 'criteria' }] : [],
    roles: { ...(retro ? { retro } : {}), ...(intake ? { intake } : {}), setup }, lineup: [hostSeat(config.host, author)],
    // auditors[0] is the loop's reviewer; the lenses follow it, so the preflight and the plan count them.
    auditors: [{ ...hostSeat(config.host, reviewer), lens: 'review', id: 'PR' }, ...lenses.map(l => ({ ...hostSeat(config.host, l), lens: l.lens, id: `PL-${l.lens}` }))],
    pairOptions: { author, reviewer, maxReviews, maxDesignReviews, design, answers: pairAnswersOf(raw.clarifications), ...(lenses.length ? { lenses: lenses.map(l => l.lens) } : {}),
      arbiter: judges.length > 0, ...(raw.rethink === true ? { rethink: true } : {}) } }
}

// The panel that settles what would otherwise stop the run (pairArbitrate, pairSettle): two judges
// in fresh sessions, by default the author's model and the reviewer's at high effort, so a
// cross-vendor pair gets a cross-vendor panel and the run needs no CLI it doesn't already use.
// arbiter: false (--no-arbiter) turns it off; {judges: [two models], effort} swaps them. Returns
// the judges, or [] when it is off.
function parsePairArbiter(v, author, reviewer) {
  if (v === false) return []
  if (v !== undefined && v !== true && (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k => !['judges', 'effort'].includes(k))))
    throw new Error('pair: arbiter must be false, to stop for the user instead, or {judges: [two models], effort}.')
  const pick = v && typeof v === 'object' ? v : {}
  if (pick.judges !== undefined && (!Array.isArray(pick.judges) || pick.judges.length !== 2 || pick.judges.some(j => typeof j !== 'string' || !j.trim())))
    throw new Error('pair: arbiter.judges must name exactly two models.')
  return (pick.judges || [author.key, reviewer.key]).map(k => parseSeat(k, pick.effort || 'high'))
}

// The spec review between setup and the first author turn: one fresh reviewer reads the criteria
// against the task, its documents, the run's rules and the code. By default it is the pair's
// reviewer (another vendor than the author) at medium effort, a quick read rather than a design
// review. spec: false turns it off; {model, effort} swaps either. Returns the seat, or null.
function parsePairSpec(v, reviewer) {
  if (v === false) return null
  if (v !== undefined && v !== true && (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k => !['model', 'effort'].includes(k))))
    throw new Error('pair: spec must be false, to skip the spec review, or {model, effort}.')
  const pick = v && typeof v === 'object' ? v : {}
  return parseSeat(pick.model || reviewer.key, pick.effort || ROLE_EFFORT.spec)
}

// Without a design stage the contract is the author's to revise with the code, so it is part of
// the reviewed version: a contract change on the same tree is a new version, not a stall.
// With the user's decisions in the prompts, the version carries them too, so a review from before
// an answer never counts for the version after it.
function pairVersion(S) {
  const decided = S.pair.decisions?.length ? `:u${promptHash(JSON.stringify(S.pair.decisions))}` : ''
  return (S.pair.stage === 'design' ? `design:${promptHash(JSON.stringify([S.pair.design, S.pair.testContract]))}:${S.pair.measurement?.snapshot?.tree || 'base'}`
    : `code:${S.pair.measurement?.snapshot?.tree || 'unmeasured'}${pairDesigned(S) ? '' : `:${promptHash(JSON.stringify(S.pair.approvedContract))}`}`) + decided
}

function pairReviewTag(S) {
  return S.pair.measurement?.snapshot?.ref?.slice(`refs/council/${S.run.runId}/A-`.length) || 'base'
}

// The measurement as the engine and the prompts read it: the helper's result cut to `schema`
// (PAIR_MEASURE_SCHEMA), a missing value taking its type's empty value, exactly as
// `dark-factory measure --brief` prints it for a native transport to copy. The Codex runtime returns
// the full result, so both hosts pass through here and hand the engine the same shape.
function pairMeasurementView(S, m, schema) {
  if (!m) return null
  const pick = (v, s) => s.type === 'object'
    ? Object.fromEntries(Object.entries(s.properties).map(([k, x]) => [k, pick(v && typeof v === 'object' && !Array.isArray(v) ? v[k] : undefined, x)]))
    : s.type === 'array' ? (Array.isArray(v) ? v.map(x => pick(x, s.items)) : [])
    : v ?? (s.type === 'string' ? '' : s.type === 'boolean' ? false : 0)
  const view = { ...pick(m, schema), status: m.status === 'done' ? 'done' : 'error' }
  // The full record keeps verification.json's explicit env as an object; the brief lists it sorted
  // by name (a strict schema cannot hold a free-form object). The base environment is never shown.
  const env = m.verification?.env
  if (view.suite && 'overrides' in view.suite && env && typeof env === 'object' && !Array.isArray(env))
    view.suite.overrides = Object.keys(env).sort().map(name => ({ name, value: String(env[name]) }))
  return view
}

// Setup's stop for a task that builds on changes absent from HEAD. Orchestrators had stashed such
// changes and told the author to apply them first; the baseline and the reviewers' checkouts then
// lacked them, so the stop asks for a commit and says not to do that.
function pairNeedsCommit(detail) {
  return `The task builds on changes that are not in HEAD${oneLine(detail, 300) ? ` (${oneLine(detail, 300)})` : ''}. ` +
    'Worktrees, the baseline measurement and every review start from HEAD, so the run cannot see them. ' +
    'Commit them first (a work-in-progress commit on the branch is fine; it can be squashed after delivery), then rerun. ' +
    'Don\'t stash them and hand the run a patch, diff or stash to apply.'
}

// The baseline note on the standalone runtime: the reason and the end of the failing output on one
// line of at most 300 characters. A reason is capped at 120 characters when a tail follows it, so
// the tail keeps at least its last 164 characters, where a test runner prints its summary.
function pairBaselineNote(reason, tail) {
  const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim()
  const head = (s, n) => s.length <= n ? s : `${s.slice(0, n - 1)}…`
  const end = (s, n) => s.length <= n ? s : `…${s.slice(s.length - n + 1)}`
  const r = flat(reason), t = flat(tail)
  if (!t) return head(r, 300)
  const h = head(r, 120)
  return `${h}; failing tail: ${end(t, 300 - h.length - 16)}`
}

// The baseline from the runner's own measurement of the base revision (the full helper record, or
// {status: 'error'} when the request threw). It replaces what setup reported, because setup on the
// standalone runtime is a sandboxed model turn where a refused socket bind or network call fails a
// gate that passes outside it.
function pairBaselineResult(S, m) {
  if (!S.verify) { S.baselineOk = true; S.baselineNote = ''; return true }
  const suite = m?.suite
  const reason = !m ? 'the baseline measurement returned nothing'
    : m.status !== 'done' ? `the baseline measurement failed: ${m.error || m.status || 'no reason given'}`
    : !suite?.ran ? `the verification command did not run (${suite?.failureKind || 'no reason recorded'})`
    : String(suite.command || '').trim() !== S.verify ? `the baseline ran ${suite.command}, not the verification command`
    : suite.timedOut ? 'the verification command timed out'
    : !suite.passed ? `the verification command exited ${suite.exitCode ?? 'without an exit code'}`
    : ''
  S.baselineOk = !reason
  S.baselineNote = reason ? pairBaselineNote(reason, suite?.tail) : ''
  return S.baselineOk
}

// The helper's full record of the current measurement: the view above plus what each execution
// printed (its tail), checkout paths and log digests.
function pairMeasurementRecord(S) {
  const tag = pairReviewTag(S)
  return tag === 'base' ? '' : `${S.run.runDir}/jobs/measure-A-${tag}/status.json`
}

function pairOpen(S) {
  return S.pair.findings.filter(f => f.status === 'open')
}

// The open findings that hold the work: blocker and major ones, and at the design stage only those
// the design review filed.
function pairBlocking(S) {
  return pairOpen(S).filter(f => f.severity !== 'minor' && (S.pair.stage === 'code' || f.stage === 'design'))
}

function pairRelativePath(S, path) {
  return typeof path === 'string' && !!path && !path.includes('\\') && !path.includes('\0') &&
    !/^[A-Za-z]:/.test(path) && path.split('/').every(p => p && p !== '.' && p !== '..')
}

function pairContractError(S, contract) {
  if (!contract || !Array.isArray(contract.testRoots) || !Array.isArray(contract.checks) || !contract.checks.length) return 'A concrete test contract is required.'
  const roots = contract.testRoots.map(r => r.path)
  if (new Set(roots).size !== roots.length || contract.testRoots.some(r => !pairRelativePath(S, r.path) || !String(r.evidence || '').trim())) return 'Test roots need distinct relative directories and repository evidence.'
  const inside = path => pairRelativePath(S, path) && roots.some(root => path.startsWith(root + '/'))
  const ids = new Set()
  // Each rejection names the check and the one thing wrong with it, so the single correction can fix
  // it: a live Luna author, told only that checks need "valid criteria", resent the same contract.
  const known = S.criteria.map(x => x.id).join(', ')
  for (const [i, c] of contract.checks.entries()) {
    const name = String(c.id || '').trim() ? `Check ${c.id}` : `Check ${i + 1}`
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(c.id || '')) return `${name} needs an id of letters, digits, '.', '_' or '-', starting with a letter or digit.`
    if (ids.has(c.id)) return `${name}: another check already uses this id; give each check its own.`
    if (!Array.isArray(c.criteria) || !c.criteria.length) return `${name} names no acceptance criterion. Every check lists the criterion IDs it supports in criteria; a check of preserved behaviour lists the criteria whose change it guards (${known}).`
    if (new Set(c.criteria).size !== c.criteria.length) return `${name} lists a criterion more than once in criteria.`
    const unknown = c.criteria.filter(id => !S.criteria.some(x => x.id === id))
    if (unknown.length) return `${name} names ${unknown.join(', ')}, which ${unknown.length === 1 ? 'is not an acceptance criterion' : 'are not acceptance criteria'}; use the bare IDs (${known}).`
    const empty = ['scenario', 'expected', 'boundaries'].filter(k => !String(c[k] || '').trim())
    if (empty.length) return `${name} has an empty ${empty.join(', ')}: give a concrete scenario (inputs and setup), the expected observable outcome, and its boundaries (or the reason none apply).`
    ids.add(c.id)
    if (c.kind === 'test') {
      if (!['changed', 'preserved'].includes(c.purpose) || !inside(c.file) || !String(c.command || '').trim() ||
          !Array.isArray(c.fixtures) || c.fixtures.some(f => !inside(f))) return `Executable check ${c.id} needs a purpose, test file, command, and fixtures under accepted test roots.`
    } else if (c.kind === 'gate') {
      if (c.purpose !== 'preserved' || !S.verify || c.command !== S.verify || c.file !== '' || !Array.isArray(c.fixtures) || c.fixtures.length) return `Gate check ${c.id} must preserve behavior using the exact designated gate, with no file or fixtures.`
    } else if (c.kind !== 'inspection' || !String(c.inspection || '').trim() || !String(c.reason || '').trim()) return `Check ${c.id} needs a concrete alternative inspection and reason.`
  }
  if (S.criteria.some(c => !contract.checks.some(check => check.criteria.includes(c.id)))) return 'The contract must cover every acceptance criterion.'
  return null
}

// A reviewer sometimes names a criterion by its ID and text ("C1: The parser rejects ..."), which
// Gemini did in a live code review. Where the text starts with exactly one known ID followed by a
// non-word character, keep only the ID, so the assessment is not silently lost to readiness.
// Rewrites the review in place; anything else is left for pairCriteriaError to reject.
function pairNormalizeReview(S, review) {
  const ids = S.criteria.map(c => c.id)
  const bare = value => {
    if (typeof value !== 'string' || ids.includes(value.trim())) return typeof value === 'string' ? value.trim() : value
    const hits = ids.filter(id => value.trim().startsWith(id) && /^\W/.test(value.trim().slice(id.length)))
    return hits.length === 1 ? hits[0] : value
  }
  for (const list of [review?.criteria, review?.challenges]) {
    if (Array.isArray(list)) for (const item of list) if (item && typeof item === 'object') item.criterion = bare(item.criterion)
  }
  return review
}

// Every acceptance criterion needs exactly one assessment, under its ID.
function pairCriteriaError(S, review) {
  const ids = S.criteria.map(c => c.id)
  const given = Array.isArray(review?.criteria) ? review.criteria.map(a => a?.criterion) : []
  const missing = ids.filter(id => !given.includes(id))
  const unknown = given.filter(id => !ids.includes(id))
  const repeated = given.filter((id, i) => ids.includes(id) && given.indexOf(id) !== i)
  if (!missing.length && !unknown.length && !repeated.length) return null
  return `The review needs exactly one criteria assessment for each acceptance criterion, under its bare ID (${ids.join(', ')}).` +
    `${missing.length ? ` Missing: ${missing.join(', ')}.` : ''}` +
    `${unknown.length ? ` Not a criterion ID: ${unknown.map(id => JSON.stringify(oneLine(String(id), 80))).join(', ')}.` : ''}` +
    `${repeated.length ? ` Repeated: ${[...new Set(repeated)].join(', ')}.` : ''}`
}

// A review whose structured fields can be fixed without changing its judgement: one correction.
function pairCorrectableError(S, review) {
  return ((S.pair.stage === 'design' || pairChallengesDue(S)) && pairChallengeError(S, review)) || pairCriteriaError(S, review) || pairRulingsError(S, review) || pairQuestionsError(S, review) || pairResolutionsError(S, review) || pairCriterionSupportError(S, review)
}

// A criterion held partial or unmet keeps the work from readiness, so it needs what a blocker or
// major finding needs: something that actually fails. A criterion with only minor findings against
// it is met; without this, reviewers held criteria partial over wording until the budget ran out.
// A failing or missing required check, a challenge with no rejecting check, a design revision, a
// rejected reading or a question to the user shows a criterion short on its own. Returns why the review can't stand, or null.
function pairCriterionSupportError(S, review) {
  const p = S.pair
  // A challenge citing no rejecting check shows its criterion short: no check would catch a wrong result.
  const unchecked = new Set((Array.isArray(review?.challenges) ? review.challenges : []).filter(c => Array.isArray(c?.rejectingCheckIds) && !c.rejectingCheckIds.length).map(c => c.criterion))
  const short = (Array.isArray(review?.criteria) ? review.criteria : []).filter(a => ['partial', 'unmet'].includes(a?.status) && !unchecked.has(a.criterion))
  if (!short.length || review.requiresDesignRevision === true) return null
  if ((review.rulings || []).some(r => r?.ruling !== 'accepted') || (review.questions || []).length) return null
  if (p.stage === 'code') {
    const m = p.measurement, blocked = [], incomplete = []
    if (pairInfrastructure(S).length || (S.verify && !(m?.suite?.ran && m.suite.passed))) return null
    pairReplayReadiness(S, blocked, incomplete)
    if (blocked.length || incomplete.length) return null
  }
  const settled = new Set(pairReviewResolutions(S, review).filter(r => r?.status !== 'open').map(r => r.id))
  if (pairBlocking(S).some(f => !settled.has(f.id))) return null
  if ((review.findings || []).some(f => f?.severity !== 'minor' && String(f?.failure || '').trim())) return null
  const them = short.length === 1 ? 'it' : 'them'
  return `${short.map(a => `${a.criterion} is assessed ${a.status}`).join('; ')}, but no blocker or major finding, open or new in this review, shows what fails ${them}. ` +
    `File the defect as a blocker or major finding with its failure, or assess ${them} met and file what remains as a minor finding.`
}

// A review resolves only its own findings (P1, P2, …). A spec finding (S1, …) is settled by the
// ruling on the reading that answers it, so a resolution naming one is left out rather than
// rejecting the review: a live Opus reviewer marked S1 fixed beside its ruling on that reading.
// A finding the panel dismissed (pairApplyRulings) is closed for good: a resolution naming it is
// left out the same way.
function pairReviewResolutions(S, review) {
  const spec = new Set(pairSpecFindings(S).map(f => f.id))
  const dismissed = new Set(S.pair.findings.filter(f => f.status === 'dismissed').map(f => f.id))
  return (Array.isArray(review?.resolutions) ? review.resolutions : []).filter(r => !(spec.has(r?.id) && !S.pair.findings.some(f => f.id === r.id)) && !dismissed.has(r?.id))
}

function pairResolutionsError(S, review) {
  const p = S.pair, seen = new Set()
  for (const r of pairReviewResolutions(S, review)) {
    if (!p.findings.some(f => f.id === r.id) || seen.has(r.id) || !['open', 'fixed', 'refuted'].includes(r.status) || !String(r.evidence || '').trim()) {
      return `The reviewer returned an invalid or unsupported finding resolution${r?.id ? ` (${String(r.id).slice(0, 40)})` : ''}: each resolution names an existing finding ID (${p.findings.map(f => f.id).join(', ') || 'there are none yet'}) once, with status open, fixed or refuted and its evidence.`
    }
    if (p.stage === 'design' && r.status === 'fixed' && p.findings.find(f => f.id === r.id).stage === 'code') {
      return 'Implementation findings must be verified against code, not closed by a revised design.'
    }
    seen.add(r.id)
  }
  return ''
}

// An author reads a requirement other than literally only through the readings ledger, R1, R2, …,
// which the next review rules on by ID. A reading already in the ledger, word for word, is not
// added again. Returns the IDs added.
function pairIngestReadings(S, author) {
  const p = S.pair, text = v => String(v ?? '').trim(), same = v => text(v).replace(/\s+/g, ' ')
  const added = []
  for (const r of Array.isArray(author?.readings) ? author.readings : []) {
    if (!text(r?.requirement) || !text(r?.reading)) continue
    if (p.readings.some(old => same(old.requirement) === same(r.requirement) && same(old.reading) === same(r.reading))) continue
    const id = `R${p.readings.length + 1}`
    p.readings.push({ id, stage: p.stage, turn: p.label, requirement: text(r.requirement), literal: text(r.literal), reading: text(r.reading), reason: text(r.reason),
      status: 'proposed', evidence: '', finding: '', history: [] })
    added.push(id)
  }
  return added
}

// The criteria the run checks only against a stand-in for something outside it (a network service,
// credentials, a certificate store), with how the user checks each against the real thing: setup's
// list, then each author turn's new entries, in order. An entry already listed, word for word, is
// not added again. They never change readiness state; the result lists them for the user to run
// before delivery. Returns the entries added.
function pairIngestLiveChecks(S, list, source) {
  const p = S.pair, text = v => String(v ?? '').trim(), same = v => text(v).replace(/\s+/g, ' ')
  p.liveChecks ||= []
  const added = []
  for (const c of Array.isArray(list) ? list : []) {
    if (!text(c?.criterion) || !text(c?.check)) continue
    if (p.liveChecks.some(old => ['criterion', 'check', 'reason'].every(k => same(old[k]) === same(c[k])))) continue
    const entry = { criterion: text(c.criterion), check: text(c.check), reason: text(c.reason), source }
    p.liveChecks.push(entry)
    added.push(entry)
  }
  return added
}

// The spec review may stop the run for the user this many times. Each answered stop runs setup
// and the spec review again; past the limit, a conflict goes to the author like any other finding,
// and the author's own needs-user covers it.
const PAIR_SPEC_STOPS = 2

// The words a question is compared by (pairSameQuestion): its names, the words that look like code
// (a path, as its last part, a file, an identifier, a version, an option), and its content words,
// lower-cased, without small words or a plural s. Run IDs (C1, Q2, S3, …) are left out: setup
// renumbers criteria when it runs again.
const PAIR_SMALL_WORDS = new Set(('a an the to of in into on or and nor but be is are was were been being should must may might can could would will shall ' +
  'do does did it its they them their this that these those we you your for with as at by from which what whether there here so if then than ' +
  'either neither also any all each every still yet just only about own same other').split(' '))
function pairQuestionWords(question) {
  const names = new Set(), words = new Set()
  for (const raw of String(question ?? '').split(/\s+/)) {
    const w = raw.replace(/^[^\w./:-]+|[^\w-]+$/g, '').replace(/'s$/, '')
    if (!w || /^[A-Z]\d+$/.test(w)) continue
    if (/^-|\w[./:_]+\w|\d|[a-z][A-Z]/.test(w)) {
      const name = (w.split('/').filter(Boolean).at(-1) || w).toLowerCase()
      names.add(name)
      words.add(name)
      continue
    }
    for (const part of w.toLowerCase().split(/[^a-z0-9]+/))
      if (part.length > 1 && !PAIR_SMALL_WORDS.has(part)) words.add(part.length > 3 && /[^s]s$/.test(part) ? part.slice(0, -1) : part)
  }
  return { names, words }
}

// Whether two questions are clearly the same question: they name the same things, and they share
// at least 60% of the shorter one's words and a Dice coefficient of at least 0.4 (2 × shared ÷ both
// sizes), with at least two words shared. A question that names another file, identifier, version
// or option is a new question, however it is worded; so is one that shares the subject but asks
// something else. Erring toward the user costs one more question; erring toward the author, a
// reading the reviewer can still reject.
function pairSameQuestion(a, b) {
  const x = pairQuestionWords(a), y = pairQuestionWords(b)
  if (x.names.size !== y.names.size || [...x.names].some(n => !y.names.has(n))) return false
  const shared = [...x.words].filter(w => y.words.has(w)).length
  return shared >= 2 && shared >= 0.6 * Math.min(x.words.size, y.words.size) && 2 * shared >= 0.4 * (x.words.size + y.words.size)
}

// The questions the user has answered, by decision ID: a spec stop's as the reviewer asked it, any
// other as the run asked it.
function pairAnsweredQuestions(S) {
  const sp = S.pair.spec
  return (S.pair.decisions || []).map(d => ({ id: d.id, question: sp?.findings.find(f => f.asked === d.id)?.question || d.question }))
}

// One spec review pass (res is null when the turn failed). Each finding gets an ID, S1, S2, …
// across the run, and goes to the user (a conflict no reading settles) or to the author (anything a
// reading settles). A question the user already answered goes to the author, marked with the
// decision it repeats: one the reviewer says revisits a decision without saying what its answer
// leaves open, and one clearly the same as an answered question (pairSameQuestion) unless it is
// that stated revisit. So does every conflict once the run has stopped PAIR_SPEC_STOPS times for
// the spec review. Returns the pass: {label, reviewer, ok, summary, findings: [IDs], stopped}.
function pairIngestSpec(S, res, label) {
  const p = S.pair, sp = p.spec, text = v => String(v ?? '').trim(), same = v => text(v).replace(/\s+/g, ' ')
  const list = v => (Array.isArray(v) ? v : []).map(text).filter(Boolean)
  const pass = { label, reviewer: S.specReviewers[0]?.name || '', ...(S.specReviewers[0]?.standIn ? { standInFor: S.specReviewers[0].standInFor } : {}), ok: !!res, summary: text(res?.summary), findings: [], stopped: false }
  sp.passes.push(pass)
  const stops = sp.passes.filter(x => x.stopped).length
  const answered = pairAnsweredQuestions(S)
  for (const f of (Array.isArray(res?.findings) ? res.findings : []).slice(0, 8)) {
    if (!text(f?.statement)) continue
    const user = f.settle === 'user'
    const question = user ? text(f.question) || text(f.statement) : ''
    const revisits = user ? (text(f.revisits).match(/\bQ\d+\b/g) || []).find(id => answered.some(q => q.id === id)) || '' : ''
    const leftOpen = revisits ? text(f.leftOpen) : ''
    const repeats = !user ? '' : revisits && !leftOpen ? revisits
      : answered.find(q => q.id !== revisits && (same(q.question) === same(question) || pairSameQuestion(q.question, question)))?.id || ''
    const to = user && stops < PAIR_SPEC_STOPS && !repeats ? 'user' : 'author'
    const id = `S${sp.findings.length + 1}`
    sp.findings.push({ id, pass: label, criteria: list(f.criteria), statement: text(f.statement), quoted: list(f.quoted), evidence: text(f.evidence),
      settle: user ? 'user' : 'reading', reading: text(f.reading), question, revisits, leftOpen, repeats, to, asked: '' })
    pass.findings.push(id)
  }
  return pass
}

// The findings the author answers: the latest pass's, since an earlier pass reviewed criteria a
// later setup replaced.
function pairSpecFindings(S) {
  const sp = S.pair.spec, last = sp?.passes.at(-1)
  return last ? sp.findings.filter(f => f.pass === last.label && f.to === 'author') : []
}

// A spec finding is answered by a reading that cites its ID.
const pairCites = (r, id) => new RegExp(`\\b${id}\\b`).test(['requirement', 'literal', 'reading', 'reason'].map(k => String(r?.[k] ?? '')).join(' '))

// The spec findings that neither the ledger nor this author turn's readings answer, as one
// correction's reason, or null. Checked until the first review; from then on the reviewer files a
// spec finding no reading answers as a finding.
function pairSpecReadingsError(S, author) {
  if (S.pair.reviews.length) return null
  const readings = [...S.pair.readings, ...(Array.isArray(author?.readings) ? author.readings : [])]
  const open = pairSpecFindings(S).filter(f => !readings.some(r => pairCites(r, f.id))).map(f => f.id)
  if (!open.length) return null
  return `The readings answer no spec ${open.length === 1 ? 'finding' : 'findings'} ${open.join(', ')}. List a reading for each, citing its ID in requirement (for example "${open[0]}, C1"), with what the work does about it.`
}

// What a spec finding to the user is about: its first criterion that exists, or none.
function pairSpecAbout(S, f) {
  return f.criteria.find(id => S.criteria.some(c => c.id === id)) || 'none'
}

// A spec finding as the user is asked it, with what an earlier answer it revisits leaves open and
// the requirements it quotes.
function pairSpecQuestion(f) {
  return `${f.question}${f.revisits ? ` Your answer to ${f.revisits} leaves this open: ${sentence(f.leftOpen)}` : ''}${f.quoted.length ? ` Requirements as written: ${f.quoted.join('; ')}` : ''}`
}

// The story line after a spec review pass.
function pairSpecLine(S, pass) {
  const by = `Spec review by ${pass.reviewer}${pass.standInFor ? ` (standing in for ${pass.standInFor})` : ''}`
  if (!pass.ok) return `${by} returned nothing; the criteria stand as setup wrote them.`
  const fs = pass.findings.map(id => S.pair.spec.findings.find(f => f.id === id))
  if (!fs.length) return `${by}: no problems in the criteria.`
  const part = (to, words) => {
    const xs = fs.filter(f => f.to === to)
    return xs.length ? ` ${words}: ${xs.map(f => `${f.id}${f.criteria.length ? ` (${f.criteria.join(', ')})` : ''} ${pairBrief(f.statement, 140)}${f.repeats ? ` (repeats ${f.repeats})` : ''}`).join('; ')}.` : ''
  }
  return `${by}: ${plural(fs.length, 'finding')}.${part('author', 'For the author')}${part('user', 'For the user')}`
}

// The report's account of the spec review: each pass, each finding and what became of it.
function pairSpecSection(S) {
  const sp = S.pair.spec, p = S.pair
  if (!sp?.passes.length) return ''
  const latest = sp.passes.at(-1).label
  const fate = f => {
    if (f.to === 'user') {
      const d = p.decisions.find(d => d.id === f.asked)
      return !f.asked ? 'for the user, not asked' : d ? `asked the user as ${f.asked}, who answered: ${pairBrief(d.answer, 200)}` : `asked the user as ${f.asked}, unanswered`
    }
    const to = `for the author${f.repeats ? `, as a repeat of ${f.repeats}` : ''}`
    if (f.pass !== latest) return `${to}, but setup ran again before any author turn`
    const rs = p.readings.filter(r => pairCites(r, f.id))
    return rs.length ? `${to}: ${rs.map(r => `reading ${r.id}, ${r.status}`).join('; ')}` : `${to}: no reading answers it`
  }
  const lines = []
  for (const pass of sp.passes) {
    lines.push(`- ${pass.label} by ${pass.reviewer}: ${!pass.ok ? 'returned nothing; the criteria stand as setup wrote them.'
      : sentence(pairBrief(pass.summary, 400) || (pass.findings.length ? 'no summary' : 'no problems in the criteria'))}`)
    for (const f of pass.findings.map(id => sp.findings.find(f => f.id === id)))
      lines.push(`  - ${f.id}${f.criteria.length ? ` (${f.criteria.join(', ')})` : ''}: ${pairBrief(f.statement, 300)} → ${fate(f)}.`)
  }
  return `Specification review:\n\n${lines.join('\n')}`
}

// Every reading still proposed needs exactly one ruling, with evidence, under its ID. needs-user
// is a ruling only beside a question that cites the reading.
function pairRulingsError(S, review) {
  const ids = S.pair.readings.filter(r => r.status === 'proposed').map(r => r.id)
  const rulings = Array.isArray(review?.rulings) ? review.rulings : []
  const given = rulings.map(r => r?.id)
  const missing = ids.filter(id => !given.includes(id))
  const unknown = given.filter(id => !ids.includes(id))
  const repeated = given.filter((id, i) => ids.includes(id) && given.indexOf(id) !== i)
  const invalid = rulings.filter(r => ids.includes(r?.id) && (!['accepted', 'rejected', 'needs-user'].includes(r.ruling) || !String(r.evidence || '').trim())).map(r => r.id)
  const unasked = rulings.filter(r => ids.includes(r?.id) && r.ruling === 'needs-user' && !pairQuestionCites(S, review, r.id)).map(r => r.id)
  if (!missing.length && !unknown.length && !repeated.length && !invalid.length && !unasked.length) return null
  return `The review needs exactly one ruling, accepted or rejected with evidence, for each proposed reading (${ids.join(', ') || 'none is proposed, so rulings=[]'}).` +
    `${missing.length ? ` Missing: ${missing.join(', ')}.` : ''}` +
    `${unknown.length ? ` Not a proposed reading: ${unknown.map(id => JSON.stringify(oneLine(String(id), 80))).join(', ')}.` : ''}` +
    `${repeated.length ? ` Repeated: ${[...new Set(repeated)].join(', ')}.` : ''}` +
    `${invalid.length ? ` Without a valid ruling or evidence: ${[...new Set(invalid)].join(', ')}.` : ''}` +
    `${unasked.length ? ` Ruled needs-user with no question citing it: ${[...new Set(unasked)].join(', ')}; ask the question, or accept or reject the reading.` : ''}`
}

// Whether one of the review's questions names a finding or reading ID, in its text or its quotes.
function pairQuestionCites(S, review, id) {
  const cited = new RegExp(`\\b${id}\\b`)
  return (Array.isArray(review?.questions) ? review.questions : []).some(q => cited.test(String(q?.question || '')) ||
    (Array.isArray(q?.quoted) && q.quoted.some(w => cited.test(String(w || '')))))
}

// A reviewer's question goes to the user as it stands, so it needs the question and the exact
// words of every requirement involved.
function pairQuestionsError(S, review) {
  const questions = Array.isArray(review?.questions) ? review.questions : []
  const bad = questions.map((q, i) => !String(q?.question || '').trim() || !Array.isArray(q?.quoted) || !q.quoted.some(w => String(w || '').trim()) ? i + 1 : 0).filter(Boolean)
  return bad.length ? `Each question needs its text and, in quoted, the exact words of every requirement involved. ${bad.length === 1 ? 'Question' : 'Questions'} ${bad.join(', ')} ${bad.length === 1 ? 'lacks' : 'lack'} one or the other.` : null
}

// The reviewer's questions as the user reads them, with the requirements they quote.
function pairReviewQuestions(S, review) {
  return (Array.isArray(review?.questions) ? review.questions : []).map(q =>
    `${String(q.question).trim()} Requirements as written: ${q.quoted.map(w => String(w || '').trim()).filter(Boolean).join('; ')}`)
}

// Questions for the user, and the answers a continued run takes. A stop's questions get IDs that
// are unique across the run, Q1, Q2, …, a later stop continuing the numbering; about names the
// finding, criterion or reading a question is about, or none. Returns the stop's questions.
function pairAsk(S, kind, items, label) {
  const p = S.pair
  const exists = id => p.findings.some(f => f.id === id) || (S.criteria || []).some(c => c.id === id) || p.readings.some(r => r.id === id)
  p.questions = []
  for (const item of Array.isArray(items) ? items : []) {
    const given = item && typeof item === 'object'
    const question = String((given ? item.question : item) ?? '').replace(/\s+/g, ' ').trim()
    if (!question) continue
    const about = given && item.about ? String(item.about) : kind === 'setup' ? 'none'
      : (question.match(/\b[PCR]\d+\b/g) || []).find(exists) || 'none'
    const q = { id: `Q${p.asked.length + 1}`, about, kind, question }
    p.asked.push({ ...q, label })
    p.questions.push(q)
  }
  return p.questions
}

// The clarification entries as given: a criterion answer keeps criterion and drop, which the
// council's parser leaves out. An entry that is not an object is kept as one with no id.
function pairAnswersOf(list) {
  return (Array.isArray(list) ? list : []).map(c => c && typeof c === 'object' && !Array.isArray(c)
    ? { id: c.id, answer: c.answer, ...(c.criterion !== undefined ? { criterion: c.criterion } : {}), ...(c.drop !== undefined ? { drop: c.drop } : {}),
      ...(c.implement !== undefined ? { implement: c.implement } : {}) }
    : { id: undefined, answer: undefined })
}

const pairAnswerName = id => typeof id === 'string' && /^Q[1-9][0-9]*$/.test(id) ? id
  : id === undefined || id === null || id === '' ? '(no id)' : JSON.stringify(oneLine(String(id), 80))

function pairAnswerProblem(a, q) {
  // A field given as null is given: it is checked, not taken as absent.
  const has = key => a[key] !== undefined
  if (typeof a.answer !== 'string' || !a.answer.trim()) return 'no answer'
  if ((has('criterion') || has('drop')) && q.kind !== 'criterion') return 'criterion and drop answer only a question about a criterion'
  if (has('criterion') && has('drop')) return 'both criterion and drop'
  if (has('criterion') && (typeof a.criterion !== 'string' || !a.criterion.trim())) return 'criterion is not text'
  if (has('drop') && typeof a.drop !== 'boolean') return 'drop is not true or false'
  if (has('implement') && q.kind !== 'design') return 'implement answers only a question about the design review allowance'
  if (has('implement') && typeof a.implement !== 'boolean') return 'implement is not true or false'
  return ''
}

// Sorts the answers against the run's questions: knownIds are every question the run has asked,
// current the stop's. Answers to earlier stops are skipped. unknown: a malformed or repeated ID, or
// one the run never asked; with hold, an ID numbered above every known one is held for a later
// stop instead (a native run can't tell a replayed stop from a live one). invalid: an answer to a
// current question the run cannot apply. missing: a current question without a valid answer.
function pairAnswerCheck(answers, knownIds, current, hold) {
  const known = new Set(knownIds), top = Math.max(0, ...knownIds.map(id => Number(String(id).slice(1)) || 0))
  const seen = new Set(), answered = [], unknown = [], invalid = [], held = []
  for (const a of Array.isArray(answers) ? answers : []) {
    const id = a && typeof a === 'object' ? a.id : undefined
    if (typeof id !== 'string' || !/^Q[1-9][0-9]*$/.test(id)) { unknown.push(pairAnswerName(id)); continue }
    if (seen.has(id)) { unknown.push(`${id} (repeated)`); continue }
    seen.add(id)
    if (!known.has(id)) { (hold && Number(id.slice(1)) > top ? held : unknown).push(id); continue }
    const q = current.find(x => x.id === id)
    if (!q) continue
    const why = pairAnswerProblem(a, q)
    if (why) { invalid.push(`${id} (${why})`); continue }
    answered.push({ id, answer: a.answer.trim(), ...(typeof a.criterion === 'string' ? { criterion: a.criterion.trim() } : {}), ...(a.drop === true ? { drop: true } : {}),
      ...(a.implement === true ? { implement: true } : {}) })
  }
  return { answered, missing: current.map(q => q.id).filter(id => !answered.some(a => a.id === id)), unknown, invalid, held }
}

function pairAnswerMessage(check, current) {
  const part = (name, xs) => xs.length ? ` ${name}: ${xs.join(', ')}.` : ''
  return `The answers do not settle this stop (${current.map(q => q.id).join(', ')}).${part('Missing', check.missing)}${part('Unknown', check.unknown)}${part('Invalid', check.invalid)} ` +
    'Answer every question at this stop under its ID, and only questions this run asked.'
}

// The standalone runner's check of a resume's answers against the stopped run's result. The run's
// history says which questions exist: those earlier stops took (decisions) and the stop being
// resumed (questions), never the clarifications saved with it. Nothing is held: the runner knows
// the stop.
function pairResumeAnswerCheck(prior, clarifications) {
  const current = (Array.isArray(prior?.questions) ? prior.questions : []).filter(q => q && typeof q.id === 'string')
  const known = [...(Array.isArray(prior?.decisions) ? prior.decisions : []).map(d => d?.id), ...current.map(q => q.id)].filter(id => typeof id === 'string')
  const check = pairAnswerCheck(pairAnswersOf(clarifications), known, current, false)
  // An answer to a question the panel answered overrules it (pairOverrule): checked here too, so
  // one the run cannot apply is refused before any turn.
  // Only at the stop being resumed: overruling an earlier stop's answer would change the replay
  // before this stop, on a worktree that already holds the turns after it.
  const ids = current.map(q => q.id).sort().join()
  const here = (Array.isArray(prior?.arbitrations) ? prior.arbitrations : []).filter(a => a?.kind === 'questions' && (a.left || []).map(q => q.id).sort().join() === ids).flatMap(a => a.answered || [])
  const panel = (Array.isArray(prior?.decisions) ? prior.decisions : []).filter(d => d?.by === 'panel' && typeof d.id === 'string')
  if (panel.length) {
    const over = pairAnswerCheck(pairAnswersOf(clarifications), known, panel, false)
    check.invalid.push(...over.invalid.filter(x => here.includes(x.split(' ')[0])))
    check.unknown.push(...[...over.answered.map(a => a.id), ...over.invalid.map(x => x.split(' ')[0])].filter(id => !here.includes(id)).map(id => `${id} (answered by the panel at an earlier stop; only a new run can change it)`))
  }
  const settled = !check.missing.length && !check.unknown.length && !check.invalid.length
  return { ...check, settled, message: settled ? '' : pairAnswerMessage(check, current) }
}

// The engine's check at a stop. answered: every question at it has a valid answer; incomplete: an
// unknown or invalid ID, or some of the questions answered; unanswered: nothing for this stop.
// earlier: the IDs the panel still holds from earlier stops (answered without a stop, or not
// overruled at one). An answer to one is refused, as the standalone runner refuses it
// (pairResumeAnswerCheck): only this stop's panel answers can be overruled.
function pairTakeAnswers(S, earlier = []) {
  const p = S.pair
  const check = pairAnswerCheck(S.pairOptions.answers || [], p.asked.map(q => q.id), p.questions, true)
  const late = (S.pairOptions.answers || []).map(a => a?.id).filter(id => earlier.includes(id))
  check.unknown.push(...[...new Set(late)].map(id => `${id} (answered by the panel at an earlier stop; only a new run can change it)`))
  const state = check.unknown.length || check.invalid.length || (check.answered.length && check.missing.length) ? 'incomplete'
    : check.answered.length ? 'answered' : 'unanswered'
  return { ...check, state }
}

// The identity of a stop's answers, which the native resume check records: continuing one stop
// twice with different answers is refused. implement is added only when given, so an answer
// without it keeps the hash it had before the field existed.
function pairAnswersHash(S, answered) {
  return promptHash(JSON.stringify(answered.map(a => [a.id, a.answer, a.criterion ?? null, a.drop ?? null, ...(a.implement ? [true] : [])])))
}

// The answers become decisions: in every later prompt, the result and the review version. A
// criterion answer rewrites or drops that criterion (IDs are never renumbered). A reading ruled
// needs-user that an answered question cites goes back to proposed, for the next review to rule on.
// by: 'panel' for answers the panel settled (pairSettle), with each judge's reason.
function pairApplyDecisions(S, answered, by = '') {
  const p = S.pair
  for (const a of answered) {
    const q = p.asked.find(x => x.id === a.id)
    p.decisions.push({ id: q.id, about: q.about, kind: q.kind, question: q.question, answer: a.answer, label: q.label,
      ...(a.criterion !== undefined ? { criterion: a.criterion } : {}), ...(a.drop ? { drop: true } : {}), ...(a.implement ? { implement: true } : {}),
      ...(by ? { by, reason: a.reason || '', check: a.check || '' } : {}), ...(a.overrules ? { overrules: a.overrules } : {}) })
    if (q.kind === 'criterion' && a.criterion !== undefined) S.criteria = S.criteria.map(c => c.id === q.about ? { ...c, text: a.criterion } : c)
    if (q.kind === 'criterion' && a.drop) S.criteria = S.criteria.filter(c => c.id !== q.about)
    const cited = new Set(q.question.match(/\bR\d+\b/g) || [])
    for (const r of p.readings.filter(r => r.status === 'needs-user' && cited.has(r.id))) {
      r.status = 'proposed'
      r.history.push({ decision: q.id, status: 'proposed', evidence: `The ${by ? 'panel' : 'user'} answered ${q.id}; the next review rules on the reading again.` })
    }
  }
  p.questions = []
  p.stop = ''
}

// The user's answers to questions the panel answered at this stop. A resume carries them once the
// user has read the panel's decision in the report: the user's answer replaces the panel's, which
// the decision keeps under overrules. One the run cannot apply is noted, and the panel's stands.
function pairOverrule(S, questions, answered) {
  // A replay of an earlier stop applies the overrules its resume applied, since clarifications carry
  // every earlier answer unchanged; one added only at a later resume changes that stop's answer hash,
  // and the native resume check refuses it.
  const qs = questions.filter(q => answered.some(a => a.id === q.id))
  const check = pairAnswerCheck(S.pairOptions.answers || [], S.pair.asked.map(q => q.id), qs, true)
  for (const x of check.invalid) S.notes.push(`${x}: the user's answer to a question the panel answered cannot be applied, so the panel's answer stands.`)
  const user = [], panel = []
  for (const a of answered) {
    const u = check.answered.find(x => x.id === a.id)
    if (u) user.push({ ...u, overrules: { answer: a.answer, reason: a.reason || '' } })
    else panel.push(a)
  }
  return { user, panel }
}

// Answers no stop took: held for a stop the run never reached, unknown, or to a question the panel
// answered at a stop the run did not stop at, which only a new run can change.
function pairUnusedAnswers(S) {
  const p = S.pair, taken = new Set([...p.decisions.filter(d => d.by !== 'panel').map(d => d.id), ...p.questions.map(q => q.id)])
  return [...new Set((S.pairOptions.answers || []).map(a => pairAnswerName(a?.id)).filter(id => !taken.has(id)))]
}

function pairNewRun(S, post = S.pair.label && S.run ? `${S.run.room}/${S.pair.label}/A.md` : null) {
  return `start a new run with the same task and the user's answers in context${post ? `, passing the last handoff (${post}) in plan` : ''}`
}

// How to continue a resumable needs-user stop, by host: native (the same Claude Code session only),
// codex (the standalone runner's checkpoint) or cli (runtime: "cli" from Claude Code, which reads
// the questions and the last handoff from the runner's result).
function pairResumeSteps(S, via, hostRunDir, questions = S.pair.questions, post = undefined) {
  const name = S.factory ? 'factory' : 'pair', slash = `/${name}`
  const ids = questions.map(q => q.id).join(', ')
  const entries = '[<any earlier clarifications, unchanged>, {id, answer}, …]'
  const how = via === 'native'
    ? `To continue this ${slash} run, in this same Claude Code session only, call Workflow({name: "${workflowCall(name)}", resumeFromRunId: <this run's id>, args: <${resumeArgs(S, 'the same args as before, as an object (if you passed a plain string, use {task: <that string>})')}, plus clarifications: ${entries}>}). The turns before this stop replay from the session's cache; another session has no such cache.`
    : via === 'codex'
      ? `To continue this ${S.factory ? `${slash} ` : ''}run, write a JSON file holding {"clarifications": ${entries}} and run dark-factory-codex --resume ${shp(hostRunDir)} --args-file <that file>. The runner checks every answer before any turn and replays the turns before this stop from its checkpoint.`
      : `To continue this run, call ${slash} again with ${resumeArgs(S, 'the same args')} plus runtime: "cli", resume: "${hostRunDir}" and clarifications: ${entries}. The runner checks every answer before any turn and replays the turns before this stop from its checkpoint.`
  return `This run stopped for the user's answers. Show questions[] to the user, each under its ID with what it is about, and ask for an answer to every one (${ids}). ` +
    'An answer is {id, answer}; one to a question of kind criterion may also give criterion (the criterion\'s new text) or drop: true (to remove it). ' +
    (questions.some(q => q.kind === 'design') ? 'One to a question of kind design continues the design with the answer as a scope decision, or, with implement: true, starts the implementation with the open design findings carried into code review; to stop, don\'t continue the run. ' : '') +
    `${how} Don't run dark-factory cleanup on the stopped run, and don't change its worktree or the checkout: continuing needs them as they are. ` +
    `If the run cannot continue (a refused check${via === 'native' ? ', or a new session' : ''}), ${pairNewRun(S, post)}.`
}

// A challenge may cite, beside checks that cover its criterion, a check that covers only another
// criterion or none in the contract. The covering checks already carry the challenge, so the
// stray IDs are dropped rather than costing a correction turn. Returns what was dropped.
function pairTrimChallenges(S, review) {
  const checks = S.pair.testContract?.checks
  if (!Array.isArray(checks) || !Array.isArray(review?.challenges)) return []
  const dropped = []
  for (const c of review.challenges) {
    if (!Array.isArray(c?.rejectingCheckIds)) continue
    const covering = c.rejectingCheckIds.filter(id => checks.some(check => check.id === id && Array.isArray(check.criteria) && check.criteria.includes(c.criterion)))
    if (!covering.length || covering.length === c.rejectingCheckIds.length) continue
    dropped.push(`${c.criterion}: ${[...new Set(c.rejectingCheckIds.filter(id => !covering.includes(id)))].join(', ')}`)
    c.rejectingCheckIds = covering
  }
  return dropped
}

// Without a design stage no design review challenged the contract, so a code review does: the
// first one, and any after the contract changed since a review last passed the challenge check.
function pairChallengesDue(S) {
  const p = S.pair
  return !pairDesigned(S) && p.stage === 'code' && !!p.approvedContract && p.challengedContract !== promptHash(JSON.stringify(p.approvedContract))
}

function pairChallengeError(S, review) {
  const contract = S.pair.testContract, error = pairContractError(S, contract)
  if (error) return error
  const challenges = review.challenges
  if (!Array.isArray(challenges) || challenges.length !== S.criteria.length ||
      new Set(challenges.map(c => c.criterion)).size !== S.criteria.length) {
    const given = Array.isArray(challenges) ? challenges.map(c => c?.criterion) : []
    const missing = S.criteria.map(c => c.id).filter(id => !given.includes(id))
    const repeated = given.filter((id, i) => given.indexOf(id) !== i)
    return `${S.pair.stage === 'code' ? 'This code review' : 'Design review'} needs exactly one challenge for each acceptance criterion (${S.criteria.map(c => c.id).join(', ')}).` +
      `${missing.length ? ` Missing: ${missing.join(', ')}.` : ''}${repeated.length ? ` Repeated: ${[...new Set(repeated)].join(', ')}.` : ''}`
  }
  // A minor finding does not hold the work (pairReadiness), so it cannot stand in for the missing
  // rejecting check either.
  const rejecting = ['blocker', 'major']
  for (const c of challenges) {
    const rejectsDesign = review.requiresDesignRevision === true ||
      (review.findings || []).some(f => String(f.statement || '').trim() && String(f.evidence || '').trim() && rejecting.includes(f.severity)) ||
      (review.criteria || []).some(a => a.criterion === c.criterion && ['partial', 'unmet'].includes(a.status) && String(a.note || '').trim())
    const covers = id => contract.checks.some(check => check.id === id && check.criteria.includes(c.criterion))
    if (!S.criteria.some(x => x.id === c.criterion)) return `Challenge ${c.criterion} names no acceptance criterion.`
    if (!String(c.wrongImplementation || '').trim()) return `Challenge ${c.criterion} needs a plausible wrong implementation.`
    if (!Array.isArray(c.rejectingCheckIds) || new Set(c.rejectingCheckIds).size !== c.rejectingCheckIds.length) return `Challenge ${c.criterion} needs distinct rejectingCheckIds.`
    if (!c.rejectingCheckIds.length && !rejectsDesign) return `Challenge ${c.criterion} cites no rejecting check. Cite a contract check whose criteria include ${c.criterion}, or, if none rejects the wrong implementation, raise an evidenced blocker or major finding or assess ${c.criterion} partial or unmet.`
    const stray = c.rejectingCheckIds.filter(id => !covers(id))
    if (stray.length) {
      const owner = id => contract.checks.find(check => check.id === id)
      return `Challenge ${c.criterion} cites ${stray.map(id => owner(id) ? `${id}, which covers ${owner(id).criteria.join(', ')}` : `${id}, which is not in the contract`).join('; ')}. ` +
        `Cite only checks whose criteria include ${c.criterion}: ${contract.checks.filter(check => check.criteria.includes(c.criterion)).map(check => check.id).join(', ') || 'none'}.`
    }
  }
  return null
}

function pairReplayRequest(S) {
  return { testRoots: (S.pair.approvedContract?.testRoots || []).map(r => r.path), mapping: S.pair.replayMapping }
}

function pairMappingError(S) {
  const checks = S.pair.approvedContract?.checks || []
  const roots = (S.pair.approvedContract?.testRoots || []).map(r => r.path)
  const inside = path => pairRelativePath(S, path) && roots.some(root => path.startsWith(root + '/'))
  for (const e of S.pair.replayMapping) {
    if (!inside(e.file) || !String(e.command || '').trim() || !Array.isArray(e.fixtures) || e.fixtures.some(f => !inside(f)) ||
        !Array.isArray(e.checkIds) || !e.checkIds.length || new Set(e.checkIds).size !== e.checkIds.length ||
        e.checkIds.some(id => !checks.some(c => c.id === id && c.kind === 'test'))) return 'Replay mappings require test files and fixtures under accepted roots, focused commands, and executable check IDs. Whole-suite obligations use kind=gate, never a directory mapping.'
  }
  const missing = checks.filter(c => c.kind === 'test' && !S.pair.replayMapping.some(e => e.checkIds.includes(c.id)))
  return missing.length ? `No replay mapping for ${missing.map(c => c.id).join(', ')}.` : null
}

// Without a design stage the author's contract is the obligation from this turn on. An empty one
// after the first keeps the contract already in force. Returns why it can't be accepted, or null.
function pairAdoptContract(S, author) {
  const p = S.pair, given = author.testContract
  const contract = p.approvedContract && !given?.testRoots?.length && !given?.checks?.length ? p.approvedContract : given
  const error = pairContractError(S, contract)
  if (error) return error
  p.testContract = contract
  p.approvedContract = JSON.parse(JSON.stringify(contract))
  p.replayMapping = author.replayMapping || []
  return pairMappingError(S)
}

function pairReplayReadiness(S, blocked, incomplete) {
  const p = S.pair, replay = p.measurement?.replay, request = pairReplayRequest(S)
  const mappingIdentity = entries => JSON.stringify(entries?.map(e => [e.file, e.command, e.checkIds, e.fixtures]))
  if (!replay || replay.snapshotTree !== p.measurement?.snapshot?.tree || !/^[0-9a-f]{40,64}$/.test(S.run?.head || '') || replay.base !== S.run.head ||
      !/^[0-9a-f]{40,64}$/.test(replay.snapshot || '') || JSON.stringify(replay.testRoots) !== JSON.stringify(request.testRoots) ||
      mappingIdentity(replay.mapping) !== mappingIdentity(request.mapping)) {
    incomplete.push('No compatible replay evidence for the measured snapshot and current mapping.')
    return
  }
  const checks = p.approvedContract?.checks || []
  for (const check of checks.filter(c => c.kind === 'gate')) {
    if (check.command !== S.verify || p.measurement?.suite?.command !== check.command || !p.measurement.suite.ran) incomplete.push(`No designated gate execution for ${check.id}.`)
    else if (!p.measurement.suite.passed) blocked.push(`Designated gate check ${check.id} failed.`)
  }
  for (const entry of p.replayMapping) {
    if (!Array.isArray(entry.checkIds) || !entry.checkIds.length || entry.checkIds.some(id => !checks.some(c => c.id === id && c.kind === 'test'))) incomplete.push('Replay mapping contains unknown or non-executable check IDs.')
  }
  for (const check of checks.filter(c => c.kind === 'test')) {
    const mappings = p.replayMapping.filter(e => e.checkIds?.includes(check.id))
    if (!mappings.length) { incomplete.push(`No replay mapping for ${check.id}.`); continue }
    for (const entry of mappings) {
      const records = side => (replay.records || []).filter(r => r.side === side && r.file === entry.file && r.command === entry.command &&
        r.checkIds?.includes(check.id) && r.attempted === true && r.revision === (side === 'base' ? replay.base : replay.snapshot) &&
        ((r.ran === true && r.hasExitCode === true && Number.isInteger(r.exitCode)) || String(r.launchError || '').trim()) &&
        (side === 'base' || r.tree === replay.snapshotTree))
      if (check.purpose === 'changed' && !records('base').length) incomplete.push(`No base execution result for ${check.id} (${entry.file}).`)
      const final = records('final')
      if (!final.length) incomplete.push(`No final execution result for ${check.id} (${entry.file}).`)
      else if (final.some(r => !r.ran || !r.hasExitCode || r.exitCode !== 0 || r.signal || r.timedOut || r.launchError || r.mutated?.length || r.passed !== true)) blocked.push(`Final executable check ${check.id} failed (${entry.file}).`)
    }
  }
}

function pairIngestReview(S, review) {
  const p = S.pair, before = p.findings.length
  if (!review || review.version !== pairVersion(S) || review.complete !== true) return 'The reviewer did not complete a review of the current version.'
  const challenged = pairChallengesDue(S)
  if (p.stage === 'design' || challenged) {
    const error = pairChallengeError(S, review)
    if (error) return error
  }
  const criteriaError = pairCriteriaError(S, review)
  if (criteriaError) return criteriaError
  const rulingsError = pairRulingsError(S, review)
  if (rulingsError) return rulingsError
  const questionsError = pairQuestionsError(S, review)
  if (questionsError) return questionsError
  const resolutionsError = pairResolutionsError(S, review)
  if (resolutionsError) return resolutionsError
  const supportError = pairCriterionSupportError(S, review)
  if (supportError) return supportError
  const resolutions = pairReviewResolutions(S, review)
  for (const f of review.findings || []) {
    if (!String(f.statement || '').trim() || !String(f.evidence || '').trim() || !['blocker', 'major', 'minor'].includes(f.severity)) {
      return 'The reviewer returned a finding without a statement, severity, or evidence.'
    }
  }
  const dismissed = (review.resolutions || []).filter(r => p.findings.some(f => f.id === r?.id && f.status === 'dismissed')).length
  const skipped = (review.resolutions || []).length - resolutions.length - dismissed
  if (skipped) S.notes.push(`review ${p.label}: ignored ${skipped === 1 ? 'a resolution' : `${skipped} resolutions`} of a spec finding, which its reading's ruling settles.`)
  if (dismissed) S.notes.push(`review ${p.label}: ignored ${dismissed === 1 ? 'a resolution' : `${dismissed} resolutions`} of a finding the panel dismissed, which stays closed.`)
  for (const r of resolutions) {
    const f = p.findings.find(f => f.id === r.id)
    f.status = r.status
    f.resolution = r.evidence
    f.history.push({ review: p.reviews.length + 1, ...r })
  }
  const polish = !!p.polish?.active
  for (const raw of review.findings || []) {
    // A blocker or major finding names the failure it causes; one that names none is filed as minor.
    const f = raw.severity !== 'minor' && !String(raw.failure || '').trim() ? { ...raw, severity: 'minor' } : raw
    if (f !== raw) S.notes.push(`review ${p.label}: filed "${oneLine(f.statement, 120)}" as minor, not ${raw.severity}: it names no failure.`)
    // The polish check ends the run: it files only what the polish broke.
    if (polish && f.severity === 'minor') { S.notes.push(`review ${p.label}: left out a new minor finding, which the polish check does not file: ${oneLine(f.statement, 200)}`); continue }
    // Suppress literal repeats only. Reworded issues retain identity through resolutions,
    // never by fuzzy matching that could merge distinct defects.
    const same = p.findings.find(old => old.stage === p.stage && old.status === 'open' && old.statement.trim().replace(/\s+/g, ' ') === f.statement.trim().replace(/\s+/g, ' '))
    if (same) {
      same.history.push({ review: p.reviews.length + 1, status: 'open', evidence: f.evidence })
      // A repeat rating a lens finding higher (a lens's minor the reviewer finds major) raises it,
      // failure and all. Findings of the reviewer's own keep their first rating, as before lenses.
      if (same.lens && PAIR_SEVERITY_RANK[f.severity] > PAIR_SEVERITY_RANK[same.severity]) Object.assign(same, { severity: f.severity, failure: f.failure, evidence: `${same.evidence} ${f.evidence}` })
      continue
    }
    p.findings.push({ ...f, id: `P${p.findings.length + 1}`, stage: p.stage, status: 'open', resolution: '', history: [] })
  }
  // A rejected reading comes back to the author as an ordinary open finding, which only the
  // reviewer can close.
  for (const ruling of review.rulings || []) {
    const r = p.readings.find(r => r.id === ruling.id)
    r.status = ruling.ruling
    r.evidence = ruling.evidence
    r.history.push({ review: p.reviews.length + 1, status: ruling.ruling, evidence: ruling.evidence })
    if (ruling.ruling !== 'rejected') continue
    r.finding = `P${p.findings.length + 1}`
    p.findings.push({ severity: 'major', statement: `Reading ${r.id} was rejected: meet ${r.requirement} as written, not as "${oneLine(r.reading, 300).replace(/\.$/, '')}". ${oneLine(ruling.evidence, 600)}`,
      evidence: ruling.evidence, id: r.finding, stage: p.stage, status: 'open', resolution: '', history: [], reading: r.id })
  }
  if (challenged) p.challengedContract = promptHash(JSON.stringify(p.approvedContract))
  // The process note is for the retro (S.processNotes), not for the author's next turn.
  const { process: note, ...kept } = review
  p.lastReview = kept
  const by = S.auditors[0]?.standIn ? { standIn: S.auditors[0].name } : {}
  // The polish check is not one of the run's reviews: it spends none of the budget.
  if (polish) p.polish.review = { label: p.label, ...kept, ...by }
  else p.reviews.push({ stage: p.stage, label: p.label, ...kept, ...by })
  if (p.stage === 'design') {
    ;(p.designRounds ||= []).push({ review: p.reviews.length, label: p.label, fresh: p.findings.length - before,
      ...pairSeverityCounts(pairOpen(S).filter(f => f.stage === 'design')), words: String(p.design || '').split(/\s+/).filter(Boolean).length })
  }
  return null
}

// Whether the helper's measurement failed for reasons outside the snapshot: its disposable
// checkout could not be made, or the gate's environment failed after bounded recovery.
function pairInfrastructure(S) {
  const m = S.pair.stage === 'code' ? S.pair.measurement : null
  if (!m) return []
  const out = []
  if (String(m.scratchError || '').trim()) out.push(`The verification checkout failed: ${oneLine(m.scratchError, 400)}`)
  else if (m.suite?.failureKind === 'infrastructure') out.push(`The verification environment failed after bounded recovery${m.suite.log ? `; see ${m.suite.log}` : ''}.`)
  return out
}

function pairReadiness(S) {
  const p = S.pair, r = p.lastReview
  const blocked = [], incomplete = [], infrastructure = pairInfrastructure(S)
  if (p.stop) incomplete.push(p.stop)
  if (!r || r.version !== pairVersion(S) || !r.complete) incomplete.push('The current version has no completed review.')
  // A minor finding never blocks: at the design stage it stays open into the code stage, and at the
  // code stage the polish pass (pairPolishDue) deals with the ones still open, then reports them.
  for (const f of pairBlocking(S)) blocked.push(`${f.id} (${f.severity}): ${f.statement}`)
  for (const r of p.readings.filter(r => r.status === 'proposed')) incomplete.push(`Reading ${r.id} has no ruling.`)
  for (const r of p.readings.filter(r => r.status === 'needs-user')) incomplete.push(`Reading ${r.id} needs a user decision.`)
  if (!S.criteria.length) incomplete.push('No acceptance criteria were established.')
  for (const c of S.criteria) {
    const assessments = (r?.criteria || []).filter(x => x.criterion === c.id)
    if (assessments.length !== 1 || !String(assessments[0].note || '').trim()) incomplete.push(`No single evidenced assessment of ${c.id}.`)
    // With no measurement to read, a reviewer can't call a criterion that needs one met: partial
    // then reports missing evidence, not a defect.
    else if (assessments[0].status === 'partial' && infrastructure.length) incomplete.push(`Criterion ${c.id} is partial: ${oneLine(assessments[0].note, 300)}`)
    else if (assessments[0].status !== 'met') blocked.push(`Criterion ${c.id} is ${assessments[0].status}.`)
  }
  if (p.stage === 'code') {
    if (!p.approvedDesign && pairDesigned(S)) incomplete.push('The design has not passed review.')
    if (!p.approvedContract) incomplete.push('The test contract has not passed review.')
    const m = p.measurement
    if (!m || m.status !== 'done' || !/^[0-9a-f]{40,64}$/.test(m.snapshot?.tree || '')) incomplete.push('No measured snapshot of the current implementation.')
    if (S.verify && !m?.suite?.ran) incomplete.push('Required verification did not run.')
    else if (S.verify && !m.suite.passed) blocked.push('Required verification failed on the reviewed snapshot.')
    pairReplayReadiness(S, blocked, incomplete)
  }
  if (r?.requiresDesignRevision) blocked.push('The reviewer requires a revised design.')
  // unverified: nothing the review found is open, but the run could not measure the snapshot.
  // liveChecks: what the user runs against the real thing before delivery; it never sets the state.
  return { state: blocked.length ? 'blocked' : infrastructure.length ? 'unverified' : incomplete.length ? 'incomplete' : 'ready', blocked, incomplete, infrastructure,
    liveChecks: (p.liveChecks || []).map(c => ({ ...c })) }
}

function pairStalled(S) {
  const p = S.pair
  if (pairReadiness(S).state === 'ready') return false
  // Criterion statuses are left out: a reviewer can move one between partial and met on the same
  // bytes, and that noise must not hide an author who changed nothing.
  const signature = JSON.stringify([pairVersion(S), pairOpen(S).map(f => [f.id, f.statement]),
    p.lastReview?.requiresDesignRevision,
    p.measurement?.suite?.ran, p.measurement?.suite?.passed, pairReplayRequest(S),
    p.measurement?.replay?.exclusions, p.measurement?.replay?.records?.map(r => [r.side, r.file, r.command, r.checkIds, r.attempted, r.ran, r.hasExitCode, r.exitCode, r.signal, r.timedOut, r.launchError, r.passed, r.mutated])])
  p.signatures.push(signature)
  return p.signatures.length >= 2 && p.signatures.at(-2) === signature
}

function pairReviewClean(S) {
  const r = S.pair.lastReview
  return r?.complete && r.version === pairVersion(S) && !r.requiresDesignRevision && !pairBlocking(S).length &&
    S.criteria.every(c => r.criteria.filter(a => a.criterion === c.id).length === 1 && r.criteria.some(a => a.criterion === c.id && a.status === 'met' && a.note?.trim()))
}

// The polish pass: a code review left only minor findings open, and the work is otherwise ready.
// The author gets one turn to fix or decline them and a short check confirms it, once per run.
function pairPolishDue(S) {
  const p = S.pair
  return p.stage === 'code' && !p.polish && pairOpen(S).some(f => f.severity === 'minor') && pairReadiness(S).state === 'ready'
}

// What the polish pass may change, kept so a polish that breaks anything is set aside and the run
// delivers the snapshot reviewed before it.
const PAIR_POLISH_KEPT = ['label', 'author', 'measurement', 'lastReview', 'findings']

function pairPolishStart(S) {
  const p = S.pair, m = p.measurement.snapshot
  p.polish = { active: true, from: { label: p.label, ref: m.ref, tree: m.tree, diff: m.diff },
    minors: pairOpen(S).filter(f => f.severity === 'minor').map(f => f.id), review: null, discarded: '',
    saved: JSON.parse(JSON.stringify(Object.fromEntries(PAIR_POLISH_KEPT.map(k => [k, p[k] ?? null])))) }
}

// Ends the polish pass: kept when `reason` is empty, otherwise set aside, restoring the reviewed
// snapshot's state. The author's replies stay on record either way.
function pairPolishEnd(S, reason) {
  const p = S.pair
  if (reason) {
    for (const k of PAIR_POLISH_KEPT) p[k] = p.polish.saved[k]
    p.polish.discarded = reason
  }
  p.polish.active = false
  delete p.polish.saved
}

// After the polish turn and its measurement.
function pairPolishAuthorLine(S) {
  const mine = S.pair.replies.filter(r => r.turn === S.pair.label)
  const out = [`${S.pairOptions.author.name} made the polish pass.`]
  const changed = mine.filter(r => r.action === 'changed').map(r => r.id)
  if (changed.length) out.push(`Changed ${changed.join(', ')}.`)
  for (const r of mine.filter(r => r.action === 'disputed')) out.push(`Declined ${r.id}: ${sentence(pairBrief(r.response, 200) || 'no reason given')}`)
  const gate = pairGateLine(S)
  if (gate) out.push(gate)
  return out.join(' ')
}

// After the polish check is recorded; `before` is how many findings there were before it.
function pairPolishReviewLine(S, review, before) {
  const p = S.pair, ready = pairReadiness(S)
  const out = [`Polish check by ${pairReviewerName(S)}: ${ready.state === 'ready' ? 'confirmed' : 'the polish broke something'}.`]
  for (const [status, word] of [['fixed', 'Fixed'], ['refuted', 'Refuted']]) {
    const ids = pairReviewResolutions(S, review).filter(r => r.status === status).map(r => r.id)
    if (ids.length) out.push(`${word} ${ids.join(', ')}.`)
  }
  const open = p.polish.minors.filter(id => p.findings.find(f => f.id === id)?.status === 'open')
  if (open.length) out.push(`Still open: ${open.join(', ')}.`)
  const fresh = p.findings.slice(before)
  if (fresh.length) out.push(`New: ${fresh.map(f => `${f.id} (${f.severity}) ${pairBrief(f.statement, 140)}`).join('; ')}.`)
  const short = (review.criteria || []).filter(c => c.status !== 'met').map(c => `${c.criterion} ${c.status}`)
  if (short.length) out.push(`Criteria: ${short.join(', ')}.`)
  return out.join(' ')
}

// The minor findings the run ends with, and what became of each in the polish pass: none of them
// blocks readiness, so the user decides on any the author declined or left open.
function pairMinorSection(S) {
  const p = S.pair, polish = p.polish
  const minors = p.findings.filter(f => f.severity === 'minor' && (f.status === 'open' || polish?.minors.includes(f.id)))
  if (!minors.length) return ''
  const declined = id => p.replies.find(r => r.id === id && r.turn === 'pair-polish' && r.action === 'disputed')
  const fate = f => {
    if (!polish || !polish.minors.includes(f.id)) return f.status === 'open' ? 'open' : f.status
    if (polish.discarded) return 'open; the polish pass was set aside'
    if (f.status === 'fixed') return 'fixed in the polish pass'
    if (f.status === 'refuted') return 'refuted in the polish check'
    const d = declined(f.id)
    return d ? `declined by ${S.pairOptions.author.name}: ${sentence(pairBrief(d.response, 240) || 'no reason given')}` : 'still open after the polish pass'
  }
  const head = polish?.discarded
    ? `The polish pass was set aside (${pairBrief(polish.discarded, 240)}), so the result is the snapshot reviewed in ${polish.from.label}. final.worktree still holds the polish; dark-factory apply stages final.snapshotRef, not the worktree.\n\n`
    : ''
  return `Minor findings (they never block readiness; the user decides on any left open):\n\n${head}${minors.map(f => `- ${f.id}: ${fate(f).replace(/\.$/, '')}. ${sentence(pairBrief(f.statement, 240))}`).join('\n')}`
}

// The lens seats (parsePairLenses): the auditors after the loop's reviewer, or none.
function pairLensSeats(S) {
  return S.pairOptions?.lenses ? S.auditors.slice(1) : []
}

// Whether this stage's lens pass is due: the run has lenses and none has reviewed this stage yet.
// Each lens reviews each stage once, as a cost cap: a return to design or a later code round
// does not run it again.
function pairLensesDue(S) {
  return pairLensSeats(S).length > 0 && !(S.pair.lensPasses || []).some(x => x.stage === S.pair.stage)
}

// One stage's lens pass, after every lens has returned: results is [{seat, res}] in the configured
// order, res null for a failed turn. Findings get their IDs here, in that order, so a resumed run
// names the same ones. A failed or invalid review is noted and the run goes on without it; a lens
// never stops a run. Findings follow the main review's rules: a blocker or major naming no failure
// is filed as minor, and a literal repeat of an open finding is not filed again. Returns the passes.
function pairIngestLenses(S, results, label) {
  const p = S.pair, text = v => String(v ?? '').trim(), same = v => text(v).replace(/\s+/g, ' ')
  p.lensPasses ||= []
  const version = pairVersion(S), ref = p.stage === 'code' ? p.measurement?.snapshot?.ref || '' : '', before = p.findings.length
  const passes = results.map(({ seat, res }) => {
    const pass = { lens: seat.lens, model: seat.name, ...(seat.standIn ? { standInFor: seat.standInFor } : {}), stage: p.stage, label, version, ref, ok: false, summary: text(res?.summary), findings: [], suggestions: [] }
    p.lensPasses.push(pass)
    if (!res || res.complete !== true || res.version !== version) {
      S.notes.push(`The ${seat.lens} lens (${label}, ${seat.name}) ${!res ? 'returned nothing' : res.complete !== true ? 'did not complete its review' : `reviewed version ${oneLine(String(res.version), 80)}, not the current one`}; the run went on without it.`)
      return pass
    }
    pass.ok = true
    pass.suggestions = (Array.isArray(res.suggestions) ? res.suggestions : []).map(text).filter(Boolean)
    for (const raw of Array.isArray(res.findings) ? res.findings : []) {
      if (!text(raw?.statement) || !text(raw?.evidence) || !['blocker', 'major', 'minor'].includes(raw?.severity)) {
        S.notes.push(`The ${seat.lens} lens (${label}) left out a finding without a statement, severity or evidence${text(raw?.statement) ? `: ${oneLine(raw.statement, 160)}` : ''}.`)
        continue
      }
      const severity = raw.severity !== 'minor' && !text(raw.failure) ? 'minor' : raw.severity
      if (severity !== raw.severity) S.notes.push(`The ${seat.lens} lens (${label}) filed "${oneLine(raw.statement, 120)}" as minor, not ${raw.severity}: it names no failure.`)
      // A literal repeat of an open finding of this stage is not filed again; one that rates it higher raises it,
      // with its failure and evidence, so a blocking defect never hides behind a minor copy.
      const old = p.findings.find(old => old.stage === p.stage && old.status === 'open' && same(old.statement) === same(raw.statement))
      if (old) {
        if (PAIR_SEVERITY_RANK[severity] > PAIR_SEVERITY_RANK[old.severity]) {
          Object.assign(old, { severity, failure: text(raw.failure), evidence: `${old.evidence} The ${seat.lens} lens (${label}): ${text(raw.evidence)}` })
          old.history.push({ review: p.reviews.length, status: 'open', lens: seat.lens, severity, evidence: text(raw.evidence) })
          pass.findings.push(old.id)
        }
        continue
      }
      const id = `P${p.findings.length + 1}`
      p.findings.push({ severity, statement: text(raw.statement), evidence: text(raw.evidence), failure: text(raw.failure), id, stage: p.stage, status: 'open', resolution: '', history: [], lens: seat.lens })
      pass.findings.push(id)
    }
    return pass
  })
  // The lens pass belongs to the design round whose review it followed: the design question
  // counts its findings there.
  const round = p.stage === 'design' ? p.designRounds?.at(-1) : null
  if (round && passes.some(x => x.findings.length)) Object.assign(round, { lens: (round.lens || 0) + p.findings.length - before, ...pairSeverityCounts(pairOpen(S).filter(f => f.stage === 'design')) })
  return passes
}

const PAIR_SEVERITY_RANK = { minor: 0, major: 1, blocker: 2 }

// The story line after one lens's review.
function pairLensLine(S, pass) {
  const by = `${pass.lens[0].toUpperCase()}${pass.lens.slice(1)} lens by ${pass.model}${pass.standInFor ? ` (standing in for ${pass.standInFor})` : ''} (${pass.stage})`
  if (!pass.ok) return `${by} returned no usable review; the run went on without it.`
  const fs = pass.findings.map(id => S.pair.findings.find(f => f.id === id))
  return fs.length ? `${by}: ${fs.map(f => `${f.id} (${f.severity}) ${pairBrief(f.statement, 140)}`).join('; ')}.` : `${by}: no findings.`
}

// The Claude stand-in for a reviewer-side seat m (the reviewer, the spec reviewer or a lens) whose
// vendor's quota ran out: null when none applies (m is Claude, or its vendor still has quota),
// {why} when none is admissible, else {seat}. The pick is claudeStandIn's (Opus, Sonnet, Fable),
// with the author's model and every Claude model the run configured for a reviewer-side role
// counted as taken, so the stand-in is never the author's model; it is deterministic, so every
// seat of the exhausted vendor gets the same model. On the standalone runtime (standalone true)
// the runner admits only the vendors the configuration names, so a run with no Claude participant
// gets no stand-in rather than a turn the admission would refuse.
function pairStandIn(S, m, standalone) {
  if (!m || m.vendor === 'claude' || !S.exhausted?.[m.vendor]) return null
  const claude = x => x && x.vendor === 'claude' && !x.standIn
  if (S.exhausted.claude) return { why: 'Claude\'s quota ran out too' }
  if (standalone && ![...S.lineup, ...S.auditors, ...(S.panel || []), ...S.specReviewers].some(claude))
    return { why: 'the run has no Claude participant, and the standalone runtime admits only the vendors its configuration names' }
  const seat = claudeStandIn(S, [S.seats?.[0] || S.lineup[0], ...[...S.auditors, ...S.specReviewers].filter(claude), m], m)
  return seat ? { seat: { ...seat, standInFor: m.name } } : { why: 'the author and the run\'s other reviewers already use Opus, Sonnet and Fable' }
}

// The sentence the notes, the run story and the report give a stand-in (S.pair.standIns).
function pairStandInLine(S, x) {
  return `${x.by} stood in for ${x.replaced} as ${x.role} from ${x.from} on: ${x.vendor}'s quota ran out (${x.reason}).`
}

// Why the reviewer's turn could not be taken over, for the stop: '' unless its vendor is out of
// quota and no stand-in is admissible.
function pairStandInStop(S, standalone) {
  const m = S.auditors[0], r = pairStandIn(S, m, standalone)
  return r?.why ? ` ${VENDOR_NAME[m.vendor]}'s quota ran out (${S.exhausted[m.vendor]}), and no Claude model could stand in for ${m.name}: ${r.why}.` : ''
}

// The reviewer as a story line names it: a stand-in with the reviewer it replaced.
function pairReviewerName(S) {
  const a = S.auditors[0]
  return a?.standIn ? `${a.name} (standing in for ${a.standInFor})` : S.pairOptions.reviewer.name
}

// The design reviews the run may spend before it stops for the user: maxDesignReviews, and as many
// again for every answer that continued the design. Counted over the whole run, a return to
// design from the code stage included; the total budget bounds it as always.
function pairDesignAllowance(S) {
  const continued = (S.pair.decisions || []).filter(d => d.kind === 'design' && !d.implement).length
  return S.pairOptions.maxDesignReviews * (1 + continued) + (S.pair.lensGrants || []).filter(g => g.stage === 'design').length
}

// The total review budget: maxReviews, one more for every lens grant (pairLensGrant), and the
// reviews the panel granted (pairArbiterGrant).
function pairReviewBudget(S) {
  return S.pairOptions.maxReviews + (S.pair.lensGrants || []).length + (S.pair.arbitrations || []).reduce((n, a) => n + (a.grant || 0), 0)
}

// After a lens pass took back the main reviewer's approval with a blocker or major: when that
// approval came on the last review the stage could spend (the design allowance, or the total
// budget at code), the stage gets one more review, so the main reviewer can check the fix rather
// than the run stopping on findings no review was left to resolve. At most one per stage, as a
// lens pass is. Returns the grant, or null.
function pairLensGrant(S, label) {
  const p = S.pair
  const capped = p.stage === 'design' ? p.reviews.filter(r => r.stage === 'design').length >= pairDesignAllowance(S) : p.reviews.length >= pairReviewBudget(S)
  if (!capped || (p.lensGrants || []).some(g => g.stage === p.stage)) return null
  const grant = { stage: p.stage, label, review: p.reviews.length }
  ;(p.lensGrants ||= []).push(grant)
  return grant
}

// After a design review that did not approve the design: whether the design has spent its
// allowance, with budget left for the user's choice to buy anything.
function pairDesignCapped(S) {
  const p = S.pair
  return pairDesigned(S) && p.stage === 'design' && p.reviews.length < pairReviewBudget(S) &&
    p.reviews.filter(r => r.stage === 'design').length >= pairDesignAllowance(S)
}

// Open findings by severity, as counts ({blocker, major, minor}), in words: "1 major, 2 minor".
const pairSeverityCounts = fs => Object.fromEntries(['blocker', 'major', 'minor'].map(s => [s, fs.filter(f => f.severity === s).length]))
const pairSeverities = counts => ['blocker', 'major', 'minor'].filter(s => counts[s]).map(s => `${counts[s]} ${s}`).join(', ')

// The stop's reason, and its one question: how the design rounds went, what is open, the choices.
function pairDesignStopReason(S) {
  const p = S.pair, open = pairOpen(S).filter(f => f.stage === 'design')
  const used = p.reviews.filter(r => r.stage === 'design').length
  return `The design used its review allowance (${used} of ${pairDesignAllowance(S)} design reviews) without approval` +
    `${open.length ? `, with ${plural(open.length, 'design finding')} open (${pairSeverities(pairSeverityCounts(open))})` : ''}.`
}

function pairDesignQuestion(S) {
  const p = S.pair, o = S.pairOptions, open = pairOpen(S).filter(f => f.stage === 'design')
  const rounds = (p.designRounds || []).map(r => `review ${r.review}: ${plural(r.fresh, 'new finding')}${r.lens ? `, and ${r.lens} from the lenses after it` : ''}; open ${pairSeverities(r) || 'none'}; design ${r.words} words`).join('. ')
  const budget = pairReviewBudget(S), left = budget - p.reviews.length
  return `${pairDesignStopReason(S)} Design rounds: ${rounds}. ` +
    `Open design findings: ${open.map(f => `${f.id} (${f.severity}) ${pairBrief(f.statement, 160)}`).join('; ') || 'none'}${open.length ? '.' : ''} ` +
    `${plural(left, 'review')} of ${budget} remain. Choose one. (a) Continue the design: answer with a scope decision the author and reviewer then follow, ` +
    `for example narrow the scope, or accept named findings as documented residuals; the design gets up to ${plural(o.maxDesignReviews, 'more review')}. ` +
    '(b) Start the implementation now: answer with implement: true; the open design findings carry into code review as open items, and each blocker or major one still blocks readiness until the reviewer closes it. ' +
    '(c) Stop: don\'t continue this run.'
}

// The choice the user made at a design stop (question `id`): implement, or continue the design.
function pairDesignChoice(S, id) {
  return (S.pair.decisions || []).some(d => d.id === id && d.kind === 'design' && d.implement) ? 'implement' : 'continue'
}

// The panel (parsePairArbiter) settles what would otherwise end the run or stop it for the user,
// whenever it can decide with high confidence; what it decides is recorded and reported, and the
// run goes on. Stuck findings: when review stalls, the design uses its allowance, or the budget runs
// out, both judges rule blind on each blocking finding, once per stage. Questions: at a stop for the
// user, one judge proposes answers and the other checks them, at most PAIR_ARBITER_ANSWERS stops a
// run. A stop it can't settle, and every infrastructure failure, still ends or stops the run.
const PAIR_ARBITER_REVIEWS = 2
const PAIR_ARBITER_ANSWERS = 3

// Whether the panel may settle this: 'findings' (once per stage, with a blocking finding to rule
// on) or 'questions' (a stop after setup made the run, up to PAIR_ARBITER_ANSWERS).
function pairArbiterDue(S, kind) {
  const p = S.pair, done = p.arbitrations || []
  if (!S.pairOptions.arbiter || S.panel.length < 2 || !S.run) return false
  if (kind === 'questions') return done.filter(a => a.kind === 'questions').length < PAIR_ARBITER_ANSWERS
  return !done.some(a => a.kind !== 'questions' && a.stage === p.stage) && pairBlocking(S).length > 0
}

// The judges' rulings on the stuck findings `ids`, merged conservatively: a finding is dismissed
// only when every judge dismisses it, made minor when every judge dismisses or downgrades it, and
// otherwise upheld. A ruling without a reason, or none, upholds it.
function pairArbiterRulings(S, ids, results) {
  return ids.map(id => {
    const votes = results.map(r => (Array.isArray(r?.rulings) ? r.rulings : []).find(x => x?.id === id))
    const kinds = votes.map(v => ['uphold', 'dismiss', 'downgrade'].includes(v?.ruling) && String(v.reason || '').trim() ? v.ruling : 'uphold')
    const ruling = kinds.every(k => k === 'dismiss') ? 'dismiss' : kinds.every(k => k !== 'uphold') ? 'downgrade' : 'uphold'
    return { id, ruling, reasons: votes.map((v, i) => ({ judge: S.panel[i].name, ruling: kinds[i], reason: oneLine(v?.reason || 'no ruling given', 600) })) }
  })
}

// The rulings take effect: a dismissed finding is closed, and no review reopens it; a downgraded
// one is minor, so it no longer holds the work; an upheld one stays for the author and reviewer.
function pairApplyRulings(S, rulings, label) {
  const p = S.pair
  for (const r of rulings) {
    const f = p.findings.find(f => f.id === r.id)
    f.arbiter = { ruling: r.ruling, label, from: f.severity, reasons: r.reasons }
    const why = r.reasons.map(x => `${x.judge}: ${x.reason}`).join(' ')
    if (r.ruling === 'dismiss') {
      f.status = 'dismissed'
      f.resolution = `Dismissed by the panel. ${why}`
      f.history.push({ review: p.reviews.length, status: 'dismissed', evidence: why })
    } else if (r.ruling === 'downgrade') {
      f.severity = 'minor'
      f.history.push({ review: p.reviews.length, status: 'open', evidence: `Made minor by the panel. ${why}` })
    }
  }
}

// After the panel ruled, the run gets PAIR_ARBITER_REVIEWS more reviews than it has spent, so the
// author can fix what was upheld and the reviewer check it. Returns the reviews granted.
function pairArbiterGrant(S) {
  return Math.max(0, S.pair.reviews.length + PAIR_ARBITER_REVIEWS - pairReviewBudget(S))
}

// The answers the panel settles at a stop: each question whose proposed answer the proposing judge
// gave with high confidence, that the run can apply, and that the checking judge agreed with.
// Returns {answered, left}: the answers in the user's form, and the questions still for the user,
// each with why the panel left it.
function pairArbiterAnswers(S, questions, proposal, check) {
  const answered = [], left = []
  for (const q of questions) {
    const a = (Array.isArray(proposal?.answers) ? proposal.answers : []).find(x => x?.id === q.id)
    const c = (Array.isArray(check?.checks) ? check.checks : []).find(x => x?.id === q.id)
    const given = a ? { id: q.id, answer: String(a.answer || '').trim(),
      ...(q.kind === 'criterion' && String(a.criterion || '').trim() ? { criterion: String(a.criterion).trim() } : {}),
      ...(q.kind === 'criterion' && a.drop === true ? { drop: true } : {}) } : null
    const problem = given && pairAnswerProblem(given, q)
    const why = !a ? 'the proposing judge gave no answer' : a.confidence !== 'high' ? `the proposing judge was not confident: ${oneLine(a.reason, 300) || 'no reason given'}`
      : problem ? `its answer could not be applied (${problem})` : c?.agree !== true ? `the checking judge did not agree: ${oneLine(c?.reason, 300) || 'no check returned'}` : ''
    if (why) left.push({ ...q, why, proposed: given?.answer || '' })
    else answered.push({ ...given, reason: oneLine(a.reason, 600), check: oneLine(c.reason, 600) })
  }
  return { answered, left }
}

// The story lines of a pair run (tellStory): setup, each author pass, each review, each stop.
// Words for a story line: no trailing period, so a line can end with its own.
const pairBrief = (s, n) => oneLine(s, n).replace(/[.\s]+$/, '')

function pairSetupLine(S) {
  const ids = S.criteria.map(c => c.id)
  const gate = !S.verify ? 'no automated gate' : `gate \`${oneLine(S.verify, 160)}\` ${S.baselineOk === false ? `already failing at base (${pairBrief(S.baselineNote, 200)})` : 'passing at base'}`
  return `Setup: ${ids.length} acceptance ${ids.length === 1 ? 'criterion' : 'criteria'} (${ids.join(', ')}); ${gate}.`
}

// The author's reply to each open finding, changed or disputed, from its last turn of a pass. Only
// the reviewer closes a finding; a reply records what the author did about it.
function pairIngestReplies(S, author) {
  const p = S.pair, seen = new Set()
  for (const a of Array.isArray(author?.addressed) ? author.addressed : []) {
    const id = (String(a?.id || '').match(/\bP\d+\b/) || [])[0]
    const f = p.findings.find(f => f.id === id)
    if (!f || f.status !== 'open' || seen.has(id)) continue
    seen.add(id)
    p.replies.push({ id, turn: p.label, stage: p.stage, action: a.action === 'disputed' ? 'disputed' : 'changed', response: String(a.response || '').trim() })
  }
}

function pairGateLine(S) {
  const m = S.pair.measurement
  if (!S.verify || S.pair.stage !== 'code') return ''
  if (pairInfrastructure(S).length) return 'The gate could not run: the verification environment failed.'
  if (!m?.suite?.ran) return 'The gate did not run.'
  return m.suite.passed ? 'The gate passed on its snapshot.' : 'The gate failed on its snapshot.'
}

// After the author's pass and, for code, its measurement.
function pairAuthorLine(S) {
  const p = S.pair
  const did = p.stage === 'design' ? (p.reviews.some(r => r.stage === 'design') ? 'revised the design' : 'drafted the design')
    : p.reviews.some(r => r.stage === 'code') ? 'revised the implementation' : pairDesigned(S) ? 'implemented the approved design' : 'implemented the task'
  const mine = p.replies.filter(r => r.turn === p.label)
  const out = [`${S.pairOptions.author.name} ${did}.`]
  const changed = mine.filter(r => r.action === 'changed').map(r => r.id)
  if (changed.length) out.push(`Changed ${changed.join(', ')}.`)
  for (const r of mine.filter(r => r.action === 'disputed')) out.push(`Disputed ${r.id}: ${sentence(pairBrief(r.response, 200) || 'no reason given')}`)
  const silent = pairOpen(S).filter(f => !mine.some(r => r.id === f.id)).map(f => f.id)
  if (silent.length) out.push(`No reply to ${silent.join(', ')}.`)
  for (const r of p.readings.filter(r => r.turn === p.label)) out.push(`Proposed reading ${r.id} of ${pairBrief(r.requirement, 60)}: ${sentence(pairBrief(r.reading, 160))}`)
  const gate = pairGateLine(S)
  if (gate) out.push(gate)
  return out.join(' ')
}

// After a review is recorded; `before` is how many findings there were before it.
function pairReviewLine(S, review, before) {
  const p = S.pair, ready = pairReadiness(S)
  const verdict = ready.state === 'ready' ? 'approved' : ready.state === 'blocked' ? 'changes requested'
    : ready.state === 'unverified' ? 'nothing open, but the snapshot could not be measured'
    : `incomplete (${pairBrief(ready.incomplete[0] || 'no reason recorded', 160)})`
  const out = [`${p.stage === 'design' ? 'Design' : 'Code'} review ${p.reviews.length}/${pairReviewBudget(S)} by ${pairReviewerName(S)}: ${verdict}.`]
  for (const [status, word] of [['fixed', 'Fixed'], ['refuted', 'Refuted']]) {
    const ids = pairReviewResolutions(S, review).filter(r => r.status === status).map(r => r.id)
    if (ids.length) out.push(`${word} ${ids.join(', ')}.`)
  }
  const open = p.findings.slice(0, before).filter(f => f.status === 'open').map(f => f.id)
  if (open.length) out.push(`Still open: ${open.join(', ')}.`)
  const fresh = p.findings.slice(before).filter(f => !f.reading)
  if (fresh.length) out.push(`New: ${fresh.map(f => `${f.id} (${f.severity}) ${pairBrief(f.statement, 140)}`).join('; ')}.`)
  for (const r of review.rulings || []) {
    const reading = p.readings.find(x => x.id === r.id)
    out.push(r.ruling === 'accepted' ? `Accepted reading ${r.id}.` : r.ruling === 'rejected' ? `Rejected reading ${r.id}, filed as ${reading?.finding || 'a finding'}.` : `Reading ${r.id} goes to the user.`)
  }
  const short = (review.criteria || []).filter(c => c.status !== 'met').map(c => `${c.criterion} ${c.status}`)
  out.push(short.length ? `Criteria: ${short.join(', ')}.` : 'Criteria all met.')
  const carried = p.stage === 'design' && ready.state === 'ready' ? pairOpen(S).filter(f => f.stage === 'design').map(f => f.id) : []
  if (carried.length) out.push(`Minor ${carried.length === 1 ? 'finding' : 'findings'} ${carried.join(', ')} ${carried.length === 1 ? 'stays' : 'stay'} open for code review.`)
  if (p.stage === 'code' && review.requiresDesignRevision && pairDesigned(S)) out.push('Requires a revised design.')
  return out.join(' ')
}

// Who asked a stop's questions, as the run story names them.
function pairAsker(S, kind) {
  return kind === 'reviewer' ? pairReviewerName(S) : kind === 'author' ? S.pairOptions.author.name : kind === 'spec' ? 'The spec review' : 'Setup'
}

function pairQuestionsLine(S, kind, questions) {
  if (kind === 'design') return `${pairDesignStopReason(S)} The run asked the user ${questions.map(q => q.id).join(', ')}: continue the design with a scope decision, start the implementation with the open design findings, or stop.`
  const who = pairAsker(S, kind)
  return `${who} asked the user ${questions.length === 1 ? 'a question' : `${questions.length} questions`}: ${questions.map(q => `${q.id}${q.about !== 'none' ? ` (about ${q.about})` : ''} ${pairBrief(q.question.split(' Requirements as written:')[0], 200)}`).join('; ')}`.replace(/[^.!?…]$/, '$&.')
}

function pairEndLine(S, status, ready) {
  const p = S.pair, reviews = `${plural(p.reviews.length, 'review')} of ${pairReviewBudget(S)}`
  if (status === 'done' && ready.state === 'ready') return `Ready after ${reviews}.`
  if (status === 'needs-user') return `Stopped after ${reviews} for the user's answers.`
  return `Stopped after ${reviews} (${status}, readiness ${ready.state}): ${sentence(pairBrief(p.stop, 300) || 'no reason recorded')}`
}

// What a reader of the report would want pointed out: the author's disputes and how they ended,
// findings that took more than one revision, blockers, readings ruled on, and designs sent back.
function pairHighlights(S) {
  // With a stand-in the reviews had more than one author, so the points name the role.
  const p = S.pair, A = S.pairOptions.author.name, R = p.standIns?.some(x => x.role === 'the reviewer') ? 'the reviewer' : S.pairOptions.reviewer.name, out = [], told = new Set()
  const fate = f => f.status === 'refuted' ? `${R} accepted that and refuted it` : f.status === 'fixed' ? 'it was later fixed' : f.status === 'dismissed' ? 'the panel dismissed it' : 'it is still open'
  const disputes = [...new Map(p.replies.filter(r => r.action === 'disputed').map(r => [r.id, r])).values()]
  for (const r of disputes) {
    const f = p.findings.find(f => f.id === r.id)
    told.add(f.id)
    out.push(`${A} disputed ${f.id} (${f.severity}, ${f.stage}), "${pairBrief(f.statement, 160)}": ${sentence(pairBrief(r.response, 240) || 'no reason given')} ${fate(f)[0].toUpperCase()}${fate(f).slice(1)}.`)
  }
  // What each lens found and what became of it: the main reviewer resolves lens findings.
  for (const f of p.findings.filter(f => f.lens && !told.has(f.id))) {
    told.add(f.id)
    const how = f.status === 'fixed' ? `${R} checked the fix and closed it` : f.status === 'refuted' ? `${R} refuted it` : f.status === 'dismissed' ? 'the panel dismissed it' : 'it is still open'
    out.push(`The ${f.lens} lens found ${f.id} (${f.severity}, ${f.stage}): ${sentence(pairBrief(f.statement, 200))} ${how[0].toUpperCase()}${how.slice(1)}${f.resolution ? `: ${sentence(pairBrief(f.resolution, 200))}` : '.'}`)
  }
  for (const f of p.findings.filter(f => !told.has(f.id) && !f.reading)) {
    const kept = new Set(f.history.filter(h => h.status === 'open').map(h => h.review)).size
    if (!kept && f.severity !== 'blocker') continue
    told.add(f.id)
    const how = !kept ? `${f.status === 'open' ? 'is still open' : `was ${f.status}`}` : f.status === 'open' ? `is still open after ${plural(kept + 1, 'revision')}` : `took ${plural(kept + 1, 'revision')} before it was ${f.status}`
    out.push(`${f.id} (${f.severity}, ${f.stage}) ${how}: ${sentence(pairBrief(f.statement, 200))}`)
  }
  for (const r of p.readings.filter(r => r.status === 'accepted' || r.status === 'rejected')) {
    const f = r.finding && p.findings.find(f => f.id === r.finding)
    out.push(r.status === 'accepted' ? `${R[0].toUpperCase()}${R.slice(1)} accepted ${A}'s reading ${r.id} of ${pairBrief(r.requirement, 80)}: ${sentence(pairBrief(r.reading, 200))}`
      : `${R[0].toUpperCase()}${R.slice(1)} rejected ${A}'s reading ${r.id} of ${pairBrief(r.requirement, 80)} ("${pairBrief(r.reading, 160)}"); it was filed as ${r.finding}, now ${f ? f.status : 'open'}.`)
  }
  p.reviews.forEach((r, i) => {
    if (r.stage === 'code' && r.requiresDesignRevision && pairDesigned(S)) out.push(`Code review ${i + 1} sent the work back to design: ${sentence(pairBrief(r.summary, 240) || 'no summary given')}`)
  })
  for (const q of p.asked.filter(q => q.kind === 'design')) {
    const d = p.decisions.find(d => d.id === q.id)
    out.push(`The design reached its review allowance in ${q.label}; ${!d ? `the run stopped for the user (${q.id})`
      : d.implement ? `the user chose to start the implementation with the open design findings carried into code review (${q.id})`
      : `the user continued the design (${q.id}): ${pairBrief(d.answer, 200) || 'no answer given'}`}.`)
  }
  return out
}

// One line for a panel ruling on stuck findings, for the story and the points of interest.
function pairArbiterLine(S, a) {
  const why = { stall: 'review stalled', design: 'the design used its review allowance', budget: 'the review budget ran out' }[a.kind]
  if (!a.ok) return `When ${why} (${a.label}), the panel was called but returned no usable ruling, so the run stopped as before.`
  const by = r => a.rulings.filter(x => x.ruling === r).map(x => x.id)
  const parts = [['dismissed', by('dismiss')], ['made minor', by('downgrade')], ['upheld', by('uphold')]].filter(([, ids]) => ids.length)
  return `When ${why} (${a.label}), the panel (${S.panel.map(m => m.name).join(', ')}) ruled on ${a.rulings.map(r => r.id).join(', ')}: ${parts.map(([w, ids]) => `${w} ${ids.join(', ')}`).join('; ')}` +
    `${a.kind === 'design' ? '; the implementation started with what was upheld carried into code review' : ''}${a.grant ? `; ${plural(a.grant, 'more review')} granted` : ''}.`
}

// What the panel decided in the run's place, for the report: its rulings on stuck findings, with
// each judge's reason, and the questions it answered or left for the user.
function pairArbiterSection(S) {
  const p = S.pair, rows = []
  for (const a of p.arbitrations || []) {
    if (a.kind === 'questions') {
      for (const d of p.decisions.filter(d => d.by === 'panel' && a.answered.includes(d.id))) rows.push(`- ${d.id} (about ${d.about}; asked in ${d.label}): ${d.question} Panel's answer: ${d.answer}` +
        `${typeof d.criterion === 'string' ? ` ${d.about} now reads: ${d.criterion}` : d.drop ? ` ${d.about} was dropped.` : ''} Why: ${d.reason || 'no reason given'} Check: ${d.check || 'agreed'}`)
      for (const id of a.overruled || []) rows.push(`- ${id}: the panel answered, and the user's own answer overrules it (under User decisions).`)
      for (const q of a.left) rows.push(`- ${q.id}: left for the user, since ${q.why}${q.proposed ? ` (proposed: ${pairBrief(q.proposed, 200)})` : ''}.`)
      continue
    }
    rows.push(`- ${pairArbiterLine(S, a)}`)
    for (const r of a.rulings || []) rows.push(`  - ${r.id} ${r.ruling === 'dismiss' ? 'dismissed' : r.ruling === 'downgrade' ? 'made minor' : 'upheld'}: ${r.reasons.map(x => `${x.judge} (${x.ruling}): ${x.reason}`).join(' ')}`)
  }
  return rows.length ? `Decided by the panel, without stopping (each is a decision the user did not make; review it):\n\n${rows.join('\n')}` : ''
}

// The explicit env overrides from verification.json the measured gate ran with, by name; {} when
// there are none or nothing was measured. They are reported, and never change readiness.
function pairOverrides(S, m) {
  return Object.fromEntries((Array.isArray(m?.suite?.overrides) ? m.suite.overrides : []).map(o => [o.name, o.value]))
}

function pairResult(S, status = 'blocked') {
  const p = S.pair, m = p.stage === 'code' ? p.measurement : null
  const ready = pairReadiness(S), overrides = pairOverrides(S, m)
  if (p.stage !== 'code' && ready.state === 'ready') {
    ready.state = 'incomplete'; ready.incomplete.push('Implementation has not been reviewed.')
  }
  // A stop's questions, from setup, the author or the reviewer, are what the user is asked. Only a
  // needs-user stop that can continue carries resume steps; every other result carries none.
  const questions = p.questions || [], unused = pairUnusedAnswers(S)
  const resumable = status === 'needs-user' && p.resumable && questions.length > 0
  const hostRunDir = S.host === 'codex' && S.raw.repo && S.raw.hostRunId ? `${S.raw.repo}/.council/${S.raw.hostRunId}` : '<hostRunDir>'
  const resumeSteps = resumable ? pairResumeSteps(S, S.host === 'codex' ? 'codex' : 'native', hostRunDir) : ''
  const live = ready.liveChecks, pending = [...new Set(live.map(c => c.criterion))]
  const highlights = pairHighlights(S), minors = pairMinorSection(S)
  const lenses = pairLensSeats(S)
  const report = [`Pair: ${S.pairOptions.author.name} authors; ${S.pairOptions.reviewer.name} reviews.${lenses.length ? ` Lenses: ${lenses.map(a => `${a.lens} (${a.standInFor || a.name})`).join(', ')}.` : ''}`,
    ...(p.standIns?.length ? [`Stand-ins: ${p.standIns.map(x => pairStandInLine(S, x)).join(' ')}`] : []),
    `Readiness: ${ready.state}${pending.length ? `; live checks pending: ${pending.join(', ')}` : ''}. Reviews: ${p.reviews.length}/${pairReviewBudget(S)}.`,
    ...live.map(c => `Live check for ${c.criterion}: ${c.check}${c.reason ? ` (${c.reason})` : ''}`),
    `Verification: ${!S.verify ? 'no automated gate configured; no test pass claimed' : !m?.suite?.ran ? 'not run on a final snapshot' : m.suite.passed ? 'passed on the reviewed snapshot' : 'failed on the reviewed snapshot'}.`,
    ...(Object.keys(overrides).length ? [`Verification overrides: the gate ran with explicit environment overrides from verification.json: ${Object.keys(overrides).sort().join(', ')}.`] : []),
    `Replay: ${m?.replay?.records?.length || 0} file/command records; ${m?.replay?.exclusions?.length || 0} overlay exclusions. Base outcomes require reviewer interpretation.`,
    ...ready.infrastructure, ...ready.blocked, ...ready.incomplete,
    `How the run went:\n\n${[...(S.story || []), pairEndLine(S, status, ready)].map((line, i) => `${i + 1}. ${line}`).join('\n')}`,
    ...(highlights.length ? [`Points of interest:\n\n${highlights.map(h => `- ${h}`).join('\n')}`] : []),
    ...(minors ? [minors] : []),
    ...(pairSpecSection(S) ? [pairSpecSection(S)] : []),
    ...(questions.length ? [`Questions for the user (answer each under its ID):\n\n${questions.map(q => `- ${q.id} (about ${q.about}): ${q.question}`).join('\n')}`] : []),
    ...(pairArbiterSection(S) ? [pairArbiterSection(S)] : []),
    ...(p.decisions.some(d => d.by !== 'panel') ? [`User decisions:\n\n${p.decisions.filter(d => d.by !== 'panel').map(d => `- ${d.id} (about ${d.about}; asked in ${d.label}): ${d.question} Answer: ${d.answer}` +
      `${typeof d.criterion === 'string' ? ` ${d.about} now reads: ${d.criterion}` : d.drop ? ` ${d.about} was dropped.` : d.implement ? ' The implementation started with the open design findings carried into code review.' : ''}` +
      `${d.overrules ? ` This overrules the panel's answer: ${pairBrief(d.overrules.answer, 300)}.` : ''}`).join('\n')}`] : []),
    ...(unused.length ? [`Unused answers: ${unused.join(', ')}.`] : []),
    ...p.findings.map(f => `${f.id}: ${f.status} — ${f.statement}${f.resolution ? ` (${f.resolution})` : ''}`),
    ...p.readings.map(r => `${r.id}: reading ${r.status} — ${r.requirement} read as: ${r.reading}${r.evidence ? ` (${r.evidence})` : ''}${r.finding ? `; finding ${r.finding}` : ''}`)].join('\n\n')
  return {
    forTheOrchestrator: 'Read final.readiness first. Report unresolved findings or missing evidence before any success summary. ' +
      ((p.arbitrations || []).length ? 'Show the "Decided by the panel" list from report.markdown as it is: the panel settled those findings and questions instead of stopping for the user, so the user should know each decision and may overrule it: when the run stopped at the same stop as the panel\'s answers, an answer to one of them under its ID in clarifications replaces the panel\'s on resume; any other takes a new run. ' : '') +
      (p.standIns?.length ? 'Tell the user that a Claude stand-in reviewed after a vendor\'s quota ran out (standIns, and "Stand-ins" in report.markdown): it is another model than the author\'s, but it may share the author\'s vendor. ' : '') +
      (p.readings.some(r => r.status === 'accepted') ? 'Report the accepted readings (readings with status accepted): requirements the reviewer agreed the work may read other than literally. ' : '') +
      (live.length ? 'Before delivery, run each live check (final.readiness.liveChecks) against the real service or resource it names and report its outcome: a ready run with live checks pending is not done until they pass. ' : '') +
      'Spot-check the reviewed snapshot. Show the "How the run went" and "Points of interest" lists from report.markdown as they are: they give the design and implementation reviews in order, from the run\'s record. ' +
      (minors ? 'Show the "Minor findings" list too: minor findings never block readiness, so the user decides on any the author declined or left open. ' : '') +
      (p.polish?.discarded ? 'The polish pass was set aside: final.snapshotRef is the snapshot reviewed before it, and final.worktree still holds the polish, so deliver with dark-factory apply, never from the worktree. ' : 'The change stays in final.worktree. ') +
      'Readiness unverified means no review finding is open but the run could not measure the snapshot (final.readiness.infrastructure says why): run the gate on the delivered bytes before calling it done. ' +
      'Deliver only within the user\'s authorization, preserving unrelated edits. With HEAD at the original base, nothing staged, and no local edits other than those recorded at setup (run.json deliveryBaseline: unstaged tracked edits and untracked files, none on a path the reviewed change touches), ' +
      `dark-factory apply --run-dir ${S.run?.runDir ? shq(S.run.runDir) : '<runDir>'} --result <file> stages the reviewed snapshot and checks its tree hash, leaving those recorded edits in place; it refuses any other checkout. ` +
      'Then run dark-factory verify-delivery with the same --run-dir and --result: files copied by hand are not delivered until it reports delivered. ' +
      'For --result, pass the workflow task\'s output file as it stands (the helper reads the result inside it), or omit --result when the run directory holds result.json. ' +
      `Once the delivery is verified, dark-factory cleanup --run-dir ${S.run?.runDir ? shq(S.run.runDir) : '<runDir>'} removes the run's worktrees and refs/council refs (add --all to remove the run directory too). ` +
      'Do not start a council automatically.' +
      (resumeSteps ? ` ${resumeSteps}` : p.fallback ? ` This stop cannot continue in place: show questions[] to the user, then ${pairNewRun(S)}.` : ''),
    status, workflow: 'pair', mode: 'implement', task: S.task, runDir: S.run?.runDir || null,
    repositoryNotes: S.repositoryNotes || '',
    room: S.run?.room || null, refs: S.refs, stage: p.stage, stopReason: p.stop,
    design: p.design, testContract: p.approvedContract || p.testContract, replayMapping: p.replayMapping,
    author: S.pairOptions.author.name, reviewer: S.pairOptions.reviewer.name,
    reviews: p.reviews, ...(p.standIns?.length ? { standIns: p.standIns } : {}), ...(p.polish ? { polish: p.polish } : {}), ...((p.arbitrations || []).length ? { arbitrations: p.arbitrations } : {}), ...(lenses.length ? { lenses: p.lensPasses || [], ...(p.lensGrants?.length ? { lensGrants: p.lensGrants } : {}) } : {}), findings: p.findings, readings: p.readings, spec: p.spec, liveChecks: live, questions, decisions: p.decisions, unusedAnswers: unused,
    ...(resumable ? { resumable: true, resumeSteps } : {}), notes: S.notes,
    report: { markdown: report },
    final: { author: 'A', model: S.pairOptions.author.name, summary: p.author?.summary || '',
      worktree: S.seats[0]?.wt || null, post: p.label && S.run ? `${S.run.room}/${p.label}/A.md` : null,
      snapshotRef: m?.snapshot?.ref || null, snapshotTree: m?.snapshot?.tree || null, diff: m?.snapshot?.diff || null,
      suite: m?.suite ? { ...m.suite, overrides: pairOverrides(S, m) } : null, replay: m?.replay || null, criteria: p.lastReview?.criteria || [], readiness: ready,
      deliveryHold: pairDeliveryHold(S, null) },
    delivery: { status: status === 'done' && ready.state === 'ready' ? 'pending' : 'not-ready' } }
}


// The implementation retro (rethink: true): after the review rounds the author looks back on what
// it built and a fresh challenger checks that against the code. It runs once the code was measured
// and the run ended there; a stop that can continue gets it on the run that finishes. Where it is
// written: the author's retro and rebuild spec, and the challenger's room.
const PAIR_RUNGS = ['keep', 'cleanup', 'restructure', 'redesign']
function pairRethinkDue(S, result) {
  return !!(S.pairOptions?.rethink && S.run && result && !['needs-user', 'failed'].includes(result.status) &&
    S.pair.stage === 'code' && S.pair.measurement?.snapshot?.ref)
}

function pairRethinkPaths(S) {
  const dir = `${S.run.room}/pair-rethink`
  return { dir, retro: `${dir}/A.md`, brief: `${dir}/REBUILD.md`, check: `${S.run.room}/review-rethink` }
}

// The challenger's defects, numbered D1, D2, … in the order it gave them.
function pairRethinkDefects(check) {
  return (Array.isArray(check?.defects) ? check.defects : []).filter(d => d && d.defect)
    .map((d, i) => ({ id: `D${i + 1}`, defect: String(d.defect), evidence: String(d.evidence || '') }))
}

// A defect is one reviewer's claim, made after review passed without it: before it holds delivery,
// the panel rules on it, as it rules on stuck findings, and only an upheld defect holds. Without the
// panel (arbiter: false), or when a judge returns nothing, every defect stands. Rulings only: no
// review is granted and the run does not go on.
function pairRethinkPanelDue(S, defects) {
  return !!(defects.length && S.pairOptions.arbiter && S.panel.length >= 2 && S.run)
}

// The panel's record and the defects with their rulings. results is null when the panel did not
// sit, else each judge's turn result (null for a turn that returned nothing, or that the run's
// budget stop, when stop names it, cut off: then the panel is "stopped").
function pairRethinkRulings(S, defects, results, stop = '') {
  if (!defects.length) return { panel: null, defects }
  const judges = S.panel.map(m => m.name)
  if (!results) return { panel: { status: 'off', judges: [], rulings: [] }, defects: defects.map(d => ({ ...d, ruling: null, holds: true })) }
  if (stop && !results.every(Boolean)) return { panel: { status: 'stopped', judges, failed: judges.filter((n, i) => !results[i]), rulings: [] },
    defects: defects.map(d => ({ ...d, ruling: null, holds: true })) }
  if (!results.every(Boolean)) return { panel: { status: 'failed', judges, failed: judges.filter((n, i) => !results[i]), rulings: [] },
    defects: defects.map(d => ({ ...d, ruling: null, holds: true })) }
  const rulings = pairArbiterRulings(S, defects.map(d => d.id), results)
  return { panel: { status: 'ruled', judges, rulings },
    defects: defects.map(d => { const r = rulings.find(x => x.id === d.id); return { ...d, ruling: r.ruling, reasons: r.reasons, holds: r.ruling === 'uphold' } }) }
}

// The lower of the author's and the challenger's rungs, and a rebuild only when both ask for one on
// a rung that changes the structure: a second build costs a whole run, so the doubt goes to keeping.
// A defect that holds (pairRethinkRulings) is not a matter of taste: it lifts keep to cleanup.
function pairRethinkVerdict(author, check, defects) {
  const rank = r => Math.max(0, PAIR_RUNGS.indexOf(r))
  const rungs = [author, check].filter(Boolean).map(x => x.recommendation)
  const lower = rungs.length ? Math.min(...rungs.map(rank)) : 0
  const recommendation = PAIR_RUNGS[defects.some(d => d.holds) ? Math.max(lower, rank('cleanup')) : lower]
  const rebuild = !!(author?.rebuild && check?.rebuild && rank(recommendation) >= rank('restructure'))
  return { recommendation, rebuild }
}

// stop is the run's budget stop that cut the retro short, or ''; the record then carries it as
// budgetStop.
function pairRethinkRecord(S, author, check, results = null, stop = '') {
  const ruled = pairRethinkRulings(S, pairRethinkDefects(check), results, stop)
  const verdict = pairRethinkVerdict(author, check, ruled.defects), paths = pairRethinkPaths(S)
  const rec = { ...verdict, defects: ruled.defects, panel: ruled.panel, author: author || null, check: check || null, retroFile: author ? paths.retro : '', briefFile: verdict.rebuild ? paths.brief : '',
    ...(stop ? { budgetStop: stop } : {}) }
  return { ...rec, markdown: pairRethinkSection(S, rec) }
}

// Whether the reviewed snapshot may be delivered: code's decision, kept apart from readiness, which
// stays as review left it. A defect that holds after the panel, and a rebuild verdict, hold it.
// dark-factory apply and verify-delivery refuse a held result unless the user passes --accept-held,
// and run-plan parks the task (runPlanRethinkPark). rethink is null for a run without the retro.
function pairDeliveryHold(S, rethink) {
  const reasons = []
  for (const d of rethink?.defects || []) if (d.holds) reasons.push(`${d.id}: ${d.defect}${d.evidence ? ` (${d.evidence})` : ''}. The implementation retro's challenger showed it, and ${pairDefectStanding(rethink.panel, d)}.`)
  if (rethink?.rebuild) reasons.push(`The implementation retro's author and challenger both recommend building it again (${rethink.recommendation}), from the spec ${rethink.briefFile}.`)
  return { status: reasons.length ? 'held' : 'clear', reasons }
}

// How a defect stands after the panel, in words.
function pairDefectStanding(panel, d) {
  if (d.ruling) return { uphold: 'the panel upheld it', downgrade: 'the panel made it minor, so it does not hold delivery', dismiss: 'the panel dismissed it, so it does not hold delivery' }[d.ruling]
  return panel?.status === 'failed' ? `the panel returned no ruling from ${panel.failed.join(' and ')}, so it stands`
    : panel?.status === 'stopped' ? 'the run\'s budget ran out before the panel ruled on it, so it stands' : 'no panel ruled on it (arbiter: false), so it stands'
}

function pairRethinkSection(S, rec) {
  const a = rec.author, c = rec.check, who = S.pairOptions.author.name, by = pairReviewerName(S)
  if (!a) return rec.budgetStop ? `### Implementation retro\n\n${who}'s implementation retro did not run: the run's budget ran out (${rec.budgetStop}). The result is as the review left it.`
    : `### Implementation retro\n\n${who}'s implementation retro failed; there is nothing to report.`
  const list = (items, f) => items.length ? items.map(x => `- ${f(x)}`).join('\n') : '- (none)'
  const held = rec.defects.filter(d => d.holds), hold = pairDeliveryHold(S, rec)
  const out = [`### Implementation retro\n\n${who} looked back on the build; ${c ? `${by} challenged it` : rec.budgetStop ? `the run's budget ran out (${rec.budgetStop}) before ${by} challenged it, so it stands unchecked` : `${by}'s challenge failed, so it stands unchecked`}. The full retro is in ${rec.retroFile}.`,
    `**${who}: ${a.recommendation}${a.rebuild ? ', and build it again' : ''}.** ${a.summary}${a.why ? ` ${a.why}` : ''}`,
    `What building it taught:\n\n${list(a.learnings || [], l => `${l.learning}${l.evidence ? ` (${l.evidence})` : ''}`)}`,
    `Edge cases the design did not anticipate:\n\n${list(a.edgeCases || [], e => `${e.edgeCase} — ${e.handled}${e.where ? ` at ${e.where}` : ''}${e.foundIn ? `; surfaced in ${e.foundIn}` : ''}`)}`,
    `Variations, simplest first:\n\n${list(a.variations || [], v => `**${v.rung}: ${v.title}.** ${v.change} Buys: ${v.buys} Costs: ${v.costs} Risks: ${v.risks}`)}`]
  if (c) out.push(`**${by}: ${c.recommendation}${c.rebuild ? ', and build it again' : ''}.** ${c.summary}${c.why ? ` ${c.why}` : ''}`,
    ...(c.objections || []).length ? [`Objections:\n\n${list(c.objections, o => `${o.claim}: ${o.objection}${o.evidence ? ` (${o.evidence})` : ''}`)}`] : [],
    ...(c.missed || []).length ? [`Missed:\n\n${list(c.missed, m => `${m.point}${m.evidence ? ` (${m.evidence})` : ''}`)}`] : [],
    ...rec.defects.length ? [`**Defects the challenger showed** (behaviour review missed):\n\n${list(rec.defects, d => `${d.id}: ${d.defect}${d.evidence ? ` (${d.evidence})` : ''}. ${d.holds ? 'Holds delivery' : 'Does not hold delivery'}: ${pairDefectStanding(rec.panel, d)}.`)}`,
      pairRethinkPanelSection(S, rec)] : [])
  out.push(rec.rebuild ? `**Verdict: ${rec.recommendation}; build it twice.** The new spec is ${rec.briefFile}. Nothing has been rebuilt: the second build starts from the same base, from that spec, and is compared with this one before either is delivered.`
    : `**Verdict: ${rec.recommendation}.** ${held.length ? `${held.length === 1 ? 'A defect holds' : `${held.length} defects hold`}, so the build is not kept as it is: fix ${held.length === 1 ? 'it' : 'them'} before delivering. ` : ''}${a.rebuild || c?.rebuild ? 'Only one of them asked for a second build, so there is none.' : 'No second build.'}`)
  if (hold.status === 'held') out.push(`**Delivery held.** The review's readiness is unchanged, but dark-factory apply and verify-delivery refuse this snapshot (final.deliveryHold) unless the user decides to deliver it as it is and passes --accept-held, which the delivery result records:\n\n${list(hold.reasons, r => r)}`)
  return out.join('\n\n')
}

// The panel's rulings on the defects, as the report gives its other decisions: each judge's reason.
function pairRethinkPanelSection(S, rec) {
  const p = rec.panel
  if (p.status === 'off') return 'No panel ruled on the defects (arbiter: false), so each one stands and holds delivery.'
  if (p.status === 'stopped') return `The panel was called on ${rec.defects.map(d => d.id).join(', ')}, but the run's budget ran out before it ruled, so each defect stands and holds delivery.`
  if (p.status === 'failed') return `The panel was called on ${rec.defects.map(d => d.id).join(', ')} but returned no ruling from ${p.failed.join(' and ')}, so each defect stands and holds delivery.`
  const by = r => p.rulings.filter(x => x.ruling === r).map(x => x.id)
  const parts = [['dismissed', by('dismiss')], ['made minor', by('downgrade')], ['upheld', by('uphold')]].filter(([, ids]) => ids.length)
  return `Decided by the panel (a decision the user did not make; review it): the panel (${p.judges.join(', ')}) ruled on ${p.rulings.map(r => r.id).join(', ')}: ${parts.map(([w, ids]) => `${w} ${ids.join(', ')}`).join('; ')}.\n\n` +
    p.rulings.map(r => `- ${r.id} ${r.ruling === 'dismiss' ? 'dismissed' : r.ruling === 'downgrade' ? 'made minor' : 'upheld'}: ${r.reasons.map(x => `${x.judge} (${x.ruling}): ${x.reason}`).join(' ')}`).join('\n')
}
