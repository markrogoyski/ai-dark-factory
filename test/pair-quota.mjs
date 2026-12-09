// Pair's reviewer-side roles (the spec reviewer, the reviewer, the lenses) when their vendor's quota
// runs out partway through a run: a Claude stand-in other than the author's model takes over, or,
// with none admissible, the run notes why and skips or stops. Built pair.js on both hosts, no models.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadLib } from './lib.mjs'
import { contract, mapping, challenges, replay, helperRecord } from './fixtures/pair-contract.mjs'
import { PARAMS, runHosted } from './fixtures/workflow-host.mjs'

const L = loadLib()
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const source = readFileSync(new URL('../plugins/dark-factory/workflows/pair.js', import.meta.url), 'utf8').replace(/^export const meta\s*=/m, 'const meta =')
const execute = new AsyncFunction(...PARAMS, source)

const LIMIT = "You've hit your usage limit. Try again later."
const quota = { status: 'error', error: LIMIT, errorClass: 'quota', seconds: 1 }

const defaults = s => s.enum ? s.enum[0] : s.type === 'object' ? Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, defaults(v)]))
  : s.type === 'array' ? [] : s.type === 'string' ? '' : s.type === 'boolean' ? false : 0
const fit = (v, s) => s.type === 'object' ? Object.fromEntries(Object.entries(s.properties).map(([k, x]) => [k, fit(v && typeof v === 'object' && !Array.isArray(v) ? v[k] : undefined, x)]))
  : s.type === 'array' ? (Array.isArray(v) ? v.map(x => fit(x, s.items)) : []) : v ?? defaults(s)
const measurement = (label, tree) => ({ status: 'done', error: '', snapshot: { ref: `refs/council/pair-test/A-${label}`, tree, diff: `/repo/.council/pair-test/room/${label}/A.diff` },
  suite: { ran: true, passed: true, command: 'node test.cjs', failureKind: '', log: `/repo/.council/pair-test/logs/suite-A-${label}.log` }, replay: replay(tree) })
const major = statement => ({ severity: 'major', statement, evidence: 'src/example.js:12 lacks the case.', failure: 'The boundary input returns the wrong result.' })

// o.native: the native host (relays), else the standalone runtime (host codex). o.quota(label,
// vendor) says which external dispatch returns a used-up quota: a relay's label natively, a turn's
// label and vendor when hosted. o.fail is the same for any other failure. o.review(value, n, call)
// answers each main review. Every dispatch is recorded in calls as {kind, label, model, vendor,
// relay, key, cwd, checkout, prompt}; quota and failed dispatches have kind 'quota' or 'failed'.
async function run(o = {}) {
  const calls = [], measured = []
  let reviews = 0
  const respond = (prompt, schema, meta) => {
    const P = schema.properties, v = defaults(schema)
    const kind = 'runDir' in P ? 'setup' : 'design' in P ? 'author' : 'version' in P ? ('criteria' in P ? 'review' : 'lens')
      : 'snapshot' in P ? 'measure' : 'worked' in P ? 'retro' : 'findings' in P ? 'spec' : 'variations' in P ? 'rethink' : 'objections' in P ? 'rethink-check' : 'unknown'
    const call = { kind, label: meta.label, model: meta.model, vendor: meta.vendor || 'claude', relay: !!meta.relay, turn: !!meta.turn, key: meta.key, cwd: meta.cwd, checkout: meta.checkout, effort: meta.effort, prompt }
    calls.push(call)
    if (kind === 'setup') Object.assign(v, { status: 'ok', mode: 'implement', runId: 'pair-test', runDir: '/repo/.council/pair-test', repoRoot: '/repo', head: 'b'.repeat(40),
      criteria: [{ id: 'C1', text: 'The requested behavior works.' }], refs: [], dirty: [], verify: 'node test.cjs', baselinePasses: true })
    else if (kind === 'author') Object.assign(v, { status: 'done', summary: 'Done.', design: 'Implement it.', notes: 'n', testContract: contract(), replayMapping: mapping(),
      addressed: [...prompt.matchAll(/"id":"(P\d+)"/g)].map(m => ({ id: m[1], action: 'changed', response: 'Fixed it.', evidence: 'src/example.js:12' })) })
    else if (kind === 'review') {
      reviews++
      Object.assign(v, { version: prompt.match(/^Version: (.+)$/m)[1], complete: true, summary: 'Reviewed.', criteria: [{ criterion: 'C1', status: 'met', note: 'Checked.' }],
        challenges: /Return exactly one structured challenge per criterion/.test(prompt) ? challenges() : [] })
      if (o.review) return o.review(v, reviews, call)
    } else if (kind === 'lens') Object.assign(v, { version: prompt.match(/^Version: (.+)$/m)[1], complete: true, summary: 'Nothing through this lens.' })
    else if (kind === 'measure') {
      const label = prompt.match(/--label '([^']+)'/)[1]
      measured.push(label)
      return fit(measurement(label, String(measured.length).repeat(40)), schema)
    } else if (kind === 'retro') Object.assign(v, { worked: [], saved: '/x' })
    else if (kind === 'rethink' || kind === 'rethink-check') Object.assign(v, { summary: 'It holds.', recommendation: 'keep', why: 'Nothing is worth changing.' })
    else if (kind !== 'spec') throw new Error(`Unexpected turn: ${kind}`)
    return v
  }
  const outcome = (label, vendor) => o.quota?.(label, vendor) ? quota : o.fail?.(label, vendor) ? { status: 'error', error: 'Capacity: try later.', errorClass: 'capacity', seconds: 1 } : null
  async function agent(prompt, opts) {
    const m = prompt.match(/=====BEGIN PAYLOAD \S+=====\n([\s\S]*)\n=====END PAYLOAD/)
    if (!m || opts.label === 'retro') return respond(prompt, opts.schema, opts)
    const lost = outcome(opts.label, 'codex')
    if (lost) { calls.push({ kind: lost === quota ? 'quota' : 'failed', label: opts.label, relay: true, vendor: 'codex', prompt: m[1] }); return lost }
    const schema = JSON.parse(m[1].split('<<<OUTPUT_SCHEMA\n')[1].split('\nOUTPUT_SCHEMA>>>')[0])
    return { status: 'done', result: respond(m[1], schema, { ...opts, relay: true, vendor: 'codex' }), seconds: 1 }
  }
  const runtime = o.native ? undefined : {
    agent: request => respond(request.prompt, request.schema, request),
    turn: async request => {
      const lost = outcome(request.label, request.vendor)
      if (lost) { calls.push({ kind: lost === quota ? 'quota' : 'failed', label: request.label, vendor: request.vendor, model: request.model, key: request.key, prompt: request.prompt }); return lost }
      return { status: 'done', result: respond(request.prompt, request.schema, { ...request, turn: true }) }
    },
    measure: async request => request.label === 'base'
      ? helperRecord({ status: 'done', error: '', snapshot: { ref: 'refs/council/pair-test/A-base', tree: 'b'.repeat(40), diff: '/repo/.council/pair-test/room/base/A.diff' },
        suite: { ran: true, passed: true, command: 'node test.cjs', failureKind: '', log: '/l' } })
      : (measured.push(request.label), helperRecord(measurement(request.label, String(measured.length).repeat(40)))),
  }
  const logs = []
  const host = { agent, parallel: () => { throw new Error('no panel') }, pipeline: null, phase: () => {}, log: l => logs.push(l), budget: {}, factoryRuntime: runtime }
  const result = await runHosted(execute, host, { task: 'Implement the behavior', repo: '/repo', brief: false, arbiter: false, ...(o.native ? {} : { host: 'codex' }), ...o.args })
  const story = result.report.markdown.split('How the run went:\n\n')[1].split('\n\n')[0]
  return { result, calls, measured, logs, story }
}

const reviewCalls = calls => calls.filter(c => c.kind === 'review' || c.kind === 'lens' || c.kind === 'spec')
const relays = calls => calls.filter(c => c.relay).map(c => c.label)

// The stand-in's sentence is in the notes, the report (its "Stand-ins" paragraph) and the run story.
function marked(r, sentence) {
  assert.ok(r.result.notes.includes(sentence), `notes: ${sentence}`)
  assert.ok(r.result.report.markdown.split('\n\n').some(p => p.startsWith('Stand-ins: ') && p.includes(sentence)), `report: ${sentence}`)
  assert.ok(r.story.includes(sentence), `story: ${sentence}`)
}
const line = (by, role, from) => `${by} stood in for Codex Astra as ${role} from ${from} on: Codex's quota ran out (${LIMIT}).`

test('quota at the spec review: Sonnet stands in for the spec review and every later review, and the run ends normally', async () => {
  const r = await run({ native: true, quota: label => /^spec \(relay/.test(label) })
  assert.deepEqual(relays(r.calls), ['spec (relay)'], 'one Codex relay, and none after the quota')
  const spec = r.calls.find(c => c.kind === 'spec')
  assert.deepEqual([spec.model, spec.effort, spec.relay], ['sonnet', 'medium', false])
  assert.deepEqual(r.result.spec.passes.map(p => [p.label, p.reviewer, p.standInFor, p.ok]), [['spec', 'Claude Sonnet', 'Codex Astra', true]])
  const first = reviewCalls(r.calls).find(c => c.label === 'review pair-design-1')
  assert.deepEqual([first.model, first.relay], ['sonnet', false])
  assert.deepEqual([r.result.status, r.result.stage, r.result.final.readiness.state], ['done', 'code', 'ready'])
  assert.deepEqual(r.result.standIns.map(x => [x.role, x.by, x.replaced, x.from]),
    [['the spec reviewer', 'Claude Sonnet', 'Codex Astra', 'spec'], ['the reviewer', 'Claude Sonnet', 'Codex Astra', 'review pair-design-1']])
  assert.ok(r.result.standIns.every(x => x.reason.includes('usage limit')))
  marked(r, line('Claude Sonnet', 'the spec reviewer', 'spec'))
  marked(r, line('Claude Sonnet', 'the reviewer', 'review pair-design-1'))
  assert.match(r.story, /Spec review by Claude Sonnet \(standing in for Codex Astra\)/)
  assert.ok(reviewCalls(r.calls).every(c => c.model !== 'opus'), 'no stand-in is the author\'s model')
  assert.match(r.result.forTheOrchestrator, /a Claude stand-in reviewed/)
})

test('quota at the second design review: the stand-in resolves the open finding by its ID and the run reaches code review', async () => {
  const r = await run({ native: true, quota: label => /^review pair-design-2 \(relay/.test(label),
    review: (v, n, call) => {
      if (n === 1) v.findings = [major('Boundary case missing.')]
      else if (n === 2) v.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Checked the revised design.' }]
      return v
    } })
  assert.deepEqual(r.result.findings.map(f => [f.id, f.status]), [['P1', 'fixed']])
  assert.equal(r.result.findings[0].history.at(-1).review, 2)
  const standIn = reviewCalls(r.calls).find(c => c.label === 'review pair-design-2')
  assert.equal(standIn.model, 'sonnet')
  assert.match(standIn.prompt, /"id":"P1"/, 'the stand-in reads the ledger with P1')
  assert.deepEqual(r.result.reviews.map(x => x.label), ['pair-design-1', 'pair-design-2', 'pair-code-3'])
  assert.deepEqual(r.result.reviews.map(x => x.standIn), [undefined, 'Claude Sonnet', 'Claude Sonnet'])
  assert.deepEqual([r.result.status, r.result.stage], ['done', 'code'])
  assert.doesNotMatch(r.result.stopReason, /did not complete a review/)
  assert.match(r.story, /Design review 2\/8 by Claude Sonnet \(standing in for Codex Astra\)/)
  marked(r, line('Claude Sonnet', 'the reviewer', 'review pair-design-2'))
  assert.deepEqual(relays(r.calls), ['spec (relay)', 'review pair-design-1 (relay)', 'review pair-design-2 (relay)'])
})

for (const native of [true, false]) {
  test(`quota at a code review (${native ? 'native' : 'hosted'}): the stand-in reviews the same snapshot, the ledger carries over, and Codex gets nothing more`, async () => {
    const r = await run({ native, args: native ? {} : { author: 'opus', reviewer: 'astra' },
      quota: (label, vendor) => vendor === 'codex' && /^review pair-code-2( \(relay|$)/.test(label),
      review: (v, n, call) => {
        if (call.label.startsWith('review pair-code-2')) v.findings = [major('Boundary case missing.')]
        else if (call.label.startsWith('review pair-code-3')) v.resolutions = [{ id: 'P1', status: 'fixed', evidence: 'Checked the fix.' }]
        return v
      } })
    assert.deepEqual(r.measured, ['pair-code-2', 'pair-code-3'], 'the quota caused no re-measure')
    const lost = r.calls.find(c => c.kind === 'quota'), version = lost.prompt.match(/^Version: (.+)$/m)[1]
    const standIn = reviewCalls(r.calls).find(c => c.label === 'review pair-code-2')
    assert.equal(standIn.prompt.match(/^Version: (.+)$/m)[1], version)
    for (const p of [lost.prompt, standIn.prompt]) assert.match(p, /refs\/council\/pair-test\/A-pair-code-2\b/)
    assert.equal(r.result.reviews[1].version, version)
    assert.deepEqual(r.result.findings.map(f => [f.id, f.status, f.history.at(-1).review]), [['P1', 'fixed', 3]])
    assert.deepEqual([r.result.status, r.result.final.snapshotRef], ['done', 'refs/council/pair-test/A-pair-code-3'])
    // Its own checkout of the same snapshot, on both hosts.
    assert.match(standIn.prompt, /Repository checkout to inspect: \/repo\/\.council\/pair-test\/snap\/pair-review-pair-code-2-sonnet\n/)
    assert.match(standIn.prompt, /--label 'pair-code-2' --name 'pair-review-pair-code-2-sonnet'/)
    if (native) {
      assert.deepEqual(relays(r.calls), ['spec (relay)', 'review pair-design-1 (relay)', 'review pair-code-2 (relay)'])
      assert.equal(standIn.model, 'sonnet')
    } else {
      // Turn requests (hostRuntime.turn): the process retro is a role agent, outside the review.
      const after = r.calls.slice(r.calls.indexOf(lost) + 1).filter(c => c.turn)
      assert.ok(after.length >= 2)
      assert.deepEqual(after.filter(c => c.vendor === 'codex').map(c => c.label), [], 'no turn on Codex after the quota')
      assert.deepEqual([standIn.vendor, standIn.model, standIn.key, standIn.checkout, standIn.cwd],
        ['claude', 'sonnet', 'review-pair-code-2-sonnet', 'A-pair-code-2', '/repo/.council/pair-test/snap/pair-review-pair-code-2-sonnet'])
    }
    marked(r, line('Claude Sonnet', 'the reviewer', 'review pair-code-2'))
  })
}

test('a lens on the exhausted vendor takes the same stand-in model as the reviewer', async () => {
  const r = await run({ native: true, args: { lenses: ['security'] }, quota: label => /^review pair-design-1 \(relay/.test(label) })
  const lens = r.calls.filter(c => c.kind === 'lens')
  assert.ok(lens.length >= 1 && lens.every(c => c.model === 'sonnet' && !c.relay))
  assert.deepEqual(r.result.lenses.map(x => [x.lens, x.model, x.standInFor]).slice(0, 1), [['security', 'Claude Sonnet', 'Codex Astra']])
  assert.ok(r.result.standIns.some(x => x.role === 'the security lens' && x.by === 'Claude Sonnet'))
  assert.deepEqual(relays(r.calls), ['spec (relay)', 'review pair-design-1 (relay)'])
  marked(r, line('Claude Sonnet', 'the security lens', 'review pair-design-1 security'))
  assert.match(r.story, /Security lens by Claude Sonnet \(standing in for Codex Astra\)/)
  assert.match(r.result.report.markdown, /Lenses: security \(Codex Astra\)\./)
  // A native Claude turn has no transport to create its checkout: it is told to create it first.
  // The relayed Codex review got its checkout from seat-run.
  const created = /Nothing has created that checkout yet: create it first, with dark-factory materialize .* --name 'pair-review-pair-design-1-security-sonnet', which prints its path\./
  assert.match(lens[0].prompt, created)
  const reviews = r.calls.filter(c => c.kind === 'review')
  assert.ok(reviews.length >= 1 && reviews.every(c => !c.relay && /Nothing has created that checkout yet: create it first/.test(c.prompt)))
  const relayed = r.calls.find(c => c.kind === 'quota' && /^review pair-design-1 \(relay/.test(c.label))
  assert.match(relayed.prompt, /The run created that checkout before your turn; if it is missing/)
})

test('the stand-in is never the author\'s model', async () => {
  for (const [author, expected] of [['opus', 'sonnet'], ['sonnet', 'opus']]) {
    const r = await run({ native: true, args: { author }, quota: label => /^review pair-design-1 \(relay/.test(label) })
    const reviews = reviewCalls(r.calls).filter(c => !c.relay && c.kind === 'review')
    assert.ok(reviews.length >= 2 && reviews.every(c => c.model === expected), `${author} author: the stand-in is ${expected}`)
    assert.equal(r.result.status, 'done')
  }
  const S = args => { const s = L.newState(L.parsePairConfig({ task: 'x', ...args })); s.exhausted.codex = LIMIT; return s }
  const pick = (args, seat = s => s.auditors[0]) => { const s = S(args); return L.pairStandIn(s, seat(s), false) }
  assert.equal(pick({}).seat.key, 'sonnet')
  assert.equal(pick({ lenses: [{ lens: 'security', model: 'sonnet' }] }).seat.key, 'fable', 'a configured Claude lens counts as taken')
  const fresh = L.newState(L.parsePairConfig({ task: 'x' }))
  assert.equal(L.pairStandIn(fresh, fresh.auditors[0], false), null, 'no stand-in while the vendor has quota')
  const claude = L.newState(L.parsePairConfig({ task: 'x', author: 'astra', reviewer: 'opus' }))
  claude.exhausted.claude = LIMIT
  assert.equal(L.pairStandIn(claude, claude.auditors[0], false), null, 'a Claude reviewer gets no stand-in')
})

test('with no Claude model left, the spec review is skipped and the reviewer stops the run, with the reason', async () => {
  const r = await run({ native: true, args: { lenses: [{ lens: 'security', model: 'sonnet' }, { lens: 'performance', model: 'fable' }] },
    quota: label => /^spec \(relay/.test(label) })
  const none = role => `No Claude model could stand in for Codex Astra as ${role} after Codex's quota ran out: the author and the run's other reviewers already use Opus, Sonnet and Fable.`
  assert.ok(r.result.notes.includes(none('the spec reviewer')))
  assert.ok(r.result.notes.includes('The spec review (spec, Codex Astra) returned nothing; the criteria stand as setup wrote them.'))
  assert.ok(r.result.notes.includes(none('the reviewer')))
  for (const role of ['the spec reviewer', 'the reviewer']) assert.equal(r.result.notes.filter(n => n === none(role)).length, 1, `${role}: noted once`)
  assert.deepEqual(relays(r.calls), ['spec (relay)'])
  assert.equal(r.result.status, 'failed')
  assert.match(r.result.stopReason, /^The reviewer did not complete a review of the current version\. Codex's quota ran out \(You've hit your usage limit\. Try again later\.\), and no Claude model could stand in for Codex Astra: /)
  assert.equal(r.result.standIns, undefined)
  assert.deepEqual(reviewCalls(r.calls), [])
})

test('on the standalone runtime a run with no Claude participant asks for no Claude turn', async () => {
  const r = await run({ args: { author: 'astra', reviewer: 'sol', spec: false }, quota: (label, vendor) => vendor === 'codex' && label === 'review pair-design-1' })
  assert.deepEqual(r.calls.filter(c => c.vendor === 'claude').map(c => c.label), [], 'no request on Claude')
  assert.ok(r.result.notes.includes('No Claude model could stand in for Codex Sol as the reviewer after Codex\'s quota ran out: the run has no Claude participant, and the standalone runtime admits only the vendors its configuration names.'))
  assert.equal(r.result.status, 'failed')
  assert.match(r.result.stopReason, /the run has no Claude participant/)
  assert.equal(r.result.standIns, undefined)
})

test('a Claude reviewer out of quota gets no stand-in', async () => {
  const r = await run({ quota: (label, vendor) => vendor === 'claude' && label === 'review pair-design-1' })
  assert.equal(r.result.reviewer, 'Claude Opus')
  assert.ok(!r.calls.some(c => ['sonnet', 'fable'].includes(c.model) && c.kind !== 'retro'))
  assert.ok(!r.result.notes.some(n => /stood in|could stand in/.test(n)))
  assert.equal(r.result.standIns, undefined)
  assert.deepEqual([r.result.status, r.result.stopReason], ['failed', 'The reviewer did not complete a review of the current version.'])
})

test('the selection is claudeStandIn with the author counted, and only a quota replaces a seat', async () => {
  const configs = [
    { author: 'astra', reviewer: 'gemini' }, { author: 'gemini', reviewer: 'astra' },
    { author: 'astra', reviewer: 'gemini', lenses: [{ lens: 'security', model: 'opus' }] },
    { author: 'gemini', reviewer: 'astra', spec: { model: 'sonnet' }, lenses: [{ lens: 'tests', model: 'opus' }, { lens: 'security', model: 'fable' }] },
  ]
  for (const args of configs) for (const vendor of ['codex', 'gemini']) {
    const S = L.newState(L.parsePairConfig({ task: 'x', ...args }))
    S.exhausted[vendor] = LIMIT
    for (const m of [...S.auditors, ...S.specReviewers].filter(x => x.vendor === vendor)) {
      const group = [...S.auditors, ...S.specReviewers].filter(x => x.vendor === 'claude')
      const want = L.claudeStandIn(S, [...group, m], m), got = L.pairStandIn(S, m, false)
      if (want) assert.deepEqual(got.seat, { ...want, standInFor: m.name }, JSON.stringify(args))
      else assert.ok(got.why && !got.seat, JSON.stringify(args))
    }
  }
  for (const author of ['opus', 'sonnet']) {
    const S = L.newState(L.parsePairConfig({ task: 'x', author, reviewer: 'astra', lenses: [{ lens: 'tests', model: 'fable' }] }))
    S.exhausted.codex = LIMIT
    const m = S.auditors[0], want = L.claudeStandIn(S, [S.lineup[0], S.auditors[1], m], m)
    assert.deepEqual(L.pairStandIn(S, m, false), want ? { seat: { ...want, standInFor: m.name } } : { why: 'the author and the run\'s other reviewers already use Opus, Sonnet and Fable' })
  }
  const r = await run({ native: true, fail: label => /^review pair-design-1 \(relay/.test(label) })
  assert.ok(!r.result.notes.some(n => /stood in|could stand in/.test(n)))
  assert.equal(r.result.standIns, undefined)
  assert.deepEqual([r.result.status, r.result.stopReason], ['failed', 'The reviewer did not complete a review of the current version.'])
  assert.ok(!reviewCalls(r.calls).some(c => c.label.startsWith('review pair-design-1') && !c.relay))
})

// The implementation retro's challenger is a reviewer-side turn: a lens that ran out of quota after
// the last main review leaves the reviewer's seat on Codex, and the challenge must still get a stand-in.
test('quota at a code-stage lens after the last review: the rethink challenger gets the stand-in, not a skipped turn', async () => {
  const r = await run({ native: true, args: { rethink: true, lenses: ['security'] }, quota: label => /^review pair-code-\d+ security \(relay/.test(label) })
  const check = r.calls.find(c => c.kind === 'rethink-check')
  assert.ok(check, 'the challenge ran')
  assert.deepEqual([check.model, check.relay], ['sonnet', false])
  assert.match(check.prompt, /snap\/pair-review-rethink-sonnet/)
  assert.ok(r.result.rethink.check, 'the retro is checked')
  assert.ok(!r.result.notes.some(n => /challenge of the implementation retro failed/.test(n)))
  // The report was written before the retro ran: the takeover is in the notes, and the retro's
  // section names the stand-in.
  assert.ok(r.result.notes.includes(line('Claude Sonnet', 'the reviewer', 'review rethink')))
  assert.match(r.result.report.markdown, /Claude Sonnet \(standing in for Codex Astra\) challenged it/)
  assert.ok(!relays(r.calls).includes('review rethink (relay)'), 'no relay to Codex after its quota ran out')
})

// A stand-in that takes over at a review's correction did not write the review being corrected:
// it reviews the version afresh, and the takeover names the review, not its correction.
test('quota at a review correction: the stand-in reviews afresh instead of repairing the replaced reviewer\'s review', async () => {
  const r = await run({ native: true, quota: label => /^review pair-design-1-corrected \(relay/.test(label),
    review: (v, n) => { if (n === 1) { v.challenges = []; v.findings = [major('Codex-only finding.')] } return v } })
  const standIn = r.calls.find(c => c.kind === 'review' && c.label === 'review pair-design-1-corrected' && !c.relay)
  assert.equal(standIn.model, 'sonnet')
  assert.doesNotMatch(standIn.prompt, /# Correct the previous structured review/)
  const relayed = r.calls.find(c => c.kind === 'quota' && c.label === 'review pair-design-1-corrected (relay)')
  assert.match(relayed.prompt, /# Correct the previous structured review/, 'Codex itself was asked to correct its own review')
  marked(r, line('Claude Sonnet', 'the reviewer', 'review pair-design-1'))
  assert.deepEqual([r.result.status, r.result.stage], ['done', 'code'])
})
