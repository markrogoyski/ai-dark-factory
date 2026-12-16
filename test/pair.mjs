// Shared pair engine exercised through both hosts, with no model calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadLib } from './lib.mjs'
import { validateResult, briefResult } from '../plugins/dark-factory/lib/codex-runner.mjs'
import { contract, mapping, challenges, replay, helperRecord } from './fixtures/pair-contract.mjs'
import { PARAMS, runHosted, runCandidate, workflowHost } from './fixtures/workflow-host.mjs'

const L = loadLib()
const root = new URL('../', import.meta.url)
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const source = readFileSync(new URL('plugins/dark-factory/workflows/pair.js', root), 'utf8').replace(/^export const meta\s*=/m, 'const meta =')
const execute = new AsyncFunction(...PARAMS, source)
const factorySource = readFileSync(new URL('plugins/dark-factory/workflows/factory.js', root), 'utf8').replace(/^export const meta\s*=/m, 'const meta =')
const executeFactory = new AsyncFunction(...PARAMS, factorySource)

// A copied value cut to the schema, each missing field taking its type's empty value, as a native
// transport copying the helper's brief returns it.
function fit(value, schema) {
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties).map(([k, s]) =>
    [k, fit(value && typeof value === 'object' && !Array.isArray(value) ? value[k] : undefined, s)]))
  if (schema.type === 'array') return Array.isArray(value) ? value.map(v => fit(v, schema.items)) : []
  return value ?? defaults(schema)
}

function defaults(schema) {
  if (schema.enum) return schema.enum[0]
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, defaults(v)]))
  if (schema.type === 'array') return []
  if (schema.type === 'string') return ''
  if (schema.type === 'boolean') return false
  return 0
}

const setup = () => ({ status: 'ok', mode: 'implement', runId: 'pair-test', runDir: '/repo/.council/pair-test', repoRoot: '/repo',
  head: 'b'.repeat(40),
  criteria: [{ id: 'C1', text: 'The requested behavior works.' }], refs: [], dirty: [], verify: 'node test.cjs', baselinePasses: true })
const measurement = (label, tree = 'a'.repeat(40)) => ({ status: 'done', error: '', snapshot: {
  ref: `refs/council/pair-test/A-${label}`, tree, diff: `/repo/.council/pair-test/room/${label}/A.diff`,
}, suite: { ran: true, passed: true, command: 'node test.cjs', failureKind: '', log: `/repo/.council/pair-test/logs/suite-A-${label}.log` }, replay: replay(tree) })
// A finding that holds the work: a major one, naming the failure it causes. A minor finding never
// holds it (the polish pass deals with those), and a major one naming no failure is filed as minor.
const finding = statement => ({ severity: 'major', statement, evidence: 'src/example.js:12 lacks the required case.', failure: 'The boundary input returns the wrong result.' })
const major = finding
const minor = statement => ({ ...finding(statement), severity: 'minor', failure: '' })
const reading = (over = {}) => ({ requirement: 'C1', literal: 'Runs on Node 20 and 22.', reading: 'Runs on at least Node 20 and 22.', reason: 'CI also tests Node 24.', ...over })
const liveCheck = (over = {}) => ({ criterion: 'C1', check: 'Run `node cli.js fetch` against the real API and confirm it prints the status.',
  reason: 'The tests stub the HTTP call, so TLS verification against the machine\'s certificate store never runs.', ...over })

// The runner's own measurement of the base revision (the full helper record).
const baseRecord = () => helperRecord({ status: 'done', error: '', snapshot: {
  ref: 'refs/council/pair-test/A-base', tree: 'b'.repeat(40), diff: '/repo/.council/pair-test/room/base/A.diff',
}, suite: { ran: true, passed: true, command: 'node test.cjs', failureKind: '', log: '/repo/.council/pair-test/logs/suite-A-base.log' } })

// options.meter makes the budget read 5000 + 1000 per native or hosted agent dispatch, and gives the
// hosted runtime a usage() total that advances the same way; options.budget replaces the meter.
// options.clock gives the hosted runtime a clock that moves on that many milliseconds at each read.
// options.brief answers the goal brief turns. A factory: true run is also compared with the same run
// on the delegating Factory (factoryAB), as the case options.abCase names; options.child runs that
// candidate and returns the raw response of the Pair child it routes to, and is compared the same way.
async function run(options = {}) {
  const first = await runOnce(options)
  if (options.factory || options.child) first.ab = await factoryAB(options)
  return first
}

// options.via: 'candidate' runs the delegating Factory built from src/ (runCandidate), with ran and
// returned recording the children it ran and their raw responses.
// dispatches records each dispatch where it leaves the workflow, as [transport, label, prompt]: a
// native agent() before the relay is unpacked, and the hosted runtime's agent and turn.
async function runOnce(options = {}) {
  const calls = [], measurements = [], phases = [], baselines = [], events = [], logs = [], dispatches = []
  let reviewNumber = 0, agentCalls = 0, clockReads = 0
  const budget = options.budget || (options.meter ? { total: null, spent: () => 5000 + 1000 * agentCalls, remaining: () => Infinity } : {})
  async function respond(prompt, schema, meta) {
    let value = defaults(schema)
    // A native stop's record turn is 'stop'; the check before a continuation is 'resume'.
    const kind = options.brief && 'brief' in schema.properties ? 'brief' : 'answers' in schema.properties && 'checks' in schema.properties ? 'arbiter' : 'runDir' in schema.properties ? 'setup' : 'design' in schema.properties ? 'author'
      : 'version' in schema.properties ? ('criteria' in schema.properties ? 'review' : 'lens') : 'snapshot' in schema.properties ? 'measure' : 'worked' in schema.properties ? 'retro'
      : 'findings' in schema.properties ? 'spec'
      : 'reason' in schema.properties && 'status' in schema.properties ? (String(meta.label).startsWith('stop ') ? 'stop' : 'resume')
      : 'strategy' in schema.properties && 'tier' in schema.properties ? 'intake' : 'variations' in schema.properties ? 'rethink' : 'objections' in schema.properties ? 'rethink-check'
      : 'saved' in schema.properties ? 'record' : 'unknown'
    const call = { ...meta, kind, prompt, schema }
    calls.push(call)
    events.push(kind)
    if (kind === 'setup') Object.assign(value, setup(), typeof options.setup === 'function' ? options.setup(call) : options.setup)
    else if (kind === 'intake') Object.assign(value, { status: 'ok', tier: 'simple', mode: 'implement', strategy: 'pair', reasons: 'A scoped change.' })
    else if (kind === 'record') Object.assign(value, { saved: '/x/retros/facts.json' })
    else if (kind === 'brief') Object.assign(value, options.brief(call))
    else if (kind === 'author') {
      Object.assign(value, { status: 'done', summary: 'Implemented the behavior.', design: 'Implement the behavior and cover it with tests.', notes: 'Continue with the boundary case.' })
      Object.assign(value, { testContract: contract(), replayMapping: mapping() })
      if (options.author) value = await options.author(value, call)
    } else if (kind === 'review') {
      Object.assign(value, { version: prompt.match(/^Version: (.+)$/m)[1], complete: true, summary: 'Reviewed.',
        requiresDesignRevision: false, criteria: [{ criterion: 'C1', status: 'met', note: 'Checked the behavior against the criterion.' }] })
      value.challenges = /Return exactly one structured challenge per criterion/.test(prompt) ? challenges() : []
      reviewNumber++
      if (options.review) value = await options.review(value, reviewNumber, call)
    } else if (kind === 'lens') {
      Object.assign(value, { version: prompt.match(/^Version: (.+)$/m)[1], complete: true, summary: 'Nothing through this lens.' })
      if (options.lens) value = await options.lens(value, prompt.match(/reviewing through one lens: (\w+)\./)[1], call)
    } else if (kind === 'spec') {
      if (options.spec) value = await options.spec(value, call)
    } else if (kind === 'measure') {
      const label = prompt.match(/--label '([^']+)'/)[1]
      const replay = JSON.parse(prompt.match(/--replay-json '([^']+)'/)[1])
      value = fit(await measure({ label, replay }), schema)
    } else if (kind === 'stop' || kind === 'resume') {
      Object.assign(value, { status: 'ok', reason: '' })
      if (options.resume) value = await options.resume(value, call)
    } else if (kind === 'arbiter') {
      Object.assign(value, { summary: 'Ruled.' })
      value = await options.arbiter(value, call)
    } else if (kind === 'rethink' || kind === 'rethink-check') {
      Object.assign(value, { summary: 'It holds.', recommendation: 'keep', why: 'Nothing the build taught changes a boundary.' })
      if (options.rethink) value = await options.rethink(value, kind, call)
    } else if (kind === 'retro') {
      Object.assign(value, { worked: [{ what: 'Fresh reviews', evidence: 'review pair-code-2' }], saved: '/x/retros/pair-test.md' })
      if (options.retro) value = await options.retro(value, call)
    } else throw new Error(`Unexpected turn: ${kind}`)
    if (value === null) return null
    validateResult(value, schema)
    return value
  }
  async function measure(request) {
    measurements.push(request)
    const value = measurement(request.label, options.sameTree ? 'a'.repeat(40) : String(measurements.length).repeat(40))
    return options.measure ? options.measure(value, measurements.length) : value
  }
  async function agent(prompt, opts) {
    agentCalls++
    dispatches.push(['native', opts.label, prompt])
    const match = prompt.match(/=====BEGIN PAYLOAD \S+=====\n([\s\S]*)\n=====END PAYLOAD/)
    if (!match || opts.label === 'retro') return respond(prompt, opts.schema, opts)
    const payload = match[1]
    const schema = JSON.parse(payload.split('<<<OUTPUT_SCHEMA\n')[1].split('\nOUTPUT_SCHEMA>>>')[0])
    const value = await respond(payload, schema, { ...opts, relay: true })
    return value && { status: 'done', result: value, seconds: 1 }
  }
  const runtime = options.native ? undefined : {
    agent: request => {
      agentCalls++
      dispatches.push(['agent', request.label, request.prompt])
      return respond(request.prompt, request.schema, request)
    },
    turn: async request => {
      agentCalls++
      dispatches.push(['turn', request.label, request.prompt])
      const value = await respond(request.prompt, request.schema, request)
      return value && { status: 'done', result: value }
    }, measure: async request => {
      if (request.label === 'base') {
        baselines.push(request)
        events.push('measure:base')
        return options.baseline ? options.baseline(baseRecord(), baselines.length) : baseRecord()
      }
      const full = helperRecord(await measure(request))
      return options.record ? options.record(full) : full
    },
    ...(options.commits ? { commitHandled: () => events.push('commitHandled') } : {}),
    ...(options.clock ? { now: () => options.clock * clockReads++ } : {}),
    ...(options.meter ? { usage: () => usageAfter(agentCalls) } : {}),
    ...(options.brief ? { brief: async ({ document }) => ({ document, briefFile: '/repo/.council/host-x/BRIEF.json' }) } : {}),
  }
  const panel = () => { throw new Error('Pair must not launch a panel') }
  const phase = title => phases.push(title), log = line => logs.push(line)
  // options.stringArgs launches with a string instead, as a user's /pair text arrives.
  // The panel is on by default; these cases test the stops it would settle, so it is off unless a
  // case turns it on (options.arbiter answers its turns).
  const args = options.stringArgs ?? { task: 'Implement the behavior', repo: '/repo', ...(options.factory || options.child || !options.brief ? { brief: false } : {}), ...(options.native ? {} : { host: 'codex' }), ...(options.arbiter ? {} : { arbiter: false }), ...options.args }
  const host = { agent, parallel: panel, pipeline: null, phase, log, budget, factoryRuntime: runtime }
  let result, ran = null, returned = null
  if (options.child || options.via === 'candidate') {
    ({ result, ran, returned } = await runCandidate(host, args, { dispatches: () => agentCalls }))
    if (options.child) result = returned[0].result
  } else result = await runHosted(options.factory ? executeFactory : execute, host, args)
  return { result, calls, measurements, phases, baselines, events, logs, agentCalls, dispatches, ran, returned }
}

// The runner's running token total after n dispatches, one model's.
const usageAfter = n => {
  const row = { turns: n, input: 2000 * n, cachedInput: 0, cacheCreation: 0, output: 1000 * n, seconds: n }
  return { records: n, complete: true, missing: [], total: row, byModel: { 'test-model': row } }
}

// The Pair A/B: a Factory Pair run, inline on factory.js against the same run on the delegating
// Factory, on each host the case runs on (options.abHosts, else both), once with the meter on (so
// the usage section and the meter's log lines are compared) and once as the run itself was metered.
// Both arms answer from the same options; everything each records must be equal, and the candidate
// must run exactly one child, Pair. A hosted request carries callbacks (onResult), a new closure on
// each run, compared by name. Returns each comparison as {native, meter, inline, cand}.
const comparable = v => typeof v === 'function' ? `[function ${v.name}]` : Array.isArray(v) ? v.map(comparable)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, comparable(x)])) : v
// Each Factory Pair case and the hosts it is compared on. The time budget needs the standalone
// runner's clock, so its case runs hosted only (native Factory rejects maxRunMin: improvements.mjs).
const BOTH = ['native', 'hosted']
const PAIR_AB_REQUIRED = {
  'needs-commit': BOTH, ask: BOTH, 'ask-host-run-id': BOTH, 'spec-default': BOTH, 'spec-off': BOTH,
  'meter-on': BOTH, 'meter-off': BOTH, 'child-nonzero': BOTH, 'child-zero': BOTH, 'child-unavailable': BOTH,
  'child-explain': BOTH, 'nested-cli': BOTH, 'turn-cap-7': BOTH, 'turn-cap-5': BOTH, deadline: ['hosted'], infinity: BOTH, 'negative-zero': BOTH,
  lenses: BOTH, rethink: BOTH, 'rethink-nested': ['native'], 'rethink-string': ['native'], 'rethink-off': BOTH,
}
const abSeen = {}
async function factoryAB(options) {
  const { abCase, abHosts = BOTH, child, ...rest } = options
  assert.ok(Object.hasOwn(PAIR_AB_REQUIRED, abCase || ''), `a Factory Pair run names its A/B case (${JSON.stringify(abCase)})`)
  const out = []
  for (const hostName of abHosts) {
    const native = hostName === 'native'
    // The meter on (any budget the case gives dropped), then the case's own setting where it differs.
    const arms = [{ meter: true, budget: undefined }]
    if (!options.meter || options.budget) arms.push({ meter: !!options.meter, budget: options.budget })
    for (const arm of arms) {
      const o = { ...rest, ...arm, native, factory: true }
      const why = `Factory Pair A/B ${abCase} (${hostName}, meter ${arm.meter}${arm.budget ? ', own budget' : ''}, args ${JSON.stringify(options.args || {})})`
      const inline = await runOnce(o)
      const cand = await runOnce({ ...o, via: 'candidate' })
      assert.ok(inline.dispatches.length > 0, `${why}: nothing was dispatched`)
      assert.deepEqual(cand.dispatches, inline.dispatches, `${why}: dispatches`)
      for (const key of ['calls', 'measurements', 'logs', 'phases', 'events', 'baselines', 'agentCalls']) assert.deepEqual(comparable(cand[key]), comparable(inline[key]), `${why}: ${key}`)
      assert.equal(JSON.stringify(cand.result), JSON.stringify(inline.result), `${why}: result`)
      assert.deepEqual(cand.ran.map(r => r.name), ['dark-factory:pair'], `${why}: the children run`)
      out.push({ native, meter: arm.meter, own: !!arm.budget, inline, cand })
    }
    ;(abSeen[abCase] ||= []).push(hostName)
  }
  return out
}

test('pair selects the author and opposite-vendor reviewer without council roles', () => {
  let c = L.parsePairConfig('Implement it')
  assert.equal(c.lineup[0].key, 'opus')
  assert.equal(c.auditors[0].key, 'astra')
  c = L.parsePairConfig({ task: 'Implement it', host: 'codex' })
  assert.equal(c.lineup[0].key, 'astra')
  assert.equal(c.auditors[0].key, 'opus')
  assert.deepEqual(L.externalVendors(c).sort(), ['claude', 'codex'])
  c = L.parsePairConfig('--author astra --reviewer sonnet --max-reviews 12 Implement it')
  assert.equal(c.lineup[0].key, 'astra')
  assert.equal(c.auditors[0].key, 'sonnet')
  assert.equal(c.pairOptions.maxReviews, 12)
  // The panel is the author's model and the reviewer's, fresh, at high effort; arbiter: false turns it off.
  assert.deepEqual(c.panel.map(s => [s.key, s.effort]), [['astra', 'high'], ['sonnet', 'high']])
  assert.equal(c.pairOptions.arbiter, true)
  assert.deepEqual(L.parsePairConfig({ task: 'x', arbiter: false }).panel, [])
  assert.equal(L.parsePairConfig('--no-arbiter x').pairOptions.arbiter, false)
  assert.deepEqual(L.parsePairConfig({ task: 'x', arbiter: { judges: ['sol', 'sonnet'], effort: 'medium' } }).panel.map(s => [s.key, s.effort]), [['sol', 'medium'], ['sonnet', 'medium']])
  for (const arbiter of [{ judges: ['opus'] }, { judges: 'opus,astra' }, { model: 'opus' }, 'yes', []]) assert.throws(() => L.parsePairConfig({ task: 'x', arbiter }), /arbiter/)
  // The spec review reads the criteria on the reviewer's model, at medium effort.
  assert.deepEqual(c.specReviewers.map(s => [s.key, s.effort, s.lens]), [['sonnet', 'medium', 'criteria']])
  for (const maxReviews of [0, 1, 101, 2.2, 'oops']) assert.throws(() => L.parsePairConfig({ task: 'x', maxReviews }), /maxReviews/)
  // The retro adds no CLI the pair does not already use.
  const retro = args => L.parsePairConfig({ task: 'x', host: 'codex', ...args }).roles.retro.key
  assert.deepEqual([retro({}), retro({ author: 'opus', reviewer: 'sonnet' }), retro({ author: 'gemini', reviewer: 'argon' }), L.parsePairConfig('x').roles.retro],
    ['astra', 'sonnet', 'gemini', undefined])
  for (const key of ['tier', 'seats', 'audit', 'roles', 'evidence']) assert.throws(() => L.parsePairConfig({ task: 'x', [key]: false }), /not a pair option/)
})

// A resume takes object args, whose task is taken literally, so a string's leading flags would
// become task text. The steps give the parsed object instead, and it parses to the same config.
test('resume: a string launched with flags resumes with its parsed args object, to the same config', () => {
  const input = '--author sonnet --reviewer opus --max-reviews 6 --max-design-reviews 2 --lenses tests,security --no-design --no-retro --no-brief Fix the cache'
  const config = L.parsePairConfig(input)
  const launched = L.launchArgs(input, config.raw)
  assert.deepEqual(launched, { task: 'Fix the cache', author: 'sonnet', reviewer: 'opus', maxReviews: '6', maxDesignReviews: '2', lenses: 'tests,security', design: false, retro: false, brief: false })
  const S = { ...config, launchArgs: launched, pair: { questions: [{ id: 'Q1', kind: 'scope' }] } }
  const steps = L.pairResumeSteps(S, 'native', '<hostRunDir>')
  const emitted = steps.match(/args: <exactly this object: (\{.*?\}), plus clarifications: \[<any earlier clarifications, unchanged>, \{id, answer\}, …\]>\}\)/)
  assert.ok(emitted, steps)
  assert.doesNotMatch(steps, /plain string/)
  const resumed = L.parsePairConfig(JSON.parse(emitted[1]))
  assert.deepEqual(resumed, config)
  assert.equal(resumed.task, 'Fix the cache')
  assert.deepEqual([resumed.pairOptions.lenses, resumed.pairOptions.design, resumed.pairOptions.maxReviews, resumed.pairOptions.maxDesignReviews, resumed.lineup[0].key, resumed.auditors[0].key],
    [['tests', 'security'], false, 6, 2, 'sonnet', 'opus'])
  // runtime: "cli" names the object beside runtime and resume, which the steps add.
  const cli = L.pairResumeSteps({ ...S, launchArgs: { task: 'Fix the cache', lenses: 'tests' } }, 'cli', '/repo/.council/host-x')
  assert.match(cli, /call \/pair again with exactly this object: \{"task":"Fix the cache","lenses":"tests"\} plus runtime: "cli", resume: "\/repo\/\.council\/host-x"/)
  // A Factory tier child finds the factory's object in S.factory.
  const factory = L.pairResumeSteps({ ...config, factory: { launchArgs: { task: 'Fix the cache', tier: 'simple' } }, pair: S.pair }, 'native', '<hostRunDir>')
  assert.match(factory, /"dark-factory:factory", resumeFromRunId: <this run's id>, args: <exactly this object: \{"task":"Fix the cache","tier":"simple"\}, plus clarifications/)
  // Object args and a string without flags keep "the same args as before": they are already exact.
  // An object's task that starts with -- stays literal.
  for (const args of ['Fix the cache', { task: '--lenses tests Fix the cache' }, { task: 'Fix the cache', lenses: ['tests'] }]) {
    const c = L.parsePairConfig(args)
    assert.equal(L.launchArgs(args, c.raw), null)
    const text = L.pairResumeSteps({ ...c, pair: S.pair }, 'native', '<hostRunDir>')
    assert.match(text, /args: <the same args as before, as an object \(if you passed a plain string, use \{task: <that string>\}\), plus clarifications/)
  }
  assert.equal(L.parsePairConfig({ task: '--lenses tests Fix the cache' }).task, '--lenses tests Fix the cache')
  // Factory's own stops, the council's and the goal stage's name the object the same way.
  const fs = { host: 'claude', notes: [], launchArgs: { task: 'Fix the cache', tier: 'fix' }, factory: {} }
  const tierStop = L.needsTier(fs, { asked: 'fix', recommended: 'simple' }, { reasons: 'Small.' })
  assert.match(tierStop.forTheOrchestrator, /args: <exactly this object: \{"task":"Fix the cache","tier":"fix"\}>, plus tierConfirmed: true/)
  const split = L.needsSplit(fs, [{ title: 'A' }, { title: 'B' }], { reasons: 'Two.' })
  assert.match(split.forTheOrchestrator, /args: <exactly this object: \{"task":"Fix the cache","tier":"fix"\}>, with task replaced by the piece's task/)
  assert.match(split.forTheOrchestrator, /args: <exactly this object: \{"task":"Fix the cache","tier":"fix"\}>, plus noSplit: true/)
  assert.match(L.needsTier({ ...fs, launchArgs: undefined }, { asked: 'fix', recommended: 'simple' }, {}).forTheOrchestrator, /args: <exactly the args you launched with, as an object>, plus tierConfirmed/)
  assert.equal(L.launchArgs('--explain Fix the cache', { task: 'Fix the cache', explain: true }).explain, undefined)
})

test('pair completes design and code review in both hosts with fresh independent reviews', async () => {
  for (const native of [false, true]) {
    const { result, calls, measurements } = await run({ native })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.equal(result.delivery.status, 'pending')
    assert.equal(result.artifactType, 'dark-factory-result')
    assert.equal(result.artifactVersion, 1)
    assert.equal(result.summary.artifactType, 'dark-factory-summary')
    assert.equal(result.summary.artifactVersion, 1)
    assert.equal(calls.filter(c => c.kind === 'author').length, 2)
    assert.equal(calls.filter(c => c.kind === 'review').length, 2)
    assert.equal(result.summaryFile, undefined, 'persistence belongs to the host adapter')
    assert.equal(result.final.snapshotTree, '1'.repeat(40))
    assert.equal(result.final.snapshotRef, 'refs/council/pair-test/A-pair-code-2')
    assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'code'])
    assert.equal(measurements.length, 1)
    assert.deepEqual(measurements[0].replay, { testRoots: ['tests'], mapping: mapping() })
    assert.deepEqual(result.testContract, contract())
    assert.deepEqual(result.final.replay, replay(result.final.snapshotTree))
    const reviews = calls.filter(c => c.kind === 'review')
    const authors = calls.filter(c => c.kind === 'author')
    if (!native) {
      assert.ok(reviews.every(r => r.fresh && r.vendor === 'claude'))
      assert.equal(new Set(reviews.map(r => r.threadKey)).size, 2)
      assert.equal(new Set(authors.map(r => r.threadKey)).size, 1)
      assert.ok(authors.every(r => r.vendor === 'codex' && !r.fresh))
    } else assert.ok(reviews.every(r => r.relay))
    assert.ok(reviews.every(r => !r.prompt.includes('Continue with the boundary case.')), 'private notes never enter reviews')
    assert.match(authors[1].prompt, /Continue with the boundary case/)
    assert.ok(!calls.some(c => ['intake', 'panel'].includes(c.role)))
    assert.equal(calls.at(-1).kind, 'retro', 'the process retro runs last')
    assert.equal(calls.filter(c => c.kind === 'retro').length, 1)
  }
})

test('a pair run ends with a process retro holding the author and reviewer notes; retro: false turns it off', async () => {
  for (const native of [false, true]) {
    const { result, calls, phases } = await run({ native,
      author: a => ({ ...a, process: 'The handoff omitted the base revision.' }),
      review: (r, n) => ({ ...r, process: n === 1 ? 'None.' : 'The measurement record path was hard to find.' }) })
    assert.equal(result.status, 'done')
    const notes = result.retro.notes.map(n => `${n.turn} ${n.role}: ${n.text}`)
    assert.deepEqual(notes, ['pair-design-1 author: The handoff omitted the base revision.', 'pair-code-2 author: The handoff omitted the base revision.',
      'review pair-code-2 reviewer: The measurement record path was hard to find.'], 'every author and reviewer note kept; "None." dropped')
    const authors = calls.filter(c => c.kind === 'author'), reviews = calls.filter(c => c.kind === 'review')
    assert.ok([...authors, ...reviews].every(c => c.schema.required.includes('process')), 'author and reviewer turns can leave a note')
    assert.ok([...authors, ...reviews].every(c => c.schema.properties.process.description.startsWith('Feedback on the pair process, not on the task: ')), 'the note is about the pair process')
    assert.ok(!calls.filter(c => c.kind === 'measure').some(c => 'process' in c.schema.properties), 'the measurement transport copies its result exactly')
    const retro = calls.find(c => c.kind === 'retro')
    assert.ok(retro.prompt.startsWith('You are running a short retrospective on one run of /pair, '), retro.prompt.slice(0, 120))
    assert.ok(retro.prompt.includes('- review pair-code-2 (reviewer, Codex Astra): The measurement record path was hard to find.') ||
      retro.prompt.includes('- review pair-code-2 (reviewer, Claude Opus): The measurement record path was hard to find.'), 'the notes reach the retro payload')
    assert.ok(retro.prompt.includes('- Outcome: the pair strategy'), 'the retro sees the pair facts')
    assert.ok(retro.prompt.includes('Your subject is the workflow\'s process') && retro.prompt.includes('\n# Pair retro: pair-test\n') && !retro.prompt.includes('Council retro'), 'the retro is about the pair, not a council')
    assert.ok(result.retro.markdown.startsWith('### Process retro\n\nThe run\'s notes on its own process, for tuning the /pair workflow.'), result.retro.markdown)
    assert.ok(result.retro.markdown.includes('Saved to `/x/retros/pair-test.md`'))
    assert.ok(result.forTheOrchestrator.endsWith(' Last, show retro.markdown as it is: notes on the workflow, not the user\'s project.'))
    assert.equal(phases.at(-1), 'Retro')
  }
  for (const native of [false, true]) {
    const { result, calls, phases } = await run({ native, args: { retro: false } })
    assert.equal(result.status, 'done')
    assert.ok(!calls.some(c => c.kind === 'retro'))
    assert.ok(!calls.some(c => 'process' in c.schema.properties), 'no process field without a retro')
    assert.equal(result.retro, undefined)
    assert.ok(!phases.includes('Retro'))
  }
  // A run setup stopped before it made a run directory has nothing to review.
  const { result, calls } = await run({ setup: { status: 'needs-user', error: 'Conflicting requirements.', questions: ['Which one?'] } })
  assert.equal(result.status, 'needs-user')
  assert.ok(!calls.some(c => c.kind === 'retro'))
})

test('pair repeatedly fixes both stages, retaining findings until reviewer closure', async () => {
  const { result, calls } = await run({ review: (r, n) => {
    if (n === 1) r.findings = [major('Design omits an edge case.')]
    if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The design now covers the boundary.' }]
    if (n === 3) r.findings = [finding('Implementation misses the boundary.')]
    if (n === 4) r.findings = [finding('Another case needs a regression test.')]
    if (n === 5) r.resolutions = ['P2', 'P3'].map(id => ({ id, status: 'fixed', evidence: 'Inspected code and regression tests.' }))
    return r
  } })
  assert.equal(result.status, 'done')
  assert.equal(result.reviews.length, 5)
  assert.ok(result.findings.every(f => f.status === 'fixed'))
  assert.equal(calls.filter(c => c.kind === 'author').length, 5)
  assert.equal(result.final.snapshotTree, '3'.repeat(40))
})

test('author claims and omission cannot close findings; unchanged work stalls', async () => {
  const { result } = await run({ sameTree: true, author: a => ({ ...a, addressed: [{ id: 'P1', action: 'changed', response: 'Fixed.', evidence: 'Trust me.' }] }),
    review: (r, n) => { if (n === 2) r.findings = [finding('Still broken.')]; return r } })
  assert.equal(result.status, 'blocked')
  assert.match(result.stopReason, /stalled/)
  assert.equal(result.findings[0].status, 'open')
})

test('a clean review cannot hide failing or missing verification', async () => {
  for (const ran of [true, false]) {
    const { result } = await run({ args: { maxReviews: 3 }, measure: m => ({ ...m, suite: { ...m.suite, ran, passed: false } }) })
    assert.notEqual(result.final.readiness.state, 'ready')
    assert.match(result.stopReason, ran ? /budget exhausted/ : /verification evidence remains incomplete/)
    assert.ok([...result.final.readiness.blocked, ...result.final.readiness.incomplete].some(s => /verification/i.test(s)))
  }
})

test('failed, incomplete, stale and unsupported reviews cannot approve', async () => {
  for (const change of [() => null, r => ({ ...r, complete: false }), r => ({ ...r, version: 'old' }),
    r => ({ ...r, resolutions: [{ id: 'P99', status: 'fixed', evidence: 'Invented ID.' }] }),
    r => ({ ...r, criteria: [] }), r => ({ ...r, criteria: [r.criteria[0], r.criteria[0]] })]) {
    const { result } = await run({ args: { maxReviews: 2 }, review: change })
    assert.notEqual(result.final.readiness.state, 'ready')
    assert.notEqual(result.status, 'done')
  }
})

test('measurement failure and a mismatched snapshot never reach code review', async () => {
  for (const native of [false, true]) for (const change of [m => ({ ...m, status: 'error', error: 'Gate unavailable.' }), m => ({ ...m, snapshot: { ...m.snapshot, ref: 'other-ref' } }),
    m => ({ ...m, snapshot: { ...m.snapshot, diff: '/elsewhere/A.diff' } }), m => ({ ...m, snapshot: { ...m.snapshot, tree: 'not-a-tree' } }),
    m => ({ ...m, suite: { ...m.suite, command: 'true' } }), () => { throw new Error('Transport failed') }]) {
    const { result, calls } = await run({ native, measure: change })
    assert.equal(result.status, 'failed', String(change))
    assert.equal(calls.filter(c => c.kind === 'review').length, 1)
    assert.notEqual(result.final.readiness.state, 'ready')
  }
  // The runtime's full record is cut to the engine's view; a gap in it becomes an empty value the
  // checks reject, never a default that passes.
  for (const change of [() => ({ status: 'running' }), m => ({ ...m, status: 'failed' }), ({ snapshot, ...m }) => m, m => ({ ...m, snapshot: { ref: m.snapshot.ref } })]) {
    const { result, calls } = await run({ measure: change })
    assert.equal(result.status, 'failed', String(change))
    assert.equal(calls.filter(c => c.kind === 'review').length, 1)
  }
})

// The native transport retyped the whole record, output tails included (about 22k characters, 1-3
// minutes of Opus output a measurement). It now copies the helper's brief result; the tails stay in
// the job's status.json, which the author and reviewer prompts name.
test('the native transport copies the brief measurement and both hosts see the same one', async () => {
  const seen = {}
  for (const native of [true, false]) {
    const { result, calls } = await run({ native })
    const measure = calls.find(c => c.kind === 'measure')
    if (native) {
      assert.match(measure.prompt, /dark-factory measure .* --brief --max-wait 5\n/)
      assert.match(measure.prompt, /dark-factory wait .* --brief --max-wait 5 until/)
      assert.equal(measure.model, 'opus')
      const record = measure.schema.properties.replay.properties.records.items.properties
      for (const key of ['tail', 'cwd', 'logSha256']) assert.ok(!(key in record), key)
      assert.ok(!('tail' in measure.schema.properties.suite.properties))
    } else assert.equal(measure, undefined)
    const code = calls.filter(c => c.kind === 'review').at(-1)
    assert.ok(code.prompt.includes("read that in the helper's full record, /repo/.council/pair-test/jobs/measure-A-pair-code-2/status.json,"))
    assert.ok(!code.prompt.includes('raw output') && !code.prompt.includes('logSha256') && !code.prompt.includes('/scratch/'))
    seen[native] = { suite: result.final.suite, replay: result.final.replay, prompt: code.prompt.match(/^\{"status".*$/m)[0] }
  }
  assert.deepEqual(seen[true], seen[false])
  assert.deepEqual(seen[true].suite, { ran: true, passed: true, command: 'node test.cjs', failureKind: '', log: '/repo/.council/pair-test/logs/suite-A-pair-code-2.log', overrides: {} })
  const { calls } = await run({ native: true, review: (r, n) => { if (n === 2) r.findings = [finding('Cover the boundary.')]; return r } })
  const authors = calls.filter(c => c.kind === 'author')
  assert.ok(authors[2].prompt.includes('The measurement leaves out what each execution printed: read it in /repo/.council/pair-test/jobs/measure-A-pair-code-2/status.json,'))
  assert.ok(!authors[0].prompt.includes('The measurement leaves out') && !authors[1].prompt.includes('The measurement leaves out'), 'no measurement before the first code turn')
})

test('the helper prints the same brief measurement the engine reads', async () => {
  const { calls } = await run({ native: true })
  const schema = calls.find(c => c.kind === 'measure').schema
  const full = helperRecord(measurement('pair-code-2', '1'.repeat(40)))
  delete full.replay.records[0].reused
  full.replay.records[1].exitCode = null
  delete full.suite.failureKind
  full.replay.changes = [{ status: 'M', path: 'tests/changed.cjs' }]
  const dir = mkdtempSync(join(tmpdir(), 'pair-brief-'))
  mkdirSync(join(dir, 'jobs', 'measure-A-pair-code-2'), { recursive: true })
  writeFileSync(join(dir, 'jobs', 'measure-A-pair-code-2', 'status.json'), JSON.stringify(full))
  const cli = fileURLToPath(new URL('plugins/dark-factory/bin/dark-factory', root))
  const brief = () => JSON.parse(execFileSync(cli, ['wait', '--run-dir', dir, '--job', 'measure-A-pair-code-2', '--brief', '--max-wait', '0'], { encoding: 'utf8' }).trim().split('\n').at(-1))
  let printed = brief()
  validateResult(printed, schema)
  assert.deepEqual(printed, L.pairMeasurementView(null, full, schema))
  assert.equal(printed.replay.records[0].reused, false)
  assert.equal(printed.replay.records[1].exitCode, 0)
  assert.equal(printed.replay.changes[0].previousPath, '')
  assert.deepEqual(printed.suite.overrides, [])
  assert.ok(JSON.stringify(full).length > JSON.stringify(printed).length)
  // verification.json's explicit env, sorted by name, without the base environment.
  full.verification = { command: 'node test.cjs', env: { ZED: '1', ALPHA: 'x' }, baseEnv: { HOME: '/home/someone', PATH: '/usr/bin' } }
  writeFileSync(join(dir, 'jobs', 'measure-A-pair-code-2', 'status.json'), JSON.stringify(full))
  printed = brief()
  validateResult(printed, schema)
  assert.deepEqual(printed, L.pairMeasurementView(null, full, schema))
  assert.deepEqual(printed.suite.overrides, [{ name: 'ALPHA', value: 'x' }, { name: 'ZED', value: '1' }])
  assert.ok(!JSON.stringify(printed).includes('/home/someone'))
})

// On the standalone runtime setup is a sandboxed model turn (a Codex seat on the Codex host), where
// a refused socket bind fails a gate that passes outside it. The runner measures the base itself.
const designAuthor = calls => calls.find(c => c.kind === 'author').prompt
const RUNNER_PASSED = "The runner ran the verification command on the base revision, outside any model's sandbox, and it passed."

test('standalone pair takes a passing baseline from the runner, not from setup', async () => {
  const { result, calls, baselines, events, measurements } = await run({ setup: { baselinePasses: false, baselineNote: 'setup saw EPERM' } })
  assert.equal(result.status, 'done')
  assert.deepEqual(baselines, [{ run: { runId: 'pair-test', runDir: '/repo/.council/pair-test', repoRoot: '/repo', head: 'b'.repeat(40), room: '/repo/.council/pair-test/room' }, seat: 'A', label: 'base' }])
  assert.ok(!('replay' in baselines[0]))
  assert.deepEqual(events.slice(0, 4), ['setup', 'measure:base', 'spec', 'author'])
  assert.deepEqual(calls.map(c => c.kind), ['setup', 'spec', 'author', 'review', 'author', 'review', 'retro'], 'no model turn measures the base')
  assert.ok(designAuthor(calls).includes(RUNNER_PASSED))
  assert.ok(!calls.some(c => c.prompt.includes('setup saw EPERM')))
  assert.deepEqual(measurements.map(m => m.label), ['pair-code-2'])
  assert.equal(result.final.snapshotRef, 'refs/council/pair-test/A-pair-code-2')
  // No verification command: nothing to measure.
  const none = await run({ setup: { verify: '', baselinePasses: false } })
  assert.equal(none.baselines.length, 0)
  assert.ok(!designAuthor(none.calls).includes('base revision'))
})

// The design stage leaves the full gate alone but may run focused checks: without them an author
// proved its tests through reflection, and could not show a planned test failing on base.
test('the design stage bans only the full verification command, not focused checks', async () => {
  for (const native of [false, true]) {
    const { calls } = await run({ native })
    const author = designAuthor(calls), review = calls.find(c => c.kind === 'review').prompt
    for (const prompt of [author, review]) {
      assert.ok(prompt.includes("Don't run that full command during the design stage."), `native ${native}`)
      assert.ok(!prompt.includes('or the checks in it, during the design stage'), `native ${native}`)
      assert.ok(prompt.includes('a single test file or filter, one analyser on the files in question'), `native ${native}`)
    }
    assert.ok(author.includes("prototype code run against the existing tests from a scratch copy in this turn's probes directory"))
    assert.ok(author.includes('that a planned test fails on base or that a filter selects the intended tests'))
    assert.ok(author.includes('Change no tracked file in the worktree until implementation.'))
    assert.ok(review.includes('or a probe in your own checkout.') && !review.includes('scratch copy'))
  }
})

test('standalone pair reports a failing runner baseline to the existing baseline handling', async () => {
  const long = n => 'x'.repeat(n)
  const tail = Array.from({ length: 12 }, (_, i) => `PHPUnit line ${i}: some  output\twith   spaces`).join('\n') + '\nFAILURES! Tests: 3, Failures: 1'
  const flatTail = tail.replace(/\s+/g, ' ').trim()
  assert.ok(tail.length > 400)
  const failing = (suite, extra = {}) => m => ({ ...m, ...extra, suite: { ...m.suite, ...suite } })
  const cases = [
    ['exit', failing({ passed: false, exitCode: 1, tail }),
      `the verification command exited 1; failing tail: …${flatTail.slice(flatTail.length - (300 - 'the verification command exited 1'.length - 16) + 1)}`],
    ['mismatch', failing({ command: long(500), tail: 'boom\nFAILURES!' }),
      `${`the baseline ran ${long(500)}`.slice(0, 119)}…; failing tail: boom FAILURES!`],
    ['error', m => ({ ...m, status: 'error', error: long(500), suite: undefined }),
      `${`the baseline measurement failed: ${long(500)}`.slice(0, 299)}…`],
    ['thrown', () => { throw new Error('helper vanished') }, 'the baseline measurement failed: helper vanished'],
    ['not run', failing({ ran: false, passed: false, failureKind: 'infrastructure', tail: '' }), 'the verification command did not run (infrastructure)'],
    ['timeout', failing({ passed: false, timedOut: true, exitCode: -9, tail: '' }), 'the verification command timed out'],
  ]
  for (const [name, baseline, note] of cases) {
    const { result, calls, baselines } = await run({ baseline, setup: { baselinePasses: true } })
    assert.equal(baselines.length, 1, name)
    const prompt = designAuthor(calls)
    const match = prompt.match(/and it failed: (.*?)\. Don't run that full command/)
    assert.ok(match, name)
    const shown = match[1]
    assert.ok(shown.length <= 300 && !shown.includes('\n'), name)
    assert.equal(shown, note, name)
    if (name === 'exit') assert.ok(shown.startsWith('the verification command exited 1; failing tail: …') && shown.endsWith('FAILURES! Tests: 3, Failures: 1'))
    if (name === 'mismatch') assert.ok(shown.indexOf('; failing tail: ') === 120 && shown[119] === '…' && shown.endsWith('; failing tail: boom FAILURES!'))
    if (name === 'error') assert.ok(shown.length === 300 && shown.endsWith('…') && !shown.includes('failing tail'))
    assert.equal(calls.filter(c => c.kind === 'author').length, 2, `${name}: the run continues to the author`)
    assert.equal(result.status, 'done', name)
  }
  // The rule and the limit, unit by unit.
  const S = L.newState(L.parsePairConfig({ task: 'x', host: 'codex' }))
  S.verify = 'node test.cjs'
  const record = suite => ({ status: 'done', suite: { ran: true, passed: true, command: 'node test.cjs', exitCode: 0, timedOut: false, tail: 'OK', ...suite } })
  assert.equal(L.pairBaselineResult(S, record({})), true)
  assert.deepEqual([S.baselineOk, S.baselineNote], [true, ''])
  assert.equal(L.pairBaselineResult(S, null), false)
  assert.equal(S.baselineNote, 'the baseline measurement returned nothing')
  for (const [m, note] of cases.slice(0, 2).map(([, f, n]) => [f(record({})), n]).concat(
    [[record({ passed: false, exitCode: 1, tail: '' }), 'the verification command exited 1']])) {
    assert.equal(L.pairBaselineResult(S, m), false)
    assert.equal(S.baselineNote, note)
  }
  for (const [reason, t] of [[long(600), ''], [long(600), long(600)], ['short', long(600)], ['a\n b', 'c\n\n d']]) {
    const note = L.pairBaselineNote(reason, t)
    assert.ok(note.length <= 300 && !note.includes('\n'), `${reason.length} ${t.length}`)
  }
  assert.equal(L.pairBaselineNote(long(600), '').length, 300)
  assert.equal(L.pairBaselineNote('a\n b', 'c\n\n d'), 'a b; failing tail: c d')
  assert.ok(L.pairBaselineNote(long(600), long(600)).endsWith('x'.repeat(163)))
  S.verify = ''
  assert.equal(L.pairBaselineResult(S, null), true)
})

test("native pair keeps setup's baseline and measures only the code", async () => {
  const failed = await run({ native: true, setup: { baselinePasses: false, baselineNote: 'Gate fails at base: 2 failures.' } })
  assert.equal(failed.calls[2].kind, 'author')
  assert.ok(!failed.calls.some(c => c.kind === 'measure' && /--label 'base'/.test(c.prompt)))
  assert.equal(failed.measurements.length, 1)
  assert.equal(failed.measurements[0].label, 'pair-code-2')
  assert.ok(failed.calls[2].prompt.includes('Setup ran the verification command on the base revision, and it failed: Gate fails at base: 2 failures.'))
  assert.ok(failed.calls[1].prompt.includes('`node test.cjs`, run from the root of a worktree. At the starting commit it fails: Gate fails at base: 2 failures.'))
  const passed = await run({ native: true, setup: { baselinePasses: true } })
  assert.equal(passed.calls[2].kind, 'author')
  assert.equal(passed.measurements.length, 1)
  assert.ok(passed.calls[2].prompt.includes('Setup ran the verification command on the base revision, and it passed.'))
})

test('only the standalone pair setup prompt hands the baseline to the runner', async () => {
  const standalone = (await run()).calls[0].prompt
  const S = L.newState(L.parsePairConfig({ task: 'Implement the behavior', repo: '/repo', host: 'codex' }))
  S.pair = L.newPairState()
  const unflagged = L.pairSetupPrompt(S)
  const replaced = unflagged
    .replace('Store sandbox-compatible execution settings as explicit string overrides in <runDir>/verification.json: {"env": {"VARIABLE": "value"}}.',
      'Write <runDir>/verification.json with the explicit string overrides the command needs in any environment: {"env": {"VARIABLE": "value"}}, or {"env": {}} when it needs none.')
    .replace('Preflight the exact command through neutral measurement below, including worker/socket/cache restrictions; shell-local exports are insufficient.',
      "Don't run or measure the command yourself: after you return, the runner measures the baseline in a disposable checkout outside your sandbox, with these overrides. Don't add overrides, PATH wrappers or debug flags for failures you see only inside your own sandbox, such as a refused socket bind or blocked network access.")
    .replace(/Then measure the baseline: dark-factory measure --run-dir <runDir> --seat A --label base \(if it prints status "running", poll with dark-factory wait --run-dir <runDir> --job measure-A-base\)\. Set baselinePasses to suite\.passed\. If the suite fails or doesn't run at baseline, put the reason and the failing tail in baselineNote\./,
      "Don't measure the baseline: the runner measures it outside your sandbox after you return, and its result replaces baselinePasses and baselineNote. Set baselinePasses to false and baselineNote to \"\".")
  assert.notEqual(replaced, unflagged)
  assert.equal(standalone, replaced)
  assert.doesNotMatch(standalone, /measure --run-dir/)
  assert.match(standalone, /the runner measures it outside your sandbox after you return/)
  assert.match(standalone, /Don't add overrides, PATH wrappers or debug flags for failures you see only inside your own sandbox, such as a refused socket bind/)
  assert.match(standalone, /Write it to <runDir>\/verify\.sh as just the command/)
  assert.match(standalone, /Write <runDir>\/verification\.json with the explicit string overrides/)
  const native = (await run({ native: true })).calls[0].prompt
  assert.match(native, /Then measure the baseline: dark-factory measure --run-dir <runDir> --seat A --label base /)
  assert.match(native, /Store sandbox-compatible execution settings/)
  assert.doesNotMatch(native, /runner measures/)
})

test('pair results report the verification overrides the gate ran with, without changing readiness', async () => {
  const line = names => `Verification overrides: the gate ran with explicit environment overrides from verification.json: ${names}.`
  for (const native of [false, true]) {
    const { result } = await run({ native })
    assert.deepEqual(result.final.suite.overrides, {})
    assert.deepEqual(result.summary.final.suite.overrides, {})
    assert.ok(!result.report.markdown.includes('Verification overrides'))
    assert.deepEqual([result.status, result.final.readiness.state], ['done', 'ready'])
  }
  const codex = await run({ record: r => ({ ...r, verification: { command: 'node test.cjs', env: { PHPSTAN_FLAGS: '--debug', PATH: '/run/bin:/usr/bin' }, baseEnv: { HOME: '/home/someone' } } }) })
  assert.deepEqual(codex.result.final.suite.overrides, { PATH: '/run/bin:/usr/bin', PHPSTAN_FLAGS: '--debug' })
  assert.ok(!JSON.stringify(codex.result.final.suite).includes('/home/someone'))
  assert.ok(codex.result.report.markdown.split('\n\n').includes(line('PATH, PHPSTAN_FLAGS')))
  assert.deepEqual(codex.result.summary.final.suite.overrides, { PATH: '/run/bin:/usr/bin', PHPSTAN_FLAGS: '--debug' })
  assert.deepEqual([codex.result.status, codex.result.final.readiness.state], ['done', 'ready'])
  const native = await run({ native: true, measure: m => ({ ...m, suite: { ...m.suite, overrides: [{ name: 'PHPSTAN_FLAGS', value: '--debug' }] } }) })
  assert.deepEqual(native.result.final.suite.overrides, { PHPSTAN_FLAGS: '--debug' })
  assert.ok(native.result.report.markdown.split('\n\n').includes(line('PHPSTAN_FLAGS')))
  assert.deepEqual([native.result.status, native.result.final.readiness.state], ['done', 'ready'])
})

test('budget exhaustion after design approval cannot report unbuilt work as ready', async () => {
  // With maxReviews 2 the design asks the user after one review; continued, it spends the last.
  const { result } = await run({ args: { maxReviews: 2, clarifications: [{ id: 'Q1', answer: 'Keep the scope.' }] }, review: (r, n) => {
    if (n === 1) r.findings = [major('Missing design detail.')]
    else r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The revised design covers it.' }]
    return r
  } })
  assert.equal(result.status, 'blocked')
  assert.equal(result.final.snapshotRef, null)
  assert.notEqual(result.final.readiness.state, 'ready')
})

test('code findings can reopen design review without being closed by a plan', async () => {
  const { result, calls } = await run({ review: (r, n) => {
    if (n === 2) { r.findings = [finding('Approach cannot handle streaming.')]; r.requiresDesignRevision = true }
    if (n === 4) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The new implementation handles streams.' }]
    return r
  } })
  assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'code', 'design', 'code'])
  assert.equal(result.status, 'done')
  assert.equal(result.findings[0].history[0].review, 4)
  assert.equal(calls.filter(c => c.kind === 'review')[2].checkout, 'A-pair-code-2', 'revised design review sees current implementation')
})

test('design: false and --no-design skip the design stage; anything else is refused', () => {
  assert.equal(L.parsePairConfig('Implement it').pairOptions.design, true)
  assert.equal(L.parsePairConfig({ task: 'x', design: false }).pairOptions.design, false)
  for (const text of ['--no-design Write the plan', '--author astra --no-design --max-reviews 4 Write the plan', '--no-design --author astra Write the plan']) {
    const c = L.parsePairConfig(text)
    assert.equal(c.pairOptions.design, false, text)
    assert.equal(c.task, 'Write the plan', text)
  }
  assert.equal(L.parsePairConfig('--author astra Write --no-design notes').task, 'Write --no-design notes', 'only leading flags')
  assert.equal(L.parseArgs('--no-design Write the plan').task, '--no-design Write the plan', 'the switch is Pair-only')
  for (const design of ['false', 0, null]) assert.throws(() => L.parsePairConfig({ task: 'x', design }), /design must be true or false/)
  const factory = L.factoryPairConfig({ raw: { task: 'x', strategy: 'pair', pair: { design: false } }, roles: {} })
  assert.equal(factory.pairOptions.design, true, 'factory always designs first')
  // --no-retro is the string form of retro: false, also a Pair-only switch.
  assert.equal(L.parsePairConfig('Implement it').retro, true)
  for (const text of ['--no-retro Write the plan', '--no-design --no-retro Write the plan', '--author astra --no-retro --max-reviews 4 Write the plan']) {
    const c = L.parsePairConfig(text)
    assert.equal(c.retro, false, text)
    assert.ok(!c.roles.retro, text)
    assert.equal(c.task, 'Write the plan', text)
  }
  assert.equal(L.parsePairConfig({ task: 'x', retro: false }).retro, false)
  assert.equal(L.parseArgs('--no-retro Write the plan').task, '--no-retro Write the plan', 'the switch is Pair-only')
  assert.match(L.executionPlan({ ...L.parsePairConfig({ task: 'x', design: false }), controls: {} }).effort, /no design stage/)
})

test('without a design stage the author writes the deliverable and review starts at the measured snapshot', async () => {
  for (const native of [false, true]) {
    const { result, calls, measurements, phases } = await run({ native, args: { design: false } })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.equal(result.delivery.status, 'pending')
    assert.deepEqual(result.reviews.map(r => r.stage), ['code'])
    assert.ok(!phases.includes('Design') && !phases.includes('Review design'))
    const authors = calls.filter(c => c.kind === 'author'), reviews = calls.filter(c => c.kind === 'review')
    assert.equal(authors.length, 1)
    assert.equal(reviews.length, 1)
    assert.equal(authors[0].label, 'pair-code-1')
    assert.equal(result.final.snapshotRef, 'refs/council/pair-test/A-pair-code-1')
    assert.equal(measurements.length, 1)
    assert.deepEqual(measurements[0].replay, { testRoots: ['tests'], mapping: mapping() })
    assert.deepEqual(result.testContract, contract())
    assert.match(authors[0].prompt, /This run skips the design stage: write the deliverable itself/)
    assert.ok(!/approved design|reviewed design|# Current design/.test(authors[0].prompt))
    assert.match(reviews[0].prompt, /no one has reviewed the test contract above/)
    assert.ok(!/approved design|# Design\n|return the author to design review/.test(reviews[0].prompt))
    assert.match(reviews[0].prompt, /^Version: code:1{40}:[0-9a-f-]+$/m)
  }
})

test('without a design stage a design-revision request stays at the code stage', async () => {
  const { result, calls } = await run({ args: { design: false }, review: (r, n) => {
    if (n === 1) { r.findings = [finding('The approach cannot handle streaming.')]; r.requiresDesignRevision = true }
    if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The reworked implementation handles streams.' }]
    return r
  } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.reviews.map(r => r.stage), ['code', 'code'])
  assert.deepEqual(calls.filter(c => c.kind === 'author').map(c => c.label), ['pair-code-1', 'pair-code-2'])
  assert.match(calls.filter(c => c.kind === 'author')[1].prompt, /"requiresDesignRevision":true/)
})

test('without a design stage the author owns the contract: corrected once, kept when omitted, revisable', async () => {
  let authors = 0
  const corrected = await run({ args: { design: false }, author: a => { if (++authors === 1) a.testContract.checks[0].boundaries = ''; return a } })
  assert.equal(corrected.result.status, 'done')
  assert.deepEqual(corrected.calls.filter(c => c.kind === 'author').map(c => c.label), ['pair-code-1', 'pair-code-1-corrected'])
  assert.match(corrected.calls.filter(c => c.kind === 'author')[1].prompt, /could not accept your test contract, replay mapping or readings/)
  assert.match(corrected.result.notes.join(' '), /one author correction/)
  const refused = await run({ args: { design: false }, author: a => { a.testContract.checks[0].boundaries = ''; return a } })
  assert.equal(refused.result.status, 'blocked')
  assert.equal(refused.result.reviews.length, 0)
  assert.equal(refused.measurements.length, 0)
  authors = 0
  const kept = await run({ args: { design: false }, author: a => { if (++authors > 1) a.testContract = { testRoots: [], checks: [] }; return a },
    review: (r, n) => { if (n === 1) r.findings = [finding('Cover the boundary.')]; else r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Covered.' }]; return r } })
  assert.equal(kept.result.status, 'done')
  assert.deepEqual(kept.result.testContract, contract())
  const keptReviews = kept.calls.filter(c => c.kind === 'review')
  assert.match(keptReviews[0].prompt, /No review has challenged this contract yet\. Return exactly one structured challenge per criterion/)
  assert.match(keptReviews[1].prompt, /Return challenges=\[\] during code review\./, 'an unchanged contract is not challenged again')
  // A contract-only revision on the same tree is a new version, not a stall.
  authors = 0
  const revised = await run({ sameTree: true, args: { design: false }, author: a => { if (++authors > 1) a.testContract.checks[0].boundaries = 'Zero, one and the adjacent value.'; return a },
    review: (r, n) => { if (n === 1) r.findings = [finding('The boundary check omits one.')]; else r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The contract now covers one.' }]; return r } })
  assert.equal(revised.result.status, 'done')
  assert.equal(revised.result.testContract.checks[0].boundaries, 'Zero, one and the adjacent value.')
  const versions = revised.calls.filter(c => c.kind === 'review').map(c => c.prompt.match(/^Version: (.+)$/m)[1])
  assert.notEqual(versions[0], versions[1])
  assert.ok(revised.calls.filter(c => c.kind === 'review').every(c => /No review has challenged this contract yet/.test(c.prompt)), 'a changed contract is challenged again')
})

test('without a design stage a code review of a new contract must challenge every criterion', async () => {
  for (const native of [false, true]) {
    // Missing, then supplied on the one correction: the review counts once and the run completes.
    const corrected = await run({ native, args: { design: false }, review: (r, n) => ({ ...r, challenges: n === 1 ? [] : r.challenges }) })
    assert.equal(corrected.result.status, 'done')
    const reviews = corrected.calls.filter(c => c.kind === 'review')
    assert.equal(reviews.length, 2)
    assert.match(reviews[1].prompt, /This code review needs exactly one challenge for each acceptance criterion/)
    assert.deepEqual(corrected.result.reviews.map(r => r.stage), ['code'])
    assert.match(corrected.result.notes.join(' '), /one reviewer correction/)
  }
  for (const change of [() => [], c => [c[0], c[0]], c => [{ ...c[0], rejectingCheckIds: ['missing'] }], c => [{ ...c[0], wrongImplementation: ' ' }]]) {
    const { result, calls } = await run({ args: { design: false }, review: r => ({ ...r, challenges: change(r.challenges) }) })
    assert.equal(result.status, 'blocked', String(change))
    assert.match(result.stopReason, /challenge/i)
    assert.equal(calls.filter(c => c.kind === 'review').length, 2, 'one bounded correction before stopping')
    assert.equal(result.reviews.length, 0)
    assert.notEqual(result.final.readiness.state, 'ready')
  }
  // A stray check beside a covering one is trimmed, as in design review, without a correction.
  const trimmed = await run({ args: { design: false }, review: r => { r.challenges[0].rejectingCheckIds = ['T1', 'T9']; return r } })
  assert.equal(trimmed.result.status, 'done')
  assert.equal(trimmed.calls.filter(c => c.kind === 'review').length, 1)
})

test('dirty trees, absent references and missing criteria stop before author turns', async () => {
  for (const fixture of [{ dirty: [' M source.js'] }, { criteria: [] }, { refs: [{ source: '/plan', path: '/outside/plan', inWorktrees: false }] }]) {
    const { result, calls } = await run({ setup: fixture })
    assert.equal(result.status, 'blocked')
    assert.equal(calls.filter(c => c.kind === 'author').length, 0)
  }
  const { result } = await run({ args: { allowDirty: true }, setup: { dirty: [' M source.js'] } })
  assert.equal(result.status, 'done')
})

// A task that tells the author to apply a stashed patch first ran with a baseline measured without
// it and reviewers whose checkout lacked it. Setup stops instead, and the user commits the changes.
test('a task that builds on changes absent from HEAD stops at setup and asks for a commit', async () => {
  const error = 'The task says "BASELINE FIRST: git apply /tmp/fix.patch" before starting.'
  for (const options of [{}, { native: true }, { factory: true, abCase: 'needs-commit', abHosts: ['hosted'] },
    { native: true, factory: true, abCase: 'needs-commit', abHosts: ['native'] }, { args: { allowDirty: true } }]) {
    const why = JSON.stringify(options)
    const { result, calls, events } = await run({ ...options, setup: { status: 'needs-commit', error, runDir: '', runId: '', repoRoot: '', head: '', criteria: [], verify: '' } })
    const setupPrompt = calls.find(c => c.kind === 'setup').prompt
    assert.ok(setupPrompt.includes('Before step 2 creates the run, check that the work starts from HEAD.'), why)
    assert.ok(setupPrompt.includes('return status "needs-commit"'), why)
    assert.equal(result.status, 'blocked', why)
    assert.ok(result.stopReason.startsWith('The task builds on changes that are not in HEAD (The task says "BASELINE FIRST: git apply /tmp/fix.patch" before starting.).'), why)
    assert.match(result.stopReason, /Commit them first \(a work-in-progress commit on the branch is fine; it can be squashed after delivery\), then rerun\./, why)
    assert.match(result.stopReason, /Don't stash them and hand the run a patch, diff or stash to apply\./, why)
    assert.doesNotMatch(result.stopReason, /Tracked working-tree changes|allowDirty/, why)
    assert.ok(!('resumable' in result), why)
    assert.deepEqual(calls.filter(c => !['intake', 'record'].includes(c.kind)).map(c => c.kind), ['setup'], `${why}: nothing runs after setup`)
    assert.ok(!events.includes('measure:base'), why)
  }
  // Without detail the reason still says what to do.
  const bare = await run({ setup: { status: 'needs-commit', error: '' } })
  assert.ok(bare.result.stopReason.startsWith('The task builds on changes that are not in HEAD. Worktrees'))
})

test('author questions and failures return unresolved results without inventing review approval', async () => {
  for (const status of ['needs-user', 'blocked']) {
    const { result } = await run({ author: a => ({ ...a, status, questions: ['Which compatibility behavior is required?'] }) })
    assert.equal(result.status, status)
    assert.equal(result.questions.length, 1)
    assert.notEqual(result.final.readiness.state, 'ready')
    assert.match(result.report.markdown, /\n\nQuestions for the user \(answer each under its ID\):\n\n- Q1 \(about none\): Which compatibility behavior is required\?$/)
  }
  const { result } = await run({ author: () => null })
  assert.equal(result.status, 'failed')
  assert.doesNotMatch(result.report.markdown, /Questions for the user/)
  assert.doesNotMatch((await run({})).result.report.markdown, /Questions for the user/)
})

test('pair prompts have reviewed golden coverage', async () => {
  let authors = 0
  const { calls } = await run({ native: true, setup: { liveChecks: [liveCheck()] }, author: a => ({ ...a, readings: ++authors === 1 ? [reading()] : [] }), review: (r, n) => {
    if (n === 1) {
      r.findings = [major('Cover the boundary case.')]
      r.rulings = [{ id: 'R1', ruling: 'accepted', evidence: 'The task names no other environment; the minimum keeps its intent.' }]
    }
    if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The boundary appears in the design.' }]
    return r
  } })
  const dir = new URL('test/golden/pair/', root)
  if (process.env.UPDATE_GOLDEN) mkdirSync(dir, { recursive: true })
  for (const [i, call] of calls.entries()) {
    const file = new URL(`${i}-${call.kind}.txt`, dir)
    const value = call.prompt.replace(/\n*$/, '\n')
    if (process.env.UPDATE_GOLDEN) writeFileSync(file, value)
    else assert.equal(value, readFileSync(file, 'utf8'), `Prompt changed: ${fileURLToPath(file)}`)
  }
})

test('the report tells the run in order, with the author\'s disputes and how they ended', async () => {
  let authors = 0
  const { result } = await run({ native: true, author: a => ++authors === 2
    ? { ...a, addressed: [{ id: 'P1', action: 'changed', response: 'Added the boundary to the design.', evidence: 'design step 2' },
      { id: 'P2', action: 'disputed', response: 'The cache is per request, so it cannot go stale.', evidence: 'src/cache.js:4' }] }
    : authors === 6 ? { ...a, addressed: [{ id: 'P4', action: 'changed', response: 'Renamed tmp to total.', evidence: 'src/sum.js:3' }] }
    : a, review: (r, n) => {
    if (n === 1) r.findings = [minor('Cover the boundary case.'), finding('The cache can go stale.')]
    if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Step 2 covers it.' }, { id: 'P2', status: 'refuted', evidence: 'The cache is built per request.' }]
    if (n === 3) { r.findings = [finding('The helper drops the last item.')]; r.criteria[0].status = 'partial' }
    if (n === 4) r.resolutions = [{ id: 'P3', status: 'open', evidence: 'Still loops to length - 1.' }]
    if (n === 5) { r.resolutions = [{ id: 'P3', status: 'fixed', evidence: 'Loops to length.' }]; r.findings = [minor('Name the helper after its result.')] }
    if (n === 6) r.resolutions = [{ id: 'P4', status: 'fixed', evidence: 'Renamed.' }]
    return r
  } })
  assert.equal(result.status, 'done')
  const md = result.report.markdown
  assert.ok(md.includes('\n\nHow the run went:\n\n' + [
    '1. Setup: 1 acceptance criterion (C1); gate `node test.cjs` passing at base.',
    '2. Spec review by Codex Astra: no problems in the criteria.',
    '3. Claude Opus drafted the design.',
    '4. Design review 1/8 by Codex Astra: changes requested. New: P1 (minor) Cover the boundary case; P2 (major) The cache can go stale. Criteria all met.',
    '5. Claude Opus revised the design. Changed P1. Disputed P2: The cache is per request, so it cannot go stale.',
    '6. Design review 2/8 by Codex Astra: approved. Fixed P1. Refuted P2. Criteria all met.',
    '7. Claude Opus implemented the approved design. The gate passed on its snapshot.',
    '8. Code review 3/8 by Codex Astra: changes requested. New: P3 (major) The helper drops the last item. Criteria: C1 partial.',
    '9. Claude Opus revised the implementation. No reply to P3. The gate passed on its snapshot.',
    '10. Code review 4/8 by Codex Astra: changes requested. Still open: P3. Criteria all met.',
    '11. Claude Opus revised the implementation. No reply to P3. The gate passed on its snapshot.',
    '12. Code review 5/8 by Codex Astra: approved. Fixed P3. New: P4 (minor) Name the helper after its result. Criteria all met.',
    '13. Only minor findings are open (P4), so Claude Opus gets one polish pass.',
    '14. Claude Opus made the polish pass. Changed P4. The gate passed on its snapshot.',
    '15. Polish check by Codex Astra: confirmed. Fixed P4.',
    '16. Ready after 5 reviews of 8.',
  ].join('\n') + '\n\nPoints of interest:\n\n' + [
    '- Claude Opus disputed P2 (major, design), "The cache can go stale": The cache is per request, so it cannot go stale. Codex Astra accepted that and refuted it.',
    '- P3 (major, code) took 2 revisions before it was fixed: The helper drops the last item.',
  ].join('\n') + '\n\nMinor findings (they never block readiness; the user decides on any left open):\n\n- P4: fixed in the polish pass. Name the helper after its result.' +
    '\n\nSpecification review:\n\n- spec by Codex Astra: no problems in the criteria.\n\nP1: fixed'), md)
  assert.match(result.forTheOrchestrator, /Show the "How the run went" and "Points of interest" lists from report\.markdown as they are/)
  assert.match(result.forTheOrchestrator, /Show the "Minor findings" list too: minor findings never block readiness/)
})

test('pair prompts without a design stage have reviewed golden coverage', async () => {
  const { calls } = await run({ native: true, args: { design: false }, review: (r, n) => {
    if (n === 1) r.findings = [finding('Cover the boundary case.')]
    if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The boundary test now exists.' }]
    return r
  } })
  const dir = new URL('test/golden/pair-no-design/', root)
  if (process.env.UPDATE_GOLDEN) mkdirSync(dir, { recursive: true })
  for (const [i, call] of calls.entries()) {
    const file = new URL(`${i}-${call.kind}.txt`, dir)
    const value = call.prompt.replace(/\n*$/, '\n')
    if (process.env.UPDATE_GOLDEN) writeFileSync(file, value)
    else assert.equal(value, readFileSync(file, 'utf8'), `Prompt changed: ${fileURLToPath(file)}`)
  }
})

test('design challenges must uniquely cover every criterion with substantive valid references', async () => {
  for (const change of [() => [], c => [c[0], c[0]], c => [{ ...c[0], criterion: 'invented' }],
    c => [{ ...c[0], wrongImplementation: ' ' }], c => [{ ...c[0], rejectingCheckIds: [] }],
    c => [{ ...c[0], rejectingCheckIds: ['missing'] }], c => [{ ...c[0], rejectingCheckIds: ['T1', 'T1'] }]]) {
    const { result, measurements, calls } = await run({ review: r => ({ ...r, challenges: change(r.challenges) }) })
    assert.notEqual(result.status, 'done')
    assert.equal(measurements.length, 0)
    assert.match(result.stopReason, /challenge/i)
    assert.equal(calls.filter(c => c.kind === 'review').length, 2, 'one bounded correction before stopping')
  }
  const state = { criteria: [{ id: 'C1' }, { id: 'C2' }], pair: { testContract: contract() } }
  const inspect = { ...contract().checks[0], id: 'I1', criteria: ['C2'], kind: 'inspection', file: '', command: '',
    inspection: 'Read the API reference and compare the named parameters to the exported signature.', reason: 'A prose-only requirement.' }
  state.pair.testContract.checks.push(inspect)
  const review = { challenges: [...challenges(), { criterion: 'C2', wrongImplementation: 'Document the wrong parameter order.', rejectingCheckIds: ['I1'] }] }
  assert.equal(L.pairChallengeError(state, review), null)
  review.challenges[1].rejectingCheckIds = ['T1']
  assert.equal(L.pairChallengeError(state, review), 'Challenge C2 cites T1, which covers C1. Cite only checks whose criteria include C2: I1.')
  review.challenges[1].rejectingCheckIds = ['T1', 'I1']
  assert.deepEqual(L.pairTrimChallenges(state, review), ['C2: T1'])
  assert.deepEqual(review.challenges[1].rejectingCheckIds, ['I1'])
  assert.equal(L.pairChallengeError(state, review), null)
  assert.match(L.pairChallengeError(state, { challenges: challenges() }), /Missing: C2\./)
  state.pair.testContract.checks[2].reason = ''
  assert.match(L.pairContractError(state, state.pair.testContract), /reason/)
})

test('a rejected contract check is named with the one thing wrong with it', () => {
  const state = { criteria: [{ id: 'C1' }, { id: 'C2' }] }
  const reject = mutate => { const c = contract(); mutate(c); return L.pairContractError(state, c) }
  // A live Luna author left a preserved check's criteria empty and, told only "valid criteria", resent it.
  assert.equal(reject(c => { c.checks[0].criteria = [] }),
    `Check ${contract().checks[0].id} names no acceptance criterion. Every check lists the criterion IDs it supports in criteria; a check of preserved behaviour lists the criteria whose change it guards (C1, C2).`)
  assert.match(reject(c => { c.checks[0].criteria = ['C9'] }), /names C9, which is not an acceptance criterion; use the bare IDs \(C1, C2\)/)
  assert.match(reject(c => { c.checks[0].criteria = ['C1', 'C1'] }), /lists a criterion more than once/)
  assert.match(reject(c => { c.checks[0].boundaries = ''; c.checks[0].expected = '' }), /has an empty expected, boundaries:/)
  assert.match(reject(c => { c.checks[1] = { ...c.checks[1], id: c.checks[0].id } }), /another check already uses this id/)
  assert.match(reject(c => { c.checks[0].id = '' }), /^Check 1 needs an id/)
})

test('one invalid author contract gets corrected without spending a review or losing the design', async () => {
  for (const native of [false, true]) for (const mutate of [
    c => { c.testRoots[0].evidence = '' }, c => { c.checks[0].criteria = ['UNKNOWN'] },
    c => { c.checks[0].fixtures = ['src/helper.js'] }, c => { c.checks[0].boundaries = '' },
  ]) {
    let authors = 0
    const { result, calls } = await run({ native, author: a => { if (++authors === 1) mutate(a.testContract); return a } })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'code'])
    const turns = calls.filter(c => c.kind === 'author')
    assert.equal(turns.length, 3)
    assert.match(turns[1].prompt, /Correct the previous output/)
    assert.match(turns[1].prompt, /Implement the behavior and cover it with tests/)
    assert.notEqual(turns[0].label, turns[1].label)
    assert.match(result.notes.join(' '), /one author correction/)
  }
  const { result, calls } = await run({ author: a => { a.testContract.checks[0].boundaries = ''; return a } })
  assert.notEqual(result.status, 'done')
  assert.equal(calls.filter(c => c.kind === 'author').length, 2)
  assert.equal(result.reviews.length, 0)
})

test('malformed challenges get one fresh correction and remain subject to the turn budget', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, review: (r, n) => ({ ...r, challenges: n === 1 ? [] : r.challenges }) })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'code'])
    const reviews = calls.filter(c => c.kind === 'review')
    assert.equal(reviews.length, 3)
    assert.match(reviews[1].prompt, /Correct the previous structured review/)
    if (!native) {
      assert.ok(reviews.every(r => r.fresh))
      assert.equal(new Set(reviews.map(r => r.threadKey)).size, 3)
    }
  }
  const { result, calls } = await run({ args: { maxTurns: 3 }, author: a => { a.testContract.checks = []; return a } })
  assert.notEqual(result.status, 'done')
  assert.match(result.stopReason, /turn budget/)
  assert.equal(calls.filter(c => c.kind === 'author').length, 1)
})

test('reviewers can identify a missing rejecting check and obtain a design revision', async () => {
  for (const native of [false, true]) for (const rejection of ['criterion', 'finding', 'design']) {
    const { result, calls } = await run({ native, review: (r, n) => {
      if (n === 1) {
        r.challenges[0].rejectingCheckIds = []
        if (rejection === 'finding') r.findings = [major('The contract cannot reject the wrong boundary value.')]
        else if (rejection === 'criterion') r.criteria[0] = { criterion: 'C1', status: 'partial', note: 'No contracted check distinguishes the boundary.' }
        else { r.requiresDesignRevision = true; r.summary = 'Revise the contract to reject the wrong boundary value.' }
      }
      if (n === 2 && rejection === 'finding') r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The revised check rejects the wrong boundary.' }]
      return r
    } })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'design', 'code'])
    assert.deepEqual(result.reviews[0].challenges[0].rejectingCheckIds, [])
    assert.ok(!calls.some(c => c.prompt.includes('# Correct the previous structured review')))
    assert.equal(result.findings.length, rejection === 'finding' ? 1 : 0)
    if (rejection === 'finding') assert.equal(result.findings[0].status, 'fixed')
  }
})

test('contract identity binds design review and malformed contracts cannot pass', async () => {
  const state = { pair: { ...L.newPairState(), design: 'Design', testContract: contract() } }
  const version = L.pairVersion(state)
  state.pair.testContract.checks[0].expected = 'Different expectation'
  assert.notEqual(L.pairVersion(state), version)
  for (const mutate of [c => { c.checks = [] }, c => { c.checks.push(c.checks[0]) },
    c => { c.testRoots[0].path = '.' }, c => { c.testRoots[0].evidence = '' },
    c => { c.checks[0].file = '../source.cjs' }, c => { c.checks[0].expected = '' }]) {
    const { result } = await run({ author: a => { mutate(a.testContract); return a } })
    assert.notEqual(result.status, 'done')
  }
})

test('base fatal, pass, timeout and tool errors remain raw evidence for both reviewers', async () => {
  for (const native of [true, false]) for (const outcome of ['fatal', 'pass', 'timeout', 'tool-error', 'launch-error']) {
    const { result, calls } = await run({ native, measure: m => {
      const b = m.replay.records[0]
      if (outcome === 'fatal') b.exitCode = 255
      if (outcome === 'pass') { b.exitCode = 0; b.passed = true }
      if (outcome === 'timeout') { b.timedOut = true; b.exitCode = -9; b.signal = 9 }
      if (outcome === 'tool-error') b.exitCode = 127
      if (outcome === 'launch-error') { b.ran = false; b.hasExitCode = false; b.launchError = 'cannot spawn' }
      return m
    } })
    assert.equal(result.final.readiness.state, 'ready', outcome)
    assert.equal(result.reviews.length, 2)
    const code = calls.filter(c => c.kind === 'review').at(-1)
    assert.ok(code.prompt.includes(JSON.stringify(result.final.replay.records[0])))
    assert.match(code.prompt, /contract is a floor/)
    assert.ok(result.final.replay.records.some(r => r.side === 'base' && r.checkIds.includes('T2') && r.passed))
  }
})

test('missing replay obligations and failed final executions prevent readiness despite approval', async () => {
  for (const native of [true, false]) for (const outcome of ['wrong-base', 'missing-base', 'unscheduled-base', 'empty-base', 'empty-final', 'missing-final', 'failed-final', 'missing-mapping', 'wrong-tree', 'wrong-command', 'mutated-final']) {
    const { result } = await run({ native, args: { maxReviews: 2 }, measure: m => {
      if (outcome === 'missing-base') m.replay.records = m.replay.records.filter(r => r.side !== 'base')
      if (outcome === 'unscheduled-base') m.replay.records[0].attempted = false
      if (outcome === 'wrong-base') {
        m.replay.base = 'f'.repeat(40)
        for (const r of m.replay.records.filter(r => r.side === 'base')) r.revision = m.replay.base
      }
      if (outcome === 'empty-base') m.replay.records[0].hasExitCode = false
      if (outcome === 'empty-final') m.replay.records[1].hasExitCode = false
      if (outcome === 'missing-final') m.replay.records = m.replay.records.filter(r => r.side !== 'final')
      if (outcome === 'failed-final') { m.replay.records[1].exitCode = 1; m.replay.records[1].passed = false }
      if (outcome === 'mutated-final') m.replay.records[1].mutated = ['source.cjs']
      if (outcome === 'missing-mapping') m.replay.mapping = []
      if (outcome === 'wrong-tree') m.replay.snapshotTree = 'f'.repeat(40)
      if (outcome === 'wrong-command') m.replay.records[1].command = 'true'
      return m
    } })
    assert.notEqual(result.status, 'done', outcome)
    assert.equal(result.final.readiness.state, ['failed-final', 'mutated-final'].includes(outcome) ? 'blocked' : 'incomplete', outcome)
  }
  const { result } = await run({ args: { maxReviews: 2 }, author: a => ({ ...a, replayMapping: [] }), measure: m => {
    m.replay.mapping = []; m.replay.records = []; return m
  } })
  assert.match(result.final.readiness.incomplete.join(' '), /No replay mapping for T1/)
})

test('setup proposals preserve the original task for author and reviewer and conflicts park immediately', async () => {
  const { result, calls } = await run({ setup: { repositoryNotes: 'CHANGELOG.md:3 already has the heading. Proposal: append to it.' } })
  assert.equal(result.final.readiness.state, 'ready')
  for (const c of calls.filter(c => ['author', 'review'].includes(c.kind))) {
    assert.match(c.prompt, /# Task\n\nImplement the behavior/)
    assert.match(c.prompt, /CHANGELOG.md:3/)
  }
  assert.equal(result.task, 'Implement the behavior')
  assert.ok(!('effectiveTask' in calls[0].schema.properties))
  assert.match(calls.find(c => c.kind === 'review').prompt, /setup notes cannot waive requirements/)
  const blocked = await run({ setup: { status: 'needs-user', error: 'Two incompatible requirements.', questions: ['Which signature is required?', 'Keep\n  the old flag?'] } })
  assert.equal(blocked.result.status, 'needs-user')
  assert.deepEqual(blocked.result.questions, [{ id: 'Q1', about: 'none', kind: 'setup', question: 'Which signature is required?' },
    { id: 'Q2', about: 'none', kind: 'setup', question: 'Keep the old flag?' }])
  assert.equal(blocked.calls.filter(c => c.kind === 'author').length, 0)
  // The report asks what the stop asks, each question on one line.
  assert.match(blocked.result.report.markdown, /\n\nTwo incompatible requirements\.\n\n(.|\n)*\n\nQuestions for the user \(answer each under its ID\):\n\n- Q1 \(about none\): Which signature is required\?\n- Q2 \(about none\): Keep the old flag\?(\n|$)/)
})

test('a whole-suite preservation obligation uses exact snapshot gate evidence without a directory replay', async () => {
  const author = value => {
    value.testContract.checks.push({ ...value.testContract.checks[1], id: 'SUITE', kind: 'gate', file: '', command: 'node test.cjs' })
    return value
  }
  const { result, measurements } = await run({ author })
  assert.equal(result.final.readiness.state, 'ready', JSON.stringify(result.final.readiness))
  assert.equal(measurements.length, 1)
  assert.ok(measurements[0].replay.mapping.every(e => e.file !== 'tests'))
  for (const command of ['', 'other gate']) {
    const rejected = await run({ author: v => { author(v); v.testContract.checks.at(-1).command = command; return v } })
    assert.notEqual(rejected.result.final.readiness.state, 'ready')
    assert.equal(rejected.measurements.length, 0)
  }
})

test('invalid executable mappings stop before measurement and cannot spend another review', async () => {
  const { result, measurements } = await run({ author: v => { v.replayMapping[0].file = 'tests'; return v } })
  assert.equal(measurements.length, 0)
  assert.match(result.stopReason, /Whole-suite obligations use kind=gate/)
  assert.notEqual(result.final.readiness.state, 'ready')
})

test('clean review with missing evidence returns incomplete without another author or reviewer', async () => {
  const { result, calls, measurements } = await run({ args: { maxReviews: 8 }, measure: m => { m.replay.records = []; return m } })
  assert.equal(result.final.readiness.state, 'incomplete')
  assert.doesNotMatch(result.stopReason, /stalled/)
  assert.equal(calls.filter(c => c.kind === 'review').length, 2)
  assert.equal(calls.filter(c => c.kind === 'author').length, 2)
  assert.equal(measurements.length, 1)
})

test('infrastructure-only failure does not cycle through further author turns', async () => {
  const { result, calls } = await run({ measure: m => { m.suite.passed = false; m.suite.failureKind = 'infrastructure'; return m },
    review: (r, n) => { if (n === 2) r.findings = [finding('Gate socket infrastructure failed.')]; return r } })
  assert.match(result.stopReason, /Verification infrastructure failed/)
  assert.equal(result.reviews.length, 2)
  assert.equal(calls.filter(c => c.kind === 'author').length, 2)
})

test('a challenge citing a check for another criterion beside a covering one needs no correction', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, review: (r, n) => {
      if (n === 1) r.challenges[0].rejectingCheckIds = ['T1', 'OTHER']
      return r
    } })
    assert.equal(result.status, 'done')
    assert.equal(calls.filter(c => c.kind === 'review').length, 2)
    assert.equal(result.reviews[0].challenges[0].rejectingCheckIds.join(), 'T1')
    assert.ok(result.notes.some(n => /dropped rejecting checks .*C1: OTHER/.test(n)))
  }
})

test('a failed verification checkout stops after one code review as unverified, not as a finding', async () => {
  const error = "git worktree add failed: could not create directory of '.git/worktrees/A': Operation not permitted"
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, args: { maxReviews: 8 },
      measure: m => ({ ...m, scratchError: error, suite: { ...m.suite, ran: false, passed: false, failureKind: 'infrastructure', log: '' },
        replay: { ...m.replay, records: [] } }),
      review: (r, n) => { if (n === 2) r.criteria[0] = { criterion: 'C1', status: 'partial', note: 'The gate did not run.' }; return r } })
    const reviews = calls.filter(c => c.kind === 'review')
    assert.equal(reviews.length, 2)
    assert.match(reviews[1].prompt, /could not run because of the environment.*don't file a finding/s)
    assert.doesNotMatch(reviews[0].prompt, /could not run because of the environment/)
    assert.match(result.stopReason, /Verification infrastructure failed/)
    const ready = result.final.readiness
    assert.equal(ready.state, 'unverified')
    assert.deepEqual(ready.blocked, [])
    assert.equal(ready.infrastructure.length, 1)
    assert.ok(ready.infrastructure[0].includes('Operation not permitted'))
    assert.ok(ready.incomplete.includes('Criterion C1 is partial: The gate did not run.'))
    assert.equal(result.summary.final.readiness.state, 'unverified')
  }
  // An open finding still blocks; the infrastructure reason stays visible beside it.
  const { result } = await run({ measure: m => ({ ...m, scratchError: error, suite: { ...m.suite, ran: false, passed: false, failureKind: 'infrastructure' } }),
    review: (r, n) => { if (n === 2) r.findings = [finding('The boundary case is wrong.')]; return r } })
  assert.equal(result.final.readiness.state, 'blocked')
  assert.equal(result.final.readiness.infrastructure.length, 1)
})

test('a reviewer moving a criterion between partial and met on unchanged bytes does not defer the stall', async () => {
  const { result } = await run({ sameTree: true, args: { maxReviews: 8 }, review: (r, n) => {
    if (n === 2) r.findings = [finding('The boundary case is wrong.')]
    if (n > 2) r.resolutions = [{ id: 'P1', status: 'open', evidence: 'Still wrong.' }]
    r.criteria[0].status = n % 2 ? 'met' : 'partial'
    return r
  } })
  assert.match(result.stopReason, /stalled/)
  assert.equal(result.reviews.length, 3)
})

test('the result opens with its summary and names the cleanup command', async () => {
  const { result } = await run({})
  assert.equal(Object.keys(result)[0], 'summary')
  assert.equal(result.summary.cleanupAfterDelivery, "dark-factory cleanup --run-dir '/repo/.council/pair-test'")
  assert.match(result.forTheOrchestrator, /dark-factory cleanup --run-dir '\/repo\/\.council\/pair-test'/)
})

test('repeated identical findings retain their identity and do not defeat stall detection', async () => {
  const { result } = await run({ sameTree: true, review: r => { r.findings = [major('Resolve the same conflict.')]; return r } })
  assert.match(result.stopReason, /stalled/)
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0].id, 'P1')
})


test('unchanged unmet criteria and failed checks stall even without findings', async () => {
  for (const obligation of ['suite', 'replay']) {
    const { result } = await run({ sameTree: true, args: { maxReviews: 8 },
      review: (r, n) => { if (n > 1) r.criteria[0].status = 'unmet'; return r },
      measure: m => {
        if (obligation === 'suite') m.suite.passed = false
        if (obligation === 'replay') m.replay.records.find(r => r.side === 'final').passed = false
        return m
      } })
    assert.match(result.stopReason, /stalled.*unmet criteria or verification results/, obligation)
    assert.equal(result.reviews.length, 3, obligation)
    assert.equal(result.findings.length, 0, obligation)
    assert.notEqual(result.final.readiness.state, 'ready', obligation)
  }
})

test('changed criterion and verification outcomes count as progress on the same tree', async () => {
  for (const obligation of ['criterion', 'suite']) {
    const { result } = await run({ sameTree: true, args: { maxReviews: 8 },
      review: (r, n) => {
        if (obligation === 'criterion' && n === 2) { r.criteria[0].status = 'unmet'; r.findings = [finding('The boundary is wrong.')] }
        if (obligation === 'criterion' && n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The boundary test passes.' }]
        return r
      },
      measure: (m, n) => { if (obligation === 'suite' && n === 1) m.suite.passed = false; return m } })
    assert.equal(result.status, 'done', obligation)
    assert.equal(result.reviews.length, 3, obligation)
    assert.doesNotMatch(result.stopReason, /stalled/, obligation)
  }
})

test('reviewers can reword an existing finding through its ID without duplicating it', async () => {
  let revision = 0
  const { result } = await run({ review: (r, n) => {
    if (n === 1) r.findings = [finding('The boundary case lacks coverage.')]
    if (n === 2) r.resolutions = [{ id: 'P1', status: 'open', evidence: 'The new case still accepts a wrong upper limit.' }]
    if (n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The boundary assertion now rejects the upper-limit defect.' }]
    return r
  }, author: a => ({ ...a, design: a.design + ++revision }) })
  assert.equal(result.status, 'done')
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0].id, 'P1')
  assert.equal(result.findings[0].status, 'fixed')
})

test('setup that finds a criterion unverifiable inside the run stops before any author turn', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, setup: { unverifiable: [{ criterion: 'C1', origin: 'supplied', reason: 'Needs the deployed service to answer.' }] } })
    assert.equal(result.status, 'needs-user')
    assert.match(JSON.stringify(result.final.readiness), /cannot verify: C1 \(Needs the deployed service to answer\.\)/)
    assert.ok(result.notes.some(n => /C1 unverifiable.*Needs the deployed service/.test(n)))
    assert.equal(result.questions.length, 1)
    assert.deepEqual([result.questions[0].id, result.questions[0].about, result.questions[0].kind], ['Q1', 'C1', 'criterion'])
    assert.match(result.questions[0].question, /^C1 .*The requested behavior works.*deployed service.*Rewrite it/)
    assert.ok(result.report.markdown.includes(`\n\nQuestions for the user (answer each under its ID):\n\n- Q1 (about C1): ${result.questions[0].question}`), result.report.markdown)
    assert.equal(calls.filter(c => c.kind === 'author').length, 0)
    assert.notEqual(result.final.readiness.state, 'ready')
  }
  const { result, calls } = await run({ setup: { unverifiable: [] } })
  assert.equal(result.status, 'done')
  // On the standalone runner a Claude setup turn's sandbox refused phpstan's local port bind, and
  // setup called the gate unverifiable though the helper runs it outside that sandbox.
  assert.match(calls.find(c => c.kind === 'setup').prompt, /fails only inside your own sandbox \(a refused port bind.*does not make a criterion unverifiable/)
})

// IterTools-PHP: setup stopped to ask whether to rewrite or drop a criterion it had written itself,
// for a 64-bit limitation the plan already accepted.
test('a criterion setup wrote and could not check goes to the author to inspect, not to the user', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, setup: { unverifiable: [{ criterion: 'C1', origin: 'written', reason: '32-bit rows cannot run on 64-bit PHP.' }] } })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.questions, [])
    assert.match(calls.find(c => c.kind === 'author').prompt, /could not find a run-time check for C1, which it wrote: 32-bit rows.*Check it by inspecting the code/)
  }
  const { result } = await run({ setup: { unverifiable: [{ criterion: 'C1', origin: 'supplied', reason: 'Needs production.' }] } })
  assert.equal(result.status, 'needs-user')
})

// IterTools-PHP: a fix copied Single::accumulate's argument checks into Stream; review tested only the
// listed cases and missed different messages for combined arguments.
test('mirrored behaviour gets a side-by-side check in design and review', async () => {
  const { calls } = await run({ native: true })
  assert.match(calls.find(c => c.kind === 'author' && /# Stage: design/.test(c.prompt)).prompt, /copies, mirrors or reimplements behaviour another function already has.*runs both on the same inputs side by side, including combinations of arguments/)
  const reviews = calls.filter(c => c.kind === 'review').map(c => c.prompt)
  assert.ok(reviews.some(p => /require a side-by-side check that the two agree/.test(p)))
  assert.ok(reviews.some(p => /run both on the same inputs beyond the listed cases, including combinations of arguments, and file any difference/.test(p)))
})

// Sonnet setup stopped a run as unverifiable on "make coverage ... may not be runnable" with pcov
// installed; reviews flagged substring exception-message assertions in 8 of 24 runs.
test('setup lists only criteria it checked cannot be met, and design asserts specified messages exactly', async () => {
  const state = L.newState(L.parsePairConfig('Fix it'))
  const setup = L.pairSetupPrompt(state)
  assert.match(setup, /List in unverifiable only the criteria that you have established cannot be fully met/)
  assert.match(setup, /You own the criteria you write: word each one so evidence inside this run can check it/)
  assert.match(setup, /A limitation that the task or a reference document explicitly accepts is not a gap/)
  assert.match(setup, /post-delivery, production or live-service evidence/)
  assert.match(setup, /might be missing, check it with one command first \(for example `php -m \| grep -i pcov`/)
  assert.match(setup, /Doubt alone \("may not be runnable"\) is not a reason: record it in repositoryNotes/)
  const { calls } = await run({ native: true })
  const [design, code] = [calls.find(c => c.kind === 'author' && /# Stage: design/.test(c.prompt)), calls.find(c => c.kind === 'author' && /# Stage: implementation/.test(c.prompt))]
  const rule = /specifies an exception or error message, the planned check asserts that exact message: equality on the caught message, a match anchored at both ends, or the framework's exact-equality form \(in PHPUnit, assertSame on the caught exception's getMessage\(\)\)\. Substring matchers \(PHPUnit's expectExceptionMessage among them\) and unanchored or \$-anchored patterns do not count/
  assert.match(design.prompt, rule)
  assert.doesNotMatch(code.prompt, rule)
  // Neither rule reaches the council's setup.
  assert.doesNotMatch(L.setupPrompt(L.newState(L.parseConfig({ task: 'Fix it' }))), /unverifiable|exception or error message/)
})

// A native timeline starts at init, and in the runtime "cli" runs 19-140 s of setup came before it.
test('native Pair setup reads the time first and passes it to init; the runner and other workflows do not', () => {
  const start = /run `date -u \+%Y-%m-%dT%H:%M:%SZ` and keep what it prints/
  const init = /init --repo '\/repo' --seats A --factory --started-at <the time you read before you started>/
  const native = L.pairSetupPrompt(L.newState(L.parsePairConfig({ task: 'Fix it', repo: '/repo' })))
  assert.match(native, start)
  assert.match(native, init)
  assert.ok(native.search(start) < native.indexOf('## Step 0'), 'the time is read before preflight')
  const factoryPair = L.pairSetupPrompt(L.newState(L.factoryPairConfig({ raw: { task: 'Fix it', repo: '/repo' }, roles: {}, retro: false })))
  assert.match(factoryPair, init)
  for (const prompt of [
    L.pairSetupPrompt(L.newState(L.parsePairConfig({ task: 'Fix it', repo: '/repo', host: 'codex' }))),
    L.setupPrompt(L.newState(L.parseConfig({ task: 'Fix it', repo: '/repo' }))),
    L.setupPrompt(L.newState(L.parseConfig({ task: 'Fix it', repo: '/repo' }, { workflow: 'factory', tier: 'simple' }))),
  ]) assert.doesNotMatch(prompt, /started-at|date -u/)
})

test('codex-host pair setup runs as the author at medium effort unless effort is given', async () => {
  let { calls } = await run()
  let setupCall = calls.find(c => c.kind === 'setup')
  assert.equal(setupCall.model, L.parsePairConfig({ task: 'x', host: 'codex' }).lineup[0].model)
  assert.equal(setupCall.effort, 'medium')
  ;({ calls } = await run({ args: { effort: 'xhigh' } }))
  assert.equal(calls.find(c => c.kind === 'setup').effort, 'xhigh')
  assert.equal(L.parsePairConfig({ task: 'x', host: 'codex' }).roles.setup.effort, 'medium')
  assert.equal(L.parsePairConfig({ task: 'x', host: 'codex', effort: 'high' }).roles.setup.effort, 'high')
})

// Sonnet setup dropped a stated coverage criterion and stopped on a guessed-missing tool where Opus
// setup did neither, so setup runs on Opus unless a Codex author sets up on the standalone runtime.
test('pair setup runs on Opus for Claude Code and for weaker Claude authors on the runner', async () => {
  for (const args of [{}, { author: 'sonnet' }, { author: 'sol', reviewer: 'astra' }, { author: 'haiku', reviewer: 'sonnet' }]) {
    const { calls } = await run({ native: true, args })
    const setupCall = calls.find(c => c.kind === 'setup')
    assert.deepEqual([setupCall.model, setupCall.effort], ['opus', 'medium'], JSON.stringify(args))
    // The measurement transport still prefers a selected Claude participant, else Haiku.
    const native = [args.author || 'opus', args.reviewer].find(k => ['opus', 'sonnet', 'haiku'].includes(k))
    assert.equal(calls.find(c => c.kind === 'measure').model, native || 'haiku', JSON.stringify(args))
    assert.equal(L.parsePairConfig({ task: 'x', ...args }).roles.setup.key, 'opus')
  }
  for (const args of [{ author: 'sonnet' }, { author: 'opus' }, { author: 'haiku', reviewer: 'astra' }]) {
    const { calls } = await run({ args })
    const setupCall = calls.find(c => c.kind === 'setup')
    assert.deepEqual([setupCall.model, setupCall.effort], ['opus', 'medium'], JSON.stringify(args))
  }
  // A Codex author keeps its own setup, and an explicit effort still sets setup's effort.
  let { calls } = await run({ args: { author: 'sol' } })
  assert.deepEqual([calls.find(c => c.kind === 'setup').model, calls.find(c => c.kind === 'setup').effort], ['gpt-6.2-sol', 'medium'])
  assert.equal(L.parsePairConfig({ task: 'x', host: 'codex' }).roles.setup.key, 'astra')
  ;({ calls } = await run({ args: { author: 'sonnet', effort: 'xhigh' } }))
  assert.deepEqual([calls.find(c => c.kind === 'setup').model, calls.find(c => c.kind === 'setup').effort], ['opus', 'xhigh'])
  assert.deepEqual(['key', 'effort'].map(k => L.parsePairConfig({ task: 'x', host: 'codex', author: 'sonnet', effort: { sonnet: 'low' } }).roles.setup[k]), ['opus', 'low'])
  // Factory's pair strategy builds its config through the same rule.
  for (const [host, author, expected] of [['claude', undefined, 'opus'], ['claude', 'sol', 'opus'], ['codex', 'sonnet', 'opus'], ['codex', undefined, 'astra']]) {
    const S = { raw: { task: 'x', host, ...(author ? { pair: { author } } : {}) }, roles: {}, retro: false }
    assert.equal(L.factoryPairConfig(S).roles.setup.key, expected, `${host} ${author}`)
  }
})

test('runtime "cli" hands the whole native run to one transport turn with explicit participants', async () => {
  const calls = []
  const agent = async (prompt, opts) => { calls.push({ prompt, opts }); return { result: JSON.stringify({ status: 'done', host: 'codex' }), error: '' } }
  const host = { agent, parallel: () => { throw new Error('no panel') }, pipeline: null, phase: () => {}, log: () => {} }
  const go = args => runHosted(execute, { ...host, budget: {} }, args)
  const result = await go({ task: 'Implement the behavior', repo: '/repo', runtime: 'cli', resume: '/repo/.council/host-x' })
  assert.deepEqual(result, { status: 'done', host: 'codex' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].opts.model, 'sonnet')
  const json = JSON.parse(calls[0].prompt.match(/^\{.*\}$/m)[0])
  assert.deepEqual(json, { task: 'Implement the behavior', repo: '/repo', author: 'opus', reviewer: 'astra' })
  assert.match(calls[0].prompt, /rm -f ARGS.out ARGS.log ARGS.exit; dark-factory-codex --workflow pair --brief --args-file ARGS --cwd '\/repo' --resume '\/repo\/.council\/host-x' < \/dev\/null > ARGS.out 2> ARGS.log; echo \$\? > ARGS.exit/)
  // The runner starts vendor CLIs that the Bash tool's sandbox blocks, and this Claude Code build
  // has no TaskOutput tool: an improvised pgrep wait matched its own command line until timeout.
  assert.equal((calls[0].prompt.match(/dangerouslyDisableSandbox: true/g) || []).length, 2)
  // A reused args path left the last run's exit code beside it, and the wait returned at once.
  assert.match(calls[0].prompt, /\[ -s ARGS.exit \] && \[ ARGS.exit -nt ARGS \]/)
  assert.doesNotMatch(calls[0].prompt, /TaskOutput/)
  calls.length = 0
  await go('--runtime cli --author sonnet Implement it')
  assert.deepEqual(JSON.parse(calls[0].prompt.match(/^\{.*\}$/m)[0]), { task: 'Implement it', author: 'sonnet', reviewer: 'astra' })
  await assert.rejects(go({ task: 'x', runtime: 'native' }), /runtime must be "cli"/)
  await assert.rejects(go({ task: 'x', resume: '/r' }), /resume/)
  const hosted = { ...host, parallel: null, budget: {}, factoryRuntime: { agent() {}, turn() {}, measure() {} } }
  await assert.rejects(runHosted(execute, hosted, { task: 'x', runtime: 'cli' }), /only in Claude Code/)
})

test('the factory\'s pair strategy describes its retro as a pair process, not a council', () => {
  const S = { ...L.newState(L.factoryPairConfig({ raw: { task: 'Fix it', repo: '/repo' }, roles: {} })), pair: L.newPairState(), factory: { tier: 'simple' },
    run: { runId: 'pair-test', runDir: '/repo/.council/pair-test', repoRoot: '/repo' }, cli: 'dark-factory' }
  const prompt = L.retroPrompt(S, 'Report.', 'Payload.', 'h')
  assert.ok(prompt.startsWith('You are running a short retrospective on one run of /factory, ') && prompt.includes('this run used the pair strategy instead'))
  assert.ok(prompt.includes('Your subject is the workflow\'s process') && prompt.includes('The author drafts the design') && prompt.includes('\n# Pair retro: pair-test\n'))
  assert.ok(!prompt.includes('Seats are the debating models'))
})

test('a review that names a criterion by its ID and text counts for that ID', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, review: r => {
      r.criteria = r.criteria.map(a => ({ ...a, criterion: `${a.criterion}: The requested behavior works.` }))
      r.challenges = r.challenges.map(c => ({ ...c, criterion: `${c.criterion} - The requested behavior works.` }))
      return r
    } })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.equal(calls.filter(c => c.kind === 'review').length, 2, 'no correction turn was needed')
    assert.deepEqual(result.reviews.flatMap(r => r.criteria.map(a => a.criterion)), ['C1', 'C1'])
  }
  // Only an ID followed by a non-word character is taken: C1 does not claim C10's text.
  const state = { criteria: [{ id: 'C1' }, { id: 'C10' }] }
  const review = L.pairNormalizeReview(state, { criteria: [{ criterion: 'C10: ten' }, { criterion: ' C1 ' }, { criterion: 'C1x' }] })
  assert.deepEqual(review.criteria.map(a => a.criterion), ['C10', 'C1', 'C1x'])
})

test('a review with missing, unknown or repeated criterion IDs gets one reviewer correction', async () => {
  const state = { criteria: [{ id: 'C1' }, { id: 'C2' }] }
  assert.equal(L.pairCriteriaError(state, { criteria: [{ criterion: 'C1' }, { criterion: 'C2' }] }), null)
  assert.equal(L.pairCriteriaError(state, { criteria: [{ criterion: 'C1' }, { criterion: 'C1' }, { criterion: 'The second one' }] }),
    'The review needs exactly one criteria assessment for each acceptance criterion, under its bare ID (C1, C2). Missing: C2. Not a criterion ID: "The second one". Repeated: C1.')
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, review: (r, n) => { if (n === 2) r.criteria = [{ ...r.criteria[0], criterion: 'requested behavior' }]; return r } })
    assert.equal(result.status, 'done')
    const reviews = calls.filter(c => c.kind === 'review')
    assert.deepEqual(reviews.map(c => c.label.replace(/^review /, '').replace(/ \(relay\)$/, '')), ['pair-design-1', 'pair-code-2', 'pair-code-2-corrected'])
    assert.match(reviews[2].prompt, /Correct the previous structured review\nThe review needs exactly one criteria assessment/)
    assert.match(result.notes.join(' '), /Not a criterion ID: "requested behavior"\. Requested one reviewer correction/)
    const failed = await run({ native, review: (r, n) => { if (n >= 2) r.criteria = []; return r } })
    assert.equal(failed.result.status, 'blocked')
    assert.match(failed.result.stopReason, /Missing: C1\./)
    assert.equal(failed.calls.filter(c => c.kind === 'review').length, 3, 'one bounded correction before stopping')
  }
})

test('a review resolving a finding that does not exist gets one reviewer correction', async () => {
  for (const native of [false, true]) {
    const bad = r => ({ ...r, resolutions: [{ id: 'P9', status: 'fixed', evidence: 'Fixed in the design.' }] })
    const { result, calls } = await run({ native, review: (r, n) => n === 2 ? bad(r) : r })
    assert.equal(result.status, 'done')
    const reviews = calls.filter(c => c.kind === 'review')
    assert.deepEqual(reviews.map(c => c.label.replace(/^review /, '').replace(/ \(relay\)$/, '')), ['pair-design-1', 'pair-code-2', 'pair-code-2-corrected'])
    assert.match(reviews[2].prompt, /Correct the previous structured review\nThe reviewer returned an invalid or unsupported finding resolution \(P9\): each resolution names an existing finding ID \(there are none yet\) once, with status open, fixed or refuted and its evidence\./)
    assert.match(result.notes.join(' '), /resolution \(P9\).*Requested one reviewer correction/)
    const failed = await run({ native, review: (r, n) => n >= 2 ? bad(r) : r })
    assert.equal(failed.result.status, 'blocked')
    assert.match(failed.result.stopReason, /^The reviewer returned an invalid or unsupported finding resolution \(P9\)/)
    assert.equal(failed.calls.filter(c => c.kind === 'review').length, 3, 'one bounded correction before stopping')
  }
})

test('a Gemini reviewer is told that git fails in its sandbox; other reviewers are not', async () => {
  const gemini = await run({ args: { reviewer: 'gemini' } })
  const astra = await run({ args: { reviewer: 'astra', author: 'opus' } })
  const reviewPrompts = r => r.calls.filter(c => c.kind === 'review').map(c => c.prompt)
  for (const prompt of reviewPrompts(gemini)) assert.match(prompt, /Git commands fail in your sandbox/)
  for (const prompt of reviewPrompts(astra)) assert.doesNotMatch(prompt, /Git commands fail in your sandbox/)
})

test('a rejected reading becomes an open major finding; an accepted one is settled and carried into later prompts', async () => {
  for (const native of [false, true]) {
    let authors = 0
    const order = reading({ requirement: '"in the listed order"', literal: 'Print the names in the listed order.', reading: 'Print the names in any order.', reason: 'Callers sort them.' })
    const { result, calls } = await run({ native,
      author: a => ({ ...a, readings: ++authors === 1 ? [reading(), order] : authors === 2 ? [reading({ reading: ' Runs on at least  Node 20 and 22.' })] : [] }),
      review: (r, n) => {
        if (n === 1) r.rulings = [{ id: 'R1', ruling: 'accepted', evidence: 'The task names no upper bound; CI already runs Node 24.' },
          { id: 'R2', ruling: 'rejected', evidence: 'The CLI help documents the order; tests/order.cjs can check it.' }]
        if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The design now keeps the listed order.' }]
        return r
      } })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'design', 'code'])
    assert.deepEqual(result.readings.map(r => [r.id, r.status, r.stage, r.finding]), [['R1', 'accepted', 'design', ''], ['R2', 'rejected', 'design', 'P1']],
      'a reading repeated word for word is not proposed again')
    assert.deepEqual(result.readings[0].history, [{ review: 1, status: 'accepted', evidence: 'The task names no upper bound; CI already runs Node 24.' }])
    const [f] = result.findings
    assert.deepEqual([f.id, f.severity, f.stage, f.reading, f.status], ['P1', 'major', 'design', 'R2', 'fixed'])
    assert.equal(f.statement, 'Reading R2 was rejected: meet "in the listed order" as written, not as "Print the names in any order". The CLI help documents the order; tests/order.cjs can check it.')
    const authorPrompts = calls.filter(c => c.kind === 'author').map(c => c.prompt), reviewPrompts = calls.filter(c => c.kind === 'review').map(c => c.prompt)
    const ledger = prompt => JSON.parse(prompt.match(/\n# Readings ledger\n(.*)\n/)[1])
    assert.deepEqual(ledger(reviewPrompts[0]).map(r => r.status), ['proposed', 'proposed'])
    for (const prompt of [...authorPrompts.slice(1), ...reviewPrompts.slice(1)]) assert.deepEqual(ledger(prompt).map(r => [r.id, r.status]), [['R1', 'accepted'], ['R2', 'rejected']])
    assert.match(authorPrompts[1], /"id":"P1","stage":"design","status":"open"/)
    assert.match(result.report.markdown, /\n\nR1: reading accepted — C1 read as: Runs on at least Node 20 and 22\. \(The task names no upper bound; CI already runs Node 24\.\)\n\nR2: reading rejected — "in the listed order" read as: Print the names in any order\. \(.*\); finding P1/)
    assert.match(result.forTheOrchestrator, /Report the accepted readings/)
  }
  const plain = await run({})
  assert.deepEqual(plain.result.readings, [])
  assert.doesNotMatch(plain.result.forTheOrchestrator, /accepted readings/)
})

test('a review that misses, repeats or invents a reading ruling gets one reviewer correction', async () => {
  const state = { pair: { ...L.newPairState(), readings: [{ id: 'R1', status: 'proposed' }, { id: 'R2', status: 'accepted' }] } }
  const ok = { id: 'R1', ruling: 'accepted', evidence: 'The plan lists it as a minimum.' }
  assert.equal(L.pairRulingsError(state, { rulings: [ok] }), null)
  assert.equal(L.pairRulingsError(state, { rulings: [] }), 'The review needs exactly one ruling, accepted or rejected with evidence, for each proposed reading (R1). Missing: R1.')
  assert.equal(L.pairRulingsError(state, { rulings: [{ ...ok, evidence: ' ' }, ok, { ...ok, id: 'R2' }, { ...ok, id: 'R9' }] }),
    'The review needs exactly one ruling, accepted or rejected with evidence, for each proposed reading (R1). Not a proposed reading: "R2", "R9". Repeated: R1. Without a valid ruling or evidence: R1.')
  assert.equal(L.pairRulingsError({ pair: L.newPairState() }, { rulings: [ok] }),
    'The review needs exactly one ruling, accepted or rejected with evidence, for each proposed reading (none is proposed, so rulings=[]). Not a proposed reading: "R1".')
  // Blank entries are not readings.
  const S = { pair: { ...L.newPairState(), label: 'pair-design-1' } }
  assert.deepEqual(L.pairIngestReadings(S, { readings: [reading(), reading({ requirement: ' ' }), reading({ reading: '' })] }), ['R1'])
  assert.deepEqual(S.pair.readings[0], { id: 'R1', stage: 'design', turn: 'pair-design-1', requirement: 'C1', literal: 'Runs on Node 20 and 22.',
    reading: 'Runs on at least Node 20 and 22.', reason: 'CI also tests Node 24.', status: 'proposed', evidence: '', finding: '', history: [] })
  for (const native of [false, true]) {
    let authors = 0
    const author = a => ({ ...a, readings: ++authors === 1 ? [reading()] : [] })
    const { result, calls } = await run({ native, author, review: (r, n) => { if (n === 2) r.rulings = [ok]; return r } })
    assert.equal(result.status, 'done')
    const reviews = calls.filter(c => c.kind === 'review')
    assert.equal(reviews.length, 3)
    assert.match(reviews[1].prompt, /Correct the previous structured review\nThe review needs exactly one ruling, accepted or rejected with evidence, for each proposed reading \(R1\)\. Missing: R1\./)
    assert.match(result.notes.join(' '), /Missing: R1\. Requested one reviewer correction/)
    assert.equal(result.readings[0].status, 'accepted')
    authors = 0
    const failed = await run({ native, author, review: r => { r.rulings = [ok, { ...ok, id: 'R7' }]; return r } })
    assert.equal(failed.result.status, 'blocked')
    assert.match(failed.result.stopReason, /Not a proposed reading: "R7"\./)
    assert.equal(failed.calls.filter(c => c.kind === 'review').length, 2, 'one bounded correction before stopping')
    assert.equal(failed.result.readings[0].status, 'proposed', 'an invalid review rules on nothing')
    assert.ok(failed.result.final.readiness.incomplete.includes('Reading R1 has no ruling.'))
  }
})

test('a reviewer question stops the run for the user at once, with the review recorded and no further author turn', async () => {
  const conflict = { question: 'P1: tests/config.json is fixed by C1, but the isolation rule forbids writing it. Rename the file, or relax the rule for it?',
    quoted: ['C1: "The behavior reads tests/config.json."', 'CLAUDE.md: "Tests never write under tests/."'] }
  for (const native of [false, true]) for (const design of [true, false]) {
    const { result, calls } = await run({ native, args: { design }, review: (r, n) => {
      if (n === 1) Object.assign(r, { summary: 'C1 and the isolation rule conflict; the user must choose.', findings: [major('C1 conflicts with the test isolation rule.')], questions: [conflict] })
      return r
    } })
    assert.equal(result.status, 'needs-user')
    assert.deepEqual(calls.filter(c => ['author', 'review'].includes(c.kind)).map(c => c.kind), ['author', 'review'], 'no author turn after the question')
    assert.equal(result.stopReason, 'C1 and the isolation rule conflict; the user must choose.')
    assert.deepEqual(result.questions, [{ id: 'Q1', about: 'P1', kind: 'reviewer', question: 'P1: tests/config.json is fixed by C1, but the isolation rule forbids writing it. Rename the file, or relax the rule for it? ' +
      'Requirements as written: C1: "The behavior reads tests/config.json."; CLAUDE.md: "Tests never write under tests/."' }])
    assert.equal(result.reviews.length, 1, 'the review counts')
    assert.deepEqual(result.reviews[0].questions, [conflict])
    assert.deepEqual(result.findings.map(f => [f.id, f.status]), [['P1', 'open']])
    assert.equal(result.final.readiness.state, 'blocked')
    assert.ok(result.final.readiness.incomplete.includes('C1 and the isolation rule conflict; the user must choose.'))
    assert.equal(result.summary.questions.length, 1)
    assert.ok(result.report.markdown.includes('\n\nQuestions for the user (answer each under its ID):\n\n- Q1 (about P1): P1: tests/config.json is fixed by C1, but the isolation rule forbids writing it. Rename the file, or relax the rule for it? ' +
      'Requirements as written: C1: "The behavior reads tests/config.json."; CLAUDE.md: "Tests never write under tests/."\n\nP1: open — '), result.report.markdown)
  }
  // Without a summary the stop still says why.
  const { result } = await run({ review: r => ({ ...r, summary: ' ', questions: [conflict] }) })
  assert.equal(result.status, 'needs-user')
  assert.equal(result.stopReason, 'The reviewer found a conflict only the user can settle.')
})

test('a reading ruled needs-user stops the run beside the question that cites it; a question must quote its requirements', async () => {
  const ask = { question: 'R1 reads C1 as a minimum; the plan says "exactly". Keep the list exact, or allow Node 24?', quoted: ['C1: "Runs on Node 20 and 22."'] }
  for (const native of [false, true]) {
    let authors = 0
    const { result, calls } = await run({ native, author: a => ({ ...a, readings: ++authors === 1 ? [reading()] : [] }), review: r => {
      r.rulings = [{ id: 'R1', ruling: 'needs-user', evidence: 'The plan says "exactly"; CI runs Node 24 too.' }]
      r.questions = [ask]
      return r
    } })
    assert.equal(result.status, 'needs-user')
    assert.equal(calls.filter(c => c.kind === 'author').length, 1)
    assert.deepEqual(result.readings.map(r => [r.id, r.status, r.finding]), [['R1', 'needs-user', '']])
    assert.ok(result.final.readiness.incomplete.includes('Reading R1 needs a user decision.'))
    assert.match(result.report.markdown, /\n\nR1: reading needs-user — C1 read as: /)
  }
  const state = { pair: { ...L.newPairState(), readings: [{ id: 'R1', status: 'proposed' }, { id: 'R10', status: 'proposed' }] } }
  const ruling = id => ({ id, ruling: 'needs-user', evidence: 'The plan says "exactly".' })
  assert.equal(L.pairRulingsError(state, { rulings: [ruling('R1'), ruling('R10')], questions: [{ question: 'Exact or minimum?', quoted: ['R10 C1: "Runs on Node 20 and 22."'] }] }),
    'The review needs exactly one ruling, accepted or rejected with evidence, for each proposed reading (R1, R10). Ruled needs-user with no question citing it: R1; ask the question, or accept or reject the reading.')
  assert.equal(L.pairRulingsError(state, { rulings: [ruling('R1'), ruling('R10')], questions: [{ question: 'R1 and R10: exact or minimum?', quoted: ['C1'] }] }), null)
  assert.equal(L.pairQuestionsError(state, { questions: [] }), null)
  assert.equal(L.pairQuestionsError(state, { questions: [ask, { ...ask, quoted: [' '] }, { ...ask, question: '' }] }),
    'Each question needs its text and, in quoted, the exact words of every requirement involved. Questions 2, 3 lack one or the other.')
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, review: (r, n) => {
      if (n <= 2) r.questions = [{ ...ask, quoted: n === 1 ? [] : ask.quoted }]
      return r
    } })
    assert.equal(result.status, 'needs-user', 'the corrected review stops the run')
    const reviews = calls.filter(c => c.kind === 'review')
    assert.equal(reviews.length, 2)
    assert.match(reviews[1].prompt, /Correct the previous structured review\nEach question needs its text and, in quoted, the exact words of every requirement involved\. Question 1 lacks one or the other\./)
    assert.equal(calls.filter(c => c.kind === 'author').length, 1)
    let authors = 0
    const unasked = await run({ native, author: a => ({ ...a, readings: ++authors === 1 ? [reading()] : [] }),
      review: r => { r.rulings = [ruling('R1')]; return r } })
    assert.equal(unasked.result.status, 'blocked')
    assert.match(unasked.result.stopReason, /Ruled needs-user with no question citing it: R1;/)
    assert.equal(unasked.calls.filter(c => c.kind === 'review').length, 2, 'one bounded correction before stopping')
    assert.equal(unasked.result.readings[0].status, 'proposed')
  }
})

// An OpenRouter preflight passed review and the gate with its HTTP call stubbed, was reported ready,
// and failed on its first live call: python.org's Python has an empty CA store.
test('live checks from setup and the author reach the result and report; readiness stays ready', async () => {
  const tls = liveCheck(), login = liveCheck({ criterion: 'C2', check: 'Run `gh auth status` and then `node cli.js publish --dry-run`.', reason: 'The tests replace the gh CLI with a stub.' })
  const criteria = [{ id: 'C1', text: 'The requested behavior works.' }, { id: 'C2', text: 'Publishing uses the gh login.' }]
  const assess = r => ({ ...r, criteria: criteria.map(c => ({ criterion: c.id, status: 'met', note: 'Checked against the stub.' })),
    challenges: r.challenges.length ? criteria.map(c => ({ criterion: c.id, wrongImplementation: 'Skip it.', rejectingCheckIds: ['T1'] })) : [] })
  const covering = a => { for (const c of a.testContract.checks) c.criteria = ['C1', 'C2']; return a }
  for (const native of [false, true]) {
    let authors = 0
    const { result, calls } = await run({ native, setup: { criteria, liveChecks: [tls, { criterion: ' ', check: 'Nothing.', reason: '' }] },
      author: a => covering({ ...a, liveChecks: ++authors === 1 ? [{ ...tls, check: ` ${tls.check.replace(/ /g, '  ')} ` }, login] : [login] }), review: assess })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.equal(result.delivery.status, 'pending')
    const expected = [{ ...tls, source: 'setup' }, { ...login, source: 'pair-design-1' }]
    assert.deepEqual(result.liveChecks, expected, 'setup first, then the author\'s new entry; repeats and blank entries are dropped')
    assert.deepEqual(result.final.readiness.liveChecks, expected)
    assert.deepEqual(result.summary.final.readiness.liveChecks, expected)
    assert.ok(result.report.markdown.includes('\n\nReadiness: ready; live checks pending: C1, C2. Reviews: 2/8.\n\n' +
      `Live check for C1: ${tls.check} (${tls.reason})\n\nLive check for C2: ${login.check} (${login.reason})\n\nVerification: `), result.report.markdown)
    assert.match(result.forTheOrchestrator, /Before delivery, run each live check \(final\.readiness\.liveChecks\) against the real service or resource it names and report its outcome: a ready run with live checks pending is not done until they pass\./)
    // The author always sees the list; the reviewer reads it, once there is one, and leaves it alone.
    const ledger = prompt => JSON.parse(prompt.match(/\n# Live checks\n(.*)\n/)[1])
    const [design, code] = calls.filter(c => c.kind === 'author').map(c => c.prompt)
    assert.deepEqual(ledger(design), [expected[0]])
    assert.deepEqual(ledger(code), expected)
    for (const review of calls.filter(c => c.kind === 'review').map(c => c.prompt)) {
      assert.deepEqual(ledger(review), expected)
      assert.match(review, /Don't run the live checks \(you have no network\), and don't file the missing live result as a finding\./)
    }
  }
  const plain = await run({})
  assert.deepEqual([plain.result.liveChecks, plain.result.final.readiness.liveChecks], [[], []])
  assert.match(plain.result.report.markdown, /\n\nReadiness: ready\. Reviews: 2\/8\.\n\nVerification: /)
  assert.doesNotMatch(plain.result.forTheOrchestrator, /live check/)
  assert.match(plain.calls.find(c => c.kind === 'author').prompt, /\n# Live checks\n\[\]\n/)
  assert.ok(plain.calls.filter(c => c.kind === 'review').every(c => !c.prompt.includes('# Live checks')))
  // A run that stops still lists them, under its own readiness.
  const stopped = await run({ setup: { liveChecks: [tls] }, author: a => ({ ...a, status: 'needs-user', questions: ['Which API?'] }) })
  assert.equal(stopped.result.status, 'needs-user')
  assert.equal(stopped.result.final.readiness.state, 'incomplete')
  assert.ok(stopped.result.report.markdown.includes(`\n\nReadiness: incomplete; live checks pending: C1. Reviews: 0/8.\n\nLive check for C1: ${tls.check} (${tls.reason})\n\n`))
  assert.match(stopped.result.forTheOrchestrator, /run each live check/)
  // The setup and author prompts ask for them; neither reaches the council's setup.
  const setup = L.pairSetupPrompt(L.newState(L.parsePairConfig('Fix it')))
  assert.match(setup, /List in liveChecks each criterion that the run can check only against a stand-in for something outside it, where the real thing can behave differently/)
  assert.match(setup, /Don't list such a criterion in unverifiable: the run still checks it with the stand-in/)
  assert.doesNotMatch(L.setupPrompt(L.newState(L.parseConfig({ task: 'Fix it' }))), /liveChecks|stand-in/)
  const S = { pair: L.newPairState() }
  assert.deepEqual(L.pairIngestLiveChecks(S, [tls, { ...tls, reason: 'Another reason.' }, { criterion: 'C1', check: ' ' }, null], 'setup').map(c => c.reason), [tls.reason, 'Another reason.'])
  assert.deepEqual(L.pairIngestLiveChecks(S, undefined, 'pair-design-1'), [])
})

// ---------------------------------------------------------------- resuming a needs-user stop
// A stop asks questions with IDs; the same args plus clarifications keyed by those IDs continue the
// run from the stop: every call before it is the same, so a native replay serves them from cache.

// The calls a stop's result was built from: everything before its retro (or factory record).
const beforeRetro = calls => calls.filter(c => !['retro', 'record'].includes(c.kind))
const sameCalls = (a, b, n) => assert.deepEqual(b.calls.slice(0, n).map(c => [c.label, c.prompt]), a.calls.slice(0, n).map(c => [c.label, c.prompt]))
const resumeWords = /--resume|resumeFromRunId|resume:|can resume/i
const versionOf = prompt => prompt.match(/^Version: (.+)$/m)[1]
const askAt = (label, questions = ['Keep the flag?']) => (a, call) => call.label === label ? { ...a, status: 'needs-user', summary: 'The author needs a choice.', questions } : a
// The first author turn proposes readings; review 1 rules them needs-user beside a question citing
// them all, and review 2 rules on them again once the answer reopened them.
function readingRun({ ids = ['R1'], question = `${ids.join(' and ')} read C1 as a minimum; keep the list exact, or allow Node 24?`, asking = 1 } = {}) {
  let authors = 0
  return {
    author: a => ({ ...a, readings: ++authors === 1 ? ids.map((_, i) => i ? reading({ reading: `Reading ${i + 1} of the list.` }) : reading()) : [] }),
    review: (r, n) => n === asking ? { ...r, rulings: ids.map(id => ({ id, ruling: 'needs-user', evidence: 'The plan says "exactly"; CI runs Node 24 too.' })),
      questions: [{ question, quoted: ['C1: "Runs on Node 20 and 22."'] }] }
      : n === asking + 1 ? { ...r, rulings: ids.map(id => ({ id, ruling: 'accepted', evidence: 'The user chose the minimum.' })) } : r,
  }
}

test('resume: questions carry run-wide IDs, what each is about, and the stop kind', async () => {
  for (const native of [false, true]) {
    let { result } = await run({ native, setup: { status: 'needs-user', error: 'Conflict.', questions: ['Which signature?', 'Keep the flag?'] } })
    assert.deepEqual(result.questions, [{ id: 'Q1', about: 'none', kind: 'setup', question: 'Which signature?' },
      { id: 'Q2', about: 'none', kind: 'setup', question: 'Keep the flag?' }])
    assert.ok(result.report.markdown.includes('\n\nQuestions for the user (answer each under its ID):\n\n- Q1 (about none): Which signature?\n- Q2 (about none): Keep the flag?'), result.report.markdown)
    ;({ result } = await run({ native, setup: { unverifiable: [{ criterion: 'C1', origin: 'supplied', reason: 'Needs the live service.' }] } }))
    assert.deepEqual(result.questions.map(q => [q.id, q.about, q.kind]), [['Q1', 'C1', 'criterion']])
    assert.ok(result.report.markdown.includes('\n- Q1 (about C1): C1 ("The requested behavior works.") cannot be verified inside the run'), result.report.markdown)
    ;({ result } = await run({ native, author: askAt('pair-design-2', ['P1: keep the flag?']), review: (r, n) => n === 1 ? { ...r, findings: [major('Cover the flag.')] } : r }))
    assert.deepEqual(result.questions, [{ id: 'Q1', about: 'P1', kind: 'author', question: 'P1: keep the flag?' }])
    ;({ result } = await run({ native, ...readingRun() }))
    assert.deepEqual(result.questions.map(q => [q.id, q.about, q.kind]), [['Q1', 'R1', 'reviewer']])
    assert.match(result.report.markdown, /\n- Q1 \(about R1\): R1 read C1 as a minimum; keep the list exact, or allow Node 24\? Requirements as written: C1: "Runs on Node 20 and 22\."/)
    // An ID that names nothing in the run is not what the question is about.
    ;({ result } = await run({ native, author: askAt('pair-design-1', ['P9: is C7 still needed?']) }))
    assert.equal(result.questions[0].about, 'none')
    // A second stop continues the numbering.
    const second = await run({ native, args: { clarifications: [{ id: 'Q1', answer: 'Keep it.' }] }, author: askAt('pair-design-1'),
      review: (r, n) => n === 1 ? { ...r, questions: [{ question: 'Is the flag documented?', quoted: ['C1: "The requested behavior works."'] }] } : r })
    assert.equal(second.result.status, 'needs-user')
    assert.deepEqual(second.result.questions.map(q => [q.id, q.kind]), [['Q2', 'reviewer']])
    assert.deepEqual(second.result.decisions.map(d => d.id), ['Q1'])
    assert.ok(second.result.report.markdown.includes('\n\nUser decisions:\n\n- Q1 (about none; asked in pair-design-1): Keep the flag? Answer: Keep it.'), second.result.report.markdown)
    // A stop with no question cannot continue.
    ;({ result } = await run({ native, author: askAt('pair-design-1', []) }))
    assert.equal(result.status, 'needs-user')
    assert.deepEqual(result.questions, [])
    assert.ok(!('resumable' in result))
  }
})

test('resume: continuation replays every call before the stop and continues from it with the decisions', async () => {
  // Setup conflict on the Codex host: a second setup in a run of its own.
  const conflict = call => call.label === 'setup' ? { status: 'needs-user', error: 'Conflict.', questions: ['Which signature?'] } : {}
  let plain = await run({ args: { hostRunId: 'host-x' }, setup: conflict })
  let answered = await run({ args: { hostRunId: 'host-x', clarifications: [{ id: 'Q1', answer: 'The new one.' }] }, setup: conflict })
  sameCalls(plain, answered, beforeRetro(plain.calls).length)
  assert.equal(plain.result.status, 'needs-user')
  assert.deepEqual(answered.calls.slice(0, 2).map(c => c.label), ['setup', 'setup-answered'])
  assert.match(answered.calls[0].prompt, /--run-id 'host-x-pair'/)
  assert.match(answered.calls[1].prompt, /--run-id 'host-x-pair-answered'/)
  assert.match(answered.calls[1].prompt, /\n\n# Explicit user decisions\n\nThe user answered this question during the run\. [^\n]*\n- Q1 \(about none; asked in setup\): Which signature\? Answer: The new one\.\n$/)
  assert.equal(answered.result.status, 'done')
  assert.deepEqual(answered.result.decisions, [{ id: 'Q1', about: 'none', kind: 'setup', question: 'Which signature?', answer: 'The new one.', label: 'setup' }])

  for (const native of [false, true]) {
    // An unverifiable criterion: rewritten and dropped, the IDs kept.
    const two = { criteria: [{ id: 'C1', text: 'The requested behavior works.' }, { id: 'C2', text: 'It reports to the live service.' }],
      unverifiable: [{ criterion: 'C1', origin: 'supplied', reason: 'Needs the live service.' }, { criterion: 'C2', origin: 'supplied', reason: 'Needs the service too.' }] }
    plain = await run({ native, setup: two })
    answered = await run({ native, setup: two, args: { clarifications: [{ id: 'Q1', answer: 'Rewrite it.', criterion: 'The behavior works in the unit tests.' }, { id: 'Q2', answer: 'Drop it.', drop: true }] } })
    sameCalls(plain, answered, beforeRetro(plain.calls).length)
    const first = answered.calls.find(c => c.kind === 'author')
    assert.match(first.prompt, /\n- C1: The behavior works in the unit tests\.\n/)
    assert.doesNotMatch(first.prompt, /\n- C2: /)
    assert.match(first.prompt, /\n- Q1 \(about C1; asked in setup\): C1 \("The requested behavior works\."\) cannot be verified [^\n]* Answer: Rewrite it\. C1 now reads: The behavior works in the unit tests\.\n- Q2 \(about C2; asked in setup\): [^\n]* Answer: Drop it\. C2 was dropped\.\n/)
    assert.equal(answered.result.status, 'done')
    assert.deepEqual(answered.result.decisions.map(d => [d.id, d.criterion, d.drop]), [['Q1', 'The behavior works in the unit tests.', undefined], ['Q2', undefined, true]])
    const none = await run({ native, setup: { unverifiable: [{ criterion: 'C1', origin: 'supplied', reason: 'Needs the live service.' }] }, args: { clarifications: [{ id: 'Q1', answer: 'Drop it.', drop: true }] } })
    assert.equal(none.result.status, 'blocked')
    assert.equal(none.result.stopReason, 'The user dropped every acceptance criterion, so the run has nothing to check.')
    assert.equal(none.calls.filter(c => c.kind === 'author').length, 0)

    // An author stop, at the design and at the code stage: a fresh author turn reads the decisions.
    for (const label of ['pair-design-1', 'pair-code-2']) {
      plain = await run({ native, author: askAt(label) })
      answered = await run({ native, author: askAt(label), args: { clarifications: [{ id: 'Q1', answer: 'Yes, keep it.' }] } })
      const n = beforeRetro(plain.calls).length
      sameCalls(plain, answered, n)
      const next = answered.calls[n + (native ? 1 : 0)]
      assert.equal(next.label, `${label}-answered`)
      assert.ok(next.prompt.includes(`\n\n# Explicit user decisions\n\nThe user answered this question during the run. The answer overrides setup observations and readings for the rest of the run. The reviewer resolves any finding a decision settles under its existing ID.\n- Q1 (about none; asked in ${label}): Keep the flag? Answer: Yes, keep it.\n\n# Setup observations`), next.prompt)
      const hash = L.promptHash(JSON.stringify(answered.result.decisions))
      const reviews = answered.calls.filter(c => c.kind === 'review')
      assert.ok(reviews.slice(label === 'pair-design-1' ? 0 : 1).every(c => versionOf(c.prompt).endsWith(`:u${hash}`) && c.prompt.includes('# Explicit user decisions')))
      if (label === 'pair-code-2') assert.ok(!versionOf(reviews[0].prompt).includes(':u'))
      assert.equal(answered.result.status, 'done')
      assert.deepEqual(answered.result.decisions, [{ id: 'Q1', about: 'none', kind: 'author', question: 'Keep the flag?', answer: 'Yes, keep it.', label }])
      assert.ok(plain.calls.every(c => !c.prompt.includes('# Explicit user decisions')), 'no block without decisions')
    }

    // A reviewer question citing two readings: both go back to proposed, and the next review must
    // rule on both. The asking review still counts.
    plain = await run({ native, ...readingRun({ ids: ['R1', 'R2'] }) })
    answered = await run({ native, ...readingRun({ ids: ['R1', 'R2'] }), args: { clarifications: [{ id: 'Q1', answer: 'Allow Node 24.' }] } })
    const n = beforeRetro(plain.calls).length
    sameCalls(plain, answered, n)
    assert.deepEqual(plain.result.readings.map(r => r.status), ['needs-user', 'needs-user'])
    assert.equal(answered.calls[n + (native ? 1 : 0)].label, 'pair-design-2')
    const review2 = answered.calls.filter(c => c.kind === 'review')[1]
    assert.deepEqual(JSON.parse(review2.prompt.match(/# Readings ledger\n(.*)\n/)[1]).map(r => [r.id, r.status]), [['R1', 'proposed'], ['R2', 'proposed']])
    assert.deepEqual(answered.result.readings.map(r => [r.id, r.status, r.history.map(h => h.status).join()]), [['R1', 'accepted', 'needs-user,proposed,accepted'], ['R2', 'accepted', 'needs-user,proposed,accepted']])
    assert.deepEqual(answered.result.readings[0].history[1], { decision: 'Q1', status: 'proposed', evidence: 'The user answered Q1; the next review rules on the reading again.' })
    assert.equal(answered.result.status, 'done')
    assert.deepEqual(answered.result.reviews.map(r => r.label), ['pair-design-1', 'pair-design-2', 'pair-code-3'], 'the review budget carries on')
    assert.equal(answered.result.decisions[0].label, 'review pair-design-1')
    // A question in the review that spent the budget: answered, the run ends on the budget.
    const late = (r, n) => n === 2 ? { ...r, questions: [{ question: 'Keep the flag?', quoted: ['C1: "The requested behavior works."'] }] } : r
    plain = await run({ native, args: { maxReviews: 2 }, review: late })
    assert.equal(plain.result.status, 'needs-user')
    answered = await run({ native, args: { maxReviews: 2, clarifications: [{ id: 'Q1', answer: 'Yes.' }] }, review: late })
    assert.equal(answered.result.status, 'blocked')
    assert.equal(answered.result.stopReason, 'Review budget exhausted (2); work remains unresolved.')
    assert.equal(answered.calls.filter(c => c.kind === 'author').length, 2)
  }
})

test('resume: golden prompts of a native run continued past a reviewer question', async () => {
  const { calls, result } = await run({ native: true, setup: { liveChecks: [liveCheck()] }, ...readingRun(), args: { clarifications: [{ id: 'Q1', answer: 'Allow Node 24 as well.' }] } })
  assert.equal(result.status, 'done')
  assert.deepEqual(calls.map(c => c.kind), ['setup', 'spec', 'author', 'review', 'stop', 'resume', 'author', 'review', 'author', 'measure', 'review', 'retro'])
  const dir = new URL('test/golden/pair-resume/', root)
  if (process.env.UPDATE_GOLDEN) mkdirSync(dir, { recursive: true })
  for (const [i, call] of calls.entries()) {
    const file = new URL(`${i}-${call.kind}.txt`, dir)
    const value = call.prompt.replace(/\n*$/, '\n')
    if (process.env.UPDATE_GOLDEN) writeFileSync(file, value)
    else assert.equal(value, readFileSync(file, 'utf8'), `Prompt changed: ${fileURLToPath(file)}`)
  }
})

test('resume: facts and metrics count the questions asked and the answers taken, for Pair only', async () => {
  const outcome = r => r.calls.find(c => c.kind === 'retro').prompt.split('\n').find(l => l.startsWith('- Outcome: '))
  const stopped = await run({ native: true, ...readingRun() })
  assert.ok(outcome(stopped).endsWith(' Questions for the user: Q1 (about R1, asked in review pair-design-1); answered: none.'), outcome(stopped))
  assert.deepEqual(stopped.result.metrics.userDecisions, { asked: 1, answered: 0, unused: 0 })
  const answered = await run({ native: true, ...readingRun(), args: { clarifications: [{ id: 'Q1', answer: 'Allow Node 24.' }] } })
  assert.ok(outcome(answered).endsWith(' Questions for the user: Q1 (about R1, asked in review pair-design-1); answered: Q1.'), outcome(answered))
  assert.deepEqual(answered.result.metrics.userDecisions, { asked: 1, answered: 1, unused: 0 })
  const none = await run({ native: true })
  assert.ok(!none.calls.find(c => c.kind === 'retro').prompt.includes('Questions for the user'))
  assert.deepEqual(none.result.metrics.userDecisions, { asked: 0, answered: 0, unused: 0 })
  // A council run's metrics are as they were (its retro prompts are in the sim's goldens).
  const council = L.newState(L.parseConfig({ task: 'Fix it' }))
  assert.ok(!('userDecisions' in L.evaluationFacts(council, {}, 0, 0)))
  assert.ok('userDecisions' in L.evaluationFacts({ ...council, pair: L.newPairState() }, {}, 0, 0))
})

test('resume: answers that do not settle the stop stop it again, naming them, with no further turn', async () => {
  const both = askAt('pair-design-1', ['Keep the flag?', 'Rename the option?'])
  const settle = ' Answer every question at this stop under its ID, and only questions this run asked.'
  const cases = [
    [[{ id: 'Q1', answer: 'Yes.' }], 'Missing: Q2.'],
    [[{ id: 'q1', answer: 'Yes.' }, { id: 'Q2', answer: 'No.' }], 'Missing: Q1. Unknown: "q1".'],
    [[{ id: 'Q1', answer: 'Yes.' }, { id: 'Q1', answer: 'No.' }, { id: 'Q2', answer: 'No.' }], 'Unknown: Q1 (repeated).'],
    [[{ id: 'Q1', answer: ' ' }, { id: 'Q2', answer: 'No.' }], 'Missing: Q1. Invalid: Q1 (no answer).'],
    [[{ answer: 'Yes.' }, { id: 'Q1', answer: 'Yes.' }, { id: 'Q2', answer: 'No.' }], 'Unknown: (no id).'],
    [[{ id: 'Q1', answer: 'Yes.', drop: true }, { id: 'Q2', answer: 'No.' }], 'Missing: Q1. Invalid: Q1 (criterion and drop answer only a question about a criterion).'],
  ]
  for (const native of [false, true]) {
    const plain = await run({ native, author: both })
    const n = beforeRetro(plain.calls).length
    for (const [clarifications, parts] of cases) {
      const { result, calls } = await run({ native, author: both, args: { clarifications } })
      assert.equal(result.status, 'needs-user')
      assert.equal(result.stopReason, `The answers do not settle this stop (Q1, Q2). ${parts}${settle}`)
      assert.equal(calls.length, n, 'no check, author, review, retro or record turn')
      sameCalls(plain, { calls }, n)
      assert.equal(result.resumable, true)
      assert.deepEqual(result.decisions, [])
    }
    // A criterion answer that gives both a new text and drop.
    const unverifiable = { unverifiable: [{ criterion: 'C1', origin: 'supplied', reason: 'Needs the live service.' }] }
    const { result } = await run({ native, setup: unverifiable, args: { clarifications: [{ id: 'Q1', answer: 'Both.', criterion: 'New text.', drop: true }] } })
    assert.equal(result.stopReason, `The answers do not settle this stop (Q1). Missing: Q1. Invalid: Q1 (both criterion and drop).${settle}`)
    // A field given as null is checked, not taken as absent.
    for (const [extra, why] of [[{ criterion: null }, 'criterion is not text'], [{ drop: null }, 'drop is not true or false'], [{ criterion: 'New text.', drop: null }, 'both criterion and drop']]) {
      const nulls = await run({ native, setup: unverifiable, args: { clarifications: [{ id: 'Q1', answer: 'Yes.', ...extra }] } })
      assert.equal(nulls.result.stopReason, `The answers do not settle this stop (Q1). Missing: Q1. Invalid: Q1 (${why}).${settle}`, JSON.stringify(extra))
      assert.deepEqual(nulls.result.decisions, [])
    }
  }
  // Natively a later-shaped ID is held for a stop the run may reach; never asked, it is unused.
  const held = await run({ native: true, author: askAt('pair-design-1'), args: { clarifications: [{ id: 'Q1', answer: 'Yes.' }, { id: 'Q5', answer: 'Later.' }] } })
  assert.equal(held.result.status, 'done')
  assert.deepEqual(held.result.unusedAnswers, ['Q5'])
  assert.ok(held.result.report.markdown.includes('\n\nUnused answers: Q5.'))
  assert.deepEqual(held.result.metrics.userDecisions, { asked: 1, answered: 1, unused: 1 })

  // The runner's check takes the run's questions from its history, never from saved answers.
  const prior = { status: 'needs-user', resumable: true, questions: [{ id: 'Q2', about: 'none', kind: 'reviewer', question: 'Rename it?' }],
    decisions: [{ id: 'Q1', about: 'none', kind: 'author', question: 'Keep it?', answer: 'Yes.', label: 'pair-design-1' }] }
  const q = id => ({ id, answer: `Answer ${id}.` })
  let check = L.pairResumeAnswerCheck(prior, [q('Q1'), q('Q2')])
  assert.deepEqual([check.answered.map(a => a.id), check.missing, check.unknown, check.invalid, check.settled, check.message], [['Q2'], [], [], [], true, ''])
  check = L.pairResumeAnswerCheck(prior, [q('Q9'), q('Q1'), q('Q2')])
  assert.deepEqual(check.unknown, ['Q9'])
  assert.equal(check.message, `The answers do not settle this stop (Q2). Unknown: Q9.${settle}`)
  check = L.pairResumeAnswerCheck(prior, [q('Q1')])
  assert.deepEqual(check.missing, ['Q2'])
  // Side by side with the engine's check on the same stop: the same lists and messages, except that
  // an ID numbered above every question asked is held by the engine and unknown to the runner.
  const current = prior.questions
  for (const answers of [[q('Q1'), q('Q2')], [q('Q2')], [q('q2')], [q('Q2'), q('Q2')], [{ id: 'Q2', answer: '' }], [q('Q2'), q('Q0')], [q('Q3'), q('Q2')], [{ ...q('Q2'), criterion: null }], [{ ...q('Q2'), drop: null }]]) {
    const engine = L.pairAnswerCheck(answers, ['Q1', 'Q2'], current, true), runner = L.pairResumeAnswerCheck(prior, answers)
    const later = answers.some(a => a.id === 'Q3')
    assert.deepEqual(runner.missing, engine.missing)
    assert.deepEqual(runner.invalid, engine.invalid)
    assert.deepEqual(runner.unknown, later ? [...engine.unknown, ...engine.held] : engine.unknown)
    assert.deepEqual(engine.held, later ? ['Q3'] : [])
    if (!later && !runner.settled) assert.equal(runner.message, L.pairAnswerMessage(engine, current))
  }
})

test('resume: guidance appears only on a needs-user stop that can continue, with the steps for its host', async () => {
  const quiet = (result, why) => {
    assert.ok(!('resumable' in result), why)
    assert.ok(!('resumeSteps' in result), why)
    for (const text of [result.forTheOrchestrator, result.error, result.stopReason, result.report?.markdown]) assert.doesNotMatch(String(text ?? ''), resumeWords, why)
  }
  // A budget that runs out after the stop overrides it, and with it the resume.
  quiet((await run({ native: true, author: askAt('pair-design-1'), args: { maxTurns: 3 } })).result, 'native budget')
  const budget = await run({ author: askAt('pair-design-1'), args: { maxTurns: 2 } })
  assert.equal(budget.result.status, 'blocked')
  quiet(budget.result, 'codex budget')
  const ended = async (options, status, reason) => {
    const { result } = await run(options)
    assert.equal(result.status, status, reason)
    assert.match(result.stopReason, reason)
    quiet(result, String(reason))
  }
  await ended({ author: a => ({ ...a, testContract: { testRoots: [], checks: [] } }) }, 'blocked', /A concrete test contract is required/)
  await ended({ sameTree: true, review: r => ({ ...r, findings: [finding('The same gap.')] }) }, 'blocked', /Review stalled/)
  await ended({ author: () => null }, 'failed', /The author turn failed/)
  await ended({ measure: m => ({ ...m, scratchError: 'checkout failed', suite: { ...m.suite, ran: false, passed: false, failureKind: 'infrastructure' } }) }, 'blocked', /Verification infrastructure failed/)
  await ended({ setup: { dirty: [' M source.js'] } }, 'blocked', /Tracked working-tree changes/)
  const done = await run({})
  assert.equal(done.result.status, 'done')
  quiet(done.result, 'done')
  // A failed transport of runtime "cli" names no resume either.
  for (const relay of [null, { result: '', error: '' }]) {
    const host = { agent: async () => relay, parallel: null, pipeline: null, phase: () => {}, log: () => {}, budget: {} }
    const failed = await runHosted(execute, host, { task: 'Implement the behavior', runtime: 'cli' })
    assert.equal(failed.error, 'Pair transport returned no result.')
    quiet(failed, 'transport')
  }
  // A council result is left as it is.
  const council = { status: 'blocked', forTheOrchestrator: 'Read it.', summary: { status: 'blocked' } }
  assert.deepEqual(L.withdrawResume(structuredClone(council)), council)

  const steps = result => {
    assert.equal(result.resumable, true)
    assert.ok(result.forTheOrchestrator.includes(result.resumeSteps))
    assert.match(result.resumeSteps, /Show questions\[\] to the user, each under its ID/)
    assert.match(result.resumeSteps, /Don't run dark-factory cleanup on the stopped run/)
    assert.match(result.resumeSteps, /start a new run with the same task and the user's answers in context, passing the last handoff \(\S+\/A\.md\) in plan\.$/)
    return result.resumeSteps
  }
  const native = steps((await run({ native: true, author: askAt('pair-design-1') })).result)
  assert.match(native, /in this same Claude Code session only, call Workflow\(\{name: "dark-factory:pair", resumeFromRunId: /)
  const factory = await run({ native: true, factory: true, abCase: 'ask', author: askAt('pair-design-1') })
  assert.equal(factory.result.workflow, 'factory')
  assert.match(steps(factory.result), /To continue this \/factory run, in this same Claude Code session only, call Workflow\(\{name: "dark-factory:factory", resumeFromRunId: /)
  // A string launched with flags resumes with them as an object, through Pair and Factory alike.
  const flagged = await runOnce({ native: true, stringArgs: '--max-reviews 6 --lenses tests --no-brief --no-arbiter Implement the behavior', author: askAt('pair-design-1') })
  assert.match(steps(flagged.result), /args: <exactly this object: \{"task":"Implement the behavior","maxReviews":"6","lenses":"tests","brief":false,"arbiter":false\}, plus clarifications: /)
  const flaggedFactory = await runOnce({ native: true, factory: true, stringArgs: '--tier simple --no-brief --no-arbiter Implement the behavior', author: askAt('pair-design-1') })
  assert.match(steps(flaggedFactory.result), /"dark-factory:factory", resumeFromRunId: <this run's id>, args: <exactly this object: \{"task":"Implement the behavior","tier":"simple","brief":false,"arbiter":false\}, plus clarifications: /)
  const codex = await run({ args: { hostRunId: 'host-x' }, author: askAt('pair-design-1') })
  assert.match(steps(codex.result), /To continue this run, write a JSON file holding \{"clarifications": \[[^\]]*\]\} and run dark-factory-codex --resume \/repo\/\.council\/host-x --args-file <that file>\./)
  // A /factory run on the Codex host says it is one.
  const codexFactory = await run({ factory: true, abCase: 'ask-host-run-id', args: { hostRunId: 'host-x' }, author: askAt('pair-design-1') })
  assert.equal(codexFactory.result.workflow, 'factory')
  assert.match(steps(codexFactory.result), /To continue this \/factory run, write a JSON file holding \{"clarifications": \[[^\]]*\]\} and run dark-factory-codex --resume \/repo\/\.council\/host-x --args-file <that file>\./)
  // Through runtime "cli" the runner's steps become a /pair call with resume.
  const relayed = { ...codex.result, hostRunDir: '/repo/.council/host-x' }
  const cliHost = { agent: async () => ({ result: JSON.stringify(relayed), error: '' }),
    parallel: null, pipeline: null, phase: () => {}, log: () => {}, budget: {} }
  const cli = await runHosted(execute, cliHost, { task: 'Implement the behavior', runtime: 'cli' })
  assert.match(steps(cli), /call \/pair again with the same args plus runtime: "cli", resume: "\/repo\/\.council\/host-x" and clarifications: /)
  assert.doesNotMatch(cli.forTheOrchestrator, /dark-factory-codex --resume/)
  // The transport relays the runner's --brief result, which keeps the last handoff for the fallback.
  const briefHost = { ...cliHost, budget: {}, agent: async () => ({ result: JSON.stringify(briefResult(relayed)), error: '' }) }
  const brief = await runHosted(execute, briefHost, { task: 'Implement the behavior', runtime: 'cli' })
  assert.ok(relayed.final.post)
  assert.ok(steps(brief).endsWith(`passing the last handoff (${relayed.final.post}) in plan.`))
  assert.equal(brief.resumeSteps, cli.resumeSteps)
})

test('resume: check placement records each native stop and checks it just before the run continues', async () => {
  // The spec review after setup asks nothing here; it is left out of the labels.
  const labels = r => r.calls.map(c => c.label).filter(l => !/^spec\b/.test(l))
  const native = { native: true, author: askAt('pair-design-1') }
  let r = await run(native)
  assert.deepEqual(labels(r), ['setup', 'pair-design-1', 'stop Q1', 'retro'])
  assert.match(r.calls.find(c => c.kind === 'stop').prompt, /\ndark-factory resume-check --run-dir '\/repo\/\.council\/pair-test' --stop Q1 --snapshot 'base' --record\n/)
  const answered = await run({ ...native, args: { clarifications: [{ id: 'Q1', answer: 'Yes.' }] } })
  assert.deepEqual(labels(answered).slice(0, 5), ['setup', 'pair-design-1', 'stop Q1', 'resume-check Q1', 'pair-design-1-answered'])
  const hash = L.pairAnswersHash({}, [{ id: 'Q1', answer: 'Yes.' }])
  assert.match(answered.calls.find(c => c.kind === 'resume').prompt, new RegExp(`\\ndark-factory resume-check --run-dir '/repo/\\.council/pair-test' --stop Q1 --snapshot 'base' --answers '${hash}'\\n`))
  assert.equal(answered.calls.filter(c => ['stop', 'resume'].includes(c.kind)).length, 2)
  // A stop after a code measurement names that snapshot.
  const late = (r, n) => n === 2 ? { ...r, questions: [{ question: 'Keep the flag?', quoted: ['C1: "The requested behavior works."'] }] } : r
  r = await run({ native: true, review: late })
  assert.match(r.calls.find(c => c.kind === 'stop').prompt, /--stop Q1 --snapshot 'pair-code-2' --record/)
  // Two stops: the first stop's check replays where and as it was; the second's is the first new call.
  const twice = { native: true, author: askAt('pair-design-1'), review: (v, n) => n === 1 ? { ...v, questions: [{ question: 'Is the flag documented?', quoted: ['C1: "The requested behavior works."'] }] } : v }
  const one = await run({ ...twice, args: { clarifications: [{ id: 'Q1', answer: 'Yes.' }] } })
  const two = await run({ ...twice, args: { clarifications: [{ id: 'Q1', answer: 'Yes.' }, { id: 'Q2', answer: 'It is.' }] } })
  assert.equal(one.result.status, 'needs-user')
  const n = beforeRetro(one.calls).length
  sameCalls(one, two, n)
  assert.deepEqual(labels({ calls: one.calls.slice(0, n) }), ['setup', 'pair-design-1', 'stop Q1', 'resume-check Q1', 'pair-design-1-answered', 'review pair-design-1-answered (relay)', 'stop Q2'])
  assert.equal(two.calls[n].label, 'resume-check Q2')
  assert.equal(two.result.status, 'done')
  // No record or check: a setup conflict, the Codex host, and an incomplete answer.
  const conflict = call => call.label === 'setup' ? { status: 'needs-user', error: 'Conflict.', questions: ['Which signature?'] } : {}
  r = await run({ native: true, setup: conflict, args: { clarifications: [{ id: 'Q1', answer: 'The new one.' }] } })
  assert.deepEqual(labels(r).slice(0, 3), ['setup', 'setup-answered', 'pair-design-1'])
  r = await run({ author: askAt('pair-design-1'), args: { clarifications: [{ id: 'Q1', answer: 'Yes.' }] } })
  assert.ok(!r.calls.some(c => ['stop', 'resume'].includes(c.kind)))
  assert.equal(labels(r)[2], 'pair-design-1-answered')
  r = await run({ ...native, args: { clarifications: [{ id: 'Q7', answer: 'x' }, { id: 'q1', answer: 'Yes.' }] } })
  assert.deepEqual(labels(r), ['setup', 'pair-design-1', 'stop Q1'])
  // A refused check blocks the run, and a stop that could not be recorded cannot continue.
  r = await run({ ...native, args: { clarifications: [{ id: 'Q1', answer: 'Yes.' }] }, resume: (v, call) => call.kind === 'resume' ? { status: 'refused', reason: 'wt/A changed since stop Q1: sum.cjs' } : v })
  assert.equal(r.result.status, 'blocked')
  assert.equal(r.result.stopReason, 'The run cannot continue past Q1: wt/A changed since stop Q1: sum.cjs')
  assert.ok(!r.calls.some(c => c.label === 'pair-design-1-answered'))
  assert.ok(!('resumable' in r.result))
  assert.match(r.result.forTheOrchestrator, /This stop cannot continue in place: show questions\[\] to the user, then start a new run/)
  r = await run({ ...native, resume: (v, call) => call.kind === 'stop' ? { status: 'refused', reason: 'snapshot ref refs/council/pair-test/A-base is missing' } : v })
  assert.equal(r.result.status, 'needs-user')
  assert.ok(!('resumable' in r.result))
  assert.match(r.result.forTheOrchestrator, /This stop cannot continue in place/)
  assert.doesNotMatch(r.result.forTheOrchestrator, resumeWords)
})

test('pair stops when setup drops a supplied criterion, before any author turn', async () => {
  const criteria = ['The requested behavior works.', 'The old flag still parses.']
  const { result, calls } = await run({ args: { criteria } })
  assert.ok(!calls.some(c => c.kind === 'author'), 'no author turn')
  assert.notEqual(result.status, 'done')
  assert.notEqual(result.final.readiness.state, 'ready')
  assert.ok(result.final.readiness.incomplete.some(x => x.includes('it dropped supplied criterion 2 ("The old flag still parses.")')), JSON.stringify(result.final.readiness))
  // Kept, with a bracketed note: setup goes on to the author.
  const kept = await run({ args: { criteria }, setup: { criteria: [{ id: 'C1', text: criteria[0] }, { id: 'C2', text: `${criteria[1]} [checked by the CLI test]` }] } })
  assert.ok(kept.calls.some(c => c.kind === 'author'))
})

test('maxDesignReviews defaults to 3 of the budget, leaves code at least one review, and parses as --max-design-reviews', () => {
  const cap = args => L.parsePairConfig({ task: 'x', ...args }).pairOptions.maxDesignReviews
  assert.deepEqual([8, 2, 3, 4, 5, 100].map(maxReviews => cap({ maxReviews })), [3, 1, 1, 2, 3, 3])
  assert.equal(cap({ maxReviews: 4, maxDesignReviews: 3 }), 3)
  assert.equal(L.parsePairConfig('--max-reviews 10 --max-design-reviews 5 Implement it').pairOptions.maxDesignReviews, 5)
  for (const [maxReviews, maxDesignReviews] of [[8, 0], [8, 8], [2, 2], [8, 2.5], [8, 'oops']])
    assert.throws(() => L.parsePairConfig({ task: 'x', maxReviews, maxDesignReviews }), /maxDesignReviews must be an integer from 1 to maxReviews - 1/)
})

test('minor design findings do not hold the design: they carry into code review, and from there to the polish pass', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, review: (r, n) => {
      if (n === 1) r.findings = [minor('Document the timing of the cache.')]
      if (n === 2) r.resolutions = [{ id: 'P1', status: 'open', evidence: 'The README still has no timings.' }]
      if (n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'README.md now states the timings.' }]
      return r
    } })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'code'], 'approved at the first design review; the polish check is not a review')
    assert.equal(result.polish.review.label, 'pair-polish')
    assert.deepEqual(result.findings.map(f => [f.id, f.stage, f.severity, f.status]), [['P1', 'design', 'minor', 'fixed']])
    const authors = calls.filter(c => c.kind === 'author'), reviews = calls.filter(c => c.kind === 'review')
    const carried = 'Design finding P1 is still open and carried into this implementation: fix each in the code, tests or documentation, or dispute it with evidence; the reviewer checks it against the code.'
    assert.ok(authors[1].prompt.includes(`Fix all open actionable findings and any failed verification. ${carried} Return design`), authors[1].prompt)
    assert.ok(reviews[1].prompt.includes(' Design finding P1 is still open and carried into code review: resolve it against the implementation, fixed once the code, tests or documentation address it, open otherwise. Add only'))
    assert.ok(!authors[0].prompt.includes('carried into') && !reviews[0].prompt.includes('carried into code review:'), 'nothing is carried at design')
    // The design review says minors don't block it; the code review sends them to the polish pass.
    assert.ok(reviews[0].prompt.includes('Minor findings do not block design approval: they stay open, and code review checks them against the implementation') &&
      reviews[0].prompt.includes('leave benchmark, documentation and wording detail to code review unless a criterion depends on it') &&
      reviews[0].prompt.includes('assess it met when the design satisfies it apart from minor findings') && reviews[0].prompt.includes('do not manufacture findings'))
    assert.ok(reviews.slice(0, 2).every(r => r.prompt.includes('Minor findings never hold the work for a review round of their own')))
    assert.ok(reviews[2].prompt.startsWith('You are the independent reviewer in a pair workflow, checking its polish pass.'))
    assert.ok(!reviews[1].prompt.includes('Minor findings do not block design approval'))
    const md = result.report.markdown
    assert.match(md, /\n4\. Design review 1\/8 by [^:]+: approved\. New: P1 \(minor\) Document the timing of the cache\. Criteria all met\. Minor finding P1 stays open for code review\.\n/)
    assert.match(md, /Code review 2\/8 by [^:]+: approved\. Still open: P1\. Criteria all met\.\n7\. Only minor findings are open \(P1\), so [^\n]+ gets one polish pass\.\n/)
    assert.match(md, /- P1: fixed in the polish pass\. Document the timing of the cache\./)
  }
  // Left open after the polish pass, the minor finding is reported, and the run is still ready.
  const { result } = await run({ args: { maxReviews: 3 }, review: (r, n) => n === 1 ? { ...r, findings: [minor('Document the timing of the cache.')] } : r })
  assert.equal(result.status, 'done')
  assert.equal(result.final.readiness.state, 'ready')
  assert.deepEqual(result.final.readiness.blocked, [])
  assert.match(result.report.markdown, /\n- P1: still open after the polish pass\. Document the timing of the cache\./)
})

test('blocker and major design findings still hold the design, and a minor finding cannot stand in for a rejecting check', async () => {
  for (const severity of ['blocker', 'major']) {
    const { result } = await run({ review: (r, n) => {
      if (n === 1) r.findings = [minor('Design omits the boundary.'), { ...finding('The cache can go stale.'), severity }]
      if (n === 2) r.resolutions = [{ id: 'P2', status: 'fixed', evidence: 'The design rebuilds the cache per request.' }]
      if (n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The code covers the boundary.' }]
      return r
    } })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'design', 'code'], 'the open minor P1 did not hold the second design review')
  }
  // The corrected review cites the rejecting check, and the design passes with the minor finding open.
  const { result, calls } = await run({ review: (r, n) => {
    if (n === 1) { r.challenges[0].rejectingCheckIds = []; r.findings = [minor('No check rejects the wrong boundary.')] }
    return r
  } })
  const corrected = calls.find(c => c.kind === 'review' && c.prompt.includes('# Correct the previous structured review'))
  assert.ok(corrected?.prompt.includes('raise an evidenced blocker or major finding or assess C1 partial or unmet.'), corrected?.prompt.slice(0, 200))
  assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'code'])
})

// Every design review files a new major finding, so the design never passes.
const neverApproved = (r, n, call) => /# Review stage: design/.test(call.prompt) ? { ...r, findings: [major(`Design gap ${n}.`)] } : r

test('a design still unapproved after maxDesignReviews stops for the user with its rounds, open findings and choices', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, review: neverApproved })
    assert.equal(result.status, 'needs-user')
    assert.equal(result.resumable, true)
    assert.deepEqual(calls.filter(c => ['author', 'review'].includes(c.kind)).map(c => c.label.replace(/^review /, 'r:').replace(' (relay)', '')),
      ['pair-design-1', 'r:pair-design-1', 'pair-design-2', 'r:pair-design-2', 'pair-design-3', 'r:pair-design-3'], 'no fourth author turn')
    const reason = 'The design used its review allowance (3 of 3 design reviews) without approval, with 3 design findings open (3 major).'
    assert.equal(result.stopReason, reason)
    assert.equal(result.questions.length, 1)
    const [q] = result.questions
    assert.deepEqual([q.id, q.about, q.kind], ['Q1', 'none', 'design'])
    assert.equal(q.question, `${reason} Design rounds: review 1: 1 new finding; open 1 major; design 8 words. review 2: 1 new finding; open 2 major; design 8 words. ` +
      'review 3: 1 new finding; open 3 major; design 8 words. Open design findings: P1 (major) Design gap 1; P2 (major) Design gap 2; P3 (major) Design gap 3. 5 reviews of 8 remain. ' +
      'Choose one. (a) Continue the design: answer with a scope decision the author and reviewer then follow, for example narrow the scope, or accept named findings as documented residuals; ' +
      'the design gets up to 3 more reviews. (b) Start the implementation now: answer with implement: true; the open design findings carry into code review as open items, ' +
      'and each blocker or major one still blocks readiness until the reviewer closes it. (c) Stop: don\'t continue this run.')
    assert.equal(result.final.readiness.state, 'blocked')
    assert.ok(result.final.readiness.blocked.includes('P3 (major): Design gap 3.'))
    assert.ok(result.final.readiness.incomplete.includes(reason))
    assert.match(result.resumeSteps, /One to a question of kind design continues the design with the answer as a scope decision, or, with implement: true, starts the implementation/)
    const md = result.report.markdown
    assert.ok(md.includes(`\n9. ${reason} The run asked the user Q1: continue the design with a scope decision, start the implementation with the open design findings, or stop.\n10. Stopped after 3 reviews of 8 for the user's answers.`), md)
    assert.ok(md.includes('\n- The design reached its review allowance in review pair-design-3; the run stopped for the user (Q1).'), md)
  }
  // Other stops never mention the design choice; and without a design stage there is no allowance.
  assert.doesNotMatch((await run({ author: askAt('pair-design-1') })).result.resumeSteps, /kind design/)
  const direct = await run({ args: { design: false, maxDesignReviews: 1 }, review: (r, n) => n < 5 ? { ...r, findings: [major(`Gap ${n}.`)] }
    : { ...r, resolutions: [1, 2, 3, 4].map(i => ({ id: `P${i}`, status: 'fixed', evidence: 'Fixed in code.' })) } })
  assert.equal(direct.result.status, 'done')
  assert.equal(direct.result.reviews.length, 5)
})

test('a design stop answered with a scope decision continues the design for another allowance, within the total budget', async () => {
  const answer = 'Narrow the scope to the parser; accept P3 as a documented residual.'
  for (const native of [false, true]) {
    const plain = await run({ native, review: neverApproved })
    const answered = await run({ native, review: neverApproved, args: { clarifications: [{ id: 'Q1', answer }] } })
    const n = beforeRetro(plain.calls).length
    sameCalls(plain, answered, n)
    const next = answered.calls[n + (native ? 1 : 0)]
    assert.equal(next.label, 'pair-design-4')
    assert.ok(next.prompt.includes('\n- Q1 (about none; asked in review pair-design-3): The design used its review allowance (3 of 3 design reviews) without approval') && next.prompt.includes(`Answer: ${answer}\n`))
    // Still unapproved after three more, it asks again; Q2 continues the numbering.
    assert.equal(answered.result.status, 'needs-user')
    assert.deepEqual(answered.result.questions.map(q => [q.id, q.kind]), [['Q2', 'design']])
    assert.equal(answered.result.stopReason, 'The design used its review allowance (6 of 6 design reviews) without approval, with 6 design findings open (6 major).')
    assert.deepEqual(answered.result.reviews.map(r => r.stage), Array(6).fill('design'))
    assert.ok(answered.result.report.markdown.includes(`\n- The design reached its review allowance in review pair-design-3; the user continued the design (Q1): ${answer}`), answered.result.report.markdown)
    // A design the continued review approves goes on to code as usual.
    const fixed = await run({ native, args: { clarifications: [{ id: 'Q1', answer }] }, review: (r, n, call) => n <= 3 ? neverApproved(r, n, call)
      : n === 4 ? { ...r, resolutions: [1, 2, 3].map(i => ({ id: `P${i}`, status: i === 3 ? 'refuted' : 'fixed', evidence: 'Settled by the narrowed scope.' })) } : r })
    assert.equal(fixed.result.status, 'done')
    assert.deepEqual(fixed.result.reviews.map(r => r.stage), ['design', 'design', 'design', 'design', 'code'])
  }
  // A continued design whose allowance outruns the budget ends on the budget, not another stop.
  const { result } = await run({ args: { maxReviews: 5, clarifications: [{ id: 'Q1', answer: 'Keep going.' }] }, review: neverApproved })
  assert.equal(result.status, 'blocked')
  assert.equal(result.stopReason, 'Review budget exhausted (5); work remains unresolved.')
  assert.deepEqual(result.questions, [])
})

test('a design stop answered with implement: true starts the implementation with the open design findings carried as open items', async () => {
  const clarifications = [{ id: 'Q1', answer: 'Implement it; the findings are implementation detail.', implement: true }]
  for (const native of [false, true]) {
    const plain = await run({ native, review: neverApproved })
    const fix = (r, n, call) => n <= 3 ? neverApproved(r, n, call) : n === 5 ? { ...r, resolutions: [1, 2, 3].map(i => ({ id: `P${i}`, status: 'fixed', evidence: 'The code covers it.' })) } : r
    const answered = await run({ native, review: fix, args: { clarifications } })
    const n = beforeRetro(plain.calls).length
    sameCalls(plain, answered, n)
    const next = answered.calls[n + (native ? 1 : 0)]
    assert.equal(next.label, 'pair-code-4')
    assert.match(next.prompt, /# Stage: implementation/)
    assert.ok(next.prompt.includes('Design findings P1, P2, P3 are still open and carried into this implementation: fix each in the code, tests or documentation, or dispute it with evidence; the reviewer checks them against the code.'))
    assert.ok(next.prompt.includes('Answer: Implement it; the findings are implementation detail. The user chose to start the implementation with the open design findings carried into code review as open items.\n'))
    const codeReview = answered.calls.filter(c => c.kind === 'review')[3]
    assert.ok(codeReview.prompt.includes('Design findings P1, P2, P3 are still open and carried into code review: resolve each against the implementation'))
    // The first code review leaves them open, so the run is not ready until the second fixes them.
    assert.equal(answered.result.status, 'done')
    assert.deepEqual(answered.result.reviews.map(r => r.stage), ['design', 'design', 'design', 'code', 'code'])
    assert.equal(answered.result.decisions[0].implement, true)
    const md = answered.result.report.markdown
    assert.ok(md.includes('\n- Q1 (about none; asked in review pair-design-3): ') && md.includes('Answer: Implement it; the findings are implementation detail. The implementation started with the open design findings carried into code review.'), md)
    assert.match(md, /The user answered Q1; the run continues\.\n\d+\. The implementation starts on the user's answer, with P1, P2, P3 open for code review\.\n/)
    assert.ok(md.includes('\n- The design reached its review allowance in review pair-design-3; the user chose to start the implementation with the open design findings carried into code review (Q1).'), md)
    // Left open, they block readiness.
    const open = await run({ native, review: neverApproved, args: { maxReviews: 5, clarifications } })
    assert.equal(open.result.status, 'blocked')
    assert.deepEqual(open.result.final.readiness.blocked, ['P1 (major): Design gap 1.', 'P2 (major): Design gap 2.', 'P3 (major): Design gap 3.'])
  }
  // implement answers only the design question, and only as true or false.
  for (const implement of ['yes', null]) {
    const { result } = await run({ review: neverApproved, args: { clarifications: [{ id: 'Q1', answer: 'Yes.', implement }] } })
    assert.equal(result.stopReason, 'The answers do not settle this stop (Q1). Missing: Q1. Invalid: Q1 (implement is not true or false). Answer every question at this stop under its ID, and only questions this run asked.')
  }
  const { result } = await run({ author: askAt('pair-design-1'), args: { clarifications: [{ id: 'Q1', answer: 'Yes.', implement: true }] } })
  assert.match(result.stopReason, /Invalid: Q1 \(implement answers only a question about the design review allowance\)/)
  // implement: false is a plain continue.
  const cont = await run({ review: neverApproved, args: { clarifications: [{ id: 'Q1', answer: 'Keep designing.', implement: false }] } })
  assert.equal(cont.result.questions[0]?.id, 'Q2')
  // An answer without implement keeps the hash it had before the field existed.
  const S = { pair: {} }
  assert.equal(L.pairAnswersHash(S, [{ id: 'Q1', answer: 'Yes.' }]), L.promptHash(JSON.stringify([['Q1', 'Yes.', null, null]])))
  assert.notEqual(L.pairAnswersHash(S, [{ id: 'Q1', answer: 'Yes.', implement: true }]), L.pairAnswersHash(S, [{ id: 'Q1', answer: 'Yes.' }]))
})

// ---------------------------------------------------------------- the spec review
// One fresh reviewer reads setup's criteria before the first author turn. A finding a reading
// settles goes to the author's readings ledger; a conflict only the user can settle stops the run,
// and the answer runs setup again.

// The pass a spec turn belongs to: spec, spec-2, … (natively the label carries the relay's suffix).
const specPass = call => Number((String(call.label).match(/^spec-(\d+)/) || [])[1] || 1)
const specFinding = (over = {}) => ({ criteria: ['C1'], statement: 'C1 calls the entry point parse(), but src/a.js has only read().',
  quoted: ['C1: "The requested behavior works."'], evidence: 'src/a.js:1 defines read() and nothing named parse().', settle: 'reading',
  reading: 'Read parse() as read(), the entry point src/a.js has.', question: '', revisits: '', leftOpen: '', ...over })
const specConflict = (over = {}) => specFinding({ statement: 'C1 fixes tests/config.json, which the new tests may not share.', settle: 'user', reading: '',
  quoted: ['C1: "The behavior reads tests/config.json."', 'Rule: "Tests that depend on new code go in their own files"'],
  question: 'C1 fixes tests/config.json, but tests of new code need their own files. Rename the file, or let the new tests share it?', ...over })
const specReading = (over = {}) => reading({ requirement: 'S1, C1', literal: 'parse()', reading: 'read(), as S1 proposes.', reason: 'src/a.js has no parse().', ...over })

function goldenCalls(name, calls) {
  const dir = new URL(`test/golden/${name}/`, root)
  if (process.env.UPDATE_GOLDEN) mkdirSync(dir, { recursive: true })
  for (const [i, call] of calls.entries()) {
    const file = new URL(`${i}-${call.kind}.txt`, dir)
    const value = call.prompt.replace(/\n*$/, '\n')
    if (process.env.UPDATE_GOLDEN) writeFileSync(file, value)
    else assert.equal(value, readFileSync(file, 'utf8'), `Prompt changed: ${fileURLToPath(file)}`)
  }
}

test('the spec review reads setup\'s criteria in a fresh read-only turn on the reviewer\'s model, before the first author turn', async () => {
  for (const native of [false, true]) {
    const { result, calls, events } = await run({ native, spec: v => ({ ...v, summary: 'The criteria hold together.' }) })
    assert.equal(result.status, 'done')
    assert.deepEqual(calls.slice(0, 3).map(c => c.kind), ['setup', 'spec', 'author'])
    const spec = calls[1]
    assert.equal(spec.label, native ? 'spec (relay)' : 'spec')
    assert.ok('process' in spec.schema.properties, 'the spec reviewer can leave a process note')
    if (!native) {
      assert.deepEqual(events.slice(0, 3), ['setup', 'measure:base', 'spec'], 'after the runner\'s baseline')
      assert.deepEqual([spec.who, spec.effort, spec.sandbox, spec.fresh, spec.cwd, spec.writable, spec.role], ['Claude Opus', 'medium', 'read-only', true, '/repo', [], 'spec'])
    }
    assert.ok(spec.prompt.includes('\n# Verification command\n\n`node test.cjs`, run from the root of a worktree. At the starting commit it passes.\n'))
    assert.ok(spec.prompt.includes('\n# Acceptance criteria (written by setup from the task and the code)\n\n- C1: The requested behavior works.\n'))
    assert.ok(spec.prompt.includes('\n# The rules this run holds the work to\n\n- The author works in its own git worktree'))
    assert.ok(spec.prompt.includes('- Tests that depend on new code go in their own files, apart from the tests of behaviour that must stay the same, unless the user or a plan names the files.'))
    assert.doesNotMatch(spec.prompt, /Explicit user decisions|don't ask again/)
    const name = native ? 'Codex Astra' : 'Claude Opus'
    assert.match(result.report.markdown, new RegExp(`\\n2\\. Spec review by ${name}: no problems in the criteria\\.\\n`))
    assert.ok(result.report.markdown.includes(`\n\nSpecification review:\n\n- spec by ${name}: The criteria hold together.`), result.report.markdown)
    assert.deepEqual(result.spec.passes, [{ label: 'spec', reviewer: name, ok: true, summary: 'The criteria hold together.', findings: [], stopped: false }])
    // No finding reaches either participant.
    assert.ok(calls.filter(c => ['author', 'review'].includes(c.kind)).every(c => !c.prompt.includes('# Spec review findings')))
  }
  // Without a design stage the reviewer is told so.
  const direct = await run({ native: true, args: { design: false } })
  assert.match(direct.calls[1].prompt, /One author will do the task below, and an independent reviewer/)
  assert.match(direct.calls[1].prompt, /This run has no design stage: the author writes the deliverable and its test contract together\./)
})

test('a spec finding a reading settles goes to the author, who answers it in readings, and the reviewer rules on it', async () => {
  for (const native of [false, true]) {
    let authors = 0
    const { result, calls } = await run({ native, spec: v => ({ ...v, summary: 'C1 misnames the entry point.', findings: [specFinding()] }),
      author: a => ({ ...a, readings: ++authors === 1 ? [specReading()] : [] }),
      // As a live Opus reviewer did, the first review also marks S1 fixed in resolutions: the ruling
      // settles it, so that resolution is left out and the review stands.
      review: (r, n) => n === 1 ? { ...r, rulings: [{ id: 'R1', ruling: 'accepted', evidence: 'src/a.js:1 has read() only.' }],
        resolutions: [{ id: 'S1', status: 'fixed', evidence: 'The design adopts the reading.' }] } : r })
    assert.equal(result.status, 'done')
    assert.deepEqual(calls.filter(c => c.kind === 'author').map(c => c.label), ['pair-design-1', 'pair-code-2'], 'no correction')
    assert.equal(calls.filter(c => c.kind === 'review').length, 2, 'no reviewer correction')
    assert.ok(result.notes.includes('review pair-design-1: ignored a resolution of a spec finding, which its reading\'s ruling settles.'), result.notes.join('\n'))
    const block = '\n- S1 (about C1): C1 calls the entry point parse(), but src/a.js has only read().\n  Requirements as written: C1: "The requested behavior works."\n' +
      '  Evidence: src/a.js:1 defines read() and nothing named parse().\n  Proposed reading: Read parse() as read(), the entry point src/a.js has.\n'
    const [author] = calls.filter(c => c.kind === 'author'), [review] = calls.filter(c => c.kind === 'review')
    for (const prompt of [author.prompt, review.prompt]) assert.ok(prompt.includes('\n# Spec review findings\n\n') && prompt.includes(block), prompt)
    assert.match(author.prompt, /Answer it in readings, citing its ID in requirement \(for example "S1, C1"\)/)
    assert.match(review.prompt, /a reading that answers a spec finding may also rest on the code the finding cites\. That ruling settles the spec finding: resolutions name only review findings, never a spec finding's ID\. A spec finding no reading in the ledger answers is unresolved: file it as a finding\./)
    assert.deepEqual(result.spec.findings.map(f => [f.id, f.to, f.settle]), [['S1', 'author', 'reading']])
    const md = result.report.markdown
    assert.match(md, /\n2\. Spec review by [^:]+: 1 finding\. For the author: S1 \(C1\) C1 calls the entry point parse\(\), but src\/a\.js has only read\(\)\.\n/)
    assert.ok(md.includes('\n  - S1 (C1): C1 calls the entry point parse(), but src/a.js has only read() → for the author: reading R1, accepted.'), md)
    // An author whose first turn answers no finding gets one correction; then the reviewer files it.
    const missed = await run({ native, spec: v => ({ ...v, findings: [specFinding()] }) })
    assert.equal(missed.result.status, 'done')
    const turns = missed.calls.filter(c => c.kind === 'author')
    assert.deepEqual(turns.map(c => c.label), ['pair-design-1', 'pair-design-1-corrected', 'pair-code-2'])
    assert.ok(turns[1].prompt.includes('The engine could not accept your design output: The readings answer no spec finding S1. List a reading for each, citing its ID in requirement (for example "S1, C1"), with what the work does about it.'))
    assert.ok(missed.result.report.markdown.includes(' → for the author: no reading answers it.'))
    // Without a design stage, the same single correction.
    const direct = await run({ native, args: { design: false }, spec: v => ({ ...v, findings: [specFinding()] }) })
    const directTurns = direct.calls.filter(c => c.kind === 'author')
    assert.deepEqual(directTurns.slice(0, 2).map(c => c.label), ['pair-code-1', 'pair-code-1-corrected'])
    assert.match(directTurns[1].prompt, /could not accept your test contract, replay mapping or readings: The readings answer no spec finding S1\./)
  }
  // A reading that names the ID anywhere answers it.
  const S = { pair: { ...L.newPairState(), spec: { passes: [{ label: 'spec' }], findings: [{ id: 'S1', pass: 'spec', to: 'author' }, { id: 'S12', pass: 'spec', to: 'author' }] } } }
  assert.equal(L.pairSpecReadingsError(S, { readings: [{ requirement: 'C2', reading: 'As S12 proposes.' }] }), 'The readings answer no spec finding S1. List a reading for each, citing its ID in requirement (for example "S1, C1"), with what the work does about it.')
  assert.equal(L.pairSpecReadingsError(S, { readings: [{ requirement: 'S1 and S12' }] }), null)
})

test('a conflict only the user can settle stops before the author; answered, setup runs again and the spec review reads the new criteria', async () => {
  const spec = (v, call) => specPass(call) === 1 ? { ...v, summary: 'C1 conflicts with the isolation rule.', findings: [specConflict(), specFinding()] }
    : { ...v, summary: 'The criteria hold together.' }
  const answer = { id: 'Q1', answer: 'Let the new tests share tests/config.json.' }
  for (const native of [false, true]) {
    const args = native ? {} : { hostRunId: 'host-x' }
    const stopped = await run({ native, spec, args })
    const r = stopped.result
    assert.equal(r.status, 'needs-user')
    assert.equal(r.resumable, true)
    assert.equal(r.stopReason, 'The spec review found a conflict in the criteria that only the user can settle.')
    const question = 'C1 fixes tests/config.json, but tests of new code need their own files. Rename the file, or let the new tests share it? ' +
      'Requirements as written: C1: "The behavior reads tests/config.json."; Rule: "Tests that depend on new code go in their own files"'
    assert.deepEqual(r.questions, [{ id: 'Q1', about: 'C1', kind: 'spec', question }])
    assert.ok(!stopped.calls.some(c => c.kind === 'author'), 'no author turn')
    assert.deepEqual(beforeRetro(stopped.calls).map(c => c.label), native ? ['setup', 'spec (relay)', 'stop Q1'] : ['setup', 'spec'])
    assert.deepEqual(r.spec.findings.map(f => [f.id, f.to, f.asked]), [['S1', 'user', 'Q1'], ['S2', 'author', '']])
    const md = r.report.markdown
    assert.match(md, /\n3\. The spec review asked the user a question: Q1 \(about C1\) C1 fixes tests\/config\.json, but tests of new code need their own files\. Rename the file, or let the new tests share it\?\n/)
    assert.ok(md.includes(' → asked the user as Q1, unanswered.'), md)
    assert.ok(md.includes(`\n- Q1 (about C1): ${question}`), md)

    const answered = await run({ native, spec, args: { ...args, clarifications: [answer] } })
    const n = beforeRetro(stopped.calls).length
    sameCalls(stopped, answered, n)
    assert.deepEqual(answered.calls.slice(0, n + (native ? 4 : 3)).map(c => c.label), native
      ? ['setup', 'spec (relay)', 'stop Q1', 'resume-check Q1', 'setup-answered', 'spec-2 (relay)', 'pair-design-1']
      : ['setup', 'spec', 'setup-answered', 'spec-2', 'pair-design-1'])
    const setup2 = answered.calls.find(c => c.label === 'setup-answered').prompt
    assert.ok(setup2.includes('\nThis setup runs again because the user answered questions the run asked, listed below: write the acceptance criteria so that they follow every answer.\n\n# Explicit user decisions\n'), setup2)
    assert.ok(setup2.includes(`\n- Q1 (about C1; asked in spec): ${question} Answer: ${answer.answer}\n`))
    if (!native) assert.match(setup2, /--run-id 'host-x-pair-answered'/)
    const spec2 = answered.calls.find(c => c.kind === 'spec' && specPass(c) === 2).prompt
    assert.ok(spec2.includes('\n# Explicit user decisions\n') && spec2.includes(' The user\'s decisions above settle what they answer: don\'t ask again about anything they settle, only about a conflict they leave open, and then set `revisits` to the decision\'s ID and say in `leftOpen` what its answer leaves open. A question an answer already settles goes to the author, not the user.'))
    // The first pass's settleable finding reviewed criteria setup has since replaced.
    assert.ok(answered.calls.filter(c => c.kind === 'author').every(c => !c.prompt.includes('# Spec review findings')))
    assert.equal(answered.result.status, 'done')
    assert.deepEqual(answered.result.decisions.map(d => [d.id, d.kind, d.about, d.label]), [['Q1', 'spec', 'C1', 'spec']])
    assert.deepEqual(answered.result.spec.passes.map(p => [p.label, p.stopped]), [['spec', true], ['spec-2', false]])
    const done = answered.result.report.markdown
    assert.ok(done.includes(` → asked the user as Q1, who answered: ${answer.answer}`), done)
    assert.ok(done.includes(' → for the author, but setup ran again before any author turn.'), done)
    assert.match(done, /\n4\. The user answered Q1; the run continues\.\n5\. Setup: 1 acceptance criterion \(C1\); [^\n]*\n6\. Spec review by [^:]+: no problems in the criteria\.\n/)
    assert.ok(answered.result.notes.includes('spec: setup runs again with the user\'s answers, in a new run; remove /repo/.council/pair-test with dark-factory cleanup --run-dir \'/repo/.council/pair-test\' --all once this run is delivered.'), JSON.stringify(answered.result.notes))
    // An answer that doesn't settle the stop stops it again, with no further turn.
    const bad = await run({ native, spec, args: { ...args, clarifications: [{ ...answer, drop: true }] } })
    assert.equal(bad.result.status, 'needs-user')
    assert.match(bad.result.stopReason, /Invalid: Q1 \(criterion and drop answer only a question about a criterion\)/)
    assert.equal(bad.calls.length, n)
  }
})

test('the spec review stops at most twice; a repeated question or a third conflict goes to the author', async () => {
  for (const native of [false, true]) {
    // The same question again after its answer: the author gets it, with no reading.
    const same = await run({ native, spec: v => ({ ...v, findings: [specConflict()] }), args: { clarifications: [{ id: 'Q1', answer: 'Share the file.' }] } })
    assert.equal(same.result.status, 'done')
    assert.deepEqual(same.result.spec.findings.map(f => [f.id, f.pass, f.to]), [['S1', 'spec', 'user'], ['S2', 'spec-2', 'author']])
    const author = same.calls.find(c => c.kind === 'author').prompt
    assert.ok(author.includes('\n- S2 (about C1): C1 fixes tests/config.json, which the new tests may not share.\n') &&
      author.includes('\n  No reading settles it, the spec reviewer found: C1 fixes tests/config.json, but tests of new code need their own files. Rename the file, or let the new tests share it?\n'), author)
    assert.match(author, /Where a finding has no proposed reading and none inside the task's words settles it, return needs-user with the question instead\./)
    // A fresh conflict on each pass: two stops, then the third goes to the author.
    const fresh = (v, call) => ({ ...v, findings: [specConflict({ question: `Conflict ${specPass(call)}: rename the file, or share it?` })] })
    const twice = await run({ native, spec: fresh, args: { clarifications: [{ id: 'Q1', answer: 'Rename it.' }] } })
    assert.equal(twice.result.status, 'needs-user')
    assert.deepEqual(twice.result.questions.map(q => [q.id, q.kind]), [['Q2', 'spec']])
    const thrice = await run({ native, spec: fresh, args: { clarifications: [{ id: 'Q1', answer: 'Rename it.' }, { id: 'Q2', answer: 'Share it.' }] } })
    assert.equal(thrice.result.status, 'done')
    assert.deepEqual(thrice.result.spec.findings.map(f => [f.pass, f.to]), [['spec', 'user'], ['spec-2', 'user'], ['spec-3', 'author']])
    assert.deepEqual(thrice.calls.filter(c => c.kind === 'setup').map(c => c.label), ['setup', 'setup-answered', 'setup-answered-2'])
  }
})

// Reworded repeats of an answered question (the first asked, the second asks again), and near
// misses: a question on the same subject that asks something else, or one with another file,
// identifier, version or option.
const SPEC_REPEATS = [
  ['Should tests live in AlgebraTest.php?', 'Must the new tests be added to AlgebraTest.php or a separate file?'],
  ['C2 puts the new tests in tests/AlgebraTest.php, but the rules put tests of new code in their own files. Add them to AlgebraTest.php, or create a separate test file?',
    'Must the new tests be added to AlgebraTest.php or a separate file?'],
  ['C1 fixes tests/config.json, but tests of new code need their own files. Rename the file, or let the new tests share it?',
    'Tests of new code need their own files, yet C3 fixes tests/config.json. Should the file be renamed, or may the new tests share it?'],
  ['C3 requires parse() to throw InvalidArgumentException, but C4 says it returns null on bad input. Which should it do?',
    'Which wins for bad input: C3\'s InvalidArgumentException from parse(), or C4\'s null return?'],
  ['The task says to support PHP 7.4, but C2 requires typed properties with union types, which need PHP 8.0. Drop 7.4 support or avoid union types?',
    'C2 needs union types (PHP 8.0) while the task requires PHP 7.4 support: should the work drop PHP 7.4, or avoid union types?'],
  ['Should the CLI flag be --dry-run, as the task says, or --check, as docs/cli.md says?', 'The task names the flag --dry-run but docs/cli.md calls it --check; which name should the CLI use?'],
]
const SPEC_NEAR_MISSES = [
  ['Should the new tests go in tests/AlgebraTest.php or a separate file?',
    'C2 puts the new tests in tests/AlgebraTest.php, which has no data provider for the matrix cases; add a data provider, or write one test method per case?'],
  ['C1 fixes tests/config.json, but tests of new code need their own files. Rename the file, or let the new tests share it?',
    'C1 fixes tests/config.json, which the baseline suite also reads; may the new tests change its contents, or must they copy it to a fixture?'],
  ['C3 requires parse() to throw InvalidArgumentException, but C4 says it returns null on bad input. Which should it do?',
    'C3 requires parse() to throw InvalidArgumentException, but the existing parser throws DomainException for the same input. Which exception class should parse() throw?'],
  ['The task says to support PHP 7.4, but C2 requires typed properties with union types, which need PHP 8.0. Drop 7.4 support or avoid union types?',
    'The task supports PHP 7.4, but composer.json requires PHP 8.1 for the test suite. Should the composer.json PHP constraint be lowered?'],
  ['Should the CLI flag be --dry-run, as the task says, or --check, as docs/cli.md says?', 'Should --dry-run also print the diff it would apply, as docs/cli.md describes for --check?'],
  ['Should the new tests go in tests/AlgebraTest.php or a separate file?', 'Should the new tests for Matrix::inverse go in tests/MatrixTest.php or a separate file?'],
  ['C1 fixes tests/config.json, but tests of new code need their own files. Rename the file, or let the new tests share it?',
    'C2 fixes tests/fixtures.json, but tests of new code need their own files. Rename the fixture, or let the new tests share it?'],
  ['Which wins?', 'Which one wins?'],
]

test('a question is the same as an answered one only when it names the same things and shares most of its words', () => {
  for (const [a, b] of SPEC_REPEATS) {
    assert.ok(L.pairSameQuestion(a, b), `a repeat: ${b}`)
    assert.ok(L.pairSameQuestion(b, a), `either way round: ${b}`)
  }
  for (const [a, b] of SPEC_NEAR_MISSES) {
    assert.ok(!L.pairSameQuestion(a, b), `a new question: ${b}`)
    assert.ok(!L.pairSameQuestion(b, a), `either way round: ${b}`)
  }
  // The words that look like code are compared by name; a path by its last part.
  const words = L.pairQuestionWords('Should C1\'s parse() throw, as tests/Unit/AlgebraTest.php and --dry-run in PHP 8.0 expect?')
  assert.deepEqual([...words.names], ['algebratest.php', '--dry-run', '8.0'])
  assert.deepEqual([...words.words], ['parse', 'throw', 'algebratest.php', '--dry-run', 'php', '8.0', 'expect'])
  // A limit: one changed word in an otherwise identical question is the same question, unless the
  // reviewer says it revisits the answer and what the answer leaves open (pairIngestSpec).
  assert.ok(L.pairSameQuestion('Should the parser reject empty input or return an empty list?', 'Should the parser reject whitespace-only input or return an empty list?'))
})

test('a spec question that repeats an answered one goes to the author; a stated revisit or a new question goes to the user', () => {
  const S = { specReviewers: [{ name: 'Codex Astra' }], pair: L.newPairState() }
  const [asked, reworded] = SPEC_REPEATS[1], nearMiss = SPEC_NEAR_MISSES[0][1]
  L.pairIngestSpec(S, { summary: '', findings: [specConflict({ question: asked })] }, 'spec')
  S.pair.spec.passes[0].stopped = true
  S.pair.spec.findings[0].asked = 'Q1'
  S.pair.decisions.push({ id: 'Q1', about: 'C1', kind: 'spec', question: `${asked} Requirements as written: C2`, answer: 'Add them to AlgebraTest.php.', label: 'spec' })
  // The answered set lives in state a checkpoint saves and a resumed run rebuilds: it survives JSON.
  const resumed = JSON.parse(JSON.stringify(S))
  const pass = L.pairIngestSpec(resumed, { summary: '', findings: [
    specConflict({ question: reworded }),
    specConflict({ question: nearMiss }),
    specConflict({ question: 'Where do the matrix helpers go?', revisits: 'Q1', leftOpen: '' }),
    specConflict({ question: reworded, revisits: 'Q1', leftOpen: 'Whether the shared setup helper moves with the tests.' }),
    specConflict({ question: reworded, revisits: 'Q7', leftOpen: 'Something.' }),
    specFinding(),
  ] }, 'spec-2')
  const fs = pass.findings.map(id => resumed.pair.spec.findings.find(f => f.id === id))
  assert.deepEqual(fs.map(f => [f.id, f.to, f.repeats, f.revisits]), [
    ['S2', 'author', 'Q1', ''], // reworded: the guard
    ['S3', 'user', '', ''], // same file and subject, another question
    ['S4', 'author', 'Q1', 'Q1'], // a stated revisit that names nothing left open
    ['S5', 'user', '', 'Q1'], // a stated revisit, with what the answer leaves open
    ['S6', 'author', 'Q1', ''], // no such decision: not a revisit, so the guard
    ['S7', 'author', '', ''], // a reading
  ])
  assert.equal(L.pairSpecQuestion(fs[3]), `${reworded} Your answer to Q1 leaves this open: Whether the shared setup helper moves with the tests. Requirements as written: ${specConflict().quoted.join('; ')}`)
  const block = L.pairSpecBlock(resumed, 'author')
  assert.ok(block.includes(`\n- S2 (about C1): ${specConflict().statement}\n`) && block.includes(`\n  No reading settles it, the spec reviewer found: ${reworded}\n  It repeats Q1, which the user answered above; read it by that answer.\n`), block)
  assert.match(L.pairSpecLine(resumed, pass), /For the author: S2 \(C1\) [^;]* \(repeats Q1\); S4 /)
})

test('a reworded repeat of an answered spec question reaches the author in the resumed run; a new one stops for the user', async () => {
  const [asked, reworded] = SPEC_REPEATS[1], nearMiss = SPEC_NEAR_MISSES[0][1]
  for (const native of [false, true]) {
    const spec = second => (v, call) => ({ ...v, findings: [specConflict({ question: specPass(call) === 1 ? asked : second })] })
    const repeat = await run({ native, spec: spec(reworded), args: { clarifications: [{ id: 'Q1', answer: 'Add them to AlgebraTest.php.' }] } })
    assert.equal(repeat.result.status, 'done')
    assert.deepEqual(repeat.result.spec.findings.map(f => [f.id, f.pass, f.to, f.asked, f.repeats]), [['S1', 'spec', 'user', 'Q1', ''], ['S2', 'spec-2', 'author', '', 'Q1']])
    assert.ok(repeat.calls.find(c => c.kind === 'author').prompt.includes(`\n  No reading settles it, the spec reviewer found: ${reworded}\n  It repeats Q1, which the user answered above; read it by that answer.\n`))
    assert.ok(repeat.result.report.markdown.includes(' → for the author, as a repeat of Q1: no reading answers it.'), repeat.result.report.markdown)
    const fresh = await run({ native, spec: spec(nearMiss), args: { clarifications: [{ id: 'Q1', answer: 'Add them to AlgebraTest.php.' }] } })
    assert.equal(fresh.result.status, 'needs-user')
    assert.deepEqual(fresh.result.questions.map(q => [q.id, q.kind, q.question.startsWith(nearMiss)]), [['Q2', 'spec', true]])
  }
})

test('spec: false skips the spec review; {model, effort} swaps its seat; anything else is refused', async () => {
  const seat = args => L.parsePairConfig({ task: 'x', ...args }).specReviewers.map(s => [s.key, s.effort])
  assert.deepEqual(seat({}), [['astra', 'medium']])
  assert.deepEqual(seat({ effort: 'xhigh' }), [['astra', 'medium']], 'the participants\' effort is not the spec review\'s')
  assert.deepEqual(seat({ host: 'codex' }), [['opus', 'medium']])
  assert.deepEqual(seat({ reviewer: 'sol' }), [['sol', 'medium']])
  assert.deepEqual(seat({ spec: { model: 'sonnet', effort: 'low' } }), [['sonnet', 'low']])
  assert.deepEqual(seat({ spec: { effort: 'high' } }), [['astra', 'high']])
  assert.deepEqual(seat({ spec: true }), [['astra', 'medium']])
  assert.deepEqual(seat({ spec: false }), [])
  for (const spec of ['ask', 'sonnet', null, [], { model: 'sonnet', ask: true }])
    assert.throws(() => L.parsePairConfig({ task: 'x', spec }), /pair: spec must be false, to skip the spec review, or \{model, effort\}\./, JSON.stringify(spec))
  // A spec reviewer of another vendor is a CLI the run needs, and the plan names it.
  assert.ok(L.externalVendors(L.newState(L.parsePairConfig({ task: 'x', spec: { model: 'gemini' } }))).includes('gemini'))
  const plan = L.executionPlan(L.newState(L.parsePairConfig('Fix it')))
  assert.deepEqual(plan.specification, [{ model: 'astra', vendor: 'codex', effort: 'medium' }])
  assert.match(plan.effort, /^Setup, a spec review, design and code turns/)
  assert.match(L.executionPlan(L.newState(L.parsePairConfig({ task: 'Fix it', spec: false }))).effort, /^Setup, design and code turns/)
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, args: { spec: false } })
    assert.equal(result.status, 'done')
    assert.ok(!calls.some(c => c.kind === 'spec'))
    assert.deepEqual(result.spec.passes, [])
    assert.doesNotMatch(result.report.markdown, /Spec review|Specification review/)
  }
  // Factory's pair strategy reviews the criteria too, unless pair: {spec: false}.
  assert.ok((await run({ native: true, factory: true, abCase: 'spec-default' })).calls.some(c => c.kind === 'spec'))
  assert.ok(!(await run({ native: true, factory: true, abCase: 'spec-off', args: { pair: { spec: false } } })).calls.some(c => c.kind === 'spec'))
})

test('a failed spec review changes nothing but the record: the run goes on with setup\'s criteria', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, spec: () => null })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.ok(calls.some(c => c.kind === 'author'))
    const name = native ? 'Codex Astra' : 'Claude Opus'
    assert.ok(result.notes.includes(`The spec review (spec, ${name}) returned nothing; the criteria stand as setup wrote them.`), JSON.stringify(result.notes))
    assert.match(result.report.markdown, new RegExp(`\\n2\\. Spec review by ${name} returned nothing; the criteria stand as setup wrote them\\.\\n`))
    assert.ok(result.report.markdown.includes(`\n\nSpecification review:\n\n- spec by ${name}: returned nothing; the criteria stand as setup wrote them.`))
    assert.deepEqual(result.spec.passes.map(p => p.ok), [false])
  }
})

test('spec review golden prompts: a conflict answered, setup again, and a finding the author answers', async () => {
  let authors = 0
  const { calls, result } = await run({ native: true,
    spec: (v, call) => specPass(call) === 1 ? { ...v, summary: 'C1 conflicts with the isolation rule.', findings: [specConflict()] }
      : { ...v, summary: 'C1 misnames the entry point.', findings: [specFinding()] },
    author: a => ({ ...a, readings: ++authors === 1 ? [specReading({ requirement: 'S2, C1', reading: 'read(), as S2 proposes.' })] : [] }),
    review: (r, n) => n === 1 ? { ...r, rulings: [{ id: 'R1', ruling: 'accepted', evidence: 'src/a.js:1 has read() only.' }] } : r,
    args: { clarifications: [{ id: 'Q1', answer: 'Let the new tests share tests/config.json.' }] } })
  assert.equal(result.status, 'done')
  assert.deepEqual(calls.map(c => c.kind), ['setup', 'spec', 'stop', 'resume', 'setup', 'spec', 'author', 'review', 'author', 'measure', 'review', 'retro'])
  goldenCalls('pair-spec', calls)
})

const polishCall = call => /pair-polish/.test(call.label)

test('severity: a blocker or major finding naming no failure is filed as minor, and every review prompt defines severity', async () => {
  const { result, calls } = await run({ review: (r, n) => {
    if (n === 2) r.findings = [{ ...finding('Rename tmp to total.'), failure: '' }, finding('The boundary is wrong.')]
    if (n === 3) r.resolutions = [{ id: 'P2', status: 'fixed', evidence: 'The boundary test passes.' }]
    return r
  } })
  assert.deepEqual(result.findings.map(f => [f.id, f.severity]), [['P1', 'minor'], ['P2', 'major']])
  assert.ok(result.notes.includes('review pair-code-2: filed "Rename tmp to total." as minor, not major: it names no failure.'), result.notes.join('\n'))
  const reviews = calls.filter(c => c.kind === 'review' && !polishCall(c))
  for (const r of reviews) {
    assert.ok(r.prompt.includes('# Severity\n\nRate a finding by what goes wrong if it stays'))
    assert.ok(r.prompt.includes('Give every blocker and major finding a failure: the concrete input or situation, and what goes wrong in it.'))
    assert.ok(r.prompt.includes('file it once and list every place; resolve it fixed only after checking each one.'))
  }
  const code = reviews.find(r => /# Review stage: code/.test(r.prompt))
  assert.ok(code.prompt.includes("The author's handoff, notes and probes under /repo/.council/pair-test/room are evidence, not the deliverable"))
  assert.ok(!code.prompt.includes('Actionable minor findings count too.'))
  const authors = calls.filter(c => c.kind === 'author' && !polishCall(c))
  assert.ok(authors.every(a => a.prompt.includes('Before you answer a finding, search the whole deliverable for every other place with the same defect') &&
    a.prompt.includes('Have each probe take the checkout it inspects as an argument instead of naming your worktree')))
  assert.equal(calls.find(c => c.kind === 'review').schema.properties.findings.items.required.includes('failure'), true)
})

test('a criterion held partial with nothing to show what fails it gets one reviewer correction', async () => {
  const { result, calls } = await run({ review: (r, n) => {
    if (n === 2) { r.findings = [minor('Rename tmp to total.')]; r.criteria[0] = { criterion: 'C1', status: 'partial', note: 'The name is unclear.' } }
    return r
  } })
  const corrected = calls.find(c => c.kind === 'review' && c.prompt.includes('# Correct the previous structured review'))
  assert.ok(corrected.prompt.includes('C1 is assessed partial, but no blocker or major finding, open or new in this review, shows what fails it. File the defect as a blocker or major finding with its failure, or assess it met and file what remains as a minor finding.'), corrected.prompt.slice(0, 400))
  assert.equal(result.status, 'done')
  assert.equal(result.final.readiness.state, 'ready')
  // A failing check, an open major finding or a challenge with no rejecting check holds a criterion without one.
  for (const variant of ['suite', 'major']) {
    const { calls } = await run({ args: { maxReviews: 3 }, measure: m => variant === 'suite' ? { ...m, suite: { ...m.suite, passed: false } } : m,
      review: (r, n) => {
        if (n === 2) { r.criteria[0] = { criterion: 'C1', status: 'partial', note: 'Short.' }; if (variant === 'major') r.findings = [finding('The boundary is wrong.')] }
        if (n === 3 && variant === 'major') r.criteria[0] = { criterion: 'C1', status: 'partial', note: 'P1 is still open.' }
        return r
      } })
    assert.ok(!calls.some(c => c.prompt.includes('# Correct the previous structured review')), variant)
  }
})

test('polish: only minor findings left, the author fixes or declines them, a short check confirms, and the budget is not spent', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, args: { maxReviews: 2 },
      author: (a, call) => polishCall(call) ? { ...a, testContract: { testRoots: [], checks: [] }, addressed: [
        { id: 'P1', action: 'changed', response: 'Renamed tmp to total.', evidence: 'src/sum.js:3' },
        { id: 'P2', action: 'disputed', response: 'The longer name matches the rest of the module.', evidence: 'src/sum.js:1' }] } : a,
      review: (r, n, call) => {
        if (n === 2) r.findings = [minor('Rename tmp to total.'), minor('Shorten the helper name.')]
        if (polishCall(call)) { r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Renamed.' }, { id: 'P2', status: 'open', evidence: 'Declined.' }]; r.findings = [minor('A comment is stale.')] }
        return r
      } })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.equal(result.reviews.length, 2, 'the polish check spends none of the budget')
    assert.equal(result.final.snapshotRef, 'refs/council/pair-test/A-pair-polish')
    assert.deepEqual(result.findings.map(f => [f.id, f.status]), [['P1', 'fixed'], ['P2', 'open']], 'the polish check files no new minor finding')
    assert.ok(result.notes.some(n => n === 'review pair-polish: left out a new minor finding, which the polish check does not file: A comment is stale.'))
    assert.equal(result.polish.discarded, '')
    assert.deepEqual(result.polish.minors, ['P1', 'P2'])
    assert.equal(result.polish.saved, undefined)
    const author = calls.find(c => c.kind === 'author' && polishCall(c)), check = calls.find(c => c.kind === 'review' && polishCall(c))
    assert.ok(author.prompt.startsWith('You are the sole author in a pair workflow. The last review (pair-code-2) found no blocker or major defect'))
    assert.ok(author.prompt.includes('"id":"P1"') && author.prompt.includes('"id":"P2"'))
    assert.ok(check.prompt.includes('Review pair-code-2 approved the snapshot refs/council/pair-test/A-pair-code-2'))
    assert.ok(check.prompt.includes("File a new finding only for a blocker or major defect the polish itself introduced"))
    const md = result.report.markdown
    assert.match(md, /\n\d+\. Code review 2\/2 by [^:]+: approved\. New: P1 \(minor\) Rename tmp to total; P2 \(minor\) Shorten the helper name\. Criteria all met\.\n/)
    assert.match(md, /\n\d+\. [^\n]+ made the polish pass\. Changed P1\. Declined P2: The longer name matches the rest of the module\. The gate passed on its snapshot\.\n/)
    assert.match(md, /\n\d+\. Polish check by [^:]+: confirmed\. Fixed P1\. Still open: P2\.\n\d+\. Ready after 2 reviews of 2\./)
    assert.match(md, /\n- P1: fixed in the polish pass\. Rename tmp to total\.\n- P2: declined by [^:]+: The longer name matches the rest of the module\. Shorten the helper name\./)
    assert.match(result.forTheOrchestrator, /The change stays in final\.worktree\./)
  }
})

test('polish: a polish that breaks something, or does not finish, is set aside and the run delivers the snapshot reviewed before it', async () => {
  const cases = {
    regression: { review: (r, n, call) => {
      if (n === 2) r.findings = [minor('Rename tmp to total.')]
      if (polishCall(call)) { r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Renamed.' }]; r.findings = [finding('The rename missed a caller, which now throws.')]; r.criteria[0].status = 'unmet' }
      return r
    }, reason: /^P2 \(major\): The rename missed a caller/ },
    measurement: { review: (r, n) => n === 2 ? { ...r, findings: [minor('Rename tmp to total.')] } : r,
      measure: (m, k) => k === 2 ? { ...m, status: 'error', error: 'The checkout vanished.' } : m, reason: /^its measurement failed: The checkout vanished/ },
    author: { review: (r, n) => n === 2 ? { ...r, findings: [minor('Rename tmp to total.')] } : r,
      author: (a, call) => polishCall(call) ? { ...a, status: 'blocked', summary: 'The worktree is locked.' } : a, reason: /^the author returned blocked: The worktree is locked/ },
  }
  for (const [name, c] of Object.entries(cases)) {
    const { result } = await run(c)
    assert.equal(result.status, 'done', name)
    assert.equal(result.final.readiness.state, 'ready', name)
    assert.equal(result.final.snapshotRef, 'refs/council/pair-test/A-pair-code-2', name)
    assert.match(result.polish.discarded, c.reason, name)
    assert.deepEqual(result.findings.map(f => [f.id, f.status]), [['P1', 'open']], name)
    const md = result.report.markdown
    assert.ok(md.includes('The polish pass was set aside (') && md.includes('; the result is the snapshot reviewed in pair-code-2.'), name)
    assert.ok(md.includes('so the result is the snapshot reviewed in pair-code-2. final.worktree still holds the polish; dark-factory apply stages final.snapshotRef, not the worktree.\n\n- P1: open; the polish pass was set aside. Rename tmp to total.'), md)
    assert.match(result.forTheOrchestrator, /The polish pass was set aside: final\.snapshotRef is the snapshot reviewed before it/, name)
  }
})

test('polish: no pass without open minor findings, without a design stage it keeps the contract, and the facts record it', async () => {
  const plain = await run({})
  assert.ok(!plain.calls.some(polishCall))
  assert.equal(plain.result.polish, undefined)
  const { result, calls } = await run({ args: { design: false }, review: (r, n) => n === 1 ? { ...r, findings: [minor('Rename tmp to total.')] } : r,
    author: (a, call) => polishCall(call) ? { ...a, testContract: { testRoots: [], checks: [] }, replayMapping: [] } : a })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.testContract, contract())
  const check = calls.find(c => c.kind === 'review' && polishCall(c))
  assert.equal(check.prompt.match(/^Version: (.+)$/m)[1], `code:${'2'.repeat(40)}:${calls.find(c => c.kind === 'review').prompt.match(/^Version: code:[0-9a-f]+:(.+)$/m)[1]}`)
  const retro = calls.find(c => c.kind === 'retro')
  assert.ok(retro.prompt.includes('; a polish pass on minor P1, kept'), retro.prompt.slice(0, 2000))
})

test('polish prompts have reviewed golden coverage', async () => {
  const { result, calls } = await run({ native: true,
    author: (a, call) => polishCall(call) ? { ...a, testContract: { testRoots: [], checks: [] }, addressed: [
      { id: 'P1', action: 'changed', response: 'Renamed tmp to total.', evidence: 'src/sum.js:3' },
      { id: 'P2', action: 'disputed', response: 'The longer name matches the rest of the module.', evidence: 'src/sum.js:1' }] } : a,
    review: (r, n, call) => {
      if (n === 2) r.findings = [minor('Rename tmp to total.'), minor('Shorten the helper name.')]
      if (polishCall(call)) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Renamed.' }, { id: 'P2', status: 'open', evidence: 'Declined.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  goldenCalls('pair-polish', calls.filter(c => polishCall(c)))
})

for (const native of [true, false]) {
  test(`the meter hook (${native ? 'native' : 'hosted'}): Factory Pair meters agent dispatches`, async () => {
    const hosts = [native ? 'native' : 'hosted']
    const metered = await run({ native, factory: true, abCase: 'meter-on', abHosts: hosts, meter: true })
    assert.equal(metered.result.status, 'done')
    // Natively the progress lines and the token section read the budget meter; on the runner, its
    // running usage total.
    const suffix = native ? /^pair: .* · Claude output so far ≈ \d+k \(budget meter\)$/ : /^pair: .* · tokens so far: \d+k in \/ \d+k out$/
    assert.ok(metered.logs.some(line => suffix.test(line)), metered.logs.join('\n'))
    // A native relay may dispatch an agent before its response reaches the scenario.
    assert.ok(metered.agentCalls >= metered.calls.length)
    const report = metered.result.report.markdown
    if (native) assert.ok(report.includes(`counted about ${metered.agentCalls}k output tokens`), report.split('### Token use').at(-1))
    else assert.ok(report.includes(`| **Total** | ${metered.agentCalls} | `), report.split('### Token use').at(-1))
    // The delegating Factory hands the child the meter's baseline natively; the runner's total is shared.
    const [ab] = metered.ab
    assert.equal(ab.cand.ran[0].args.factoryHandoff.control.meterStart, native ? 5000 : null)
    assert.equal(ab.cand.result.report.markdown, report)
    const plain = await run({ native, factory: true, abCase: 'meter-off', abHosts: hosts })
    assert.doesNotMatch(plain.logs.join('\n'), /\(budget meter\)|tokens so far/)
    assert.doesNotMatch(plain.result.report.markdown, /### Token use/)
  })
}

// A direct /pair run, on either host and with runtime: "cli", runs as it did before Pair could take
// a Factory handoff: {task, factoryHandoff} (two keys, so not a handoff) gives the same dispatches,
// measurements, logs and result as {task} on each host, and the CLI transport passes the stray key
// on to the standalone runner with nothing else changed. {task} itself is checked by the tests above.
const pairSeen = r => comparable({ calls: r.calls.map(c => [c.label, c.kind, c.model, c.prompt]), measurements: r.measurements, phases: r.phases,
  baselines: r.baselines, events: r.events, logs: r.logs, agentCalls: r.agentCalls, result: JSON.parse(JSON.stringify(r.result)) })
// The Pair child's raw response to a Factory handoff, before Factory adds anything. A run that ends
// with a report says usage: true whatever the meter read, and the child appends no token section
// itself. An explanation has no report of its own, so it says usage: false even when the goal brief
// gives it markdown.
test('the Pair child returns its final result raw, with the usage flag Factory reads', async () => {
  const meters = { nonzero: { meter: true }, zero: { budget: { total: null, spent: () => 0, remaining: () => Infinity } }, unavailable: { budget: {} } }
  for (const native of [true, false]) {
    for (const [name, meter] of Object.entries(meters)) {
      const why = `${native ? 'native' : 'hosted'} ${name}`
      const { result: out, events } = await run({ native, child: true, abCase: `child-${name}`, abHosts: [native ? 'native' : 'hosted'], ...meter })
      assert.deepEqual(Object.keys(out), ['factoryChild', 'final', 'usage'], why)
      assert.deepEqual([out.factoryChild, out.usage, out.final.status, out.final.workflow, out.final.tier, out.final.strategy], [1, true, 'done', 'factory', 'simple', 'pair'], why)
      assert.equal(events[0], 'intake', why)
      assert.ok(!out.final.report.markdown.includes('### Token use'), `${why}: the child adds no token section`)
    }
  }
  const brief = { outcome: 'The behavior works.', purpose: 'Users need it.', scope: 'The behavior.', nonGoals: 'Anything else.',
    acceptanceExamples: ['It works.'], verification: 'Run the tests.', delegated: ['testing', 'implementation', 'internal design'] }
  const { result: out, events } = await run({ native: true, child: true, abCase: 'child-explain', meter: true, args: { brief: undefined, explain: true },
    // The shaper returns the draft; the challenger, no questions and the saved file.
    brief: call => 'questions' in call.schema.properties ? { brief, questions: [], briefFile: '/repo/.council/brief-x/BRIEF.json' } : { brief } })
  assert.deepEqual([out.factoryChild, out.usage, out.final.status], [1, false, 'explained'])
  assert.deepEqual(events, ['brief', 'brief', 'intake'], 'an explanation runs no turn in the child')
  assert.ok(out.final.report.markdown.startsWith('### How the run went\n\n') && !out.final.report.markdown.includes('### Token use'), 'the brief gives the explanation its only markdown')
})

test('direct /pair runs, with or without a stray factoryHandoff key, run alike', async () => {
  // The envelope the delegating Factory passes to Pair; the child's first turn ends that run.
  const seeded = new Error('the seed run ends at the child\'s first turn')
  const intake = async (prompt, opts) => {
    if (opts.label !== 'intake') throw seeded
    return { status: 'ok', tier: 'simple', mode: 'implement', strategy: 'pair', reasons: 'A scoped change.', planMissing: '', signals: {}, split: [] }
  }
  const seedHost = { agent: intake, parallel: null, pipeline: null, phase: () => {}, log: () => {}, budget: {} }
  const wf = workflowHost(seedHost)
  await runCandidate(seedHost, { task: 'Implement the behavior', brief: false }, { wf }).catch(e => { if (e !== seeded) throw e })
  assert.deepEqual(wf.ran.map(r => [r.name, Object.keys(r.args)]), [['dark-factory:pair', ['factoryHandoff']]])
  const { factoryHandoff } = wf.ran[0].args
  assert.equal(factoryHandoff.strategy, 'pair')
  for (const native of [true, false]) {
    const host = native ? 'native' : 'hosted'
    const plain = await run({ native })
    const stray = await run({ native, args: { factoryHandoff } })
    assert.equal(plain.result.status, 'done', host)
    assert.deepEqual(pairSeen(stray), pairSeen(plain), host)
  }
  const transport = async args => {
    const calls = []
    const agent = async (prompt, opts) => { calls.push([opts.label, opts.model, prompt]); return { result: JSON.stringify({ status: 'done', host: 'codex' }), error: '' } }
    const host = { agent, parallel: () => { throw new Error('no panel') }, pipeline: null, phase: () => {}, log: () => {}, budget: {} }
    const result = await runHosted(execute, host, args)
    return { calls, result }
  }
  const cli = await transport({ task: 'Implement the behavior', repo: '/repo', runtime: 'cli' })
  const stray = await transport({ task: 'Implement the behavior', repo: '/repo', runtime: 'cli', factoryHandoff })
  const ARGS_LINE = /^\{.*\}$/m
  const runnerArgs = call => JSON.parse(call[2].match(ARGS_LINE)[0])
  assert.deepEqual([cli.calls.length, stray.calls.length], [1, 1])
  assert.deepEqual(runnerArgs(stray.calls[0]), { ...runnerArgs(cli.calls[0]), factoryHandoff })
  const withoutArgs = call => [call[0], call[1], call[2].replace(ARGS_LINE, '<args>')]
  assert.deepEqual(stray.calls.map(withoutArgs), cli.calls.map(withoutArgs))
  assert.deepEqual(stray.result, cli.result)
})

// Factory's usage section names the helper of the run that wrote it: inside Factory's Pair, a
// nested pair.cli overrides the top-level cli, so a delegating Factory reads the CLI from the
// child's effective state, not from its own args.
test('Factory Pair\'s usage section names the nested Pair helper', async () => {
  const { result, calls } = await run({ native: true, factory: true, abCase: 'nested-cli', meter: true, args: { cli: 'factory-helper', pair: { cli: 'pair-helper' } } })
  assert.equal(result.status, 'done')
  assert.ok(calls.some(c => c.prompt.includes('pair-helper measure --run-dir')), 'the Pair turns use the nested helper')
  assert.match(result.report.markdown, /### Token use[\s\S]*`pair-helper usage --run-dir '\/repo\/\.council\/pair-test'`/)
  assert.doesNotMatch(result.report.markdown, /factory-helper/)
})

// JSON cannot write Infinity (JSON.parse reads 1e309 as it) or -0; the Pair child reads both as inline Factory did.
test('Factory Pair\'s child reads numbers JSON cannot write as inline Factory read them', async () => {
  for (const [abCase, timeoutMin, tag] of [['infinity', Infinity, 'Infinity'], ['negative-zero', -0, '-0']]) {
    for (const { cand } of await factoryAB({ abCase, args: { timeoutMin } })) {
      assert.deepEqual(cand.ran[0].args.factoryHandoff.factory.args.timeoutMin, { $factoryWire: tag })
    }
  }
})

// Factory's turn and time budgets cover the whole run: the Pair child counts on from the turns
// Factory spent before routing and reads the time from Factory's start, so it stops inside Pair
// where inline Factory stops. On the hosted runtime, each clock read moves on half a minute.
for (const native of [true, false]) {
  test(`Factory Pair's turn budget stops the run inside Pair (${native ? 'native' : 'hosted'})`, async () => {
    // The native run spends more turns than the hosted one before its first review.
    const maxTurns = native ? 7 : 5
    const { result, events } = await run({ native, factory: true, abCase: `turn-cap-${maxTurns}`, args: { maxTurns } })
    assert.deepEqual([result.status, result.stopReason], ['blocked', `Run turn budget exhausted (${maxTurns}).`])
    assert.equal(events[0], 'intake')
    assert.ok(events.includes('author') && events.includes('review'), events.join(' '))
  })
}
test('Factory Pair\'s time budget stops the hosted run inside Pair', async () => {
  const { result, events } = await run({ factory: true, abCase: 'deadline', abHosts: ['hosted'], clock: 30000, args: { maxRunMin: 3 } })
  assert.deepEqual([result.status, result.stopReason], ['blocked', 'Run time budget exhausted (3 minutes).'])
  assert.equal(events[0], 'intake')
  assert.ok(events.includes('author') && events.includes('review'), events.join(' '))
})

// Factory's pair strategy runs Pair's lenses as a standalone Pair does: they join the auditors,
// review each stage once after the reviewer approves it, and show in the plan and the report.
test('Factory\'s pair strategy runs the lenses it is given', async () => {
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, factory: true, abCase: 'lenses', abHosts: [native ? 'native' : 'hosted'],
      args: { strategy: 'pair', pair: { lenses: ['security'] } } })
    const why = native ? 'native' : 'hosted'
    assert.deepEqual([result.status, result.workflow, result.strategy], ['done', 'factory', 'pair'], why)
    assert.deepEqual(calls.filter(c => ['author', 'review', 'lens'].includes(c.kind)).map(c => c.kind), ['author', 'review', 'lens', 'author', 'review', 'lens'], why)
    assert.ok(calls.filter(c => c.kind === 'lens').every(c => c.prompt.includes('# Your lens: security')), why)
    assert.deepEqual(result.lenses.map(x => [x.lens, x.stage, x.ok]), [['security', 'design', true], ['security', 'code', true]], why)
    assert.deepEqual(result.plan.lenses.map(l => [l.lens, l.stages.join('+')]), [['security', 'design+code']], why)
    assert.match(result.plan.effort, /Lens reviews: up to 2 turns \(security, once per stage\)/, why)
    assert.match(result.report.markdown, /^Pair: .* reviews\. Lenses: security \(/m, why)
  }
})

// Factory rethink: Pair's implementation retro reaches Factory only through its pair strategy, as
// rethink: true, pair: {rethink: true} or --rethink; every other route refuses it before any turn.
const FACTORY_RETHINK_NOT_PAIR = 'factory: rethink is Pair\'s implementation retro and runs only with strategy: "pair" (--strategy pair), where Factory runs Pair, or in /dark-factory:pair. Factory\'s simple, fix, feature and architecture tiers take no rethink.'
const FACTORY_RETHINK_TYPE = 'factory: rethink must be true or false (--rethink in a string task).'
const caught = f => { try { f() } catch (e) { return e.message } return null }

test('Factory rethink: the pair strategy runs the implementation retro, as rethink or pair: {rethink}', async () => {
  const cases = [['rethink', 'native', { strategy: 'pair', rethink: true }], ['rethink', 'hosted', { strategy: 'pair', rethink: true }], ['rethink-nested', 'native', { strategy: 'pair', pair: { rethink: true } }]]
  for (const [abCase, host, args] of cases) {
    const { result, events, ab } = await run({ native: host === 'native', factory: true, abCase, abHosts: [host], args, rethink: rebuildAll })
    const why = `${host} ${JSON.stringify(args)}`
    assert.deepEqual([result.status, result.workflow, result.strategy], ['done', 'factory', 'pair'], why)
    // A clean Simple-tier Factory run only records its facts (retroWanted), so the retro turns
    // end the run here; with retro: true below, the process retro follows them.
    assert.deepEqual(events.filter(k => ['rethink', 'rethink-check', 'retro'].includes(k)), ['rethink', 'rethink-check'], why)
    assert.ok(events.slice(events.indexOf('rethink-check') + 1).every(k => k === 'record'), `${why}: ${events.join(' ')}`)
    assert.equal(result.rethink.rebuild, true, why)
    assert.equal(result.rethink.briefFile, '/repo/.council/pair-test/room/pair-rethink/REBUILD.md', why)
    assert.match(result.report.markdown, /### Implementation retro[\s\S]*\*\*Verdict: restructure; build it twice\.\*\*/, why)
    assert.ok(ab.length > 0, why)
  }
  const retro = await runOnce({ native: true, factory: true, args: { strategy: 'pair', rethink: true, retro: true }, rethink: rebuildAll })
  assert.deepEqual(retro.events.filter(k => ['rethink', 'rethink-check', 'retro'].includes(k)), ['rethink', 'rethink-check', 'retro'])
  assert.ok(retro.calls.find(c => c.kind === 'retro').prompt.includes('### Implementation retro'), 'the process retro reads the implementation retro')
})

test('Factory rethink: a string task\'s --strategy pair --rethink runs it too', async () => {
  const { result, events, ab } = await run({ native: true, factory: true, abCase: 'rethink-string', abHosts: ['native'],
    stringArgs: '--no-brief --no-arbiter --strategy pair --rethink Implement the behavior', rethink: rebuildAll })
  assert.deepEqual([result.status, result.strategy], ['done', 'pair'])
  const at = events.indexOf('rethink')
  assert.ok(at >= 0 && events.indexOf('rethink-check') > at, events.join(' '))
  assert.equal(result.rethink.rebuild, true)
  assert.match(result.report.markdown, /### Implementation retro/)
  assert.deepEqual(result.factory.args, { task: 'Implement the behavior', brief: false, arbiter: false, strategy: 'pair', rethink: true })
  assert.ok(ab.length > 0)
})

test('Factory rethink: Factory parses --rethink and passes rethink to its Pair as Pair parses it', () => {
  const pick = o => ({ task: o.task, rethink: o.rethink, strategy: o.strategy, lenses: o.lenses, brief: o.brief, arbiter: o.arbiter })
  for (const s of ['--rethink Fix it', '--strategy pair --rethink Fix it', '--rethink --strategy pair Fix it', '--no-brief --rethink --lenses tests,security Fix it',
    '--no-arbiter --strategy pair --rethink --no-brief Fix it', 'Fix it --rethink', 'Fix it']) {
    const factory = pick(L.parseArgs(s, L.FACTORY_SWITCHES, { lenses: 'lenses' }))
    assert.deepEqual(factory, pick(L.parsePairArgs(s)), s)
    assert.equal(factory.rethink, s.startsWith('Fix it') ? undefined : true, s)
  }
  const roles = {}
  for (const v of [true, false, undefined, 'yes', 'true', 1, 0, null, {}, []]) {
    const why = JSON.stringify(v) ?? 'undefined'
    const factory = caught(() => L.factoryRethink({ task: 'x', strategy: 'pair', rethink: v }))
    const pair = caught(() => L.parsePairConfig({ task: 'x', rethink: v }))
    assert.equal(factory === null, pair === null, why)
    if (pair !== null) {
      assert.equal(factory, FACTORY_RETHINK_TYPE, why)
      assert.equal(pair, 'pair: rethink must be true or false (--rethink in a string task).', why)
      continue
    }
    const expected = L.parsePairConfig({ task: 'x', rethink: v }).pairOptions.rethink
    assert.deepEqual(L.factoryPairConfig({ raw: { task: 'x', strategy: 'pair', rethink: v }, roles }).pairOptions.rethink, expected, why)
    assert.deepEqual(L.factoryPairConfig({ raw: { task: 'x', strategy: 'pair', pair: { rethink: v } }, roles }).pairOptions.rethink, expected, why)
    assert.equal(expected, v === true ? true : undefined, why)
  }
})

test('Factory rethink: every route but the pair strategy refuses it, as it refuses lenses', () => {
  const routes = [{}, { strategy: 'auto' }, { strategy: 'independent' }, { tier: 'simple' }, { tier: 'feature' }, { tier: 'fix', strategy: 'auto' }, { strategy: 'pair' }, { strategy: 'pair', tier: 'simple' }]
  const forms = [o => o, o => ({ pair: o })]
  for (const r of routes) {
    for (const form of forms) {
      const rethink = caught(() => L.factoryRethink({ task: 'x', ...r, ...form({ rethink: true }) }))
      const lenses = caught(() => L.factoryLenses({ task: 'x', ...r, ...form({ lenses: ['tests'] }) }))
      const why = JSON.stringify({ ...r, ...form({ rethink: true }) })
      assert.equal(rethink === null, lenses === null, why)
      assert.equal(rethink, r.strategy === 'pair' ? null : FACTORY_RETHINK_NOT_PAIR, why)
    }
    for (const off of [{ rethink: false }, {}, { pair: { rethink: false } }]) assert.equal(L.factoryRethink({ task: 'x', ...r, ...off }), undefined, JSON.stringify({ ...r, ...off }))
  }
  assert.equal(caught(() => L.factoryRethink({ task: 'x', strategy: 'pair', rethink: true, pair: { rethink: false } })), 'factory: give rethink once, as rethink or as pair: {rethink}, not both.')
  assert.equal(caught(() => L.factoryLenses({ task: 'x', strategy: 'pair', lenses: ['tests'], pair: { lenses: [] } })), 'factory: give lenses once, as lenses or as pair: {lenses}, not both.')
})

test('Factory rethink: without the pair strategy the run stops before its first turn', async () => {
  const cases = [[{ brief: false, rethink: true }, FACTORY_RETHINK_NOT_PAIR], [{ brief: false, strategy: 'auto', rethink: true }, FACTORY_RETHINK_NOT_PAIR],
    [{ brief: false, strategy: 'independent', pair: { rethink: true } }, FACTORY_RETHINK_NOT_PAIR], [{ brief: false, tier: 'simple', rethink: true }, FACTORY_RETHINK_NOT_PAIR],
    [{ rethink: true }, FACTORY_RETHINK_NOT_PAIR], [{ brief: false, strategy: 'pair', rethink: 'yes' }, FACTORY_RETHINK_TYPE], [{ brief: false, rethink: 1 }, FACTORY_RETHINK_TYPE]]
  for (const native of [false, true]) {
    const calls = []
    const agent = async (prompt, opts) => { calls.push(opts.label); throw new Error('no turn may run') }
    const host = { agent, parallel: () => { throw new Error('no panel') }, pipeline: null, phase: () => {}, log: () => {}, budget: {},
      factoryRuntime: native ? undefined : { agent: r => agent(r.prompt, r), turn: r => agent(r.prompt, r), measure: () => { throw new Error('no measure') } } }
    const launches = cases.map(([extra, message]) => [{ task: 'Implement the behavior', repo: '/repo', ...extra, ...(native ? {} : { host: 'codex' }) }, message])
    if (native) for (const s of ['--rethink Implement the behavior', '--tier simple --rethink Implement the behavior']) launches.push([s, FACTORY_RETHINK_NOT_PAIR])
    for (const [args, message] of launches) {
      calls.length = 0
      let got = null
      try { await runHosted(executeFactory, host, args) } catch (e) { got = e.message }
      const why = `${native ? 'native' : 'hosted'} ${JSON.stringify(args)}`
      assert.equal(got, message, why)
      assert.deepEqual(calls, [], why)
    }
  }
})

test('Factory rethink: rethink false or absent changes nothing', async () => {
  for (const host of ['native', 'hosted']) {
    const { result, events, ab } = await run({ native: host === 'native', factory: true, abCase: 'rethink-off', abHosts: [host], args: { strategy: 'pair', rethink: false } })
    assert.equal(result.status, 'done', host)
    assert.ok(!events.includes('rethink') && !events.includes('rethink-check'), host)
    assert.equal(result.rethink, undefined, host)
    assert.ok(ab.length > 0, host)
  }
  const unrouted = await runOnce({ native: true, factory: true, args: { rethink: false } })
  assert.equal(unrouted.result.status, 'done')
  assert.ok(!unrouted.events.includes('rethink'))
  assert.equal(unrouted.result.rethink, undefined)
  assert.equal('rethink' in L.factoryPairConfig({ raw: { task: 'x', strategy: 'pair', rethink: false }, roles: {} }).pairOptions, false)
})

test('Factory rethink: the standalone runner takes --rethink for pair and factory only', async () => {
  const { parseCLI } = await import('../plugins/dark-factory/lib/cli-options.mjs')
  assert.deepEqual(parseCLI(['--strategy', 'pair', '--rethink', 'Do it']).args, { strategy: 'pair', rethink: true, task: 'Do it' })
  assert.equal(parseCLI(['--workflow', 'pair', '--rethink', 'Do it']).args.rethink, true)
  const dir = mkdtempSync(join(tmpdir(), 'factory-rethink-'))
  const file = join(dir, 'args.json')
  writeFileSync(file, JSON.stringify({ task: 'x', strategy: 'pair', rethink: true }))
  assert.deepEqual(parseCLI(['--workflow', 'factory', '--args-file', file]).args, { task: 'x', strategy: 'pair', rethink: true })
  for (const w of ['council', 'ensemble', 'brief']) {
    assert.equal(caught(() => parseCLI(['--workflow', w, '--rethink', 'Do it'])), 'rethink requires --workflow pair, or --workflow factory with --strategy pair', w)
    assert.equal(caught(() => parseCLI(['--workflow', w, '--lenses', 'tests', 'Do it'])), 'lenses require --workflow pair, or --workflow factory with --strategy pair', w)
  }
})

// Every Factory Pair case above was compared with the delegating Factory (factoryAB) on each host
// it names in PAIR_AB_REQUIRED, once per host. Keep this test last.
test('every Factory Pair case was compared with the delegating Factory on its hosts', () => {
  const seen = Object.fromEntries(Object.entries(abSeen).map(([k, v]) => [k, [...v].sort()]))
  const required = Object.fromEntries(Object.entries(PAIR_AB_REQUIRED).map(([k, v]) => [k, [...v].sort()]))
  assert.deepEqual(seen, required)
})

// A standalone Pair settles its own goal brief before setup, on either host; the brief file reaches
// setup as a reference to snapshot, and the result and report carry the brief. brief: false skips it.
test('a standalone pair shapes and challenges its goal before setup on both hosts', async () => {
  const brief = { outcome: 'The behavior works.', purpose: 'Users need it.', scope: 'The behavior.', nonGoals: 'Anything else.',
    acceptanceExamples: ['It works.'], verification: 'Run the tests.', delegated: ['testing', 'implementation', 'internal design'] }
  for (const native of [true, false]) {
    const file = native ? '/repo/.council/brief-x/BRIEF.json' : '/repo/.council/host-x/BRIEF.json'
    const snapshot = { source: file, path: '/repo/.council/pair-test/refs/BRIEF.json', inWorktrees: false }
    const { result, events, calls } = await run({ native, args: { brief: undefined },
      brief: call => 'questions' in call.schema.properties ? { brief, questions: [], briefFile: native ? file : '' } : { brief },
      setup: call => call.prompt.includes(`--ref '${file}'`) ? { refs: [snapshot] } : {} })
    const why = native ? 'native' : 'hosted'
    assert.deepEqual(events.slice(0, 3), ['brief', 'brief', 'setup'], why)
    assert.ok(calls.slice(0, 2).every(c => c.label.startsWith('brief ')), why)
    assert.ok(calls.filter(c => c.kind === 'author').every(c => c.prompt.includes('The behavior works.')), `${why}: the author sees the brief`)
    assert.deepEqual([result.status, result.final.readiness.state, result.brief.state, result.briefFile], ['done', 'ready', 'settled', snapshot.path], why)
    assert.ok(result.report.markdown.includes('Outcome: The behavior works.'), why)
    const off = await run({ native, args: { brief: false } })
    assert.equal(off.events[0], 'setup', why)
    assert.equal(off.result.brief, undefined, why)
  }
})

// Lenses: optional focused reviews, each once per stage after the main reviewer approves it.
const onCode = call => /^# Review stage: code$/m.test(call.prompt)

test('lenses parse from an array, objects or --lenses, join the auditors after the reviewer, and show in the plan', async () => {
  const { parseCLI } = await import('../plugins/dark-factory/lib/cli-options.mjs')
  let c = L.parsePairConfig('--lenses performance,security --author opus Implement it')
  assert.equal(c.task, 'Implement it')
  assert.deepEqual(c.auditors.map(a => [a.lens, a.key, a.effort]), [['review', 'astra', 'high'], ['performance', 'astra', 'high'], ['security', 'astra', 'high']])
  assert.deepEqual(c.pairOptions.lenses, ['performance', 'security'])
  assert.deepEqual(L.parsePairConfig('--lenses numerical Fix it').auditors.map(a => a.lens), ['review', 'numerical'])
  c = L.parsePairConfig({ task: 'x', lenses: ['tests', { lens: 'maintainability', model: 'sonnet', effort: 'medium' }] })
  assert.deepEqual(c.auditors.slice(1).map(a => [a.lens, a.key, a.effort]), [['tests', 'astra', 'high'], ['maintainability', 'sonnet', 'medium']])
  assert.deepEqual(L.externalVendors(L.parsePairConfig({ task: 'x', lenses: [{ lens: 'security', model: 'gemini' }] })).sort(), ['codex', 'gemini'], 'a lens vendor is checked like any reviewer')
  const plan = L.executionPlan({ ...c, controls: {} })
  assert.deepEqual(plan.lenses.map(l => [l.lens, l.model, l.stages.join('+')]), [['tests', 'astra', 'design+code'], ['maintainability', 'sonnet', 'design+code']])
  assert.match(plan.effort, /Lens reviews: up to 4 turns \(tests, maintainability, once per stage\)/)
  const noDesign = L.parsePairConfig({ task: 'x', design: false, lenses: ['security'] })
  assert.deepEqual(L.executionPlan({ ...noDesign, controls: {} }).lenses.map(l => l.stages), [['code']])
  // Without lenses nothing changes: one auditor, no lens fields.
  c = L.parsePairConfig('Implement it')
  assert.equal(c.auditors.length, 1)
  assert.equal(c.pairOptions.lenses, undefined)
  assert.equal(L.executionPlan({ ...c, controls: {} }).lenses, undefined)
  assert.deepEqual(L.parsePairConfig({ task: 'x', lenses: [] }).auditors.length, 1)
  for (const [lenses, why] of [[['design'], /"design" is not one/], ['nope', /"nope" is not one/], [[{ lens: 'tests', foo: 1 }], /lens names/], [['tests', 'tests'], /tests twice/], [{ performance: true }, /lens names/]])
    assert.throws(() => L.parsePairConfig({ task: 'x', lenses }), why)
  // The standalone runner's flag: Pair's, and Factory's for its pair strategy.
  assert.deepEqual(parseCLI(['--workflow', 'pair', '--lenses', 'performance, security', 'Do it']).args.lenses, ['performance', 'security'])
  assert.deepEqual(parseCLI(['--strategy', 'pair', '--lenses', 'performance', 'Do it']).args.lenses, ['performance'])
  assert.throws(() => parseCLI(['--workflow', 'council', '--lenses', 'performance', 'Do it']), /lenses require --workflow pair, or --workflow factory with --strategy pair/)
})

test('Factory\'s pair strategy takes lenses, pair: {lenses} or --lenses, and every other route refuses them', () => {
  const roles = {}
  for (const raw of [{ task: 'x', strategy: 'pair', lenses: ['tests'] }, { task: 'x', strategy: 'pair', pair: { lenses: ['tests'] } }, { task: 'x', strategy: 'pair', lenses: 'tests' }]) {
    const c = L.factoryPairConfig({ raw, roles })
    assert.deepEqual(c.auditors.map(a => [a.lens, a.id]), [['review', 'PR'], ['tests', 'PL-tests']], JSON.stringify(raw))
    assert.deepEqual(c.pairOptions.lenses, ['tests'])
    assert.equal(c.pairOptions.design, true, 'Factory\'s Pair always designs, so its lenses run at both stages')
  }
  const lensed = L.factoryPairConfig({ raw: { task: 'x', strategy: 'pair', pair: { reviewer: 'sonnet', lenses: [{ lens: 'performance', effort: 'xhigh' }] } }, roles })
  assert.deepEqual(lensed.auditors.slice(1).map(a => [a.lens, a.key, a.effort]), [['performance', 'sonnet', 'xhigh']], 'a lens runs on Factory Pair\'s reviewer')
  assert.deepEqual(L.executionPlan({ ...lensed, controls: {} }).lenses.map(l => [l.lens, l.model, l.stages.join('+')]), [['performance', 'sonnet', 'design+code']])
  // The string task's flag, parsed by Factory's boot.
  assert.deepEqual(L.parseArgs('--strategy pair --lenses performance,security Fix it', {}, { lenses: 'lenses' }), { task: 'Fix it', strategy: 'pair', lenses: 'performance,security' })
  // Without lenses Factory's Pair has none.
  const plain = L.factoryPairConfig({ raw: { task: 'x', strategy: 'pair' }, roles })
  assert.equal(plain.auditors.length, 1)
  assert.equal(plain.pairOptions.lenses, undefined)
  const notPair = /factory: lenses are Pair's focused reviews and run only with strategy: "pair" \(--strategy pair\), where Factory runs Pair, or in \/dark-factory:pair\. Factory's simple, fix, feature and architecture tiers review through their own auditors and take no lenses\./
  for (const raw of [{ task: 'x', lenses: ['tests'] }, { task: 'x', strategy: 'auto', pair: { lenses: ['tests'] } }, { task: 'x', strategy: 'independent', lenses: ['tests'] }, { task: 'x', tier: 'feature', lenses: 'tests' }])
    assert.throws(() => L.factoryLenses(raw), notPair, JSON.stringify(raw))
  for (const pair of [{ lenses: ['security'] }, { lenses: [] }])
    assert.throws(() => L.factoryLenses({ task: 'x', strategy: 'pair', lenses: ['tests'], pair }), /factory: give lenses once, as lenses or as pair: \{lenses\}, not both\./)
  // No lenses, or an empty list, is no lenses on any route.
  assert.throws(() => L.factoryLenses({ task: 'x', strategy: 'pair', pair: { lenses: [{ lens: 'tests', model: 'nonesuch' }] } }))
  for (const raw of [{ task: 'x' }, { task: 'x', lenses: [] }, { task: 'x', lenses: false }, { task: 'x', pair: { lenses: [] } }]) assert.equal(L.factoryLenses(raw), undefined)
  assert.throws(() => L.factoryPairConfig({ raw: { task: 'x', strategy: 'pair', lenses: ['design'] }, roles }), /"design" is not one/)
  // Intake still picks the tier, but the requested strategy decides: Pair runs whatever intake
  // would have chosen below Architecture, and a design or Architecture reading stops as before.
  const at = (tier, intake) => L.factoryStrategy({ raw: { task: 'x', strategy: 'pair', lenses: ['tests'] }, factory: { tier } }, intake)
  for (const tier of ['simple', 'fix', 'feature']) assert.equal(at(tier, { strategy: 'independent', mode: 'implement' }), 'pair', tier)
  assert.throws(() => at('architecture', { strategy: 'independent', mode: 'design' }), /Pair strategy requires an implementation below Architecture/)
  assert.throws(() => at('fix', { strategy: 'independent', mode: 'investigate' }), /Pair strategy requires an implementation below Architecture/)
})

test('a Factory run with lenses but no pair strategy stops before its first turn', async () => {
  for (const native of [false, true]) {
    const calls = []
    const agent = async (prompt, opts) => { calls.push(opts.label); throw new Error('no turn may run') }
    const host = { agent, parallel: () => { throw new Error('no panel') }, pipeline: null, phase: () => {}, log: () => {}, budget: {},
      factoryRuntime: native ? undefined : { agent: r => agent(r.prompt, r), turn: r => agent(r.prompt, r), measure: () => { throw new Error('no measure') } } }
    await assert.rejects(runHosted(executeFactory, host, { task: 'Implement the behavior', repo: '/repo', brief: false, lenses: ['security'], ...(native ? {} : { host: 'codex' }) }),
      /lenses are Pair's focused reviews and run only with strategy: "pair"/)
    assert.deepEqual(calls, [], native ? 'native' : 'hosted')
    // A misspelled lens with the pair strategy also fails before the goal and intake turns.
    calls.length = 0
    await assert.rejects(runHosted(executeFactory, host, { task: 'Implement the behavior', repo: '/repo', brief: false, strategy: 'pair', lenses: ['speed'], ...(native ? {} : { host: 'codex' }) }),
      /"speed" is not one/)
    assert.deepEqual(calls, [], native ? 'native, misspelled' : 'hosted, misspelled')
  }
})

test('each lens reviews each stage once, after the main reviewer approves it, in a fresh context of its own', async () => {
  for (const native of [false, true]) {
    const { result, calls, logs } = await run({ native, args: { lenses: ['performance'] } })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.deepEqual(calls.filter(c => ['author', 'review', 'lens'].includes(c.kind)).map(c => c.kind), ['author', 'review', 'lens', 'author', 'review', 'lens'])
    assert.equal(result.reviews.length, 2, 'lens reviews spend none of the budget')
    assert.deepEqual(result.lenses.map(x => [x.lens, x.stage, x.label, x.ok, x.findings.length]),
      [['performance', 'design', 'pair-design-1', true, 0], ['performance', 'code', 'pair-code-2', true, 0]])
    assert.equal(result.lenses[1].ref, 'refs/council/pair-test/A-pair-code-2', 'the report says which snapshot the lens reviewed')
    const lenses = calls.filter(c => c.kind === 'lens')
    assert.ok(lenses.every(c => c.prompt.includes('# Your lens: performance') && c.prompt.includes('Return findings through your lens only')))
    assert.ok(lenses.every(c => !c.prompt.includes('Continue with the boundary case.')), 'private notes never reach a lens')
    assert.ok(lenses.every(c => c.prompt.includes('so a minor finding about where tests live')), 'a lens knows the test layout is fixed')
    assert.match(lenses[1].prompt, /Read the whole diff at \/repo\/\.council\/pair-test\/room\/pair-code-2\/A\.diff/)
    if (!native) {
      assert.deepEqual([lenses[1].key, lenses[1].fresh, lenses[1].vendor, lenses[1].cwd, lenses[1].checkout, lenses[1].role],
        ['review-pair-code-2-performance', true, 'claude', '/repo/.council/pair-test/snap/pair-review-pair-code-2-performance', 'A-pair-code-2', 'reviewer'])
      assert.deepEqual(lenses[1].writable[0], '/repo/.council/pair-test/room/review-pair-code-2-performance')
    } else assert.ok(lenses.every(c => c.relay))
    assert.ok(logs.some(l => l.includes('Performance lens by') && l.includes('(code): no findings.')), logs.join('\n'))
    assert.match(result.report.markdown, /^Pair: .* reviews\. Lenses: performance \((Claude Opus|Codex Astra)\)\./)
  }
  const plain = await run({})
  assert.equal(plain.result.metrics.lensFindings, undefined)
  assert.equal(plain.result.lenses, undefined)
})

test('a blocker or major lens finding takes the approval back, and the main reviewer closes it against the fix', async () => {
  const { result, calls } = await run({ args: { lenses: ['performance'] },
    lens: (v, lens, call) => onCode(call) ? { ...v, findings: [major('The lookup scans the whole index for every query.')] } : v,
    review: (r, n, call) => {
      if (n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'probe-scale.py: 10x input now 9.8x time, was 97x.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.findings.map(f => [f.id, f.lens, f.stage, f.severity, f.status]), [['P1', 'performance', 'code', 'major', 'fixed']])
  assert.deepEqual(calls.filter(c => ['author', 'review', 'lens'].includes(c.kind)).map(c => c.kind), ['author', 'review', 'lens', 'author', 'review', 'lens', 'author', 'review'], 'the lens does not run again')
  assert.equal(result.reviews.length, 3)
  const reviews = calls.filter(c => c.kind === 'review')
  assert.ok(!reviews[1].prompt.includes('Findings with a lens field'), 'no lens note before there is a lens finding')
  assert.ok(reviews[2].prompt.includes('Findings with a lens field (performance) came from a focused review through that lens'))
  assert.ok(reviews[2].prompt.includes('fixed needs the failure it names checked against the revised snapshot'))
  assert.ok(calls.filter(c => c.kind === 'author')[2].prompt.includes('"lens":"performance"'), 'the author sees where the finding came from')
  assert.ok(result.report.markdown.includes('- The performance lens found P1 (major, code): The lookup scans the whole index for every query. Claude Opus checked the fix and closed it: probe-scale.py'), result.report.markdown)
  assert.deepEqual(result.metrics.lensFindings, { performance: { found: 1, blocking: 1, fixed: 1, refuted: 0 } })
})

test('a lens finding at design keeps the run at the design stage until the main reviewer closes it', async () => {
  const { result, calls } = await run({ args: { lenses: ['security'] },
    lens: (v, lens, call) => onCode(call) ? v : { ...v, findings: [major('The design joins the user-supplied name onto the export directory unchecked.')] },
    review: (r, n) => {
      if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The design now resolves and checks the path stays under the directory.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'design', 'code'])
  assert.deepEqual(result.findings.map(f => [f.id, f.lens, f.stage, f.status]), [['P1', 'security', 'design', 'fixed']])
  assert.deepEqual(result.lenses.map(x => [x.stage, x.label]), [['design', 'pair-design-1'], ['code', 'pair-code-3']], 'once per stage')
  assert.ok(calls.filter(c => c.kind === 'author')[1].prompt.includes('# Stage: design'))
})

// An author whose design changes every turn, so a review that closes nothing isn't a stall.
let revision = 0
const revising = a => ({ ...a, design: `${a.design} Revision ${++revision}.` })

test('a lens finding after the design allowance\'s last review gets one more design review, and the main reviewer closes it', async () => {
  const { result, logs } = await run({ args: { lenses: ['security'], maxDesignReviews: 1, maxReviews: 3 }, author: revising,
    lens: (v, lens, call) => onCode(call) ? v : { ...v, findings: [major('Unchecked path join.')] },
    review: (r, n) => {
      if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The design now resolves the path and checks it stays under the directory.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'design', 'code'], 'the granted review leaves the code stage its own')
  assert.deepEqual(result.lensGrants, [{ stage: 'design', label: 'pair-design-1', review: 1 }])
  assert.ok(logs.some(l => l.includes('The lens findings came after the design stage\'s last review, so it gets one more: 4 reviews in all, 2 of them for the design.')), logs.join('\n'))
})

test('a lens finding after the last review of the budget gets one more code review', async () => {
  const { result } = await run({ args: { lenses: ['performance'], maxReviews: 2 },
    lens: (v, lens, call) => onCode(call) ? { ...v, findings: [major('The lookup scans the whole index for every query.')] } : v,
    review: (r, n) => {
      if (n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'probe-scale.py: 10x input now 9.8x time, was 97x.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'code', 'code'])
  assert.deepEqual(result.lensGrants.map(g => g.stage), ['code'])
})

test('a lens finding before the stage\'s last review gets no extra review', async () => {
  const { result } = await run({ args: { lenses: ['security'] },
    lens: (v, lens, call) => onCode(call) ? v : { ...v, findings: [major('Unchecked path join.')] },
    review: (r, n) => {
      if (n === 2) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'The design checks the path.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.equal(result.lensGrants, undefined)
})

test('a lens finding still open after the granted design review stops for the user with it counted', async () => {
  const { result } = await run({ args: { lenses: ['security'], maxDesignReviews: 1 }, author: revising,
    lens: (v, lens, call) => onCode(call) ? v : { ...v, findings: [major('Unchecked path join.')] } })
  assert.equal(result.status, 'needs-user')
  assert.equal(result.questions[0].kind, 'design')
  assert.match(result.questions[0].question, /used its review allowance \(2 of 2 design reviews\)/)
  assert.match(result.questions[0].question, /review 1: 0 new findings, and 1 from the lenses after it; open 1 major/)
  assert.match(result.questions[0].question, /P1 \(major\) Unchecked path join/)
})

test('a design allowance stop commits the handled lens failure at the stop, before the closing turns', async () => {
  const { result, events } = await run({ commits: true, args: { lenses: ['performance', 'security'], maxDesignReviews: 1 }, author: revising,
    lens: (v, lens, call) => onCode(call) ? v : lens === 'performance' ? { ...v, findings: [major('Unchecked path join.')] } : null })
  assert.equal(result.status, 'needs-user')
  assert.ok(result.resumable)
  const at = events.indexOf('commitHandled')
  assert.ok(at > events.lastIndexOf('lens') && at < events.indexOf('retro'), events.join(' '))
})

test('without lenses, a reviewer repeating its own finding at a higher severity keeps the first rating', async () => {
  const { result } = await run({ review: (r, n) => {
    if (n === 1) r.findings = [minor('The design omits the boundary.'), major('The design drops the cache.')]
    if (n === 2) { r.findings = [major('The design omits the boundary.')]; r.resolutions = [{ id: 'P2', status: 'fixed', evidence: 'The design keeps the cache.' }] }
    return r
  } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.findings.map(f => [f.id, f.severity, f.status]), [['P1', 'minor', 'open'], ['P2', 'major', 'fixed']])
})

test('a minor lens finding goes to the polish pass; a polish set aside restores it', async () => {
  const { result, calls } = await run({ args: { lenses: ['maintainability'] },
    lens: (v, lens, call) => onCode(call) ? { ...v, findings: [minor('The new parser repeats the tokenizer the module already has.')] } : v })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.polish.minors, ['P1'])
  assert.ok(calls.some(c => c.label === 'pair-polish' || c.key === 'pair-polish'))
  const aside = await run({ args: { lenses: ['maintainability'] }, measure: (m, n) => n === 2 ? { ...m, status: 'error', error: 'checkout failed' } : m,
    lens: (v, lens, call) => onCode(call) ? { ...v, findings: [minor('Repeats the tokenizer.')] } : v })
  assert.ok(aside.result.polish.discarded)
  assert.deepEqual(aside.result.findings.map(f => [f.id, f.lens, f.status]), [['P1', 'maintainability', 'open']])
})

test('a failed or invalid lens review is noted and the run goes on without it', async () => {
  for (const native of [false, true]) {
    const { result } = await run({ native, args: { lenses: ['performance', 'security'] }, lens: (v, lens, call) =>
      lens === 'performance' ? null : onCode(call) ? { ...v, version: 'code:stale' } : { ...v, findings: [{ severity: 'major', statement: 'No evidence.', evidence: '', failure: 'x' }] } })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.deepEqual(result.findings, [])
    assert.deepEqual(result.lenses.map(x => [x.lens, x.stage, x.ok]), [['performance', 'design', false], ['security', 'design', true], ['performance', 'code', false], ['security', 'code', false]])
    assert.ok(result.notes.some(n => n.startsWith('The performance lens (pair-design-1, ') && n.endsWith('returned nothing; the run went on without it.')))
    assert.ok(result.notes.some(n => n.includes('left out a finding without a statement, severity or evidence: No evidence.')))
    assert.ok(result.notes.some(n => n.includes('reviewed version code:stale, not the current one')))
  }
})

test('a lens rating a repeated finding higher raises it, so a blocking defect never hides behind a minor copy', async () => {
  const { result } = await run({ args: { lenses: ['maintainability', 'performance'] },
    lens: (v, lens, call) => !onCode(call) ? v : { ...v, findings: [lens === 'maintainability' ? minor('Each query rebuilds the index.') : major('Each query rebuilds the index.')] },
    review: (r, n) => {
      if (n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'probe-scale.py on the revised snapshot: built once.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.findings.map(f => [f.id, f.lens, f.severity, f.status]), [['P1', 'maintainability', 'major', 'fixed']])
  assert.match(result.findings[0].evidence, /The performance lens \(pair-code-2\): src\/example\.js:12/)
  assert.equal(result.reviews.length, 3, 'the raised finding held the work until the main reviewer closed it')
  assert.deepEqual(result.lenses.map(x => [x.lens, x.stage, x.findings]).filter(x => x[1] === 'code'), [['maintainability', 'code', ['P1']], ['performance', 'code', ['P1']]])
})

test('the main reviewer repeating a lens finding at a higher severity raises it', async () => {
  const { result } = await run({ args: { lenses: ['maintainability'] },
    lens: (v, lens, call) => onCode(call) ? { ...v, findings: [minor('Each query rebuilds the index.'), major('The cache is never invalidated.')] } : v,
    review: (r, n) => {
      if (n === 3) { r.findings = [major('Each query rebuilds the index.')]; r.resolutions = [{ id: 'P2', status: 'fixed', evidence: 'probe-cache.py: invalidated on write.' }] }
      if (n === 4) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'probe-scale.py on the revised snapshot: built once.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.findings.map(f => [f.id, f.lens, f.severity, f.status]), [['P1', 'maintainability', 'major', 'fixed'], ['P2', 'maintainability', 'major', 'fixed']])
  assert.equal(result.reviews.length, 4, 'the raised finding held the work until the reviewer closed it')
})

test('a run limit during a lens pass ends the run; it never reads as a failed lens on a ready run', async () => {
  const full = await run({ native: true, args: { lenses: ['performance'] } })
  const cap = full.calls.findIndex(c => c.kind === 'lens' && onCode(c))
  for (const native of [true, false]) {
    const outcomes = new Set()
    for (let maxTurns = cap - 1; maxTurns <= cap + 6; maxTurns++) {
      const { result } = await run({ native, args: { lenses: ['performance'], maxTurns } })
      const codeLens = (result.lenses || []).find(x => x.stage === 'code')
      const ready = result.status === 'done' && result.final?.readiness?.state === 'ready'
      outcomes.add(ready)
      if (ready) assert.ok(codeLens?.ok, `maxTurns ${maxTurns}: ready without the code lens`)
    }
    assert.deepEqual([...outcomes].sort(), [false, true], `the caps span the code lens (native ${native})`)
  }
})

test('a design allowance stop over a lens finding continues with implement: true, the finding carried into code', async () => {
  const { result } = await run({ args: { lenses: ['security'], maxDesignReviews: 1, clarifications: [{ id: 'Q1', answer: 'Build it; fix the join in code.', implement: true }] }, author: revising,
    lens: (v, lens, call) => onCode(call) ? v : { ...v, findings: [major('Unchecked path join.')] },
    review: (r, n) => {
      if (n === 3) r.findings = []
      if (n === 4) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'probe-traversal.py on the snapshot: ../ is refused.' }]
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.reviews.map(r => r.stage), ['design', 'design', 'code', 'code'])
  assert.deepEqual(result.findings.map(f => [f.id, f.lens, f.stage, f.status]), [['P1', 'security', 'design', 'fixed']])
  assert.deepEqual(result.lenses.map(x => x.stage), ['design', 'code'])
})

test('lens findings get their IDs in the configured order, whatever order the lenses finish in', async () => {
  const { result } = await run({ args: { lenses: ['performance', 'security'] },
    lens: async (v, lens, call) => {
      if (!onCode(call)) return v
      if (lens === 'performance') await new Promise(r => setTimeout(r, 20))
      return { ...v, findings: [major(`${lens} problem.`), major('Same defect seen by both.')] }
    },
    review: (r, n) => {
      if (n === 3) r.resolutions = ['P1', 'P2', 'P3'].map(id => ({ id, status: 'fixed', evidence: 'Reran the lens probe on the revised snapshot.' }))
      return r
    } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.findings.map(f => [f.id, f.lens, f.statement]), [['P1', 'performance', 'performance problem.'], ['P2', 'performance', 'Same defect seen by both.'], ['P3', 'security', 'security problem.']],
    'a literal repeat of an open finding is not filed twice')
})

test('without a design stage the lenses review the code only', async () => {
  const { result, calls } = await run({ args: { design: false, lenses: ['tests'] } })
  assert.equal(result.status, 'done')
  assert.deepEqual(calls.filter(c => c.kind === 'lens').length, 1)
  assert.deepEqual(result.lenses.map(x => x.stage), ['code'])
})

test('lens prompts have reviewed golden coverage', async () => {
  const { calls } = await run({ native: true, args: { lenses: ['performance', 'tests'] },
    lens: (v, lens, call) => onCode(call) && lens === 'performance' ? { ...v, findings: [major('The lookup scans the whole index for every query.')] } : v,
    review: (r, n) => {
      if (n === 3) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'probe-scale.py on the revised snapshot: linear.' }]
      return r
    } })
  goldenCalls('pair-lenses', calls.filter(c => ['lens', 'review', 'author'].includes(c.kind)))
})

test('the numerical lens prompt has reviewed golden coverage', async () => {
  const { calls } = await run({ native: true, args: { lenses: ['numerical'] } })
  const lenses = calls.filter(c => c.kind === 'lens')
  assert.equal(lenses.length, 2)
  assert.ok(lenses.every(c => c.prompt.includes('# Your lens: numerical accuracy') && c.prompt.includes('never the code under review')))
  goldenCalls('pair-lens-numerical', lenses)
})

test('the general lens prompt, the control for benchmarking lenses, has reviewed golden coverage', async () => {
  const { calls } = await run({ native: true, args: { lenses: ['general'] } })
  const lenses = calls.filter(c => c.kind === 'lens')
  assert.equal(lenses.length, 2)
  assert.ok(lenses.every(c => c.prompt.includes('# Your lens: a second general review') && c.prompt.includes('no particular lens')))
  assert.ok(lenses.every(c => !c.prompt.includes('Return findings through your lens only')), 'a general review does not leave correctness to the main reviewer')
  goldenCalls('pair-lens-general', lenses)
})

// The panel (arbiter): judges rule on stuck findings, or answer a stop's questions, so the run goes on.
// rule(by) answers a ruling turn: by(judge, id) gives each finding's ruling; judge is 1 or 2.
const judgeOf = call => Number(String(call.label).match(/panel \w+-(\d+):/)?.[1] || 0)
const rule = by => (v, call) => ({ ...v, rulings: [...call.prompt.matchAll(/\{"id":"(P\d+)","severity"/g)].map(m => ({ id: m[1], ruling: by(judgeOf(call), m[1]), reason: `src/example.js:12 settles ${m[1]}.` })) })
const firstCode = (r, call) => onCode(call) && !/"id":"P1"/.test(call.prompt)

test('stalled review: the panel dismisses a disputed finding, the run delivers, and the report says what it decided', async () => {
  for (const native of [false, true]) {
    const { result, calls, events } = await run({ native, sameTree: true, arbiter: rule(() => 'dismiss'),
      author: (a, call) => /pair-code-[3-9]/.test(call.label) ? { ...a, addressed: [{ id: 'P1', action: 'disputed', response: 'The boundary is handled at src/example.js:12.', evidence: 'probe-boundary.py' }] } : a,
      review: (r, n, call) => firstCode(r, call) ? { ...r, findings: [finding('The boundary case is missing.')] } : r })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    assert.equal(events.filter(e => e === 'arbiter').length, 2, 'two judges, one turn each')
    assert.deepEqual(calls.filter(c => c.kind === 'arbiter').map(c => judgeOf(c)), [1, 2])
    assert.deepEqual(result.findings.map(f => [f.id, f.status, f.arbiter.ruling]), [['P1', 'dismissed', 'dismiss']])
    assert.deepEqual(result.arbitrations.map(a => [a.kind, a.stage, a.ok]), [['stall', 'code', true]])
    const md = result.report.markdown
    assert.match(md, /Decided by the panel, without stopping/)
    assert.match(md, /When review stalled \(pair-code-3\), the panel \((Claude Opus, Codex Astra|Codex Astra, Claude Opus)\) ruled on P1: dismissed P1\./)
    assert.match(md, /P1 dismissed: (Claude Opus|Codex Astra) \(dismiss\): src\/example\.js:12 settles P1\. (Claude Opus|Codex Astra) \(dismiss\)/)
    assert.match(result.forTheOrchestrator, /Show the "Decided by the panel" list/)
    // The judges read the finding, the author's dispute, and how to rule; the author's notes stay private.
    const [judge] = calls.filter(c => c.kind === 'arbiter')
    assert.ok(judge.prompt.includes('# Findings to rule on') && judge.prompt.includes('The boundary is handled at src/example.js:12.') && judge.prompt.includes('Where you can\'t tell, uphold.'))
  }
})

test('the panel merges blind rulings conservatively and grants reviews when the budget runs out; dismissed stays closed', async () => {
  const { result, calls, logs } = await run({ native: true, args: { maxReviews: 3 },
    // P1: one judge upholds, so it stands. P2: dismissed and made minor, so minor. P3: both dismiss.
    arbiter: rule((j, id) => id === 'P1' ? (j === 1 ? 'dismiss' : 'uphold') : id === 'P2' ? (j === 1 ? 'dismiss' : 'downgrade') : 'dismiss'),
    review: (r, n) => {
      if (n === 2) r.findings = [finding('The boundary case is missing.'), finding('The error names no field.')]
      if (n === 3) r.findings = [finding('The cache is never invalidated.')]
      if (n === 4) r.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Boundary test passes.' }, { id: 'P3', status: 'open', evidence: 'Still think so.' }]
      return r
    } })
  assert.deepEqual(result.findings.map(f => [f.id, f.status, f.severity, f.arbiter?.ruling]),
    [['P1', 'fixed', 'major', 'uphold'], ['P2', 'open', 'minor', 'downgrade'], ['P3', 'dismissed', 'major', 'dismiss']])
  assert.equal(result.findings[1].arbiter.from, 'major')
  assert.deepEqual(result.arbitrations.map(a => [a.kind, a.grant]), [['budget', 2]])
  assert.equal(result.reviews.length, 4)
  assert.equal(result.status, 'done')
  assert.ok(result.polish, 'the minor P2 gets the polish pass')
  assert.ok(result.notes.some(n => /ignored a resolution of a finding the panel dismissed/.test(n)))
  // Later turns read the rulings as binding.
  const after = calls.filter(c => c.kind === 'review')[3]
  assert.ok(after.prompt.includes('# Decided by the panel') && after.prompt.includes('A dismissed finding is closed: don\'t reopen it'))
  assert.ok(after.prompt.includes('- P2 (made minor, was major): The error names no field.'))
  assert.ok(logs.some(l => /ruled on P1, P2, P3: dismissed P3; made minor P2; upheld P1; 2 more reviews granted\./.test(l)), logs.join('\n'))
  goldenCalls('pair-panel', calls.filter(c => c.kind === 'arbiter' || c === after))
})

test('a design still unapproved after its allowance goes to the panel, then to the implementation, not to the user', async () => {
  const { result, calls } = await run({ native: true, arbiter: rule(() => 'uphold'),
    review: (r, n, call) => /# Review stage: design/.test(call.prompt) ? { ...r, findings: [major(`Design gap ${n}.`)] }
      : { ...r, resolutions: ['P1', 'P2', 'P3'].map(id => ({ id, status: 'fixed', evidence: 'Fixed in code.' })) } })
  assert.equal(result.status, 'done')
  assert.deepEqual(result.questions, [])
  assert.deepEqual(result.arbitrations.map(a => [a.kind, a.stage, a.rulings.map(r => r.ruling).join()]), [['design', 'design', 'uphold,uphold,uphold']])
  assert.match(result.report.markdown, /The implementation starts on the panel's rulings, with P1, P2, P3 open for code review\./)
  assert.match(result.report.markdown, /the implementation started with what was upheld carried into code review/)
  assert.equal(calls.filter(c => c.kind === 'review').length, 4)
})

test('a design that stalls at its allowance is ruled on as the design, so the run goes on to code', async () => {
  const { result } = await run({ native: true, sameTree: true, args: { maxDesignReviews: 2 }, arbiter: rule(() => 'uphold'),
    review: (r, n, call) => /# Review stage: design/.test(call.prompt) ? { ...r, findings: [major('Design gap.')] }
      : { ...r, resolutions: [{ id: 'P1', status: 'fixed', evidence: 'Fixed in code.' }] } })
  assert.deepEqual(result.arbitrations.map(a => [a.kind, a.stage]), [['design', 'design']])
  assert.deepEqual(result.questions, [])
  assert.notEqual(result.status, 'needs-user')
})

test('at a stop, the panel answers what it is confident of and a second judge agrees with; the rest go to the user', async () => {
  const answer = (confidence, agree) => (v, call) => /-propose:/.test(call.label)
    ? { ...v, answers: [{ id: 'Q1', answer: 'Keep the flag.', criterion: '', drop: false, confidence, reason: 'The task says "keep the existing flags".' }] }
    : { ...v, checks: [{ id: 'Q1', agree, reason: agree ? 'The task says so.' : 'The plan drops it.' }] }
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, author: askAt('pair-design-1'), arbiter: answer('high', true) })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.decisions.map(d => [d.id, d.by, d.answer]), [['Q1', 'panel', 'Keep the flag.']])
    const next = calls.find(c => c.kind === 'author' && /answered/.test(c.label))
    assert.ok(next.prompt.includes('# Decided by the panel') && next.prompt.includes('- Q1 (about none; asked in pair-design-1): Keep the flag? Answer: Keep the flag.'))
    assert.ok(!next.prompt.includes('# Explicit user decisions'), 'a panel answer is not the user\'s')
    assert.match(result.report.markdown, /- Q1 \(about none; asked in pair-design-1\): Keep the flag\? Panel's answer: Keep the flag\. Why: The task says "keep the existing flags"\. Check: The task says so\./)
    assert.doesNotMatch(result.report.markdown, /User decisions:/)
    // The story says who asked, since no stop line does when the panel settles every question.
    assert.match(result.report.markdown, /\d+\. (Claude|Codex) \w+ asked Q1; the panel answered Q1 \(Keep the flag\); the run continues\./)
    // The checker sees the proposal; the proposer sees none.
    const [propose, check] = calls.filter(c => c.kind === 'arbiter')
    assert.ok(!propose.prompt.includes('Another judge proposed') && check.prompt.includes('Another judge proposed these answers'))
    if (native) goldenCalls('pair-panel-questions', [propose, check, next])
  }
  for (const [confidence, agree, why] of [['low', true, /not confident/], ['high', false, /did not agree: The plan drops it/]]) {
    const { result } = await run({ native: true, author: askAt('pair-design-1'), arbiter: answer(confidence, agree) })
    assert.equal(result.status, 'needs-user')
    assert.equal(result.resumable, true)
    assert.deepEqual(result.questions.map(q => q.id), ['Q1'])
    assert.deepEqual(result.decisions, [])
    assert.match(result.arbitrations[0].left[0].why, why)
    assert.match(result.report.markdown, /- Q1: left for the user, since the /)
  }
})

test('the user\'s answer to a question the panel answered at the stop being resumed overrules it; others are refused or unused', async () => {
  // The panel answers Q1 and leaves Q2, so the run stops at Q2; the resume answers both.
  const answer = (v, call) => /-propose:/.test(call.label)
    ? { ...v, answers: [{ id: 'Q1', answer: 'Keep the flag.', criterion: '', drop: false, confidence: 'high', reason: 'The task says so.' },
      { id: 'Q2', answer: 'Maybe.', criterion: '', drop: false, confidence: 'low', reason: 'Unclear.' }] }
    : { ...v, checks: [{ id: 'Q1', agree: true, reason: 'Agreed.' }, { id: 'Q2', agree: false, reason: 'Unclear.' }] }
  const two = askAt('pair-design-1', ['Keep the flag?', 'Rename it?'])
  const stopped = await run({ native: true, author: two, arbiter: answer })
  assert.equal(stopped.result.status, 'needs-user')
  assert.deepEqual(stopped.result.questions.map(q => q.id), ['Q2'])
  for (const native of [false, true]) {
    const { result, calls } = await run({ native, author: two, arbiter: answer, args: { clarifications: [{ id: 'Q1', answer: 'Drop the flag.' }, { id: 'Q2', answer: 'No.' }] } })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.decisions.map(d => [d.id, d.by, d.answer, d.overrules?.answer]), [['Q1', undefined, 'Drop the flag.', 'Keep the flag.'], ['Q2', undefined, 'No.', undefined]])
    assert.deepEqual([result.arbitrations[0].answered, result.arbitrations[0].overruled], [[], ['Q1']])
    assert.deepEqual(result.unusedAnswers, [])
    const next = calls.find(c => c.kind === 'author' && /answered/.test(c.label))
    assert.ok(next.prompt.includes('# Explicit user decisions') && !next.prompt.includes('# Decided by the panel'))
    assert.match(result.report.markdown, /- Q1: the panel answered, and the user's own answer overrules it/)
    assert.match(result.report.markdown, /User decisions:\n\n- Q1 .* Answer: Drop the flag\. This overrules the panel's answer: Keep the flag\./)
  }
  // An answer the run cannot apply leaves the panel's standing, with a note.
  const bad = await run({ author: two, arbiter: answer, args: { clarifications: [{ id: 'Q1', answer: '' }, { id: 'Q2', answer: 'No.' }] } })
  assert.deepEqual(bad.result.decisions.map(d => [d.id, d.by, d.answer]), [['Q1', 'panel', 'Keep the flag.'], ['Q2', undefined, 'No.']])
  assert.ok(bad.result.notes.some(n => /^Q1 \(.*\): the user's answer to a question the panel answered cannot be applied/.test(n)), bad.result.notes.join('\n'))
  // A panel answer taken without a stop is not overruled in place: the answer is unused.
  const settled = await run({ author: askAt('pair-design-1'), arbiter: (v, call) => /-propose:/.test(call.label)
    ? { ...v, answers: [{ id: 'Q1', answer: 'Keep the flag.', criterion: '', drop: false, confidence: 'high', reason: 'Yes.' }] }
    : { ...v, checks: [{ id: 'Q1', agree: true, reason: 'Agreed.' }] }, args: { clarifications: [{ id: 'Q1', answer: 'Drop the flag.' }] } })
  assert.deepEqual(settled.result.decisions.map(d => [d.id, d.by, d.answer]), [['Q1', 'panel', 'Keep the flag.']])
  assert.deepEqual(settled.result.unusedAnswers, ['Q1'])
  // The runner: an overrule only at the stop being resumed; another panel answer is unknown.
  const decisions = [{ id: 'Q1', about: 'none', kind: 'author', question: 'Keep it?', answer: 'Yes.', label: 'pair-design-1', by: 'panel' }]
  const prior = { status: 'needs-user', resumable: true, questions: [{ id: 'Q2', about: 'none', kind: 'author', question: 'Rename it?' }], decisions,
    arbitrations: [{ kind: 'questions', answered: ['Q1'], left: [{ id: 'Q2' }] }] }
  assert.equal(L.pairResumeAnswerCheck(prior, [{ id: 'Q1', answer: 'No.' }, { id: 'Q2', answer: 'Yes.' }]).settled, true)
  const refused = L.pairResumeAnswerCheck(prior, [{ id: 'Q1', answer: '' }, { id: 'Q2', answer: 'Yes.' }])
  assert.equal(refused.settled, false)
  assert.match(refused.invalid[0], /^Q1 /)
  const later = { ...prior, questions: [{ id: 'Q3', about: 'none', kind: 'author', question: 'Split it?' }],
    decisions: [...decisions, { id: 'Q2', about: 'none', kind: 'author', question: 'Rename it?', answer: 'Yes.', label: 'pair-design-1' }] }
  const earlier = L.pairResumeAnswerCheck(later, [{ id: 'Q1', answer: 'No.' }, { id: 'Q2', answer: 'Yes.' }, { id: 'Q3', answer: 'No.' }])
  assert.equal(earlier.settled, false)
  assert.deepEqual(earlier.unknown, ['Q1 (answered by the panel at an earlier stop; only a new run can change it)'])
})

test('natively, an overrule replays at its own stop on a later resume; one added only later changes that stop\'s answer hash', async () => {
  // Stop 1: the panel answers Q1 and leaves Q2. Stop 2: the author asks Q3 in the first code turn.
  const answer = (v, call) => /-propose:/.test(call.label)
    ? { ...v, answers: [{ id: 'Q1', answer: 'Keep the flag.', criterion: '', drop: false, confidence: 'high', reason: 'The task says so.' },
      { id: 'Q2', answer: 'Maybe.', criterion: '', drop: false, confidence: 'low', reason: 'Unclear.' }] }
    : { ...v, checks: [{ id: 'Q1', agree: true, reason: 'Agreed.' }, { id: 'Q2', agree: false, reason: 'Unclear.' }] }
  const author = (a, call) => call.label === 'pair-design-1' ? { ...a, status: 'needs-user', summary: 'Choices.', questions: ['Keep the flag?', 'Rename it?'] }
    : /^pair-code/.test(call.label) && !/answered/.test(call.label) ? { ...a, status: 'needs-user', summary: 'A choice.', questions: ['Split it?'] } : a
  const go = clarifications => run({ native: true, author, arbiter: answer, args: { clarifications } })
  // Stop 1 is keyed by the question it left for the user, Q2.
  const hashAt = (r, id) => { const h = r.calls.find(c => c.label === `resume-check ${id}`)?.prompt.match(/--answers '([^']+)'/)?.[1]; assert.ok(h, `no resume check at ${id}`); return h }
  const Q1 = { id: 'Q1', answer: 'Drop the flag.' }, Q2 = { id: 'Q2', answer: 'No.' }, Q3 = { id: 'Q3', answer: 'Yes.' }
  // The overrule given at stop 1 replays there on the resume past stop 2, with the same answer hash.
  const first = await go([Q1, Q2])
  assert.deepEqual([first.result.status, first.result.questions.map(q => q.id)], ['needs-user', ['Q3']])
  const both = await go([Q1, Q2, Q3])
  assert.equal(both.result.status, 'done')
  assert.equal(hashAt(both, 'Q2'), hashAt(first, 'Q2'))
  assert.deepEqual(both.result.decisions.map(d => [d.id, d.by, d.answer, d.overrules?.answer]),
    [['Q1', undefined, 'Drop the flag.', 'Keep the flag.'], ['Q2', undefined, 'No.', undefined], ['Q3', undefined, 'Yes.', undefined]])
  // Added only at stop 2, it changes stop 1's answer hash, which the resume check refuses.
  const plain = await go([Q2])
  const late = await go([Q1, Q2, Q3])
  assert.notEqual(hashAt(late, 'Q2'), hashAt(plain, 'Q2'))
})

// A panel answer given without a stop can only be changed by a new run: a later stop refuses it.
test('an answer to a question the panel settled without a stop is refused at a later stop', async () => {
  const author = (a, call) => call.label === 'pair-design-1' ? { ...a, status: 'needs-user', summary: 'A choice.', questions: ['Keep the flag?'] }
    : /^pair-code/.test(call.label) && !/answered/.test(call.label) ? { ...a, status: 'needs-user', summary: 'A choice.', questions: ['Split it?'] } : a
  const arbiter = (v, call) => /Q1-propose:/.test(call.label) ? { ...v, answers: [{ id: 'Q1', answer: 'Keep the flag.', criterion: '', drop: false, confidence: 'high', reason: 'Yes.' }] }
    : /Q1-check:/.test(call.label) ? { ...v, checks: [{ id: 'Q1', agree: true, reason: 'Agreed.' }] }
    : /-propose:/.test(call.label) ? { ...v, answers: [] } : { ...v, checks: [] }
  for (const native of [false, true]) {
    const { result } = await run({ native, author, arbiter, args: { clarifications: [{ id: 'Q1', answer: 'Drop the flag.' }, { id: 'Q2', answer: 'Yes.' }] } })
    assert.equal(result.status, 'needs-user')
    assert.deepEqual(result.questions.map(q => q.id), ['Q2'])
    assert.match(result.stopReason, /Unknown: Q1 \(answered by the panel at an earlier stop; only a new run can change it\)/)
    assert.deepEqual(result.decisions.map(d => [d.id, d.by]), [['Q1', 'panel']])
  }
})

test('when the panel drops every supplied criterion, the stop says the panel did', async () => {
  const drop = (v, call) => /-propose:/.test(call.label)
    ? { ...v, answers: [{ id: 'Q1', answer: 'Drop it.', criterion: '', drop: true, confidence: 'high', reason: 'Nothing in the run can reach production.' }] }
    : { ...v, checks: [{ id: 'Q1', agree: true, reason: 'Agreed.' }] }
  const { result } = await run({ arbiter: drop, setup: { unverifiable: [{ criterion: 'C1', origin: 'supplied', reason: 'Needs production.' }] } })
  assert.equal(result.stopReason, 'The panel dropped every acceptance criterion, so the run has nothing to check.')
})

test('without a ruling from every judge, or with the panel off, the run stops as before', async () => {
  const stall = { sameTree: true, review: (r, n, call) => firstCode(r, call) ? { ...r, findings: [finding('The boundary case is missing.')] } : r }
  const failed = await run({ ...stall, arbiter: (v, call) => judgeOf(call) === 2 ? null : rule(() => 'dismiss')(v, call) })
  assert.equal(failed.result.status, 'blocked')
  assert.match(failed.result.stopReason, /Review stalled/)
  assert.equal(failed.result.findings[0].status, 'open')
  assert.ok(failed.result.notes.some(n => /returned no ruling from Claude Opus; the run stops as it would without the panel/.test(n)), failed.result.notes.join('\n'))
  assert.match(failed.result.report.markdown, /the panel was called but returned no usable ruling, so the run stopped as before/)
  const off = await run(stall)
  assert.match(off.result.stopReason, /Review stalled/)
  assert.ok(!off.events.includes('arbiter') && !('arbitrations' in off.result))
})

// The implementation retro (rethink: true): after review, before the process retro.
const rebuildAll = (v, kind) => ({ ...v, recommendation: 'restructure', rebuild: true, summary: `${kind} would build it again.`,
  ...(kind === 'rethink' ? { learnings: [{ learning: 'The boundary case belongs in the parser, not the caller.', evidence: 'P1, pair-code-2' }],
    edgeCases: [{ edgeCase: 'An empty input', foundIn: 'P1', handled: 'special-case', where: 'src/example.js:12' }],
    variations: [{ rung: 'keep', title: 'Leave it', change: 'Nothing.', buys: 'No churn.', costs: 'The special case stays.', risks: 'None.' },
      { rung: 'restructure', title: 'Parse first', change: 'Move validation into the parser.', buys: 'One place for input rules.', costs: 'A second build.', risks: 'Scope creep.' }] } : {}) })

test('rethink is off unless asked, and only a boolean turns it on', async () => {
  assert.equal(L.parsePairConfig('x').pairOptions.rethink, undefined)
  assert.equal(L.parsePairConfig('--rethink Implement it').pairOptions.rethink, true)
  assert.equal(L.parsePairConfig('--rethink Implement it').task, 'Implement it')
  assert.equal(L.parsePairConfig({ task: 'x', rethink: false }).pairOptions.rethink, undefined)
  for (const rethink of ['yes', 1, {}]) assert.throws(() => L.parsePairConfig({ task: 'x', rethink }), /rethink/)
  const plain = await run({})
  assert.ok(!plain.events.some(k => k.startsWith('rethink')))
  assert.equal(plain.result.rethink, undefined)
})

for (const native of [true, false]) {
  test(`rethink (${native ? 'native' : 'hosted'}): both ask for a rebuild, so the result carries the new spec, before the process retro`, async () => {
    const { result, calls, events, dispatches } = await run({ native, args: { rethink: true }, rethink: rebuildAll })
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready', 'the retro never changes readiness')
    const order = events.filter(k => ['rethink', 'rethink-check', 'retro'].includes(k))
    assert.deepEqual(order, ['rethink', 'rethink-check', 'retro'])
    assert.equal(result.rethink.recommendation, 'restructure')
    assert.equal(result.rethink.rebuild, true)
    assert.equal(result.rethink.briefFile, '/repo/.council/pair-test/room/pair-rethink/REBUILD.md')
    assert.match(result.report.markdown, /### Implementation retro[\s\S]*Edge cases the design did not anticipate:\n\n- An empty input — special-case at src\/example\.js:12; surfaced in P1[\s\S]*\*\*Verdict: restructure; build it twice\.\*\*/)
    assert.match(result.forTheOrchestrator, /Don't start the rebuild/)
    assert.equal(result.final.deliveryHold.status, 'held', 'a rebuild verdict holds delivery')
    assert.deepEqual(result.final.deliveryHold.reasons, ['The implementation retro\'s author and challenger both recommend building it again (restructure), from the spec /repo/.council/pair-test/room/pair-rethink/REBUILD.md.'])
    assert.equal(result.delivery.status, 'held')
    const author = calls.find(c => c.kind === 'rethink'), check = calls.find(c => c.kind === 'rethink-check')
    assert.match(author.prompt, /if you implemented it again, what would you do differently\?/)
    assert.ok(author.prompt.includes('/repo/.council/pair-test/room/pair-rethink/REBUILD.md'))
    assert.ok(check.prompt.includes('The boundary case belongs in the parser'), 'the challenger reads the author\'s retro')
    assert.ok(!check.prompt.includes('"process":"'), 'the author\'s process note is not passed on')
    // The process retro reads the report with the implementation retro in it.
    assert.ok(calls.find(c => c.kind === 'retro').prompt.includes('### Implementation retro'))
    if (!native) {
      // A CLI author resumes its own session; the challenger is fresh, on a checkout of the snapshot.
      assert.equal(author.threadKey, 'pair-author')
      assert.equal(author.fresh, false)
      assert.equal(check.fresh, true)
      assert.match(check.cwd, /\/snap\/pair-review-rethink$/)
    } else assert.equal(dispatches.filter(d => d[1] === 'pair-rethink').length, 1)
  })
}

test('rethink: one rebuild vote is not enough, the lower rung wins, and a failed turn changes nothing', async () => {
  const one = await run({ native: true, args: { rethink: true }, rethink: (v, kind) => kind === 'rethink' ? rebuildAll(v, kind) : { ...v, recommendation: 'cleanup' } })
  assert.equal(one.result.rethink.rebuild, false)
  assert.equal(one.result.rethink.recommendation, 'cleanup')
  assert.equal(one.result.rethink.briefFile, '')
  assert.match(one.result.report.markdown, /\*\*Verdict: cleanup\.\*\* Only one of them asked for a second build/)
  assert.doesNotMatch(one.result.forTheOrchestrator, /rebuild/)
  assert.equal(one.result.final.deliveryHold.status, 'clear', 'one rebuild vote holds nothing')
  const failed = await run({ native: true, args: { rethink: true }, rethink: (v, kind) => kind === 'rethink' ? null : v })
  assert.equal(failed.result.status, 'done')
  assert.ok(!failed.events.includes('rethink-check'))
  assert.equal(failed.result.rethink.author, null)
  assert.ok(failed.result.notes.includes('The implementation retro failed; the result is as the review left it.'))
  const unchecked = await run({ native: true, args: { rethink: true }, rethink: (v, kind) => kind === 'rethink' ? rebuildAll(v, kind) : null })
  assert.equal(unchecked.result.rethink.rebuild, false, 'an unchecked retro recommends no rebuild')
  assert.equal(unchecked.result.rethink.recommendation, 'restructure')
})

// A defect the challenger shows is one reviewer's claim: the panel rules on it, and only one that
// holds (upheld, or unruled with no panel) lifts keep to cleanup and holds delivery. Readiness is
// unchanged either way; final.deliveryHold carries the decision apply and verify-delivery enforce.
const DEFECT = { defect: 'The empty input returns the wrong result.', evidence: 'probe-empty.mjs prints 1, expected 0' }
const withDefects = (...defects) => (v, kind) => kind === 'rethink-check' ? { ...v, recommendation: 'keep', defects } : { ...v, recommendation: 'keep' }
const ruleDefects = by => (v, call) => ({ ...v, rulings: [...call.prompt.matchAll(/\{"id":"(D\d+)","defect"/g)].map(m => ({ id: m[1], ruling: by(judgeOf(call), m[1]), reason: `probe-empty.mjs settles ${m[1]}.` })) })

test('rethink: without the panel a defect the challenger shows stands, lifts keep to cleanup and holds delivery', async () => {
  const r = await run({ native: true, args: { rethink: true }, rethink: withDefects(DEFECT) })
  assert.equal(r.result.rethink.recommendation, 'cleanup')
  assert.deepEqual(r.result.rethink.defects, [{ id: 'D1', ...DEFECT, ruling: null, holds: true }])
  assert.deepEqual(r.result.rethink.panel, { status: 'off', judges: [], rulings: [] })
  assert.ok(!r.events.includes('arbiter'), 'arbiter: false sits no panel')
  assert.equal(r.result.final.readiness.state, 'ready', 'the retro never changes readiness')
  assert.equal(r.result.final.deliveryHold.status, 'held')
  assert.deepEqual(r.result.final.deliveryHold.reasons, ['D1: The empty input returns the wrong result. (probe-empty.mjs prints 1, expected 0). The implementation retro\'s challenger showed it, and no panel ruled on it (arbiter: false), so it stands.'])
  assert.equal(r.result.delivery.status, 'held')
  assert.equal(r.result.summary.final.deliveryHold.status, 'held', 'the summary carries the hold')
  const md = r.result.report.markdown
  assert.match(md, /\*\*Defects the challenger showed\*\* \(behaviour review missed\):\n\n- D1: The empty input returns the wrong result\. \(probe-empty\.mjs prints 1, expected 0\)\. Holds delivery: no panel ruled on it \(arbiter: false\), so it stands\./)
  assert.match(md, /No panel ruled on the defects \(arbiter: false\), so each one stands and holds delivery\./)
  assert.match(md, /\*\*Verdict: cleanup\.\*\* A defect holds, so the build is not kept as it is: fix it before delivering\./)
  assert.match(md, /\*\*Delivery held\.\*\* The review's readiness is unchanged, but dark-factory apply and verify-delivery refuse this snapshot/)
  assert.match(r.result.forTheOrchestrator, /Delivery is held \(final\.deliveryHold\.reasons[\s\S]*pass --accept-held to both apply and verify-delivery/)
  // A higher rung stays; without defects the lower rung wins, and nothing holds.
  const high = await run({ native: true, args: { rethink: true }, rethink: (v, kind) => ({ ...v, recommendation: 'restructure', ...(kind === 'rethink-check' ? { defects: [DEFECT] } : {}) }) })
  assert.equal(high.result.rethink.recommendation, 'restructure')
  const none = await run({ native: true, args: { rethink: true }, rethink: v => ({ ...v, recommendation: 'keep' }) })
  assert.deepEqual([none.result.rethink.recommendation, none.result.rethink.defects, none.result.rethink.panel], ['keep', [], null])
  assert.deepEqual(none.result.final.deliveryHold, { status: 'clear', reasons: [] })
  assert.equal(none.result.delivery.status, 'pending')
  assert.doesNotMatch(none.result.forTheOrchestrator, /showed defects|Delivery is held/)
  assert.doesNotMatch(none.result.report.markdown, /Delivery held/)
})

// A turn or time budget that runs out in the implementation retro ends the retro, not the reviewed
// result: readiness, snapshot and report stay as review left it, the run reports the budget stop,
// and defects the challenger showed but no panel ruled on hold delivery.
for (const native of [true, false]) {
  test(`rethink (${native ? 'native' : 'hosted'}): a budget stop in the retro keeps the reviewed result and records what the retro had`, async () => {
    const options = { native, args: { rethink: true }, arbiter: ruleDefects(() => 'uphold'), rethink: withDefects(DEFECT) }
    const full = await run(options)
    assert.deepEqual(full.events.slice(-5), ['rethink', 'rethink-check', 'arbiter', 'arbiter', 'retro'])
    const turns = full.result.metrics.turns
    const reviewed = full.result.final
    // The largest turn budget whose run reaches exactly the retro turns in at, and no further.
    const retroTurns = r => r.events.filter(k => ['rethink', 'rethink-check', 'arbiter'].includes(k)).join(',')
    const cut = async at => {
      let maxTurns = turns, r
      do r = await run({ ...options, args: { ...options.args, maxTurns: --maxTurns } })
      while (retroTurns(r) !== at && maxTurns > 1)
      const budget = `Run turn budget exhausted (${maxTurns}).`
      assert.equal(retroTurns(r), at)
      assert.deepEqual([r.result.status, r.result.stopReason], ['blocked', budget])
      for (const key of ['snapshotRef', 'snapshotTree', 'readiness', 'worktree', 'post']) assert.deepEqual(r.result.final[key], reviewed[key], key)
      assert.equal(r.result.rethink.budgetStop, budget)
      assert.ok(r.result.notes.some(n => n.startsWith(`The run's budget ran out during the implementation retro (${budget})`)), r.result.notes.join('\n'))
      assert.match(r.result.report.markdown, /How the run went:[\s\S]*### Implementation retro/)
      assert.match(r.result.forTheOrchestrator, /budget ran out during the implementation retro/)
      return r.result
    }
    // The panel cut off: the challenger's defect was never ruled on, so it stands and holds.
    for (const at of ['rethink,rethink-check,arbiter', 'rethink,rethink-check']) {
      const r = await cut(at)
      assert.deepEqual(r.rethink.defects, [{ id: 'D1', ...DEFECT, ruling: null, holds: true }])
      assert.equal(r.rethink.panel.status, 'stopped')
      assert.equal(r.final.deliveryHold.status, 'held')
      assert.match(r.final.deliveryHold.reasons[0], /^D1: .* the run's budget ran out before the panel ruled on it, so it stands\.$/)
      assert.equal(r.delivery.status, 'held')
      assert.match(r.report.markdown, /the run's budget ran out before it ruled, so each defect stands and holds delivery/)
      assert.equal(r.summary.final.deliveryHold.status, 'held')
    }
    // The challenger cut off: no defect exists, the retro stands unchecked, and nothing holds.
    const unchecked = await cut('rethink')
    assert.equal(unchecked.rethink.check, null)
    assert.deepEqual(unchecked.rethink.defects, [])
    assert.deepEqual(unchecked.final.deliveryHold, { status: 'clear', reasons: [] })
    assert.equal(unchecked.delivery.status, 'pending')
    assert.match(unchecked.report.markdown, /the run's budget ran out \(Run turn budget exhausted \(\d+\)\.\) before .* challenged it, so it stands unchecked/)
    // The author cut off: there is no retro, and nothing holds.
    const none = await cut('')
    assert.equal(none.rethink.author, null)
    assert.deepEqual(none.final.deliveryHold, { status: 'clear', reasons: [] })
    assert.match(none.report.markdown, /implementation retro did not run: the run's budget ran out/)
  })
}

test('a pair run without the implementation retro holds nothing', async () => {
  const { result } = await run({ native: true })
  assert.deepEqual(result.final.deliveryHold, { status: 'clear', reasons: [] })
  assert.equal(result.delivery.status, 'pending')
})

for (const native of [true, false]) {
  test(`rethink (${native ? 'native' : 'hosted'}): the panel rules on the challenger's defects; an upheld one holds delivery`, async () => {
    const { result, calls, events } = await run({ native, args: { rethink: true }, arbiter: ruleDefects(() => 'uphold'), rethink: withDefects(DEFECT) })
    assert.deepEqual(events.filter(k => ['rethink', 'rethink-check', 'arbiter', 'retro'].includes(k)), ['rethink', 'rethink-check', 'arbiter', 'arbiter', 'retro'])
    const judges = calls.filter(c => c.kind === 'arbiter')
    assert.deepEqual(judges.map(judgeOf), [1, 2])
    assert.ok(judges.every(c => /panel rethink-\d:/.test(c.label)), judges.map(c => c.label).join())
    assert.ok(judges[0].prompt.includes('# Defects to rule on') && judges[0].prompt.includes('{"id":"D1","defect":"The empty input returns the wrong result."'))
    assert.ok(!judges[0].prompt.includes('# Findings to rule on'))
    if (!native) assert.match(judges[0].cwd, /\/snap\/pair-review-arbiter-rethink-1$/)
    assert.equal(result.status, 'done')
    assert.equal(result.final.readiness.state, 'ready')
    const off = await run({ native, args: { rethink: true }, rethink: withDefects(DEFECT) })
    assert.equal(result.reviews.length, off.result.reviews.length, 'the panel grants no review')
    assert.deepEqual(events.filter(k => k !== 'arbiter'), off.events, 'the panel adds its two turns and nothing else')
    assert.equal(result.rethink.panel.status, 'ruled')
    assert.deepEqual(result.rethink.defects.map(d => [d.id, d.ruling, d.holds]), [['D1', 'uphold', true]])
    assert.equal(result.rethink.recommendation, 'cleanup')
    assert.equal(result.final.deliveryHold.status, 'held')
    assert.match(result.final.deliveryHold.reasons[0], /^D1: The empty input returns the wrong result\. .*the panel upheld it\.$/)
    assert.equal(result.delivery.status, 'held')
    assert.ok(!('arbitrations' in result), 'the retro\'s panel is reported with the retro, not as a stop the run settled')
    assert.match(result.report.markdown, /Decided by the panel \(a decision the user did not make; review it\): the panel \([^)]+\) ruled on D1: upheld D1\.\n\n- D1 upheld: \S+ \S+ \(uphold\): probe-empty\.mjs settles D1\./)
  })
}

test('rethink: defects the panel dismisses or makes minor are reported and hold nothing; one judge upholding is enough to hold', async () => {
  const two = { ...DEFECT, defect: 'The error names no field.', evidence: 'src/example.js:20' }
  const cleared = await run({ native: true, args: { rethink: true }, arbiter: ruleDefects((j, id) => id === 'D1' ? 'dismiss' : j === 1 ? 'dismiss' : 'downgrade'), rethink: withDefects(DEFECT, two) })
  assert.deepEqual(cleared.result.rethink.defects.map(d => [d.id, d.ruling, d.holds]), [['D1', 'dismiss', false], ['D2', 'downgrade', false]])
  assert.equal(cleared.result.rethink.recommendation, 'keep', 'a defect that holds nothing does not lift keep')
  assert.deepEqual(cleared.result.final.deliveryHold, { status: 'clear', reasons: [] })
  assert.equal(cleared.result.delivery.status, 'pending')
  const md = cleared.result.report.markdown
  assert.match(md, /- D1: The empty input returns the wrong result\. \(probe-empty\.mjs prints 1, expected 0\)\. Does not hold delivery: the panel dismissed it, so it does not hold delivery\./)
  assert.match(md, /- D2: The error names no field\. \(src\/example\.js:20\)\. Does not hold delivery: the panel made it minor, so it does not hold delivery\./)
  assert.match(md, /ruled on D1, D2: dismissed D1; made minor D2\./)
  assert.doesNotMatch(md, /Delivery held/)
  assert.match(cleared.result.forTheOrchestrator, /The challenger showed defects \(rethink\.defects\) that the panel ruled do not hold delivery/)
  assert.doesNotMatch(cleared.result.forTheOrchestrator, /Delivery is held/)
  const split = await run({ native: true, args: { rethink: true }, arbiter: ruleDefects(j => j === 1 ? 'dismiss' : 'uphold'), rethink: withDefects(DEFECT) })
  assert.deepEqual(split.result.rethink.defects.map(d => [d.ruling, d.holds]), [['uphold', true]])
  assert.equal(split.result.final.deliveryHold.status, 'held')
})

test('rethink: a judge that returns nothing leaves every defect standing, so delivery is held', async () => {
  const { result, events } = await run({ native: true, args: { rethink: true }, arbiter: (v, call) => judgeOf(call) === 2 ? null : ruleDefects(() => 'dismiss')(v, call), rethink: withDefects(DEFECT) })
  assert.ok(events.filter(k => k === 'arbiter').length >= 2, 'both judges were called')
  assert.equal(result.rethink.panel.status, 'failed')
  assert.deepEqual(result.rethink.defects.map(d => [d.ruling, d.holds]), [[null, true]])
  assert.equal(result.final.deliveryHold.status, 'held')
  assert.match(result.final.deliveryHold.reasons[0], /the panel returned no ruling from \S+ \S+, so it stands\.$/)
  assert.ok(result.notes.some(n => /The panel on the implementation retro's defects returned no ruling from .*; every defect stands and holds delivery\./.test(n)), result.notes.join('\n'))
  assert.match(result.report.markdown, /The panel was called on D1 but returned no ruling from \S+ \S+, so each defect stands and holds delivery\./)
})

test('rethink: with no defect the panel does not sit', async () => {
  const { events, result } = await run({ native: true, args: { rethink: true }, arbiter: () => { throw new Error('no panel without a defect') }, rethink: v => ({ ...v, recommendation: 'keep' }) })
  assert.ok(!events.includes('arbiter'))
  assert.equal(result.final.deliveryHold.status, 'clear')
})

test('rethink panel prompts have reviewed golden coverage', async () => {
  const { calls } = await run({ native: true, args: { rethink: true }, arbiter: ruleDefects(() => 'uphold'), rethink: withDefects(DEFECT) })
  goldenCalls('pair-rethink-panel', calls.filter(c => c.kind === 'arbiter'))
})

test('rethink: a fresh native author is told it remembers none of the build; a resumed CLI author is not', async () => {
  const native = await run({ native: true, args: { rethink: true } })
  const hosted = await run({ native: false, args: { rethink: true } })
  const prompt = r => r.calls.find(c => c.kind === 'rethink').prompt
  assert.match(prompt(native), /You start in a fresh context and remember none of the build/)
  assert.doesNotMatch(prompt(native), /what you remember of the build/)
  assert.match(prompt(hosted), /Use what you remember of the build as well\./)
})

test('rethink: a stop for the user gets none', async () => {
  const { result, events } = await run({ native: true, args: { rethink: true },
    author: (a, call) => call.label === 'pair-design-1' ? { ...a, status: 'needs-user', questions: ['Which format?'] } : a })
  assert.equal(result.status, 'needs-user')
  assert.ok(!events.includes('rethink'))
})

test('rethink prompts have reviewed golden coverage', async () => {
  const { calls } = await run({ native: true, args: { rethink: true }, rethink: rebuildAll })
  goldenCalls('pair-rethink', calls.filter(c => c.kind === 'rethink' || c.kind === 'rethink-check'))
})
