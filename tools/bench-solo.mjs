// The solo control arm: the task's text to one model session in the task's clone, with no process
// around it, graded like any workflow's result. It measures what the workflows add over just asking
// the model. Development only; nothing here ships. docs/evaluation.md#solo describes it.
//
// The session is one helper seat-run turn with the flags a Pair author's turn gets (vendor CLI,
// model, effort, workspace-write sandbox), so the comparison with Pair varies the process and
// nothing else, and the session's IDs reach the contamination scan and its tokens the accountant.
// The prompt is the task alone. The only addition is a two-field final answer, passed to the CLI as
// its output schema rather than written into the prompt: whether the session finished, and what it
// did. Its claim stands in for readiness, so the hidden-test 2x2 shows how often "done" was wrong.
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GIT_REPO_ENV } from '../plugins/dark-factory/lib/engine.mjs'
import { taskTextDigest } from '../plugins/dark-factory/lib/evaluate.mjs'
import { parseSeat, promptHash } from '../plugins/dark-factory/lib/policy.mjs'
import { defaultHomes } from '../plugins/dark-factory/lib/sessions.mjs'
import { accountRun } from '../plugins/dark-factory/lib/usage.mjs'

const checkout = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const HELPER = join(checkout, 'plugins/dark-factory/bin/dark-factory')
const JOB = 'solo'
// The arguments solo reads. author is Pair's: a task that pins its Pair author gets that model solo.
const USED = ['model', 'author', 'effort', 'timeoutMin']
const DEFAULT_TIMEOUT_MIN = 90   // the standalone runner's turn limit

export const SOLO_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['outcome', 'summary'],
  properties: {
    outcome: { type: 'string', enum: ['done', 'incomplete', 'question'],
      description: 'done: you finished the task. incomplete: you stopped before finishing it. question: you need an answer from the user before you can finish it.' },
    summary: { type: 'string', description: 'What you did, or what is left and why.' },
  },
}

// The session's seat, resolved as Pair resolves its author (parseSeat), so `default` and `solo` run
// the same model: model, else the task's Pair author, else Astra, the author on the standalone
// runner. The other workflow arguments describe a process and are listed, not used.
export function soloSettings(args) {
  const seat = parseSeat(args.model || args.author || 'astra', args.effort)
  if (!['codex', 'claude'].includes(seat.vendor)) throw new Error(`solo runs a Codex or Claude model, not ${seat.name}`)
  const timeoutMin = args.timeoutMin ?? DEFAULT_TIMEOUT_MIN
  if (!Number.isSafeInteger(timeoutMin) || timeoutMin < 1) throw new Error('solo timeoutMin must be a positive whole number of minutes')
  const ignoredArgs = Object.keys(args).filter(k => !USED.includes(k) && k !== 'task' && k !== 'evaluation').sort()
  return { vendor: seat.vendor, model: seat.model, name: seat.name, effort: seat.effort, timeoutMin, ignoredArgs }
}

export function soloPrompt(task) {
  return `${task}\n\n<<<OUTPUT_SCHEMA\n${JSON.stringify(SOLO_SCHEMA)}\nOUTPUT_SCHEMA>>>\n`
}

function childEnv(env) {
  const out = { ...env }
  for (const name of GIT_REPO_ENV) delete out[name]
  return out
}

function git(cwd, args, env) {
  const r = spawnSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8', maxBuffer: 1 << 30 })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`)
  return r.stdout.trim()
}

// The helper's last line of JSON; a helper that printed none is a runtime error, not a crash. It
// runs asynchronously so the event loop, and with it the interrupt handlers, run while it waits.
function helper(args, { cwd, env }) {
  return new Promise(done => {
    let out = '', err = '', spawnError = null
    const child = spawn(HELPER, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.on('error', error => { spawnError = error })
    child.on('close', code => {
      try { done(JSON.parse(out.trim().split('\n').at(-1))) } catch {
        done({ status: 'error', errorClass: 'runtime', error: `the helper printed no result (exit ${code}): ${(err || out || spawnError?.message || '').trim().slice(-500)}` })
      }
    })
  })
}

// The session's processes, as the runner stops a turn on an interrupt.
function stopJob(jobDir) {
  for (const name of ['pid', 'codex.pid', 'claude.pid']) {
    try { process.kill(Number(readFileSync(join(jobDir, name), 'utf8').trim()), 'SIGTERM') } catch {}
  }
  try { writeFileSync(join(jobDir, 'status.json'), JSON.stringify({ status: 'error', error: 'Solo run interrupted', errorClass: 'cancelled' })) } catch {}
}

// The run directory under .council stays out of the session's git status and out of the snapshot.
function excludeCouncil(clone, env) {
  const exclude = resolve(clone, git(clone, ['rev-parse', '--git-path', 'info/exclude'], env))
  const text = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  if (text.split('\n').some(line => ['.council', '.council/', '/.council', '/.council/'].includes(line.trim()))) return
  mkdirSync(dirname(exclude), { recursive: true })
  appendFileSync(exclude, `${text && !text.endsWith('\n') ? '\n' : ''}.council/\n`)
}

// The clone's final state, committed or not, as one commit on HEAD under the run's ref: what grade
// checks out. A private index leaves the session's own index alone; ignored files (dependencies)
// stay out, as they do from a workflow's snapshot.
function snapshot(clone, runDir, runId, env) {
  const index = join(runDir, 'snapshot.index'), withIndex = { ...env, GIT_INDEX_FILE: index }
  try {
    git(clone, ['read-tree', 'HEAD'], withIndex)
    git(clone, ['add', '-A'], withIndex)
    const tree = git(clone, ['write-tree'], withIndex)
    const who = { GIT_AUTHOR_NAME: 'dark-factory bench', GIT_AUTHOR_EMAIL: 'bench@dark-factory.invalid', GIT_COMMITTER_NAME: 'dark-factory bench', GIT_COMMITTER_EMAIL: 'bench@dark-factory.invalid' }
    const commit = git(clone, ['commit-tree', tree, '-p', 'HEAD', '-m', 'solo: the session\'s final state'], { ...env, ...who })
    const ref = `refs/council/${runId}/solo-final`
    git(clone, ['update-ref', ref, commit], env)
    return { ref, tree, commit }
  } finally { rmSync(index, { force: true }) }
}

function readiness(turn, answer) {
  const own = { source: 'self-report', blocked: [] }
  if (turn.status !== 'done') return { ...own, state: 'incomplete', incomplete: [`The session did not finish: ${turn.error || turn.status}`] }
  if (answer.outcome === 'done') return { ...own, state: 'ready', incomplete: [] }
  const why = answer.outcome === 'question' ? 'The session stopped with a question' : 'The session stopped before finishing'
  return { ...own, state: 'incomplete', incomplete: [`${why}: ${answer.summary || '(no summary)'}`] }
}

function statusOf(turn, answer) {
  if (turn.status !== 'done') return 'failed'
  return answer.outcome === 'done' ? 'done' : answer.outcome === 'question' ? 'needs-user' : 'blocked'
}

// LIVE MODELS. One session in `clone` (prepared at `base` by the bench), then its snapshot, tokens
// and a result in the shape grade, scan and the evaluator read: final.snapshotRef and snapshotTree,
// metrics version 1 with the evaluation identity and the task text's digest, events naming the run
// directory, args naming the repository. Returns the runner's brief fields that the bench's run record keeps.
export async function runSolo({ clone, base, args, settings, env = process.env, progress = () => {}, now = () => Date.now() }) {
  const started = now(), stamp = new Date(started).toISOString().replace(/[-:.TZ]/g, '').slice(0, 17)
  const runId = `solo-${stamp}`, runDir = join(clone, '.council', runId), jobDir = join(runDir, 'jobs', JOB)
  const environment = childEnv(env), options = { cwd: clone, env: environment }
  const events = join(runDir, 'events.jsonl')
  const emit = event => appendFileSync(events, JSON.stringify({ at: new Date(now()).toISOString(), ...event }) + '\n')
  mkdirSync(join(runDir, 'jobs'), { recursive: true })
  excludeCouncil(clone, environment)
  const { vendor, model, name, effort, timeoutMin } = settings
  writeFileSync(join(runDir, 'args.json'), JSON.stringify({ workflow: 'solo', ...args, repo: clone, solo: settings }, null, 2) + '\n')
  emit({ type: 'run.started', workflow: 'solo', repo: clone, hostRunDir: runDir })

  const payload = soloPrompt(args.task), promptFile = join(runDir, 'jobs', `${JOB}.host.prompt.md`)
  writeFileSync(promptFile, payload)
  emit({ type: 'turn.started', label: 'solo', role: 'solo', vendor, model, job: JOB, runDir })
  progress(`solo: ${name} (${effort}) started in ${clone}\n`)
  let interrupted = null
  const onSignal = signal => { interrupted = signal }
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal)
  let turn
  try {
    turn = await helper(['seat-run', '--run-dir', runDir, '--vendor', vendor, '--seat', JOB, '--job', JOB, '--model', model, '--effort', effort,
      '--sandbox', 'workspace-write', '--cwd', clone, '--prompt-file', promptFile, '--expect', promptHash(payload), '--no-transcript',
      '--timeout-min', String(timeoutMin), '--max-wait', '5'], options)
    let reported = now()
    while (!interrupted && turn.status === 'running') {
      if (now() - reported >= 60_000) { progress(`solo: running, ${Math.round((now() - started) / 60_000)} min\n`); reported = now() }
      turn = await helper(['wait', '--run-dir', runDir, '--job', JOB, '--max-wait', '5'], options)
    }
    // A Ctrl-C also reaches the helper in the same process group, so its error is not the turn's end:
    // the detached session is stopped either way, unless it had already finished.
    if (interrupted && turn.status !== 'done') { stopJob(jobDir); turn = { status: 'error', error: `interrupted (${interrupted})`, errorClass: 'cancelled' } }
  } finally { process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal) }
  const answer = turn.status === 'done' && turn.result && typeof turn.result === 'object' ? turn.result : {}
  if (turn.status === 'done' && !SOLO_SCHEMA.properties.outcome.enum.includes(answer.outcome)) {
    turn = { ...turn, status: 'error', errorClass: 'schema', error: `the session's answer has no valid outcome: ${JSON.stringify(turn.result).slice(0, 300)}` }
  }
  emit({ type: 'turn.completed', label: 'solo', job: JOB, status: turn.status, seconds: turn.seconds ?? null, error: turn.error || null })
  progress(`solo: ${turn.status === 'done' ? `answered ${answer.outcome}` : `turn ${turn.status}: ${turn.error || ''}`}\n`)

  // Every result is graded, finished or not, so the snapshot is taken whatever the turn's end.
  let snap = null, snapshotError = null
  try { snap = snapshot(clone, runDir, runId, environment) } catch (error) { snapshotError = error.message }
  let tokens = null, tokenError = null
  try {
    const { turns, ...counted } = accountRun({ runDirs: [runDir], hostRunDir: runDir, roles: new Map([[JOB, { role: 'solo' }]]), homes: defaultHomes(environment) })
    writeFileSync(join(runDir, 'tokens.json'), JSON.stringify({ ...counted, turns }, null, 2) + '\n')
    tokens = counted.records || counted.missing.length ? { ...counted, turnsFile: join(runDir, 'tokens.json') } : null
  } catch (error) { tokenError = error.message }

  const ready = readiness(turn, answer), status = statusOf(turn, answer), resultFile = join(runDir, 'result.json')
  const evaluation = args.evaluation || {}
  const result = {
    workflow: 'solo', status, host: 'codex', hostRunDir: runDir, runDir,
    ...(turn.status === 'done' ? {} : { error: turn.error || turn.status }),
    final: { readiness: ready, snapshotRef: snap?.ref || null, snapshotTree: snap?.tree || null, ...(snapshotError ? { snapshotError } : {}) },
    solo: { ...settings, outcome: answer.outcome || null, summary: answer.summary || null,
      turn: { status: turn.status, seconds: turn.seconds ?? null, error: turn.error || null, errorClass: turn.errorClass || null, thread: turn.thread || null } },
    metrics: { version: 1, taskId: evaluation.taskId || null, variant: evaluation.variant || null, repetition: evaluation.repetition || null,
      workflow: 'solo', host: 'codex', tier: null, strategy: 'solo', readiness: ready.state, findingsByStage: {}, escalated: false,
      tokens, ...(tokenError ? { tokenError } : {}), cost: null, turns: 1, failedTurns: turn.status === 'done' ? 0 : 1, turnsByRole: { solo: 1 },
      // base, not HEAD: a session that commits moves HEAD, and matched comparisons pair runs by the revision they started from.
      elapsedMs: now() - started, repositoryHead: base, taskDigest: taskTextDigest(args.task), limits: { maxTurns: 1, maxRunMin: null } },
  }
  writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n')
  emit({ type: 'run.completed', status, result: resultFile })
  return { status, final: { readiness: ready, snapshotRef: result.final.snapshotRef }, hostRunDir: runDir, resultFile, error: result.error || null,
    exitCode: status === 'failed' ? 1 : ready.state === 'ready' ? 0 : 2 }
}
