// Run configuration: what the caller's args say, and the seat catalog. Pure: no runtime globals.

// A string task may start with `--seats a,b,c,d` (as /council passes its text through as a string),
// and for the factory with `--tier simple`, in either order. `switches` names a workflow's
// valueless flags, each as [key, value]: Pair's `--no-design` is { 'no-design': ['design', false] }.
// `values` adds a workflow's own value flags, {flag: key}, to the shared ones.
function parseArgs(a, switches = {}, values = {}) {
  if (typeof a !== 'string') return a || {}
  const out = {}, names = { seats: 'seats', tier: 'tier', strategy: 'strategy', author: 'author', reviewer: 'reviewer',
    'max-reviews': 'maxReviews', 'max-design-reviews': 'maxDesignReviews', 'max-turns': 'maxTurns', 'max-run-min': 'maxRunMin', candidates: 'candidates', reviewers: 'reviewers', mode: 'mode', runtime: 'runtime', ...values }
  let rest = a, match
  while (true) {
    if (/^\s*--explain(?:\s|$)/.test(rest)) { out.explain = true; rest = rest.replace(/^\s*--explain(?:\s+|$)/, ''); continue }
    const flag = rest.match(/^\s*--([\w-]+)(?:\s+([\s\S]*))?$/)
    if (flag && Object.hasOwn(switches, flag[1])) { out[switches[flag[1]][0]] = switches[flag[1]][1]; rest = flag[2] || ''; continue }
    match = rest.match(/^\s*--([\w-]+)[= ]\s*([^\s]+)(?:\s+([\s\S]*))?$/)
    if (!match || (!names[match[1]] && match[1] !== 'repair-passes')) break
    if (match[1] === 'repair-passes') out.repair = { maxPasses: match[2] }
    else out[names[match[1]]] = match[2]
    rest = match[3] || ''
  }
  return { task: rest, ...out }
}

// The args a resumed run passes for a run launched with a string whose leading flags parseArgs
// read: the flags as keys and the task without them, because a resume takes object args and an
// object's task is taken literally. Null for object args and for a string without flags, where
// "the same args as an object" ({task: <that string>}) is already exact. Kept on S as launchArgs.
function launchArgs(input, parsed) {
  if (typeof input !== 'string' || !parsed || parsed.task === input) return null
  const { explain, ...rest } = parsed
  return rest
}

// How a resume instruction names the args to pass: `asLaunched` (its wording for the args as the
// user gave them) unless the run was launched with a flagged string; then the object itself.
// A Factory tier child finds it in S.factory, which carries it from the factory's run.
function resumeArgs(S, asLaunched) {
  const given = S.launchArgs || S.factory?.launchArgs
  return given ? `exactly this object: ${JSON.stringify(given)}` : asLaunched
}

const IMPLEMENT_RE =
  /\b(implement|fix|add|writ(e|ing)|build|refactor|migrat\w*|port|rename|remove|delete|optimi[sz]\w*|patch|introduce|support)\b/i

const DESIGN_RE = /\b(design|architect\w*|propos(e|al)|approach(es)?|trade-?offs?|strategy|plan)\b/i
const MODES = ['implement', 'investigate', 'design']
const WORDS_BY_MODE = { implement: 800, investigate: 1500, design: 4000, plan: 1500 }   // soft limit, flagged when exceeded; a design post is the design itself
// 'plan' is no mode a user picks: the factory's Feature tier debates plans in it before it builds.
const LARGE_DIFF = 400                                                          // changed lines; readers start from the per-file summary
const NOTES_CHARS = 4000                                                         // cap on private notes carried to the next turn

const CATALOG = {
  opus:   { vendor: 'claude', model: 'opus',          name: 'Claude Opus' },
  sonnet: { vendor: 'claude', model: 'sonnet',        name: 'Claude Sonnet' },
  fable:  { vendor: 'claude', model: 'fable',         name: 'Claude Fable' },
  haiku:  { vendor: 'claude', model: 'haiku',         name: 'Claude Haiku' },
  astra:  { vendor: 'codex',  model: 'gpt-6.2-astra', name: 'Codex Astra' },
  sol:    { vendor: 'codex',  model: 'gpt-6.2-sol',   name: 'Codex Sol' },
  luna:   { vendor: 'codex',  model: 'gpt-6-luna',    name: 'Codex Luna' },
  terra:  { vendor: 'codex',  model: 'gpt-6.1-terra', name: 'Codex Terra' },
  gemini: { vendor: 'gemini', model: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] },
  argon:  { vendor: 'gemini', model: 'gemini-4-argon',    name: 'Gemini Argon',    efforts: ['low', 'medium', 'high'] },
  neon:   { vendor: 'gemini', model: 'gemini-4-neon',     name: 'Gemini Neon',     efforts: ['low', 'medium', 'high', 'xhigh'] },
}

const DEFAULT_SEATS = ['opus', 'sonnet', 'astra', 'gemini']
const CODEX_SEATS = ['opus', 'astra', 'sol']
const VENDOR_NAME = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', openrouter: 'OpenRouter' }
const VENDOR_CLI = { claude: 'Claude CLI', codex: 'Codex CLI', gemini: 'Antigravity CLI (agy)', openrouter: 'Claude CLI on OpenRouter' }
// An OpenRouter model ID as OpenRouter writes it (deepseek/deepseek-v4-pro, x-ai/grok:free, ~a/b), case kept.
const OPENROUTER_ID = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._~:@+\/-]{1,128}$/

// Codex and Gemini seats run outside Claude Code, through a relay, and keep their own thread.
const external = s => s.external === true || s.vendor !== 'claude'

// In the Codex host every model runs through a CLI adapter, including Claude. The marker also
// selects the shorter continuation prompts for seats whose CLI session survives between turns.
const hostSeat = (host, s) => host === 'codex' ? { ...s, external: true } : s
const CODEX_ROLES = {
  intake: 'astra', setup: 'astra', checker: 'astra', questions: 'luna',
  spec: 'astra', retro: 'astra', record: 'luna',
}
const ROLE_EFFORT = { intake: 'medium', setup: 'medium', checker: 'medium', questions: 'low', spec: 'medium', retro: 'medium', record: 'low' }

function parseRoles(raw) {
  if (raw.host !== 'codex') return {}
  const overrides = raw.roles && typeof raw.roles === 'object' ? raw.roles : {}
  for (const role of Object.keys(overrides)) if (!(role in CODEX_ROLES)) throw new Error(`factory: unknown role '${role}'. Known: ${Object.keys(CODEX_ROLES).join(', ')}.`)
  return Object.fromEntries(Object.entries(CODEX_ROLES).map(([role, fallback]) => {
    const value = overrides[role]
    const option = value && typeof value === 'object' ? value : { model: value }
    const model = option.model || (role === 'checker' && raw.checkModel) || fallback
    return [role, parseSeat(model, option.effort || ROLE_EFFORT[role])]
  }))
}

function roleAgent(S, role, opts) {
  return S.roles && S.roles[role] ? S.roles[role] : { vendor: 'claude', model: opts.model, name: opts.model, effort: opts.effort }
}

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const CODEX_EFFORTS = [...CLAUDE_EFFORTS, 'ultra']

// The Claude model that takes over a fresh-context role (an auditor, a panel member, a spec
// reviewer) once its vendor's quota is used up: the first of Opus, Sonnet and Fable that no other
// member of the same group already is, or null when all three are, since a duplicate would share
// a job key and count one model twice. The role's own fields (lens, id) stay, so its findings and
// rulings are filed as before. `standIn` gives it checkouts, jobs and threads of its own;
// `threadless` holds until its first turn succeeds, so it is never sent a continuation prompt.
function claudeStandIn(S, group, m) {
  const taken = new Set(group.filter(x => x !== m && x.vendor === 'claude').map(x => x.key))
  const pick = ['opus', 'sonnet', 'fable'].find(k => !taken.has(k))
  if (!pick) return null
  const { key, vendor, model, name, effort, external, ...role } = m
  return hostSeat(S.host, { ...role, ...parseSeat(pick, CLAUDE_EFFORTS.includes(effort) ? effort : 'max'), standIn: true, threadless: true })
}

// Runs turn(seat) for group[i] when its vendor may be out of quota (S.exhausted), before the turn or
// because of it. While it is, pick(m) is asked for the Claude stand-in that takes the turn instead of
// m: the caller keeps and records it and returns it, or returns null when none is admissible. A
// Claude member is never replaced. The turn runs on the stand-in, else on group[i]; when it fails
// there and the vendor is out now, pick is asked once more and the turn runs again on its stand-in.
// Returns the turn's result and the stand-in that took it (null when group[i] did).
async function standInTurn(S, group, i, pick, turn) {
  const out = m => !!m && m.vendor !== 'claude' && !!S.exhausted?.[m.vendor]
  let seat = out(group[i]) ? pick(group[i]) : null
  let res = await turn(seat || group[i])
  if (!res && !seat && out(group[i]) && (seat = pick(group[i]))) res = await turn(seat)
  return { res, seat }
}

// errorClass 'quota' from the helper; failing that (a relay that left the field empty), the same
// reading of the error text as jobs.py's error_class.
function quotaError(r) {
  if (!r) return false
  if (r.errorClass) return r.errorClass === 'quota'
  const err = String(r.error || '')
  return /quota|usage.?limit|hit your limit|insufficient credits|out of credits/i.test(err) && !/per.?minute|timed out/i.test(err)
}

function parseSeat(spec, effortSpec) {
  const text = String(spec).trim(), key = text.toLowerCase()
  let s
  if (CATALOG[key]) s = { key, ...CATALOG[key] }
  else if (key.startsWith('codex:') && key.length > 6) s = { key, vendor: 'codex', model: key.slice(6), name: `Codex ${key.slice(6)}` }
  else if (key.startsWith('gemini:') && key.length > 7) s = { key, vendor: 'gemini', model: key.slice(7), name: `Gemini ${key.slice(7)}`, slug: true }
  // The Claude CLI against OpenRouter's Anthropic-compatible endpoint. The ID keeps its case, and the
  // key re-parses to the same seat; it never names a path (see orSlug).
  else if (key.startsWith('openrouter:') && OPENROUTER_ID.test(text.slice(11))) {
    const id = text.slice(11)
    s = { key: `openrouter:${id}`, vendor: 'openrouter', model: id, name: `OpenRouter ${id}` }
  }
  else throw new Error(`council: unknown seat '${spec}'. Known: ${Object.keys(CATALOG).join(', ')}, codex:<model-id>, gemini:<model-id> or openrouter:<model-id>.`)
  const e = effortSpec && typeof effortSpec === 'object' ? effortSpec[s.key] : effortSpec
  s.effort = e ? String(e).toLowerCase() : 'high'
  const valid = s.vendor === 'codex' ? CODEX_EFFORTS : CLAUDE_EFFORTS
  if (!valid.includes(s.effort)) throw new Error(`council: effort '${s.effort}' is not valid for ${s.name}. Valid: ${valid.join(', ')}.`)
  // agy names the effort in the model slug (gemini-4-hydrogen-high). A level the model lacks maps to
  // the nearest one it has, so one effort can be given for every seat.
  if (s.vendor === 'gemini' && !s.slug) {
    const rank = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
    const want = rank.indexOf(s.effort)
    s.effort = s.efforts.reduce((best, x) => Math.abs(rank.indexOf(x) - want) <= Math.abs(rank.indexOf(best) - want) ? x : best)   // ties go up
    s.model = `${s.model}-${s.effort}`
  }
  delete s.efforts; delete s.slug
  return s
}

// The focused reviews a run may add (lenses: ["performance", "security"], or --lenses
// performance,security). Each lens reviews the work once per stage, after the main reviewer
// approves it, through that lens only; what it finds joins the run's findings ledger, and the main
// reviewer resolves it like any other finding. A lens runs on the reviewer's model (another vendor
// than the author) at high effort unless {lens, model, effort} says otherwise.
const PAIR_LENSES = ['performance', 'security', 'maintainability', 'tests', 'numerical', 'general']
function parsePairLenses(v, reviewer) {
  if (v === undefined || v === false) return []
  const list = typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : v
  const shape = `pair: lenses lists lens names (${PAIR_LENSES.join(', ')}), or {lens, model, effort} objects.`
  if (!Array.isArray(list)) throw new Error(shape)
  const seen = new Set()
  return list.map(x => {
    const o = typeof x === 'string' ? { lens: x.trim() } : x
    if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some(k => !['lens', 'model', 'effort'].includes(k)) || !PAIR_LENSES.includes(o.lens))
      throw new Error(`${shape}${o && typeof o === 'object' && typeof o.lens === 'string' && !PAIR_LENSES.includes(o.lens) ? ` "${oneLine(o.lens, 40)}" is not one.` : ''}`)
    if (seen.has(o.lens)) throw new Error(`pair: lenses lists ${o.lens} twice.`)
    seen.add(o.lens)
    return { lens: o.lens, ...parseSeat(o.model || reviewer.key, o.effort || 'high') }
  })
}

// A path- and ref-safe stand-in for an OpenRouter model ID: lowercase letters, digits and single
// hyphens, at most 32 characters, so a panel member's job key with every runtime suffix (-recover,
// -resumeN) stays within 63. Two IDs may slug alike, so callers add an index of their own.
function orSlug(model) {
  const slug = String(model).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '')
  return slug || 'model'
}

// What a preflight checks for a seat: its vendor's CLI, and for OpenRouter also that model's ID.
const preflightEntry = s => s.vendor === 'openrouter' ? `openrouter:${s.model}` : s.vendor

const seatList = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map(x => String(x).trim()).filter(Boolean)

// The independent audit of the final version (implement mode): one fresh model per lens, none of
// which saw the debate. `audit: false` turns it off; an object swaps a lens's model, e.g.
// {correctness: 'sol', design: 'sonnet'}. Each auditor files under an ID prefix of its own.
const AUDIT_LENSES = { correctness: { model: 'astra', id: 'XC' }, design: { model: 'opus', id: 'XD' } }
// The factory's Feature tier adds a third lens, on the tests; its Simple tier has one reviewer
// instead. Each under a prefix of its own.
const FEATURE_LENS = { tests: { model: 'sonnet', id: 'XT' } }
const FEATURE_INCREMENTS = 4      // the Feature tier's build turns at most; a plan that lists more hands the work to Architecture
const SIMPLE_LENS = { review: { model: 'astra', id: 'XR' } }
// The factory's Architecture tier reviews a milestone plan, not a change: whether it matches the
// code (grounding), whether its order works (sequencing), and what could sink it (risk, with the
// designs the council didn't choose). The risk lens is the run's only model that wrote no design.
const ARCH_LENSES = { grounding: { model: 'astra', id: 'XG' }, sequencing: { model: 'opus', id: 'XS' }, risk: { model: 'gemini', id: 'XK' } }
const CODEX_AUDIT_LENSES = { correctness: { model: 'astra', id: 'XC' }, design: { model: 'astra', id: 'XD' } }
const CODEX_FEATURE_LENS = { tests: { model: 'luna', id: 'XT' } }
const CODEX_ARCH_LENSES = { grounding: { model: 'astra', id: 'XG' }, sequencing: { model: 'astra', id: 'XS' }, risk: { model: 'luna', id: 'XK' } }
const MAX_MILESTONES = 8          // the Architecture tier's milestone plan lists at most this many

function parseAudit(v, lenses = AUDIT_LENSES) {
  if (v === false) return []
  const pick = v && typeof v === 'object' ? v : {}
  return Object.entries(lenses).map(([lens, d]) => ({ lens, id: d.id, ...parseSeat(pick[lens] || d.model, pick.effort || 'high') }))
}

// The review of the specification before any work begins (every mode): two models who see only the
// task, the code and the setup's criteria look for what the criteria miss or leave open. `spec: false`
// turns it off; 'ask' stops for the user on questions the code can't settle instead of assuming;
// an object swaps a lens's model, e.g. {coverage: 'sol', intent: 'sonnet', ask: true}.
const SPEC_LENSES = { coverage: 'astra', intent: 'opus' }

function parseSpec(v, lenses = SPEC_LENSES) {
  if (v === false) return { reviewers: [], ask: false }
  const pick = v && typeof v === 'object' ? v : {}
  return {
    reviewers: Object.entries(lenses).map(([lens, model]) => ({ lens, ...parseSeat(pick[lens] || model, pick.effort || 'high') })),
    ask: v === 'ask' || pick.ask === true,
  }
}

// Everything a run is told, read once from the workflow's args. Throws when there is no task or
// the lineup is unusable. The result is the config half of the state object (see newState).
// `opts` comes from the factory, never from the user: {workflow, tier, escalation}. With tier
// 'simple' the run has one seat, one reviewer and no spec review; with 'feature', a third auditor;
// with 'architecture', the plan's three reviewers instead of the auditors.
function parseConfig(args, opts = {}) {
  const raw = parseArgs(args)
  const host = raw.host === 'codex' ? 'codex' : 'claude'
  const roles = parseRoles(raw)
  const task = String(raw.task || raw.prompt || raw.question || '').trim()
  if (!task) {
    throw new Error('council: no task given. Pass args as a string, or {task, mode?, seats?, rounds?, ...}.')
  }
  const simple = opts.tier === 'simple' ? parseFactory(raw).simple : null
  const modeGiven = !!simple || MODES.includes(raw.mode)
  // A guess from the task's wording, until setup has read the task and its documents and picks the
  // mode itself ("Do the next item in BUG_CHECK_LIST.md" names no verb, but it's an implement task).
  const mode = simple ? 'implement' : modeGiven
    ? raw.mode
    : (IMPLEMENT_RE.test(task) ? 'implement' : DESIGN_RE.test(task) ? 'design' : 'investigate')
  const lineup = (simple ? [parseSeat(simple.implementer, raw.effort)]
    : (seatList(raw.seats).length ? seatList(raw.seats) : host === 'codex' ? CODEX_SEATS : DEFAULT_SEATS).map(s => parseSeat(s, raw.effort))).map(s => hostSeat(host, s))
  if (!simple && (lineup.length < 2 || lineup.length > 6)) throw new Error('council: use between 2 and 6 seats.')
  const auditLenses = host === 'codex' ? CODEX_AUDIT_LENSES : AUDIT_LENSES
  const featureLens = host === 'codex' ? CODEX_FEATURE_LENS : FEATURE_LENS
  const archLenses = host === 'codex' ? CODEX_ARCH_LENSES : ARCH_LENSES
  const spec = simple ? { reviewers: [], ask: false } : parseSpec(raw.spec, host === 'codex' ? { coverage: 'astra', intent: 'astra' } : SPEC_LENSES)
  return {
    raw, host, roles, task, modeGiven, mode, controls: parseControls(raw),
    rounds: Math.max(1, Math.min(3, Number(raw.rounds) || 2)),
    context: String(raw.context || '').trim(),
    plan: (Array.isArray(raw.plan) ? raw.plan : raw.plan ? [raw.plan] : []).map(p => String(p).trim()).filter(Boolean),
    cli: String(raw.cli || 'dark-factory'),
    allowDirty: raw.allowDirty === true,
    // The factory's historical-evidence check (seats keep raw evidence, an auditor confirms it,
    // readiness requires it). Off unless asked for per run; see historyCheck().
    evidence: raw.evidence === true,
    narrow: raw.narrow !== false,
    retro: raw.retro !== false,
    // Vote-timing experiments, off unless asked for per run: they change when or how the council
    // counts agreement, which is the owner's call. See consensus() and runBallot().
    approval: raw.approval === true,
    ballot: raw.ballot === true,
    clarifications: (Array.isArray(raw.clarifications) ? raw.clarifications : [])
      .filter(c => c && c.id && c.answer)
      .map(c => ({ id: String(c.id), answer: String(c.answer), afterRound: Number.isInteger(c.afterRound) ? c.afterRound : -1 })),
    lineup,
    panel: (seatList(raw.panel).length ? seatList(raw.panel) : host === 'codex' ? ['astra', 'sol'] : ['opus', 'astra']).map(s => hostSeat(host, parseSeat(s, 'high'))),
    auditors: simple ? [{ lens: 'review', id: SIMPLE_LENS.review.id, ...parseSeat(simple.reviewer, 'high') }]
      .map(s => hostSeat(host, s)) : parseAudit(raw.audit, opts.tier === 'feature' ? { ...auditLenses, ...featureLens } : opts.tier === 'architecture' ? archLenses : auditLenses).map(s => hostSeat(host, s)),
    specReviewers: simple ? [] : spec.reviewers.map(s => hostSeat(host, s)),
    specAsk: simple ? false : spec.ask,
    workflowName: opts.workflow || 'council',
    tier: opts.tier || null,
    simple,
    escalation: opts.escalation || null,
    checkModel: host === 'codex' ? roles.checker.key : ['sonnet', 'opus', 'haiku', 'fable'].includes(raw.checkModel) ? raw.checkModel : 'sonnet',
    letters: 'ABCDEF'.slice(0, lineup.length).split(''),
  }
}
