# The factory

[Documentation index](README.md) · [Project README](../README.md)

`/dark-factory:factory` is the entry point when you don't know how much process a task needs. It
runs the cheapest process that plausibly suffices and hands the work up when the evidence says
that wasn't enough.

    /dark-factory:factory Add a debug log line with the retry count in Fetcher::retry
    /dark-factory:factory --tier fix Find why the sync drops the last page

| tier | what runs | rough cost |
|---|---|---|
| `simple` | Sonnet implements, the neutral check, Codex Astra reviews, at most one fix pass | 8–11 agent turns |
| `fix` | the council with two seats, Opus and Astra: blind attempts, debate, audit | 17–27 |
| `feature` | Opus and Astra plan it blind and debate the plans; the chosen plan's author builds it in checked increments; a three-lens audit | 27–42 |
| `architecture` | Opus, Astra and Sonnet design it blind and debate the designs; the chosen design's author writes a milestone plan; a three-lens review and one revision; nothing is built | 37–52 |

Models here are the Claude Code defaults; the Codex host has its own ([Choosing the models](models.md#defaults)).

Intake can also choose [Pair](pair.md) for a scoped implementation with one clear approach.
`strategy: "independent"` keeps the tier's process; `strategy: "pair"`, with
`pair: {author, reviewer, maxReviews, maxDesignReviews, spec, arbiter}`, asks for Pair, which reviews setup's
criteria before its first author turn like a standalone run ([Spec review](pair.md#spec-review);
`spec: false` inside `pair` skips it). The result reports tier and strategy separately. Passing `seats`, `simple`, `panel`, `spec`, `audit`, `roles` or `evidence` keeps
routing independent, and combining one with `strategy: "pair"` is rejected.

Pair's [lenses](pair.md#lenses) work here with `strategy: "pair"` only: `pair: {lenses: ["security"]}`,
top-level `lenses`, or `--strategy pair --lenses security` in a string task (one of these, not
both). Intake still reads the task and picks the tier, and Pair runs below Architecture whatever
strategy intake would have chosen; an Architecture or non-implement reading stops as any
`strategy: "pair"` run does. `lenses` without `strategy: "pair"` stops the run before its first
turn, because the simple, fix, feature and architecture tiers review through their own auditors:

```text
factory: lenses are Pair's focused reviews and run only with strategy: "pair" (--strategy pair), where Factory runs Pair, or in /dark-factory:pair. Factory's simple, fix, feature and architecture tiers review through their own auditors and take no lenses.
```

`--explain` and the result's `plan.lenses` list each lens, its model and stages, as for Pair.

Pair's [implementation retro](pair.md#implementation-retro) works the same way: with
`strategy: "pair"` only, as `rethink: true`, `pair: {rethink: true}`, or
`--strategy pair --rethink` in a string task (one of these, not both; `--rethink` on the Codex
runner's command line too). Factory's Pair runs the retro as a standalone Pair run does, and
Factory's result carries its `rethink` record, the report's "Implementation retro" section and
its [delivery hold](pair.md#implementation-retro) (`final.deliveryHold`, which `apply` and
`verify-delivery` enforce; the pair strategy's panel rules on the challenger's defects unless
`arbiter: false`); Factory never starts the second build. Factory's model retro runs only on a notable run (see
[Facts on every run](#facts-on-every-run)), so on a clean simple-tier run no process retro reads the
implementation retro; it is still in the report and the result, and `retro: true` has the model
retro read it. `rethink: false` is no rethink, and any other value that
is not true or false is refused. `rethink` without `strategy: "pair"` stops the run before its
first turn (before the goal brief and intake), whatever intake would have picked, because the
simple, fix, feature and architecture tiers have no implementation retro:

```text
factory: rethink is Pair's implementation retro and runs only with strategy: "pair" (--strategy pair), where Factory runs Pair, or in /dark-factory:pair. Factory's simple, fix, feature and architecture tiers take no rethink.
```

## Goal brief

The goal stage is shared with standalone [Pair](pair.md) and [council](council.md) runs and the
[`brief` workflow](groom.md#the-brief-workflow). [Groom](groom.md) has the full table; for
Factory:

| Task | What runs | Goal turns |
|---|---|---|
| `brief: false` / `--no-brief` | nothing | 0 |
| `brief: <path>`, and no `context`, `plan` documents, `criteria` or explicit `mode` | intake loads the brief | 0 |
| `brief: <path>` with any of those inputs | load it, then one re-check against the task and the inputs | 1 |
| a groomed ticket (ends with "Groomed by dark-factory" and parses) | parse it, then one re-check that also rules on every earlier decision | 1 |
| anything else | a shaper, then a fresh challenger | 2 |

Before intake selects a tier, a shaper reads the task as given, including a one-line chat goal.
It describes the outcome you will receive, its purpose, scope, non-goals, acceptance examples
and the evidence that will verify delivery. Testing, implementation and internal design are
explicitly delegated to the agents. Setup, authors and reviewers use the outcome and purpose
when the criteria leave a judgment call open.

A fresh challenger tries to find two outcomes that your wording permits and that you would
judge differently. It looks for an answer in the code, docs, git history, retros and available
issues. A clear task costs two turns before intake and proceeds with zero questions. If the
evidence leaves a real difference in outcome or acceptance, Factory returns `needs-user` before
routing. Each question in the batch includes both outcomes, a recommendation and what your
answer changes. For example, a missing-page report might call for a diagnosis or a shipped fix.

Resume with the original arguments and append answers such as
`{"id":"B1","answer":"Ship the pagination fix."}` to `clarifications`. Follow the result's
`resumeSteps` for your host. When the batch is complete, the shaper incorporates the decisions
and intake runs on the settled brief.

The result contains `brief` and `briefFile`, and **How the run went** includes the brief.
`--explain` produces the file and routing decision without starting tier work. To reuse a
settled brief, pass `{"task":"Fix pagination","brief":"/absolute/path/BRIEF.json"}` as workflow
arguments (an `--args-file` on the CLI). Both shaping turns are skipped. Adding `context`,
`plan`, `criteria` or a `mode` costs one re-check turn, since the brief doesn't cover them. Use
`--no-brief` or `brief: false` to go straight to intake. The standalone CLI's `--brief` switch
requests compact result output.

A [groomed ticket](groom.md#the-ticket) as the task skips the shaper. The re-check rules on each
of its decisions: `holds`, `superseded` or `obsolete`. Only those that hold bind the brief, and
**How the run went** lists the others. The run's own questions are still `B1`, `B2`, …, apart
from the ticket's `G` decisions. The result also returns `ticket`, the ticket as the run settled
it (your answers included), to update Jira with.

## Intake

A read-only Opus agent reads the task, any document it names and the code, and returns a tier,
a mode, its reasons and its signals (files touched, public API, across modules, test coverage,
ambiguity). It picks the lowest tier that plausibly suffices: too low costs a few turns, too high
dozens.

- An ambiguous request is never Simple.
- Simple and Feature are for changes only: an investigation goes to fix, a design to architecture.
- One connected piece of work too big for one feature (over about 4 increments, or a design
  decision to settle first) goes to architecture.

It can also stop the run before tier setup:

| status | when | you then |
|---|---|---|
| `needs-plan` | the task depends on a document intake can't find | supply it via `plan` |
| `needs-split` | the task bundles standalone work (a checklist, fixes with separate causes, one commit per item) | the main session asks once: run each listed piece as its own factory run, in order, committing each before the next (every run starts from HEAD), or rerun with `noSplit: true` |
| `needs-tier` | you pinned a tier (`tier`, or `--tier` at the start of a string task) and intake, which runs blind to the pin, would pick another | the main session asks once: rerun with `tierConfirmed: true` to keep yours, or with intake's tier |

`needs-split` lists each piece as a self-contained task with an estimated tier and the pieces it
builds on; each gets its own intake, so those tiers aren't pinned. A kept tier is where the run
starts, not a ceiling.

## Escalation

Automatic, upward only, in the same run. Simple hands the work up when:

| trigger | when | to |
|---|---|---|
| `too-big` | the implementer says it isn't a simple change | its tier (fix or feature) |
| `over-budget` | the round-0 change exceeds `maxLines` (200) changed lines or `maxFiles` (8) files | feature |
| `design-finding` | the panel upholds a blocker or major judgment finding about the approach | feature, before any fix |
| `verify-failed`, `blocked` | after the fix pass, the verification command still fails, or the result is blocked (including a criterion judged only partly met) | fix |

Feature hands the work to architecture, before anything is built, when its chosen plan lists more
than 4 increments (`too-many-increments`).

A failed agent never escalates. The higher tier runs its own setup and starts blind: its seats
are told why (upheld findings, failing tests, failing tail) but not shown the earlier change or
plan. The result is the higher tier's; its report opens with "Escalated from Simple" (or
Feature), and a run handed up twice reports both steps.

## Simple

It reuses the council's machinery: setup (1–3 criteria, one worktree), the neutral checker, the
audit with a single `review` lens (IDs `XR1`, `TXR1`), the panel for blocker and major findings,
and one fix pass, which a failing verification command also earns. Every repair gets a fresh
independent review as well as the neutral check, whose gate result for that snapshot the reviewer
gets instead of rerunning the gate. `repair: {maxPasses: 2}` allows a second pass (see
[Process controls](process-controls.md#repairs)). "How the run went" lists each review item with
its ruling and each repair pass (addressed and declined).

`simple: {implementer, reviewer, maxLines, maxFiles}` changes the tier. Every
`/dark-factory:council` argument passes through to the council tiers.

## Feature

It spends its independence on the plans, where it is cheap, and builds once.

1. **Setup and spec review**, as in the council, with two seats (Opus and Astra) unless you pass
   `seats`.
2. **Plans, blind.** Each seat writes a plan, not code: approach and alternatives, changes file by
   file, how each criterion will be met and tested, risks, and at most 4 increments, each leaving
   the verification command passing. Claims about existing code cite file:line; the checkers
   verify them.
3. **Debate** with the council's rounds, votes and scorecard. Findings are plan defects: a step
   relying on code that isn't there, an uncovered criterion, an increment that would break the
   suite.
4. **Final plan.** The chosen plan's author merges in the best of the others (credited). There is
   no ratification; the audit reviews the change itself.
5. **Build.** The same author builds in its worktree, one increment per turn, each followed by the
   neutral check (snapshot `inc<N>`, the verification command, its claims). Failing checks, an
   empty turn and standing findings go into the next turn's prompt.
6. **Audit** through three lenses: correctness (Codex Astra), design (Claude Opus) and **tests**
   (Claude Sonnet, IDs `XT1`, `TXT1`), which mutates the change to find behaviour no test would
   catch; `audit: {tests: 'haiku'}` swaps it. Then the council's one fix pass (a failing
   verification command also earns it) and the auditors' re-review. What still stands after that
   gets [a second fix pass](#second-audit-fix-pass).
   The auditors run in parallel, so they don't each rerun the gate: they get the neutral checker's
   measurement of the snapshot they review, and the re-review that of the fixed version
   ([who runs the gate](verification-and-delivery.md#the-verification-gate)).

The report covers the plan chosen and why, the debate, the build by increment, and the audit. A
Simple run handed up to feature runs this flow.

## Second audit fix pass

In the fix, feature and architecture tiers, the audit's single fix pass used to end the run blocked
on whatever still stood afterwards: a major the re-review raised and the panel upheld, or a finding
the fix didn't mend. The factory now gives the author one more pass, for exactly those items (and
any failing test or verification command), and the neutral verifier checks each item against the
new version (round `L`, snapshot `refix`). `/council`
keeps its single pass; `arbiter: false` (`--no-arbiter`) keeps it in the factory too, and also turns
off [Pair's panel](pair.md#the-panel) under `strategy: "pair"`.

In the fix and feature tiers, one fresh auditor then reviews that pass (round `M`, `room/refixreview/`):
the correctness auditor, or another auditor when correctness shares a vendor with whoever made the
pass. It reads only what the pass changed (its delta from the `final3` snapshot) and whether each
item it was for is fixed, and it gets the neutral check's gate result for `refix` instead of
rerunning the gate. No fix follows, so the loop still ends there:

| the review | the run |
|---|---|
| finds nothing, or only minor or judgment findings (reported, never adjudicated) | ready, if nothing else stands |
| finds a blocker or major fact (including an item not fixed after all) | the panel rules on it: upheld, the run ends blocked on it; refuted, it is reported and doesn't block; split, the run is incomplete |
| returns nothing, or the panel can't rule | incomplete |
| isn't run, because the pass changed nothing (an empty delta, or the same tree) | the items it was for still stand, even where the neutral check ruled them fixed on the same bytes |

It costs one auditor turn, and two panel turns when it finds a blocker or major. The review runs only
where the second pass does, so `arbiter: false` turns both off. The Architecture tier's second
revision gets no such review: it builds nothing, and each milestone's own run reviews what it
builds, with the plan's open findings in its args.

## Architecture

For a request for a design or plan, and for one connected piece of work too big for one feature.
It builds nothing: it hands back milestones, each ready to be a factory run of its own.

1. **Setup and spec review**, as in the council, in design mode: the criteria say what the design
   must cover and decide. Three seats (Opus, Astra, Sonnet) unless you pass `seats`; design is
   where diversity has paid off.
2. **Designs, blind**, each ending in milestones: each reviewable and committable alone, leaving
   the system working, and small enough for one feature build (at most 4 increments). Claims about
   code cite file:line, and the checkers verify them.
3. **Debate** on the designs. Findings are design defects: code that isn't there, an uncovered
   criterion, a milestone that leaves the system broken or needs what only a later one delivers.
4. **Milestone plan.** The chosen design's author merges in the best of the others (credited) and
   lists at most 8 milestones, each with a title, a self-contained task, draft criteria, the
   earlier milestones it builds on, a tier (simple or feature), and what works once it lands.
   A plan that lists more keeps every milestone, and the report says so. A milestone with no task
   is left out: the ones after it are renumbered, a dependency on it becomes one on what it built
   on, and the review's findings, numbered as the author's post numbers them, still land on the
   milestone they name. Each milestone's task, criteria and what works, and the run's own task,
   reach its `args` and the run-plan export whole; only the report shortens them. Criteria are
   single lines: whitespace in one, newlines included, is collapsed and every word kept. A
   multi-line task (a groomed ticket) is quoted at the end of each milestone's task, so its
   headings and bullets read as the request's. When the change itself was asked for, your own
   criteria go in each milestone's task too, labelled as the whole work's, not the milestone's.
   There is no ratification; the review checks the plan.
5. **Review** by reviewers who never saw the debate:

   | lens | model | IDs | question |
   |---|---|---|---|
   | grounding | Codex Astra | `XG1` | does the plan match the code as it is |
   | sequencing | Claude Opus | `XS1` | does each milestone leave the system working; are order, dependencies and sizes sound |
   | risk and alternatives | Gemini Hydrogen | `XK1` | what could sink it; is a design the council didn't choose better, for the plan or one milestone |

   Reviewers read the plan and the repository, write nothing, and say which milestone each
   finding concerns. Only the risk lens reads the other designs. A reviewer that fails costs a gap
   in the review, not the run. `audit: {risk: 'sonnet'}` swaps the risk lens; the preflight stops
   the run if `agy` can't start. Then the audit's triage, one revision by the author, and the
   reviewers' re-review.
6. **Result.** `milestones[]`, each with the review findings still open against it and `args` for
   its own run: its task with the draft criteria, those findings and (when the change was asked
   for) your criteria for the whole work, the final design as its `plan` document, its tier,
   `tierConfirmed: true` and `noSplit: true`.
7. **Run-plan export.** The same milestones as a [run-plan](run-plan.md) plan, in `runPlan`:

   | field | what it holds |
   |---|---|
   | `plan` | the plan: one Factory task per milestone (`m1`, `m2`, ...), each with its milestone's task, `after` mapped to task IDs, its tier with `tierConfirmed` and `noSplit`, and its draft criteria as the task's criteria (what works once it lands when it lists none); the final design (and the run's own `plan` documents) in `defaults.plan`; a final acceptance with the run's verification command, a criterion that it delivers the request as the design describes (with your own criteria when the change was asked for), and the request quoted whole in `acceptance.args.context`; `limits` sized from the milestones (below) |
   | `valid` | run-plan's own validator accepts the plan, checked in the run |
   | `error` | why run-plan would refuse it (for example, no verification command, or a milestone with neither criteria nor a working state), or why it wasn't saved |
   | `planFile` | where a small turn saved a valid plan: `run-plan.json` in the room, beside the design; empty when it is invalid or wasn't saved |
   | `launchFile` | where to copy it before launching, `<repo>/architecture-<runId>.plan.json`: run-plan reads a plan only from inside the repository and outside `.council` |

   The report's milestone plan names the file, or why there is none. The main session shows the
   milestones and offers two ways to build them, and the user picks: one at a time with Factory,
   in order, committing each before the next; or the whole plan in one run-plan run (copy
   `planFile` to `launchFile`, then `/dark-factory:run-plan` with that file), which commits each
   verified task itself. Nothing starts or chains unasked.

   The plan's `limits` are derived from the documented turn ranges, each at its high end with half
   again as headroom: a simple milestone 17 turns (8–11), a feature milestone 63 (27–42; live
   feature runs took 46–59), each task's grooming pass 3 (2), the final acceptance council 75
   (30–50). `maxTurns` adds every milestone and its grooming pass to the acceptance once;
   `taskMaxTurns` is the largest single task, so 75 whenever the acceptance is the largest.
   Minutes are 3 a turn (live runs took about 1.7–3.0), and `maxAttempts` stays 2. One simple and
   two feature milestones get 227 turns and 681 minutes in all, 75 turns and 225 minutes a task. A
   retried attempt isn't budgeted; edit `limits` in the copy before launching, or raise them on
   resume with `extendLimits`. Keep the run directory until the
   milestones are done (`cleanup` without `--all` keeps the room), since each milestone run reads
   the design from it, and run-plan freezes it by hash.

## Facts on every run

Each run's retro payload carries a JSON facts block: tier and how it was chosen, intake's
signals, each escalation step, readiness, turns by role, review findings, milestone count
(architecture), and hints the tier was too high (seats that agreed blind, a clean audit on a small
diff).

The model retro runs only on notable runs: every council tier, an escalation, an overruled
intake, a result that isn't ready, a fabrication or a relay failure. A clean Simple run instead
gets a Haiku turn that saves the facts (`dark-factory retro --facts-only`).
`dark-factory retro --summary` tallies `retros/*.facts.json` by starting tier, which is what the
intake rubric is tuned from.
