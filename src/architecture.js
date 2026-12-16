// ---------------------------------------------------------------- the Architecture tier

// A design, then the milestones to build it in. The seats (Opus, Astra and Sonnet unless the user
// named others) each design the work blind and debate the designs, and the author of the chosen
// one writes the final design with its milestone plan, merging in the best of the others.
// Reviewers who never saw the debate check the plan through three lenses (grounding, sequencing,
// risk), and one revision mends what they uphold. Nothing is built: each milestone carries its
// task, draft criteria, dependencies and tier, so it can be a factory run of its own. As in the
// Feature tier, there is no ratification: the review checks the plan itself.
async function architectureRun() {
  const stop = await councilSetup()
  if (stop) return stop
  const debated = await debateStage()
  if (debated.stop) return debated.stop
  const { outcome, decisionRows, decisionTable } = debated

  phase('Synthesize')
  const W = seat(S, outcome.W)
  const plan = await synthesize(W, outcome, ARCH_SYNTH_SCHEMA)
  if (!plan) return failure(S, 'failed', `${W.L}, the author of the chosen design, wrote no milestone plan`, { seats: reveal(S), design: S.pos[W.L].post })
  S.milestones = planMilestones(plan.milestones)
  noteTaskless(W, plan.milestones)
  log(`architecture: ${W.L}'s design, in ${plural(S.milestones.length, 'milestone')}: ${S.milestones.map(m => `${m.n} ${m.tier}`).join(', ') || 'none'}`)

  // ---- The review of the plan, and one revision

  S.auditedTag = 'final'
  const audit = await runAudit(W, { fixSchema: ARCH_SYNTH_SCHEMA })
  if (audit.fixResult) {
    const revised = planMilestones(audit.fixResult.milestones)
    noteTaskless(W, audit.fixResult.milestones)
    if (revised.length) S.milestones = revised
    else S.notes.push(`${W.L}'s revision listed no milestones; the plan keeps the ones it had.`)
  }

  const lastCheck = audit.lastCheck || (audit.fixPass ? 'I' : audit.checked ? 'H' : 'F')
  const ready = readiness(S, W.L, lastCheck, [], [], [...audit.gaps, ...(S.milestones.length ? [] : ['the plan lists no milestones'])])
  const runPlan = await exportRunPlan(W)
  const report = architectureReport(S, { outcome, W, rows: decisionRows, ready, audit, runPlan })
  if (S.retro) phase('Retro')
  const retro = await runRetro({ outcome, W, endorsements: [], fixPass: false, ready, audit, reportMd: report.markdown })
  return architectureResult(S, { outcome, W, rows: decisionRows, table: decisionTable, ready, audit, report, retro, runPlan })
}

// A milestone listed with no task has nothing to run, so the plan leaves it out: said in the report.
function noteTaskless(W, list) {
  const n = taskless(list)
  if (n) S.notes.push(`${W.L}'s milestone plan listed ${plural(n, 'milestone')} with no task, left out of the plan with any dependency on it.`)
}

// The milestone plan as a run-plan plan file, saved beside the design when run-plan would accept
// it, so the user can build the whole plan in one run-plan run. A small turn saves it: natively it
// writes the file, on the Codex host the runner writes it and the turn checks it; either way the
// hash it prints must match the plan built here. A plan run-plan would refuse, or a save that
// fails, is reported in the result, never a failed run.
async function exportRunPlan(W) {
  const built = milestoneRunPlan(S, W)
  if (!S.milestones.length) return runPlanExport(built, false, '')
  if (built.error) {
    log(`architecture: no run-plan file; run-plan would refuse the plan: ${built.error}`)
    return runPlanExport(built, false, '')
  }
  phase('Export')
  const text = JSON.stringify(built.plan, null, 2) + '\n'
  const opts = { label: 'plan export', phase: 'Export', schema: PLAN_EXPORT_SCHEMA, model: 'sonnet', effort: 'low', copies: true }
  let r = null
  try {
    // The Codex host runs it on the record role's model; the facts count it as an export turn.
    if (hostRuntime) {
      reserveTurn()
      r = await hostAgent(planExportPrompt(S, built.file, null), opts, 'record', null, { payload: text, payloadFile: built.file })
      S.turnLog.push({ turn: opts.label, role: 'export', vendor: S.roles.record.vendor, ok: !!r })
    } else r = await ask(planExportPrompt(S, built.file, text), opts, 'export')
  } catch (e) {
    if (e?.code === 'CHECKPOINT_MISMATCH') throw e
    S.notes.push(`The run-plan export turn failed: ${oneLine(e && e.message || e, 300)}`)
  }
  const saved = !!r && r.hash === promptHash(text)
  const why = saved ? '' : !r ? 'the export turn returned nothing' : r.hash ? 'the saved file does not match the plan' : oneLine(r.error, 200) || 'the export turn printed no hash'
  log(saved ? `architecture: run-plan file ${built.file}` : `architecture: run-plan file not saved: ${why}`)
  return runPlanExport(built, saved, why)
}
