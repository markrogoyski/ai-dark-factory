// The shared quota stand-in mechanism (standInTurn) that the audit, the panel, the spec reviewers,
// the fix passes and Pair's reviewer-side roles run their turns through: when a member's vendor is
// out of quota, before its turn or because of it, the stand-in its caller picks takes the turn, and
// the turn runs again at most once; then what each caller in src/turns.js keeps and records around
// it. No models.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLib } from './lib.mjs'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LIB, HANDOFF_LIB } from '../tools/sources.mjs'

const { standInTurn } = loadLib()
const LIMIT = "You've hit your usage limit."
const astra = () => ({ key: 'astra', vendor: 'codex', name: 'Codex Astra' })
const sonnet = () => ({ key: 'sonnet', vendor: 'claude', name: 'Claude Sonnet', standIn: true, threadless: true })

// A run: S.exhausted as given; outcome(seat, n) gives the n-th turn's outcome: 'ok', 'fail', or
// 'exhaust' (fails and uses up the seat's vendor's quota, as the turn helpers' exhaust() does).
// pick puts its stand-in in the group's slot ('slot'), returns one kept elsewhere ('kept', as the
// fix passes do), or has none to give ('none'). Records the turns and the members pick was asked for.
function run({ exhausted = {}, outcome = () => 'ok', keep = 'slot', member = astra() } = {}) {
  const S = { exhausted: { ...exhausted } }, group = [member], turns = [], picked = [], sub = sonnet()
  const pick = m => {
    picked.push(m.key)
    if (keep === 'none') return null
    if (keep === 'slot') group[0] = sub
    return sub
  }
  const turn = async s => {
    const o = outcome(s, turns.length)
    turns.push(s.key)
    await Promise.resolve()
    if (o === 'exhaust') { S.exhausted[s.vendor] = LIMIT; return null }
    return o === 'ok' ? { by: s.key } : null
  }
  return { S, group, turns, picked, sub, go: () => standInTurn(S, group, 0, pick, turn) }
}

test('vendor out before the turn: the stand-in takes it and the member never runs', async () => {
  for (const keep of ['slot', 'kept']) {
    const r = run({ exhausted: { codex: LIMIT }, keep })
    const out = await r.go()
    assert.deepEqual(r.turns, ['sonnet'], keep)
    assert.deepEqual(r.picked, ['astra'], keep)
    assert.deepEqual(out.res, { by: 'sonnet' }, keep)
    assert.equal(out.seat, r.sub, keep)
    assert.equal(r.group[0].key, keep === 'slot' ? 'sonnet' : 'astra', keep === 'slot' ? 'the stand-in takes the slot' : 'a stand-in kept elsewhere leaves the group as it was')
  }
})

test('vendor out before the turn and the stand-in fails: no second turn', async () => {
  for (const keep of ['slot', 'kept']) {
    const r = run({ exhausted: { codex: LIMIT }, keep, outcome: () => 'fail' })
    const out = await r.go()
    assert.deepEqual(r.turns, ['sonnet'], keep)
    assert.deepEqual(r.picked, ['astra'], keep)
    assert.equal(out.res, null, keep)
    assert.equal(out.seat, r.sub, keep)
  }
})

test('vendor out because of the turn: exactly one retry, on the stand-in', async () => {
  for (const keep of ['slot', 'kept']) for (const second of ['ok', 'fail', 'exhaust']) {
    const r = run({ keep, outcome: (s, n) => n === 0 ? 'exhaust' : second })
    const out = await r.go()
    assert.deepEqual(r.turns, ['astra', 'sonnet'], `${keep} ${second}`)
    assert.deepEqual(r.picked, ['astra'], `${keep} ${second}`)
    assert.deepEqual(out.res, second === 'ok' ? { by: 'sonnet' } : null, `${keep} ${second}`)
    assert.equal(out.seat, r.sub, `${keep} ${second}`)
  }
})

test('no stand-in admissible: no retry, and the failed result is returned', async () => {
  // Out before the turn: the member takes it, and pick is asked again after it fails.
  let r = run({ exhausted: { codex: LIMIT }, keep: 'none', outcome: () => 'fail' })
  let out = await r.go()
  assert.deepEqual(r.turns, ['astra'])
  assert.deepEqual(r.picked, ['astra', 'astra'])
  assert.deepEqual(out, { res: null, seat: null })
  assert.equal(r.group[0].key, 'astra')
  // Out because of the turn: pick is asked once, after it.
  r = run({ keep: 'none', outcome: () => 'exhaust' })
  out = await r.go()
  assert.deepEqual(r.turns, ['astra'])
  assert.deepEqual(r.picked, ['astra'])
  assert.deepEqual(out, { res: null, seat: null })
})

test('vendor not out of quota: no stand-in, and the turn runs once', async () => {
  for (const result of ['ok', 'fail']) {
    const r = run({ exhausted: { gemini: LIMIT }, outcome: () => result })
    const out = await r.go()
    assert.deepEqual(r.turns, ['astra'], result)
    assert.deepEqual(r.picked, [], result)
    assert.deepEqual(out, { res: result === 'ok' ? { by: 'astra' } : null, seat: null }, result)
    assert.equal(r.group[0].key, 'astra', result)
  }
})

test('a Claude member is never replaced, even when Claude is out of quota', async () => {
  for (const outcome of [() => 'fail', () => 'exhaust']) {
    const r = run({ member: { key: 'opus', vendor: 'claude', name: 'Claude Opus' }, exhausted: { claude: LIMIT }, outcome })
    const out = await r.go()
    assert.deepEqual(r.turns, ['opus'])
    assert.deepEqual(r.picked, [])
    assert.deepEqual(out, { res: null, seat: null })
  }
})

test('pick is given the member in the slot when it is asked', async () => {
  const S = { exhausted: {} }, group = [astra()], seen = []
  const other = { key: 'hydrogen', vendor: 'gemini', name: 'Gemini Hydrogen' }
  await standInTurn(S, group, 0, m => { seen.push(m.key); return null }, async s => { group[0] = other; S.exhausted.gemini = LIMIT; return null })
  assert.deepEqual(seen, ['hydrogen'])
})

// The callers: what each keeps and records around the shared mechanism. withStandIn and fixTurn
// from src/turns.js, loaded as the council bundles them, with seatTurn replaced by a fake.
function turns() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const source = [...LIB, ...HANDOFF_LIB, 'src/boot.js', 'src/schemas.js', 'src/turns-core.js', 'src/turns.js'].map(f => readFileSync(join(root, f), 'utf8')).join('\n')
  const logs = []
  const load = new Function('factoryRuntime', 'agent', 'parallel', 'log', 'phase', 'args', source +
    '\nreturn { S, withStandIn, fixTurn, fake: f => { seatTurn = f } };')
  const h = load(undefined, () => { throw new Error('unexpected Claude runtime call') }, jobs => Promise.all(jobs.map(f => f())), l => logs.push(l), () => {}, { task: 'Fix the parser' })
  return { ...h, logs }
}

test('withStandIn: the stand-in takes the slot, is noted and logged once, and loses threadless after a turn that succeeds', async () => {
  const h = turns()
  h.S.exhausted.codex = LIMIT
  const members = [astra()]
  const seen = []
  const r = await h.withStandIn(members, 0, 'the correctness auditor', async m => { seen.push({ ...m }); return { ok: true } })
  assert.deepEqual(r, { ok: true })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].threadless, true, 'the first turn is told it has no thread')
  assert.equal(members[0].vendor, 'claude')
  assert.equal(members[0].threadless, false, 'a later turn may continue its thread')
  assert.deepEqual(h.S.notes.filter(n => /stood in for Codex Astra/.test(n)), [`${members[0].name} stood in for Codex Astra as the correctness auditor for the rest of the run: Codex's quota ran out (${LIMIT}).`])
  assert.deepEqual(h.logs.filter(l => /stands in/.test(l)), [`the correctness auditor: ${members[0].name} stands in for Codex Astra`])
  // A failed turn leaves threadless set.
  const g = turns()
  g.S.exhausted.codex = LIMIT
  const failed = [astra()]
  assert.equal(await g.withStandIn(failed, 0, 'a panel member', async () => null), null)
  assert.equal(failed[0].threadless, true)
})

test('fixTurn: one stand-in per seat, kept in S.fixStandIns and reused, with threadless cleared after a turn that succeeds', async () => {
  const h = turns()
  const W = { ...astra(), L: 'C' }
  const runs = []
  h.fake(async (X, round, prompt) => {
    runs.push({ key: X.key, threadless: !!X.threadless, prompt })
    if (X.vendor === 'codex') { h.S.exhausted.codex = LIMIT; return null }
    return { fixed: round }
  })
  const prompt = X => `fix for ${X.key}`
  assert.deepEqual(await h.fixTurn(W, 'final3', prompt, {}), { fixed: 'final3' })
  const sub = h.S.fixStandIns.C
  assert.equal(sub.vendor, 'claude')
  assert.equal(sub.threadless, false, 'the kept stand-in continues its thread next time')
  assert.deepEqual(await h.fixTurn(W, 'final4', prompt, {}), { fixed: 'final4' })
  assert.deepEqual(runs.map(r => [r.key, r.threadless, r.prompt]), [['astra', false, 'fix for astra'], [sub.key, true, `fix for ${sub.key}`], [sub.key, false, `fix for ${sub.key}`]])
  assert.equal(h.S.fixStandIns.C.key, sub.key, 'the second pass reused the kept stand-in')
  assert.equal(h.S.notes.filter(n => n.includes("as the author of C's fix passes")).length, 1, 'noted once')
  assert.deepEqual(h.logs.filter(l => /stands in/.test(l)), [`fix pass: ${sub.name} stands in for Codex Astra`])
})

test('fixTurn: a stand-in whose first pass fails is still kept, and takes the next pass without a second note', async () => {
  const h = turns()
  h.S.exhausted.codex = LIMIT
  const W = { ...astra(), L: 'C' }
  const runs = []
  let n = 0
  h.fake(async X => { runs.push([X.key, !!X.threadless]); return n++ === 0 ? null : { fixed: true } })
  assert.equal(await h.fixTurn(W, 'final3', X => X.key, {}), null)
  const sub = h.S.fixStandIns.C
  assert.equal(sub?.vendor, 'claude', 'kept although its pass failed')
  assert.deepEqual(await h.fixTurn(W, 'final4', X => X.key, {}), { fixed: true })
  assert.deepEqual(runs, [[sub.key, true], [sub.key, true]], 'the same stand-in, still without a thread')
  assert.equal(h.S.notes.filter(n => n.includes("as the author of C's fix passes")).length, 1)
})
