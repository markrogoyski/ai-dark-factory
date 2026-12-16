async function pairRun() {
  // Without a design stage the run starts, and stays, at the code stage.
  if (!pairDesigned(S)) S.pair.stage = 'code'
  // On the standalone runtime setup is a sandboxed model turn, so the runner measures the baseline
  // itself after setup returns; the flag tells setup not to (and is set on no other flow).
  S.runnerBaseline = !!hostRuntime
  // Native Claude workflows need a native transport for measurements. Prefer one of the two
  // selected participants; CLI seats and all Codex-host turns use their adapters. Setup is not a
  // transport: it runs on its role's model (Opus natively), since the run inherits its criteria.
  const native = [S.pairOptions.author, S.pairOptions.reviewer].find(s => s.vendor === 'claude')
  const transportModel = native ? native.model : 'haiku'
  // Setup, then the spec review of its criteria. A spec stop the user answered runs setup again
  // with the decisions, so the role that owns the criteria rewrites them, and the spec review
  // reads the new ones.
  for (;;) {
    const stopped = await pairSetup()
    if (stopped) return stopped
    const spec = await pairSpecReview()
    if (spec === null) break
    if (spec !== true) return spec
  }
  const p = S.pair
  log(`pair: ${S.pairOptions.author.name} authors; ${S.pairOptions.reviewer.name} reviews; budget ${S.pairOptions.maxReviews} reviews${pairDesigned(S) ? `, the design asking the user after ${S.pairOptions.maxDesignReviews}` : '; no design stage'}`)
  while (p.reviews.length < pairReviewBudget(S)) {
    let label = `pair-${p.stage}-${p.reviews.length + 1}`
    p.label = label
    phase(p.stage === 'design' ? 'Design' : 'Implement')
    let author = await pairAuthorTurn(label)
    for (;;) {
      if (!pairDesigned(S) && author?.status === 'done') {
        // The author writes the contract with the deliverable; a malformed one, or a mapping that
        // doesn't fit it, gets the same single correction a malformed design contract gets.
        const error = pairAdoptContract(S, author) || pairSpecReadingsError(S, author)
        if (error) {
          p.author = author
          S.notes.push(`${label}: ${error} Requested one author correction.`)
          label += '-corrected'
          p.label = label
          author = await pairAuthorTurn(label, error)
        }
      } else if (p.stage === 'design' && author?.status === 'done') {
        p.author = author
        p.design = author.design
        p.testContract = author.testContract
        const error = !author.design?.trim() ? 'The author returned no design.' : pairContractError(S, p.testContract) || pairSpecReadingsError(S, author)
        if (error) {
          S.notes.push(`${label}: ${error} Requested one author correction; no design approval was recorded.`)
          label += '-corrected'
          p.label = label
          author = await pairAuthorTurn(label, error)
        }
      }
      if (!author) { p.stop = 'The author turn failed.'; return pairResult(S, 'failed') }
      p.author = author
      pairIngestReadings(S, author)
      pairIngestLiveChecks(S, author.liveChecks, label)
      if (author.status === 'done') break
      p.stop = author.summary || 'The author could not continue.'
      if (author.status !== 'needs-user') { pairAsk(S, 'author', author.questions, label); return pairResult(S, 'blocked') }
      // Answered, the stop continues with a fresh author turn that reads the decisions.
      const stopped = await pairStop('author', author.questions, label)
      if (stopped) return stopped
      label += '-answered'
      p.label = label
      author = await pairAuthorTurn(label)
    }
    pairIngestReplies(S, author)
    if (p.stage === 'design') {
      if (!author.design?.trim()) { p.stop = 'The author returned no design.'; return pairResult(S, 'failed') }
      p.design = author.design
      p.testContract = author.testContract
      const error = pairContractError(S, p.testContract)
      if (error) { p.stop = error; return pairResult(S, 'blocked') }
      pairMilestone(pairAuthorLine(S))
    } else {
      if (!pairDesigned(S)) {
        const error = pairAdoptContract(S, author)
        if (error) { p.stop = error; return pairResult(S, 'blocked') }
      }
      p.replayMapping = author.replayMapping || []
      const mappingError = pairMappingError(S)
      if (mappingError) { p.stop = mappingError; return pairResult(S) }
      const measureError = await pairMeasure(label, transportModel)
      if (measureError) { p.stop = measureError; return pairResult(S, 'failed') }
      pairMilestone(pairAuthorLine(S))
    }
    phase(p.stage === 'design' ? 'Review design' : 'Review code')
    const before = p.findings.length
    const { review, error } = await pairReview(label)
    if (error) { p.stop = error; return pairResult(S, review ? 'blocked' : 'failed') }
    pairMilestone(pairReviewLine(S, review, before))
    // A conflict only the user can settle stops the run now, as an author's needs-user does: the
    // review still counts, and its findings and rulings are recorded.
    // Answered, the rest of this pass runs as usual; the decisions change the version, so the
    // review cannot count as ready or stalled, and the next author turn reads them.
    const asked = pairReviewQuestions(S, review)
    if (asked.length) {
      p.stop = String(review.summary || '').trim() || 'The reviewer found a conflict only the user can settle.'
      const stopped = await pairStop('reviewer', asked, `review ${label}`)
      if (stopped) return stopped
    }
    // A stage the main reviewer approved goes to the lenses first, once per stage. A blocker or
    // major they find takes the approval back, and the rest of this pass runs as for any review
    // that did not approve: the stall check, the design allowance, the budget. When the approval
    // came on the stage's last review, the stage gets one more (pairLensGrant).
    const lensed = async () => {
      let ready = pairReadiness(S)
      if (ready.state === 'ready' && pairLensesDue(S)) {
        await pairLensPass(label)
        ready = pairReadiness(S)
        const grant = ready.state === 'blocked' ? pairLensGrant(S, label) : null
        if (grant) pairMilestone(`The lens findings came after the ${grant.stage} stage's last review, so it gets one more: ${pairReviewBudget(S)} reviews in all${grant.stage === 'design' ? `, ${pairDesignAllowance(S)} of them for the design` : ''}.`)
      }
      return ready
    }
    // An approved stage: the code ends the run (after the polish pass, when due), the design moves
    // on to the code. Returns the run's result, or null to go on.
    const approve = () => {
      if (p.stage === 'code') return pairPolishDue(S) ? pairPolish(transportModel) : pairResult(S, 'done')
      startCode()
      return null
    }
    function startCode() {
      p.approvedDesign = p.design
      p.approvedContract = JSON.parse(JSON.stringify(p.testContract))
      p.stage = 'code'
      p.lastReview = null
    }
    let ready = await lensed()
    if (ready.state === 'ready') {
      const done = approve()
      if (done) return done
      continue
    }
    // A completed review of these bytes is still valid. Missing evidence must not
    // send an already accepted implementation through another author/reviewer cycle.
    if (p.stage === 'code' && pairInfrastructure(S).length) {
      p.stop = 'Verification infrastructure failed, so another review of these bytes cannot add evidence. Preserve this snapshot, repair the execution environment, and run the gate on it.'
      return pairResult(S)
    }
    if (p.stage === 'code' && ready.state === 'incomplete' && pairReviewClean(S)) {
      p.stop = 'Implementation review passed; verification evidence remains incomplete. Inspect final.readiness and measurement artifacts.'
      return pairResult(S)
    }
    // Stuck: review stalled, the design used its allowance, or the budget ran out. The panel rules
    // on the blocking findings, once per stage (pairArbitrate); the run then goes on with what it
    // upheld, and with reviews to spare. Without the panel, or when it returns no ruling, each
    // ends or stops the run as before.
    const stuck = pairStalled(S) ? 'stall' : pairDesignCapped(S) ? 'design' : p.reviews.length >= pairReviewBudget(S) ? 'budget' : null
    // A design that stalls at its allowance is ruled on as the design, or the stage's one ruling is
    // spent on the stall and the next review stops for the user.
    const ruled = stuck && pairDesignCapped(S) ? 'design' : stuck
    if (stuck && pairArbiterDue(S, 'findings') && await pairArbitrate(ruled, label)) {
      ready = await lensed()
      if (ready.state === 'ready') {
        const done = approve()
        if (done) return done
        continue
      }
      if (ruled === 'design') {
        const open = pairOpen(S).filter(f => f.stage === 'design').map(f => f.id)
        pairMilestone(`The implementation starts on the panel's rulings${open.length ? `, with ${open.join(', ')} open for code review` : ''}.`)
        startCode()
        continue
      }
      // With no design stage, or none to return to, the flag works as below.
      if (p.stage === 'code' && review.requiresDesignRevision && pairDesigned(S)) {
        p.stage = 'design'
        p.approvedDesign = ''
        p.approvedContract = null
        p.lastReview = null
      }
      continue
    }
    if (stuck === 'stall') {
      p.stop = pairOpen(S).length ? 'Review stalled: the artifact and unresolved findings did not change.'
        : 'Review stalled: the artifact and unmet criteria or verification results did not change.'
      return pairResult(S)
    }
    // A design still not approved after its allowance stops for the user, who continues it with a
    // scope decision, starts the implementation with the open design findings carried into code
    // review (implement: true), or stops. The run never moves on past them without that answer.
    if (stuck === 'design') {
      p.stop = pairDesignStopReason(S)
      const id = `Q${p.asked.length + 1}`
      const stopped = await pairStop('design', [{ about: 'none', question: pairDesignQuestion(S) }], `review ${label}`)
      if (stopped) return stopped
      if (pairDesignChoice(S, id) === 'implement') {
        const open = pairOpen(S).filter(f => f.stage === 'design').map(f => f.id)
        pairMilestone(`The implementation starts on the user's answer${open.length ? `, with ${open.join(', ')} open for code review` : ''}.`)
        startCode()
        continue
      }
    }
    // Without a design stage there is none to return to: the flag blocks readiness like a finding,
    // and the author reworks the approach in the next implementation turn.
    if (p.stage === 'code' && review.requiresDesignRevision && pairDesigned(S)) {
      p.stage = 'design'
      p.approvedDesign = ''
      p.approvedContract = null
      p.lastReview = null
    }
  }
  p.stop = `Review budget exhausted (${pairReviewBudget(S)}); work remains unresolved.`
  return pairResult(S)
}

// Measures the author's snapshot at `label` with the neutral helper: the runner's own measurement,
// or a native transport copying it. Returns why it produced no usable evidence, or null.
async function pairMeasure(label, transportModel) {
  const p = S.pair
  phase('Verify')
  try {
    p.measurement = pairMeasurementView(S, hostRuntime ? await hostRuntime.measure({ run: S.run, seat: 'A', label, replay: pairReplayRequest(S) })
      : await ask(pairMeasurePrompt(S, label), { label: `measure ${label}`, phase: 'Verify', schema: PAIR_MEASURE_SCHEMA,
        model: transportModel, effort: 'low', copies: true }, 'checker'), PAIR_MEASURE_SCHEMA)
  } catch (error) {
    if (fatalTurnError(error)) throw error
    p.measurement = { status: 'error', error: String(error?.message || error) }
  }
  const m = p.measurement
  if (!m || m.status !== 'done' || !/^[0-9a-f]{40,64}$/.test(m.snapshot?.tree || '') ||
      m.snapshot.ref !== `refs/council/${S.run.runId}/A-${label}` || m.snapshot.diff !== `${S.run.room}/${label}/A.diff` ||
      (m.suite?.ran && String(m.suite.command || '').trim() !== S.verify)) return m?.error || 'Snapshot verification failed to produce evidence.'
  return null
}

// One review of the current version, with one correction for a review whose structured fields
// can be fixed without changing its judgement. Returns the review and why it can't count, if so.
async function pairReview(label) {
  const p = S.pair
  const trim = (review, at) => {
    pairNormalizeReview(S, review)
    const dropped = p.stage === 'design' || pairChallengesDue(S) ? pairTrimChallenges(S, review) : []
    if (dropped.length) S.notes.push(`review ${at}: dropped rejecting checks that do not cover the challenged criterion (${dropped.join('; ')}).`)
    return review
  }
  // A reviewer lost to quota with no stand-in admissible says why in the stop.
  const ingest = review => { const error = pairIngestReview(S, review); return error && !review ? error + pairStandInStop(S, !!hostRuntime) : error }
  let review = trim(await pairReviewTurn(label), label)
  let error = ingest(review)
  if (error && review?.complete === true && review.version === pairVersion(S) && pairCorrectableError(S, review)) {
    S.notes.push(`review ${label}: ${error} Requested one reviewer correction; the invalid review changed no findings.`)
    review = trim(await pairReviewTurn(`${label}-corrected`, { error, review, by: S.auditors[0].key }), `${label}-corrected`)
    error = ingest(review)
  }
  return { review, error }
}

// The lens pass (pairLensesDue): every lens reviews the stage the main reviewer approved, each
// from the ledger as it stood before the pass, since findings are filed only once all have
// returned, in the configured order. The lenses run one after another, not in parallel: a run
// limit then ends the run rather than reading as a failed lens, and the Codex host's checkpoint
// records each turn on its own, so a resumed run replays the same requests. A lens whose vendor is
// out of quota gets the reviewer's Claude stand-in (pairStandInTurn); with none admissible it is
// skipped like any failed lens.
async function pairLensPass(label) {
  const results = []
  phase(S.pair.stage === 'design' ? 'Review design' : 'Review code')
  for (const [j, a] of pairLensSeats(S).entries()) {
    results.push(await pairStandInTurn(S.auditors, j + 1, `the ${a.lens} lens`, `review ${label} ${a.lens}`, seat => pairLensTurn(seat, label)))
  }
  // Read after the turns, so each pass records the model that actually reviewed.
  const passes = pairIngestLenses(S, pairLensSeats(S).map((seat, j) => ({ seat, res: results[j] || null })), label)
  for (const pass of passes) pairMilestone(pairLensLine(S, pass))
}

function pairLensTurn(a, label) {
  const name = `${label}-${a.lens}`, checkout = `${S.run.runDir}/snap/pair-review-${name}${pairStandInSuffix(a)}`
  const prompt = pairLensPrompt(S, a, name, checkout, a.vendor === 'claude' && !hostRuntime)
  const ph = S.pair.stage === 'design' ? 'Review design' : 'Review code', tag = `review ${label} ${a.lens}`
  if (a.vendor === 'claude' && !hostRuntime) return ask(prompt, { label: tag, phase: ph, schema: PAIR_LENS_SCHEMA, model: a.model, effort: a.effort }, 'reviewer', a.name)
  return externalTurn({ key: `review-${name}${pairStandInSuffix(a)}`, threadKey: `review-${name}${pairStandInSuffix(a)}`, configKey: `pair-lens-${a.lens}`, fresh: true,
    vendor: a.vendor, model: a.model, effort: a.effort, role: 'reviewer', who: a.name,
    sandbox: 'workspace-write', cwd: checkout, writable: [`${S.run.room}/review-${name}`, `${S.run.runDir}/jobs`, `${S.run.runDir}/logs`],
    timeoutKind: 'audit', checkout: `A-${pairReviewTag(S)}`,
  }, prompt, PAIR_LENS_SCHEMA, tag, ph)
}

// The polish pass (pairPolishDue): the code review left only minor findings open, with the work
// otherwise ready. The author gets one turn to fix or decline them, the helper measures it, and a
// short check confirms it. Anything short of a confirmed, ready snapshot sets the polish aside, and
// the run delivers the snapshot reviewed before it, which was ready. Spends none of the budget.
async function pairPolish(transportModel) {
  const p = S.pair, label = 'pair-polish'
  pairPolishStart(S)
  pairMilestone(`Only minor findings are open (${p.polish.minors.join(', ')}), so ${S.pairOptions.author.name} gets one polish pass.`)
  const end = reason => {
    pairPolishEnd(S, reason)
    if (reason) pairMilestone(`The polish pass was set aside (${pairBrief(reason, 240)}); the result is the snapshot reviewed in ${p.polish.from.label}.`)
    return pairResult(S, 'done')
  }
  p.label = label
  phase('Polish')
  const author = await pairAuthorTurn(label)
  if (!author) return end('the author turn failed')
  if (author.status !== 'done') return end(`the author returned ${author.status}: ${oneLine(author.summary, 200) || 'no reason given'}`)
  p.author = author
  pairIngestReplies(S, author)
  const measureError = await pairMeasure(label, transportModel)
  if (measureError) return end(`its measurement failed: ${oneLine(measureError, 200)}`)
  pairMilestone(pairPolishAuthorLine(S))
  phase('Review code')
  const before = p.findings.length
  const { review, error } = await pairReview(label)
  if (error) return end(`its check did not count: ${oneLine(error, 200)}`)
  pairMilestone(pairPolishReviewLine(S, review, before))
  const ready = pairReadiness(S)
  return end(ready.state === 'ready' ? '' : oneLine([...ready.blocked, ...ready.incomplete, ...ready.infrastructure][0] || `readiness ${ready.state}`, 240))
}

// The spec review of setup's criteria (off with spec: false): one fresh reviewer, before any author
// turn. A failed turn changes nothing but the notes. Findings a reading settles go to the author's
// readings ledger; a conflict only the user can settle stops the run. Returns null to go on to
// the author, true when the user answered the stop (setup runs again), or the stop's result.
async function pairSpecReview() {
  const p = S.pair
  if (!S.specReviewers[0]) return null
  phase('Spec')
  const label = p.spec.passes.length ? `spec-${p.spec.passes.length + 1}` : 'spec'
  const prompt = pairSpecPrompt(S)
  const res = await pairStandInTurn(S.specReviewers, 0, 'the spec reviewer', label, r => r.vendor === 'claude' && !hostRuntime
    ? ask(prompt, { label, phase: 'Spec', schema: PAIR_SPEC_SCHEMA, model: r.model, effort: r.effort }, 'spec', r.name)
    : externalTurn({ key: `${label}${pairStandInSuffix(r)}`, threadKey: `${label}${pairStandInSuffix(r)}`, configKey: 'pair-spec', fresh: true, vendor: r.vendor, model: r.model, effort: r.effort,
        role: 'spec', who: r.name, sandbox: 'read-only', cwd: S.run.repoRoot, writable: [], timeoutKind: 'spec' }, prompt, PAIR_SPEC_SCHEMA, label, 'Spec'))
  const r = S.specReviewers[0]
  const pass = pairIngestSpec(S, res, label)
  if (!res) S.notes.push(`The spec review (${label}, ${r.name}) returned nothing; the criteria stand as setup wrote them.`)
  pairMilestone(pairSpecLine(S, pass))
  const asked = p.spec.findings.filter(f => f.pass === label && f.to === 'user')
  if (!asked.length) return null
  pass.stopped = true
  asked.forEach((f, i) => { f.asked = `Q${p.asked.length + i + 1}` })
  p.stop = `The spec review found ${asked.length === 1 ? 'a conflict' : 'conflicts'} in the criteria that only the user can settle.`
  const stopped = await pairStop('spec', asked.map(f => ({ about: pairSpecAbout(S, f), question: pairSpecQuestion(f) })), label)
  if (stopped) return stopped
  // Setup runs again in a run of its own; the stopped run's worktree stays until cleanup.
  S.notes.push(`${label}: setup runs again with ${p.decisions.some(d => d.by === 'panel' && asked.some(f => f.asked === d.id)) ? 'the answers' : 'the user\'s answers'}, in a new run; remove ${S.run.runDir} with dark-factory cleanup --run-dir ${shq(S.run.runDir)} --all once this run is delivered.`)
  p.setupAttempt++
  return true
}

// Setup: the run, the criteria, the gate and its baseline, with setup's own stops. Returns the
// stop's result, or null to go on. Run again after an answered spec stop, it replaces them all.
async function pairSetup() {
  phase('Setup')
  let setup
  for (;;) {
    // A conflict the user answered runs setup again, with the decisions, as a run of its own.
    const label = !S.pair.setupAttempt ? 'setup' : `setup-answered${S.pair.setupAttempt > 1 ? `-${S.pair.setupAttempt}` : ''}`
    setup = await ask(pairSetupPrompt(S), { label, phase: 'Setup', schema: PAIR_SETUP_SCHEMA,
      model: S.roles.setup.model, effort: 'medium' }, 'setup')
    if (setup?.status === 'needs-plan') return needsPlan(S, setup.planMissing, setup.runDir)
    if (setup?.status === 'preflight') return preflightStop(S, setup.preflight)
    if (setup?.status === 'needs-commit') { S.pair.stop = pairNeedsCommit(setup.error); return pairResult(S) }
    if (setup?.status !== 'needs-user') break
    S.pair.stop = setup.error || 'Setup found conflicting requirements.'
    const stopped = await pairStop('setup', setup.questions, label)
    if (stopped) return stopped
    S.pair.setupAttempt++
  }
  if (!setup || setup.status === 'error' || !setup.runDir || !setup.runId || !setup.repoRoot || !/^[0-9a-f]{40,64}$/.test(setup.head || '')) {
    S.pair.stop = setup?.error || 'Setup did not return a run.'
    return pairResult(S, 'failed')
  }
  S.run = { runId: setup.runId, runDir: setup.runDir, repoRoot: setup.repoRoot, head: setup.head, room: `${setup.runDir}/room` }
  S.seats = [{ L: 'A', ...S.lineup[0], wt: `${S.run.runDir}/wt/A`, active: true }]
  if (((setup.dirty || []).length && !S.allowDirty) || setup.status === 'dirty') {
    S.pair.stop = 'Tracked working-tree changes are absent from worktrees based on HEAD. Commit or stash them, or explicitly set allowDirty.'
    return pairResult(S)
  }
  S.criteria = setup.criteria || []
  S.repositoryNotes = setup.repositoryNotes || ''
  S.verify = String(setup.verify || '').trim()
  if (!hostRuntime) {
    S.baselineOk = !S.verify || !!setup.baselinePasses
    S.baselineNote = S.baselineOk ? '' : oneLine(setup.baselineNote, 300) || 'no reason given'
  }
  S.refs = (setup.refs || []).filter(r => r.path?.startsWith(`${S.run.runDir}/refs/`))
  const lost = setupLosses(S, S.criteria, S.verify)
  if (!S.criteria.length || new Set(S.criteria.map(c => c.id)).size !== S.criteria.length || S.criteria.some(c => !c.id || !c.text) ||
      S.refs.length !== (setup.refs || []).length || planReferenceCount(S) < S.plan.length || lost.length) {
    S.pair.stop = `Setup omitted criteria, reference snapshots, or the requested verification command${lost.length ? `: it dropped ${lost.join('; ')}` : ''}.`
    return pairResult(S)
  }
  // Checked in the run against a stand-in, and by the user against the real thing before delivery.
  S.pair.liveChecks = []
  pairIngestLiveChecks(S, setup.liveChecks, 'setup')
  // A supplied criterion no evidence inside the run can meet would block readiness after all the
  // work, so the user rewrites or drops it before any author turn. Setup owns the criteria it
  // wrote: one it still lists goes to the author and reviewer to check by inspection, not to the user.
  const unverifiable = (setup.unverifiable || []).filter(u => String(u?.criterion || '').trim())
  const supplied = unverifiable.filter(u => u.origin !== 'written')
  for (const u of unverifiable.filter(u => u.origin === 'written'))
    S.repositoryNotes = `${S.repositoryNotes ? `${S.repositoryNotes}\n` : ''}Setup could not find a run-time check for ${u.criterion}, which it wrote: ${oneLine(u.reason, 300) || 'no reason given'}. Check it by inspecting the code and the plan, and say so in the ${pairDesigned(S) ? 'design' : 'handoff'}.`
  if (supplied.length) {
    const text = id => S.criteria.find(c => c.id === id)?.text
    S.pair.stop = `Setup found ${supplied.length === 1 ? 'a criterion' : 'criteria'} this run cannot verify: ${supplied.map(u => `${u.criterion} (${oneLine(u.reason, 300) || 'no reason given'})`).join('; ')}.`
    for (const u of supplied) S.notes.push(`Setup found ${u.criterion} unverifiable inside the run: ${oneLine(u.reason, 300) || 'no reason given'}.`)
    const stopped = await pairStop('criterion', supplied.map(u => ({ about: u.criterion,
      question: `${u.criterion}${text(u.criterion) ? ` ("${oneLine(text(u.criterion), 200)}")` : ''} cannot be verified inside the run: ${oneLine(u.reason, 300) || 'no reason given'}. Rewrite it so the run can check it, or drop it?` })), 'setup')
    if (stopped) return stopped
    if (!S.criteria.length) {
      const by = S.pair.decisions.some(d => d.kind === 'criterion' && d.drop && d.by === 'panel') ? S.pair.decisions.some(d => d.kind === 'criterion' && d.drop && d.by !== 'panel') ? 'The panel and the user' : 'The panel' : 'The user'
      S.pair.stop = `${by} dropped every acceptance criterion, so the run has nothing to check.`
      return pairResult(S)
    }
  }
  if (hostRuntime) {
    // Measured by the runner process, outside any model's sandbox, with no model turn. Setup's
    // baselinePasses and baselineNote are not used. The record stays out of S.pair.measurement, so
    // the review tag and version remain at base until the first code measurement.
    let base = null
    if (S.verify) {
      try {
        base = await hostRuntime.measure({ run: S.run, seat: 'A', label: 'base' })
      } catch (error) {
        if (fatalTurnError(error)) throw error
        base = { status: 'error', error: String(error?.message || error) }
      }
    }
    pairBaselineResult(S, base)
  }
  pairMilestone(pairSetupLine(S))
  return null
}

// Every stop that asks the user. Returns the stop's result, or null once the answers in
// clarifications settle every question at it and the run continues. Natively the stop is recorded
// first (worktree, snapshot ref), and a continuation is checked against that record just before
// it: a resume replays every turn before it from the session's cache, including this record. The
// runner's checkpoint validation does both jobs there.
async function pairStop(kind, items, label) {
  const p = S.pair
  let questions = pairAsk(S, kind, items, label)
  p.overrules = []
  const earlier = p.decisions.filter(d => d.by === 'panel').map(d => d.id)
  if (!questions.length) return pairResult(S, 'needs-user')
  // The panel answers what it can decide with confidence, and the run goes on; the rest go to the
  // user. Not at setup, before the run exists, nor at the design allowance, which it settles by
  // ruling on the findings (pairArbitrate).
  if (kind !== 'design' && kind !== 'setup' && pairArbiterDue(S, 'questions')) {
    questions = await pairSettle(questions, label, kind)
    if (!questions.length) return null
  }
  pairMilestone(pairQuestionsLine(S, kind, questions))
  const key = questions[0].id, tag = S.run ? pairReviewTag(S) : 'base', native = !hostRuntime && !!S.run
  const check = (prompt, turn) => ask(prompt, { label: `${turn} ${key}`, phase: 'Stop', schema: PAIR_RESUME_SCHEMA, model: 'haiku', effort: 'low', copies: true }, 'checker')
  if (native) {
    const record = await check(pairStopRecordPrompt(S, key, tag), 'stop')
    if (record?.status !== 'ok') {
      S.notes.push(`stop ${key}: the stop was not recorded (${oneLine(record?.reason || 'the transport returned nothing', 300)}), so it cannot continue in place.`)
      p.fallback = true
      return pairResult(S, 'needs-user')
    }
  }
  const taken = pairTakeAnswers(S, earlier)
  p.resumable = true
  // On the Codex host, the failed turns this run handled before the stop (a lens that returned
  // nothing) are committed now, with what they left on disk, before any later turn writes: a
  // resume then replays them instead of finding their files unrecorded.
  if (taken.state !== 'answered') hostRuntime?.commitHandled?.()
  if (taken.state === 'unanswered') return pairResult(S, 'needs-user')
  if (taken.state === 'incomplete') {
    // Stops again at once: no further turn, and no retro or record turn for this attempt.
    p.stop = pairAnswerMessage(taken, p.questions)
    p.skipRetro = true
    return pairResult(S, 'needs-user')
  }
  p.resumable = false
  if (native) {
    const verdict = await check(pairResumeCheckPrompt(S, key, tag, pairAnswersHash(S, [...taken.answered, ...(p.overrules || [])])), 'resume-check')
    if (verdict?.status !== 'ok') {
      p.stop = `The run cannot continue past ${key}: ${oneLine(verdict?.reason || 'the resume check returned nothing', 400)}`
      p.fallback = true
      return pairResult(S, 'blocked')
    }
  }
  pairApplyDecisions(S, taken.answered)
  pairMilestone(`The user answered ${questions.map(q => q.id).join(', ')}; the run continues.`)
  return null
}

// The panel rules on the blocking findings of a stuck run (pairArbiterDue): each judge blind, one
// after another, as the lenses run. Returns the record, or null when a judge returned nothing and
// the run stops as it would without the panel.
async function pairArbitrate(kind, label) {
  const p = S.pair, ids = pairBlocking(S).map(f => f.id)
  phase('Panel')
  const results = []
  for (const [i, m] of S.panel.entries()) results.push(await pairArbiterTurn(m, `${p.stage}-${i + 1}`, { kind, ids }))
  const record = { kind, stage: p.stage, label, ok: results.every(Boolean), rulings: [], grant: 0 }
  if (record.ok) {
    record.rulings = pairArbiterRulings(S, ids, results)
    pairApplyRulings(S, record.rulings, label)
    record.grant = pairArbiterGrant(S)
  } else S.notes.push(`The panel on ${label} returned no ruling from ${S.panel.filter((m, i) => !results[i]).map(m => m.name).join(' and ')}; the run stops as it would without the panel.`)
  p.arbitrations.push(record)
  pairMilestone(pairArbiterLine(S, record))
  return record.ok ? record : null
}

// The panel answers a stop's questions: the first judge proposes, the second checks. Applies the
// answers it settles as decisions (pairArbiterAnswers) and returns the questions left for the user.
async function pairSettle(questions, label, kind) {
  const p = S.pair, [proposer, checker] = S.panel, key = questions[0].id, stop = p.stop
  phase('Panel')
  const proposal = await pairArbiterTurn(proposer, `${key}-propose`, { questions })
  const check = proposal && await pairArbiterTurn(checker, `${key}-check`, { questions, check: true, proposal: proposal.answers || [] })
  const { answered, left } = proposal && check ? pairArbiterAnswers(S, questions, proposal, check)
    : { answered: [], left: questions.map(q => ({ ...q, why: 'the panel returned no usable answer', proposed: '' })) }
  // Only a settle that ends in a stop takes overrules: that stop is the one a resume continues, and
  // its answer hash covers them, so overruling an earlier stop's answer is refused, not replayed.
  const { user, panel } = left.length ? pairOverrule(S, questions, answered) : { user: [], panel: answered }
  p.overrules = user
  p.arbitrations.push({ kind: 'questions', stage: p.stage, label, ok: !!(proposal && check), answered: panel.map(a => a.id), ...(user.length ? { overruled: user.map(a => a.id) } : {}),
    left: left.map(({ id, why, proposed }) => ({ id, why, proposed })) })
  if (panel.length) pairApplyDecisions(S, panel, 'panel')
  if (user.length) pairApplyDecisions(S, user)
  p.questions = questions.filter(q => left.some(l => l.id === q.id))
  if (p.questions.length) p.stop = stop
  // Who asked comes first: when the panel settles them all, no other line says they were asked.
  pairMilestone(`${pairAsker(S, kind)} asked ${questions.map(q => q.id).join(', ')}; the panel ${answered.length ? `answered ${answered.map(a => `${a.id} (${pairBrief(a.answer, 160)})`).join('; ')}` : 'settled none of the questions'}` +
    `${left.length ? `${answered.length ? '; it left' : ', leaving'} ${left.map(q => q.id).join(', ')} for the user` : '; the run continues'}` +
    `${user.length ? `; the user's own answer overrules it on ${user.map(a => a.id).join(', ')}` : ''}.`)
  return p.questions
}

// One judge's turn (pairArbiterPrompt), in its own checkout of the reviewed version.
function pairArbiterTurn(m, slot, o) {
  const name = `arbiter-${slot}`, checkout = `${S.run.runDir}/snap/pair-review-${name}`
  const prompt = pairArbiterPrompt(S, m, name, checkout, o, m.vendor === 'claude' && !hostRuntime), tag = `panel ${slot}: ${m.key}`
  if (m.vendor === 'claude' && !hostRuntime) return ask(prompt, { label: tag, phase: 'Panel', schema: PAIR_ARBITER_SCHEMA, model: m.model, effort: m.effort }, 'panel', m.name)
  return externalTurn({ key: name, threadKey: name, configKey: `pair-arbiter-${panelKey(S, m)}`, fresh: true, vendor: m.vendor, model: m.model, effort: m.effort, role: 'panel', who: m.name,
    sandbox: 'workspace-write', cwd: checkout, writable: [`${S.run.room}/${name}`, `${S.run.runDir}/jobs`, `${S.run.runDir}/logs`],
    timeoutKind: 'panel', checkout: `A-${pairReviewTag(S)}`,
  }, prompt, PAIR_ARBITER_SCHEMA, tag, 'Panel')
}

function pairMilestone(line) { milestone(line, 'pair: ') }

// The process retro after a Pair run, standalone or as the factory's pair strategy, once setup has
// made a run. A factory run always records its facts; it gets the model retro only when retroWanted.
async function pairRetro(result) {
  if (!S.run || (!S.factory && !S.retro) || S.pair.skipRetro) return result
  const ready = result.final.readiness
  phase(retroWanted(S, { ready }) ? 'Retro' : 'Record')
  const retro = await runRetro({ outcome: null, W: null, endorsements: [], fixPass: false, ready, audit: null, reportMd: result.report.markdown })
  return { ...result, retro,
    forTheOrchestrator: result.forTheOrchestrator + (retro && retro.markdown ? ' Last, show retro.markdown as it is: notes on the workflow, not the user\'s project.' : '') }
}

// The implementation retro (rethink: true), before the process retro: the author looks back on the
// build, then a fresh challenger on the reviewer's model tests that against the code, and the panel
// rules on any defect the challenger shows. It never changes the result's readiness or snapshot; a
// defect that holds after the panel, or a rebuild verdict, holds delivery (final.deliveryHold). A
// failed turn is reported, not thrown. A rebuild is recommended to the user, never started.
// The run's turn or time budget running out in the retro ends the retro, not the reviewed result:
// the run is blocked on the budget as any budget stop is, the result keeps what review left and
// what the retro had, and a defect no panel ruled on stands and holds delivery.
async function pairRethink(result) {
  if (!pairRethinkDue(S, result)) return result
  const a = S.seats[0], label = 'pair-rethink'
  let stop = ''
  const within = async turn => {
    if (stop) return null
    try { return await turn() } catch (error) {
      if (error?.code !== 'RUN_LIMIT') throw error
      stop = error.message
      return null
    }
  }
  phase('Rethink')
  const prompt = pairRethinkPrompt(S, result, a.vendor === 'claude' && !hostRuntime)
  const author = await within(() => a.vendor === 'claude' && !hostRuntime
    ? ask(prompt, { label, phase: 'Rethink', schema: PAIR_RETHINK_SCHEMA, model: a.model, effort: a.effort }, 'author', a.name)
    : externalTurn({ key: label, threadKey: 'pair-author', configKey: 'pair-author', fresh: false, vendor: a.vendor,
      model: a.model, effort: a.effort, role: 'author', who: a.name, sandbox: 'workspace-write', cwd: a.wt,
      writable: [S.run.room, `${S.run.runDir}/jobs`, `${S.run.runDir}/logs`], timeoutKind: 'solve',
    }, prompt, PAIR_RETHINK_SCHEMA, label, 'Rethink'))
  let check = null
  if (author) {
    delete author.process
    pairMilestone(`${a.name} looked back on the build: ${author.recommendation}${author.rebuild ? ', and build it again' : ''}.`)
    // The challenger is a reviewer-side turn: it gets the reviewer's stand-in as a review does.
    check = await within(() => pairStandInTurn(S.auditors, 0, 'the reviewer', 'review rethink', r => {
      const checkout = `${S.run.runDir}/snap/pair-review-rethink${pairStandInSuffix(r)}`, cp = pairRethinkCheckPrompt(S, author, checkout, r.vendor === 'claude' && !hostRuntime)
      return r.vendor === 'claude' && !hostRuntime
        ? ask(cp, { label: 'review rethink', phase: 'Rethink', schema: PAIR_RETHINK_CHECK_SCHEMA, model: r.model, effort: r.effort }, 'reviewer', r.name)
        : externalTurn({ key: `review-rethink${pairStandInSuffix(r)}`, threadKey: `review-rethink${pairStandInSuffix(r)}`, configKey: 'pair-reviewer', fresh: true,
          vendor: r.vendor, model: r.model, effort: r.effort, role: 'reviewer', who: r.name,
          sandbox: 'workspace-write', cwd: checkout, writable: [`${S.run.room}/review-rethink`, `${S.run.runDir}/jobs`, `${S.run.runDir}/logs`],
          timeoutKind: 'audit', checkout: `A-${pairReviewTag(S)}`,
        }, cp, PAIR_RETHINK_CHECK_SCHEMA, 'review rethink', 'Rethink')
    }))
    if (!check && !stop) S.notes.push('The challenge of the implementation retro failed; the retro stands unchecked and recommends no rebuild.')
  } else if (!stop) S.notes.push('The implementation retro failed; the result is as the review left it.')
  // The panel rules on the challenger's defects: rulings only, with no review granted.
  const defects = pairRethinkDefects(check)
  let rulings = null
  if (pairRethinkPanelDue(S, defects)) {
    phase('Panel')
    rulings = []
    for (const [i, m] of S.panel.entries()) rulings.push(await within(() => pairArbiterTurn(m, `rethink-${i + 1}`, { kind: 'rethink', defects })))
    if (!stop && !rulings.every(Boolean)) S.notes.push(`The panel on the implementation retro's defects returned no ruling from ${S.panel.filter((m, i) => !rulings[i]).map(m => m.name).join(' and ')}; every defect stands and holds delivery.`)
  }
  if (stop) S.notes.push(`The run's budget ran out during the implementation retro (${stop}): ${!author ? 'the author\'s retro did not run' : !check ? 'the challenge did not run, so the retro stands unchecked' : 'the panel did not rule on the challenger\'s defects, so each one stands and holds delivery'}. The result is as the review left it.`)
  const rethink = pairRethinkRecord(S, author, check, rulings, stop), hold = pairDeliveryHold(S, rethink)
  if (check) pairMilestone(`${S.auditors[0].name} challenged the retro: ${check.recommendation}${check.rebuild ? ', and build it again' : ''}. Verdict: ${rethink.recommendation}${rethink.rebuild ? '; build it twice' : ''}.`)
  const held = rethink.defects.filter(d => d.holds)
  if (rethink.defects.length) pairMilestone(`The retro's challenge showed ${rethink.defects.length === 1 ? 'a defect' : `${rethink.defects.length} defects`} (${rethink.defects.map(d => d.id).join(', ')}); ` +
    (rethink.panel.status === 'ruled' ? `the panel upheld ${held.length ? held.map(d => d.id).join(', ') : 'none'}` : rethink.panel.status === 'failed' ? 'the panel returned no ruling, so every one stands'
      : rethink.panel.status === 'stopped' ? 'the budget ran out before the panel ruled, so every one stands' : 'with no panel, every one stands') +
    `${held.length ? ', which holds delivery' : ''}.`)
  if (stop) pairMilestone(`The budget ran out during the implementation retro: ${stop}`)
  if (hold.status === 'held') pairMilestone(`Delivery is held: ${plural(hold.reasons.length, 'reason')}, in final.deliveryHold.`)
  const guide = ' Show the "Implementation retro" section from report.markdown as it is: what the author would do differently, the challenger\'s view, and the panel\'s rulings on any defect.' + (stop
    ? ` The run's budget ran out during the implementation retro (stopReason), so the run is blocked on the budget, but the review's result stands as it was: final.readiness and final.snapshotRef are as review left them, and the retro records what it had (rethink.budgetStop). Tell the user the retro was cut short.` : '') + (hold.status === 'held'
    ? ' Delivery is held (final.deliveryHold.reasons; the result\'s readiness is as review left it): dark-factory apply and verify-delivery refuse this snapshot. Tell the user each reason. Have the defects fixed in a new run, or, only if the user decides to deliver this snapshot as it is, pass --accept-held to both apply and verify-delivery; the delivery result records it.' : '') + (rethink.defects.length && !held.length
    ? ' The challenger showed defects (rethink.defects) that the panel ruled do not hold delivery: show them and the rulings to the user, who may still want them fixed.' : '') + (rethink.rebuild
    ? ' Both recommend building it again, from the new spec in rethink.briefFile. Don\'t start the rebuild, apply this run\'s snapshot or clean up this run yourself: ask the user. The second build starts from the same base (HEAD as it is now) with /dark-factory:pair, the task "Build it again from scratch as the attached spec says" and plan: [rethink.briefFile], and reads this run\'s tests from final.snapshotRef; compare the two results with the user before delivering either.'
    : '')
  return { ...result, ...(stop ? { status: 'blocked', stopReason: stop } : {}), rethink, final: { ...result.final, deliveryHold: hold },
    ...(hold.status === 'held' && result.delivery?.status === 'pending' ? { delivery: { ...result.delivery, status: 'held' } } : {}),
    report: { ...result.report, markdown: `${result.report.markdown}\n\n${rethink.markdown}` },
    forTheOrchestrator: result.forTheOrchestrator + guide }
}

function pairAuthorTurn(label, correction = '') {
  const a = S.seats[0], prompt = pairAuthorPrompt(S, label, correction)
  const ph = S.pair.stage === 'design' ? 'Design' : 'Implement'
  if (a.vendor === 'claude' && !hostRuntime) return ask(prompt, {
    label, phase: ph, schema: PAIR_AUTHOR_SCHEMA, model: a.model, effort: a.effort,
  }, 'author', a.name)
  return externalTurn({ key: label, threadKey: 'pair-author', configKey: 'pair-author', fresh: false, vendor: a.vendor,
    model: a.model, effort: a.effort, role: 'author', who: a.name, sandbox: 'workspace-write', cwd: a.wt,
    writable: [S.run.room, `${S.run.runDir}/jobs`, `${S.run.runDir}/logs`], timeoutKind: 'solve',
  }, prompt, PAIR_AUTHOR_SCHEMA, label, ph)
}

// A correction goes to the seat that wrote the review. A stand-in that takes over at the correction
// did not write it, so it reviews the version afresh instead of repairing another model's review:
// the invalid review filed no findings, so nothing of it is lost.
function pairReviewTurn(label, correction = null) {
  return pairStandInTurn(S.auditors, 0, 'the reviewer', `review ${label.replace(/-corrected$/, '')}`, a => {
    const checkout = `${S.run.runDir}/snap/pair-review-${label}${pairStandInSuffix(a)}`
    const prompt = pairReviewPrompt(S, label, checkout, correction && correction.by === a.key ? correction : null, a.vendor === 'claude' && !hostRuntime)
    const ph = S.pair.stage === 'design' ? 'Review design' : 'Review code'
    if (a.vendor === 'claude' && !hostRuntime) return ask(prompt, {
      label: `review ${label}`, phase: ph, schema: PAIR_REVIEW_SCHEMA, model: a.model, effort: a.effort,
    }, 'reviewer', a.name)
    return externalTurn({ key: `review-${label}${pairStandInSuffix(a)}`, threadKey: `review-${label}${pairStandInSuffix(a)}`, configKey: 'pair-reviewer', fresh: true,
      vendor: a.vendor, model: a.model, effort: a.effort, role: 'reviewer', who: a.name,
      sandbox: 'workspace-write', cwd: checkout, writable: [`${S.run.room}/review-${label}`, `${S.run.runDir}/jobs`, `${S.run.runDir}/logs`],
      timeoutKind: 'audit', checkout: `A-${pairReviewTag(S)}`,
    }, prompt, PAIR_REVIEW_SCHEMA, `review ${label}`, ph)
  })
}

// A stand-in reviews in a checkout, job and thread of its own, on both hosts: a turn lost to quota
// partway may have left the replaced reviewer's checkout edited.
const pairStandInSuffix = a => a.standIn ? `-${a.key}` : ''

// Runs a reviewer-side turn, group[i] (the reviewer, the spec reviewer or a lens), as withStandIn
// runs a fresh-context role's: when the seat's vendor is out of quota, before the turn or because of
// it, its Claude stand-in (pairStandIn) takes the seat for the rest of the run, and the turn runs
// again on it with the same label, version and snapshot. A failed turn recorded no review and spent
// no budget, so the stand-in takes the review that failed and every later one. `from` names that
// turn for the notes, the run story and the report.
async function pairStandInTurn(group, i, role, from, turn) {
  const { res } = await standInTurn(S, group, i, m => {
    const r = pairStandIn(S, m, !!hostRuntime)
    if (!r) return null
    if (r.why) {
      const note = `No Claude model could stand in for ${m.name} as ${role} after ${VENDOR_NAME[m.vendor]}'s quota ran out: ${r.why}.`
      if (!S.notes.includes(note)) S.notes.push(note)
      return null
    }
    group[i] = r.seat
    const x = { role, replaced: m.name, by: r.seat.name, from, vendor: VENDOR_NAME[m.vendor], reason: S.exhausted[m.vendor] }
    ;(S.pair.standIns ||= []).push(x)
    S.notes.push(pairStandInLine(S, x))
    pairMilestone(pairStandInLine(S, x))
    return r.seat
  }, turn)
  return res
}

// The participants are named so the runner's Codex defaults (an Astra author) don't replace the
// Claude Code profile.
function pairCliPrompt() {
  const q = v => "'" + String(v).replace(/'/g, "'\\''") + "'"
  const { explain, ...rest } = S.raw
  const cliArgs = { ...rest, author: S.pairOptions.author.key, reviewer: S.pairOptions.reviewer.key }
  const cmd = `rm -f ARGS.out ARGS.log ARGS.exit; dark-factory-codex --workflow pair --brief --args-file ARGS${S.raw.repo ? ' --cwd ' + q(S.raw.repo) : ''}${transport.cli.resume ? ' --resume ' + q(transport.cli.resume) : ''} < /dev/null > ARGS.out 2> ARGS.log; echo $? > ARGS.exit`
  return `Run one Pair workflow on the shipped standalone runtime. You are only its transport: you do not work on the task.

Step 1. Write this JSON verbatim to a temporary file using your file tool. Below, ARGS stands for that file's absolute path. An earlier transport may have left ARGS.exit beside a file of the same name; the commands below ignore it:
${JSON.stringify(cliArgs)}

Step 2. Make one Bash call with run_in_background: true and dangerouslyDisableSandbox: true (the runner starts Claude and Codex CLIs, which can't run inside the Bash tool's sandbox), with ARGS replaced by the path:
${cmd}

Step 3. Wait for ARGS.exit to exist. Make one Bash call with timeout: 600000 and dangerouslyDisableSandbox: true:
for i in $(seq 1 110); do [ -s ARGS.exit ] && [ ARGS.exit -nt ARGS ] && break; sleep 5; done; cat ARGS.exit 2>/dev/null || echo running
If it prints "running", make the same call again; repeat until it prints an exit code. The run usually takes 15-60 minutes. Don't start the command again, don't use pgrep or other process checks, and don't wait any other way.

Step 4. Make one Bash call: cat ARGS.out
It prints one line of JSON. Return that line exactly as the result string: don't shorten, reformat or summarize it. If ARGS.out is empty or isn't JSON, set result to "" and put the exit code and the last 20 lines of ARGS.log in error.

Do not read or change the repository, review the work, or interpret the outcome: a blocked or needs-user result is a result, not a failure.`
}

async function pairCliRun() {
  phase('Pair')
  const relay = await agent(pairCliPrompt(), { model: 'sonnet', label: 'pair transport',
    schema: { type: 'object', properties: { result: { type: 'string' }, error: { type: 'string' } }, required: ['result', 'error'], additionalProperties: false } })
  if (!relay?.result) return { status: 'failed', error: relay?.error || 'Pair transport returned no result.' }
  let result
  try { result = JSON.parse(relay.result) } catch { return { status: 'failed', error: 'Pair transport returned output that is not the runner JSON.', output: relay.result.slice(0, 2000) } }
  // The runner's steps name its own --resume; from Claude Code the run continues through runtime "cli".
  if (result?.resumable === true && typeof result.resumeSteps === 'string' && result.hostRunDir) {
    const steps = pairResumeSteps(S, 'cli', result.hostRunDir, Array.isArray(result.questions) ? result.questions : [], result.final?.post || null)
    const guidance = typeof result.forTheOrchestrator === 'string' ? result.forTheOrchestrator : ''
    result.forTheOrchestrator = guidance.includes(result.resumeSteps) ? guidance.split(result.resumeSteps).join(steps) : `${steps} ${guidance}`.trim()
    result.resumeSteps = steps
  }
  return result
}
