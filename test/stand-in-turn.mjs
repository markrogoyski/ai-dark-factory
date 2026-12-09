// The shared quota stand-in mechanism (standInTurn) that the audit, the panel, the spec reviewers,
// the fix passes and Pair's reviewer-side roles run their turns through: when a member's vendor is
// out of quota, before its turn or because of it, the stand-in its caller picks takes the turn, and
// the turn runs again at most once. No models; src/lib alone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLib } from './lib.mjs'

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
    assert.equal(r.group[0], keep === 'slot' ? r.sub : r.group[0], keep)
    if (keep === 'kept') assert.equal(r.group[0].key, 'astra', 'a stand-in kept elsewhere leaves the group as it was')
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
