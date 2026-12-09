// The shared scheduler has no conversation history. Each runtime task executes a fresh engine.
async function runPlanWorkflow(input, runtime) {
  const S = await runtime.open(input, runPlanDefinition)
  await runtime.recover(S)
  if (runPlanGroomPrepare(S)) await runtime.save(S)
  if (input.extendLimits) { runPlanExtendLimits(S, input.extendLimits); await runtime.save(S) }
  if (input.answers) { runPlanAnswer(S, input.answers); await runtime.save(S) }
  // Grooming passes at the plan's starting revision; any open question stops the plan before a task runs.
  let pass
  while ((pass = runPlanGroomNext(S))) {
    await runtime.reserveGroom(S, pass)
    const result = await runtime.groom(S, pass, runPlanGroomArgs(S, pass))
    runPlanGroomOutcome(S, pass, result)
    await runtime.groomed(S, pass, result)
  }
  if (runPlanGroomWaiting(S)) return { ...runPlanReport(S), ...await runtime.location(S) }
  let task
  while ((task = runPlanNext(S))) {
    await runtime.reserve(S, task)
    const result = await runtime.execute(S, task, runPlanBrief(S, task))
    const outcome = runPlanOutcome(S, task, result), park = runPlanRethinkPark(S, task, result)
    runPlanLiveChecks(S, task, result)
    // A rerun from a rebuild spec that parks again on defects keeps building from that spec.
    if (park) Object.assign(S.tasks[task.id], { rebuildBrief: park.briefFile || S.tasks[task.id].rebuildBrief || null, rethinkDefects: park.defects })
    if (outcome === 'ready' && task.id !== 'acceptance') await runtime.deliver(S, task, result)
    else await runtime.finish(S, task, park ? { ...result, questions: [park.question] } : result, outcome === 'ready' ? 'done' : outcome)
  }
  return { ...runPlanReport(S), ...await runtime.location(S) }
}

if (typeof factoryRuntime !== 'undefined' && factoryRuntime.runPlan) return await runPlanWorkflow(args, factoryRuntime.runPlan)

// Claude's workflow runtime has no filesystem/process API. A transport turn invokes the same
// packaged controller; it does not make scheduling, integration, or readiness decisions.
const input = typeof args === 'string' ? { planFile: args.trim() } : args
if (!input || typeof input.planFile !== 'string') throw new Error('Pass {planFile: "/absolute/path/plan.json", repo: "/absolute/path/repo"}')
phase('Run-plan')
const relay = await agent(`Execute the authorized plan using the shipped CLI. Write this JSON verbatim to a temporary args file using your file tool (an earlier transport may have left ARGS.exit beside a file of the same name; the commands below ignore it):\n${JSON.stringify(input)}\nBelow, ARGS stands for that file's absolute path. Make one Bash call with run_in_background: true and dangerouslyDisableSandbox: true (the runner starts Claude and Codex CLIs, which can't run inside the Bash tool's sandbox), with ARGS replaced by the path:\nrm -f ARGS.out ARGS.log ARGS.exit; dark-factory-codex --workflow run-plan --args-file ARGS${input.repo ? ' --cwd ' + "'" + input.repo.replace(/'/g, "'\\''") + "'" : ''} < /dev/null > ARGS.out 2> ARGS.log; echo $? > ARGS.exit\nThen wait for ARGS.exit to exist: make one Bash call with timeout: 600000 and dangerouslyDisableSandbox: true:\nfor i in $(seq 1 110); do [ -s ARGS.exit ] && [ ARGS.exit -nt ARGS ] && break; sleep 5; done; cat ARGS.exit 2>/dev/null || echo running\nIf it prints "running", make the same call again; repeat until it prints an exit code. The plan can take hours. Do not restart the command while it is running, use pgrep or other process checks, or wait any other way. Then read ARGS.out with your file tool: it is the final stdout JSON. The runner commits verified tasks locally, retains budgets, and parks questions. Do not schedule tasks yourself, reset files, or interpret blocked as success. Return the exact final stdout JSON as the result string; on transport failure explain the failure in error.`, {
  model: 'sonnet', label: 'run-plan transport', schema: { type: 'object', properties: { result: { type: 'string' }, error: { type: 'string' } }, required: ['result', 'error'], additionalProperties: false },
})
if (!relay?.result) return { status: 'failed', error: relay?.error || 'Run-plan transport returned no result; rerun with the same plan to recover.' }
return JSON.parse(relay.result)
