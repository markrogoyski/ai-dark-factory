# Pair lenses: optional focused reviews

Prepared 2026-11-25, revised the same day after a Codex (Astra) review of the plan.

## Problem

Pair has one generalist reviewer in its loop. Its prompt asks for correctness, coverage,
regressions, races, numerics, the contract and the readings all at once, so it covers each one
lightly. A reviewer told to look only at performance, or only at security, finds things a
generalist skims past. Council (correctness and design auditors), Feature (plus a tests auditor)
and Architecture (grounding, sequencing, risk) already review through lenses. Pair doesn't, and
the user has no way to ask for one.

## Story

As the person starting `/pair`, I can say "implement the new search algorithm, and add a
performance review", or ask for performance and security reviews, or a design pass. Each
lens reviews the work once, through that lens only. What it finds goes through the same loop
as any other finding. Without lenses, a run is unchanged, byte for byte.

## Decisions

### Arguments

- `lenses`: an array of lens names, or of `{lens, model, effort}` objects, for example
  `["performance", "security"]` or `[{lens: "performance", model: "opus"}]`. The default is none.
  A string task may start with `--lenses performance,security`.
- The catalog is fixed: `performance`, `security`, `maintainability` (abstractions, simplicity,
  conventions: the "best practices and refactoring" pass) and `tests` (would the tests
  catch a break). An unknown or repeated name is an error that lists the catalog. A tuned
  prompt is what makes a lens find more than a generalist would, and free-text lenses can be
  added later if they are wanted.
- **Model.** Each lens runs on the Pair reviewer's model by default, so it keeps the reviewer's
  vendor independence from the author, at high effort. `model` and `effort` change that per lens.
- **Seats.** Lens seats join `S.auditors` after the main reviewer (`auditors[0]` stays the
  loop's reviewer), with `lens` set to their name. Vendor reachability, preflight,
  and the vendor list then include them with no further change. `executionPlan` (`--explain`)
  lists each lens, its model and the stages it runs at, since four reviewers on one model say
  little on their own.
- Factory's pair strategy refuses `lenses` for now (`factoryPairConfig` merges `raw.pair`, so
  without a guard they would reach Factory's Pair untested).

### When a lens runs: once per stage, after the main reviewer approves

- **Design stage** (a run with a design stage): when a design review would approve the design,
  every lens reviews the approved design and test contract before the run moves to code. This
  is where a performance or security lens matters most: the wrong algorithm or an unvalidated
  input path is cheap to change in a design and expensive to change after it is built.
- **Code stage:** when a code review finds the snapshot ready, and before the polish pass,
  every lens reviews the measured snapshot: the whole diff, the measurement record, and its
  own probes in its own checkout.
- The lenses of a stage run one after another (not in parallel: Codex's review of the
  implementation showed parallel lens turns swallowing run limits natively, holding back a
  checkpoint batch with a failure, and assigning stand-ins in completion order), all from the
  same pre-pass ledger. A lens whose vendor is out of quota is skipped like any failed lens,
  with no Claude stand-in, which a run pinned to its vendors could not admit. On the Codex host
  a resumable stop commits the failed turns the workflow handled before it
  (`commitHandled` in `checkpoint.mjs`), so a lens that failed just before a design-allowance
  stop doesn't leave its probe files unrecorded. Their findings get
  their IDs after every lens has returned, in the configured order, so a resumed run's
  questions name the same findings. Each lens has its own turn key, checkout and probe
  directory.
- Each lens runs **at most once per stage** for the whole run, as a cost cap. A return to
  design, or a later code round, does not run it again. A design revised after a code review
  sent the work back has had no lens review, and the report says which version each lens
  reviewed (label, version, snapshot ref).
- **After a lens pass, readiness is recomputed** before any branch is taken. A new blocker or
  major falls through the existing post-review logic once: stall detection, then the design
  allowance (whose question then names the lens findings, and whose `implement: true` carries
  them into code), then budget exhaustion. The lens pass never buys the design an extra round.
- Code lenses run before the polish pass starts. A polish that is set aside restores the lens
  minors with everything else.
- With `design: false`, lenses run at the code stage only.

### What happens to lens findings

- They go into the run's one findings ledger, as `P<n>` like any other finding, with
  `lens: "<name>"` and the stage. They follow the same severity rules: a blocker or major
  must name a concrete failure, or it is filed as minor.
- **A blocker or major lens finding takes the approval back.** At design, the run stays at the
  design stage. At code, readiness is blocked. Either way the loop continues as usual: the
  author fixes or disputes the finding, the helper measures the result, and the **main reviewer**
  resolves it (fixed after inspecting the fix, or refuted with evidence). So a lens's claim is
  also checked by a second, generalist review, which answers the earlier question of whether
  reviewer claims are verified. Re-reviews of lens findings count against `maxReviews`. The lens
  reviews themselves don't.
- **Closing a lens blocker or major needs reproduced evidence.** The main reviewer's note
  says to cite a probe and its result on the revised artifact, or to say concretely why the
  lens's argument fails. A bare "looks fixed" is not enough.
- **Minor lens findings** don't hold the work. At design they carry into code review. At code
  they join the polish pass with the main reviewer's minor findings.
- The main reviewer is told, only when the ledger holds a lens finding, that lens findings come
  from a focused review, that it resolves them like any other finding, and that it must not
  refile them. Without lenses, no prompt changes.

### The lens turn

- It is a fresh context, through the same transport as the main reviewer (a native Claude
  agent, or an external CLI turn in its own checkout). It gets the task, the decisions, the
  accepted readings, the design and contract, the stage's artifact, and the ledger (so it doesn't
  refile an open finding), plus its own lens text and a lens-specific bar for blocker and major.
- **Output:** `version`, `complete`, `summary`, `findings` (severity, statement, evidence,
  failure) and `suggestions`. It has no criteria assessments, resolutions, rulings, challenges
  or questions: those belong to the main reviewer.
- **Evidence by lens:**
  - Performance: a probe benchmark of base against the snapshot at representative input sizes,
    comparing ratios rather than absolute times, or a complexity argument tied to file:line,
    for a regression that matters on a plausible input. "Could be faster" with nothing
    measured is a suggestion.
  - Security: a concrete input that crosses a trust boundary the change reads from, what it
    reaches, and the impact.
  - Maintainability: the file:line it duplicates or ignores, or a traced next change, with a
    concrete maintenance consequence (a rule that will drift, a change that must touch many
    places). Duplication alone is minor.
  - Tests: at design, a plausible wrong implementation that passes every planned check. At
    code, for executable code, a mutation that survives, after checking that the intended test
    actually ran. A document deliverable is judged by its inspections.
- **Scope:** what the change introduced or touched, or what the task makes relevant. A problem
  that was already there and that the change doesn't touch is out of scope.
- **A failed or invalid lens turn** (nothing returned, an incomplete review, or the wrong
  version) gets a note and the run goes on without it. There is no correction turn. A single
  malformed finding is dropped with a note. A lens is extra assurance: a failed or invalid lens
  response never stops a run that is otherwise ready. The run's turn and time limits, and
  checkpoint errors, still stop it as they stop any turn.

### Reporting

- One story line per lens pass, for example "Performance lens by Codex Astra (code): 1 major
  (P7 ...)" or "no findings".
- The result gets `lenses: [{lens, model, stage, label, ok, summary, findings: [ids]}]`.
- "Points of interest" names lens findings and what became of them.
- A finding's `stage` stays `design` or `code`; its origin is a separate `lens` field (a
  synthetic stage would let a design major escape `pairBlocking`). The evaluation facts
  count lens findings separately (`lensFindings` by lens), derived from the ledger, so a bench
  can tell what the lenses found that the main reviewer didn't.

### Out of scope

- The native resume steps tell the orchestrator to pass a string task as `{task: <string>}`,
  which drops its leading flags (`--lenses`, and equally `--author` or `--no-design`). That
  predates lenses. Parsing flags out of an object's task was tried and reverted, because it
  rewrote literal tasks that start with `--`. The fix belongs in the resume steps.

- A lens re-check of its own findings. The main reviewer resolves them. If live runs show
  generalists accepting weak performance fixes, add a re-check then.
- Factory and run-plan passing `lenses` through. Factory's Pair takes Factory's args. Add the
  pass-through once Pair lenses have been tried live.
- Lenses chosen automatically from the task.

## Milestones

1. Config: parse `lenses` (array and flag), the catalog, lens seats in `S.auditors`, and
   `executionPlan`. Unit tests in `test/pair.mjs`.
2. Engine: a lens pass at design approval and at code readiness, the once-per-stage record,
   findings ingested into the ledger, readiness and the loop unchanged otherwise. Sim tests
   in `test/pair.mjs`: no lenses means byte-identical goldens; a lens finding blocks and the
   main reviewer closes it; a minor lens finding goes to polish; a lens failure doesn't stop
   the run; lenses run once per stage; there is no design pass with `design: false`; and the
   hosted and native transports both work.
3. Prompts: the lens prompt and the per-lens text, the main reviewer's lens note, and goldens
   for a lens run.
4. Reporting, docs (`docs/pair.md`, the meta `whenToUse`, the skill's argument list), and
   the evaluation facts.

## Measuring it

Seeded defects, not the revert-the-fix bench: plant an N+1 query, a quadratic loop on the main
path, and an unvalidated path join in small fixtures, then compare three runs on how many
defects each catches and at what cost: a plain Pair run, a Pair run with lenses, and a Pair run
with an extra generalist pass of the same cost. The third arm shows what specialisation adds
over simply reviewing again. This needs live runs, so it waits
for the user's go-ahead.
