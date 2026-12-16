# Run-plan: execute a plan across runs

[Documentation index](README.md) · [Project README](../README.md)

`run-plan` executes a suite of features or defects sequentially through Factory or Pair. Each task
gets fresh sessions, its own worktrees and the usual review and readiness gates. A successful task
is applied, checked with `verify-delivery`, and committed with its progress record; requesting a
plan run authorizes those local commits. Use a checkout with clean tracked files on the intended
feature branch. The run never publishes, deploys or switches branches.

```text
  plan.json (bytes frozen)         state: .council/run-plan-<id>/state.json
     |
  one grooming pass per task (fresh plan runs) --> open questions: blocked, all asked at once
     |
  +-> next eligible task (dependencies done, attempts and budget left); reserve its turns and time
  |      |
  |   a Factory or Pair run: fresh sessions, its own worktrees, review and readiness
  |      |-- ready ---> apply -> verify-delivery -> commit code + progress
  |      |              (a failed check or commit hook rolls back and parks)
  |      |-- failed run, attempts left --> tried again
  |      '-- needs-user / needs-tier / needs-split / not ready / rebuild / defects --> parked; dependents wait
  +------'
  no eligible task left:
     every task done --> acceptance: acceptance.verify, then a fresh council investigation
                         on the integrated revision; both must pass
     otherwise -------> incomplete: answer the parked tasks, rerun the same command
```

## The plan file

It may stay untracked: its bytes are frozen for the run and progress is kept in `state.json`. A
tracked plan also has its `progress` field committed with each task.

```json
{
  "version": 1,
  "id": "retry-policy",
  "decisions": ["Preserve the existing public API."],
  "limits": {
    "maxTurns": 200,
    "maxRunMin": 120,
    "maxAttempts": 2,
    "taskMaxTurns": 50,
    "taskMaxRunMin": 30
  },
  "defaults": {"verify": "make check", "retro": false},
  "tasks": [
    {
      "id": "policy",
      "task": "Implement the retry policy with bounded exponential backoff.",
      "criteria": ["Retries stop at the configured limit.", "Backoff is bounded."],
      "workflow": "pair",
      "args": {"author": "sol", "reviewer": "astra"}
    },
    {
      "id": "integration",
      "task": "Use the retry policy in the fetcher.",
      "after": ["policy"],
      "criteria": ["Transient fetch failures retry using the configured policy."]
    }
  ],
  "acceptance": {
    "verify": "make check",
    "criteria": ["The fetcher and retry policy work together without API regressions."]
  }
}
```

- `workflow` defaults to `factory`.
- Task IDs are stable. `after` dependencies can appear in any order; missing IDs and cycles are
  rejected.
- Each task and the final acceptance need explicit criteria. A criterion is one line: whitespace in
  one, newlines included, is collapsed to single spaces when it is handed to a task's run, its
  grooming pass or the acceptance, since their setups list each criterion as one bullet.
- The `limits` shown are the defaults. They count workflow model turns (including failed and
  explicit recovery turns, not retries inside a provider's CLI helper) and minutes. They are
  execution limits, not dollar forecasts.
- Final acceptance runs `acceptance.verify`, then a fresh Council investigation; both must pass on
  the integrated revision. Its model options go in `acceptance.args`.
- Pair's [lenses](pair.md#lenses) go in task or default args: `lenses` for a `pair` task (a
  `pair: {lenses}` there is read the same way), and `lenses` or `pair: {lenses}` with
  `strategy: "pair"` for a Factory task. A plan that would hand them to a council (a Factory task
  without `strategy: "pair"`, or `acceptance.args`) is rejected when it is loaded; the final
  acceptance drops lenses from the defaults.
- Pair's [implementation retro](pair.md#implementation-retro) goes there the same way: `rethink`
  (true or false) for a `pair` task (or `pair: {rethink}`), and `rethink` or `pair: {rethink}`
  with `strategy: "pair"` for a Factory task. A Factory task that would run it without
  `strategy: "pair"` is rejected when the plan is loaded, and so is `rethink` in
  `acceptance.args`, even false; the final acceptance drops rethink from the defaults. Its
  turns (two, and the panel's two when the challenger shows a defect) count toward the task's
  `taskMaxTurns`. A task whose retro recommends a rebuild, or whose retro challenger showed a
  defect the panel upheld, is [parked, not committed](#parked-tasks-answers-and-resume).
- Reference documents named in task or default `plan` options are frozen by hash; changes
  invalidate resume. Don't reference the plan file itself.
- `tierConfirmed` and `noSplit` (true or false) keep a Factory task on its `tier`, as one task,
  the way an Architecture milestone's own run does; Pair tasks and the final acceptance drop them.
- An [Architecture result](factory.md#architecture) carries its milestones as a plan already
  (`runPlan`): one Factory task per milestone (`m1`, `m2`, ...) with its dependencies, confirmed
  tier and criteria, the reviewed design as a reference, and a final acceptance with the run's
  verification command, checked by this validator in that run. Its acceptance criteria are single
  lines that point at the request, which `acceptance.args.context` quotes whole. Copy
  `runPlan.planFile` to `runPlan.launchFile` (inside the repository, outside `.council`) and run
  that. Its `limits` are sized from the milestones' tiers and count, at the high end of each tier's
  documented turn range with half again as headroom, 3 minutes a turn
  ([how](factory.md#architecture)); edit them in the copy before launching.

## Running it

```text
$dark-factory --workflow run-plan --plan-file /absolute/path/plan.json
```

Or run the shipped CLI directly:

```sh
node plugins/dark-factory/bin/dark-factory-codex --workflow run-plan --cwd /path/to/project --plan-file /path/to/project/plan.json
```

In Claude Code, invoke `/dark-factory:run-plan` with
`{planFile: "/absolute/path/plan.json", repo: "/path/to/project"}`; a transport turn launches the
same standalone controller. Plan runs use its Codex model profile on both hosts; explicit
participants in task or default args override it. Node, Python, Git and the selected
authenticated CLIs are required.

Each task gets a snapshot of settled decisions, answers, and pointers to accepted designs and
final posts, not earlier conversations. Routine implementation choices stay with the task agents;
scope changes and conflicting requirements must become questions. Factory's specification review
uses `ask`; when intake selects Pair, that doesn't force a council.

## Grooming before the first task

A fresh plan run first gives every task one [`brief`](groom.md#the-brief-workflow) pass at the
plan's starting revision, through the shipped runner, before any task runs. Each pass reads the
task text, its criteria and the `context` and `plan` documents from `defaults` and the task's
`args`, and runs on their `roles.intake` (default: the runner's intake model). Acceptance isn't
groomed. Set top-level `"groom": false` to skip the pass.

The pass surfaces questions early; it settles nothing for later tasks. A ready task runs with its
groomed ticket as its task, and its own run re-checks the ticket at its execution revision, after
its dependencies have landed, so a decision that no longer holds comes back as a question.

| verdict | the task |
|---|---|
| `ready` | runs with its ticket |
| `needs-answers` | waits; the plan stops before any task runs |
| `needs-split`, `not-actionable`, or a failed pass | runs as written, noted in the report; its own goal stage judges it |

If any task has open questions, the result is `blocked` with every question from every task in
`questions` (each with its `task` and `id`), also listed under **How the plan went**. Answer them
all at once, keyed by task and question ID:

```json
{
  "planFile": "/absolute/path/plan.json",
  "answers": {
    "policy": {"decisions": {"G1": "Retry only idempotent requests.", "G2": "Keep the current limit."}},
    "integration": {"decisions": {"G1": "Log each retry."}}
  }
}
```

A task whose questions all have answers resumes its brief run with them and gets its settled
ticket; one with a question still unanswered stays open, and the plan stops again. An answer is
kept as given: repeating it changes nothing, and a different one is refused.

Each pass is reserved and settled like an attempt (it counts no attempt): it reserves up to
`taskMaxTurns` and `taskMaxRunMin` and settles to measured usage, a resumed pass is charged only
its new turns, and an interrupted pass keeps its full reservation. An interrupted pass is rerun;
after `maxAttempts` interruptions the task runs as written. A plan run started before this
feature, with tasks already attempted, skips the pass.

## Parked tasks, answers and resume

`needs-tier`, `needs-split`, `needs-user`, unresolved readiness and exhausted attempts park the
task with its result; dependents wait while independent tasks continue. Transport failures retry
only within the attempt and run-plan limits. With no eligible task left, the result is incomplete.

A ready task whose [implementation retro](pair.md#implementation-retro) recommends building it
twice (the author and the challenger both asked for a rebuild) is parked too, not committed, so no
task builds on a structure both judged worth redoing. Its question gives the verdict and the
rebuild spec (`rethink.briefFile`), and its result keeps the reviewed snapshot for you to inspect.
An answer reruns it as a new attempt with the spec added to its `plan` and told to build the task
from scratch as the spec says; to rerun from the original task instead, say so in the answer.
Either way a kept first build costs a rerun, and the rerun gets its own implementation retro. With
the default two attempts, a rerun that asks for a rebuild again stays parked.

A ready task whose retro challenger showed defects that review missed (`rethink.defects`) is parked
the same way when any of them holds: the panel upheld it, or no panel ruled on it (`arbiter:
false`, or a judge returned nothing). Its readiness does not count them, but its result's
`final.deliveryHold` does. A defect the panel dismissed or made minor neither parks the task nor
reaches the rerun. The question lists the defects that hold; an answer reruns the task with them
in its context, told to make sure the new build does not have them (and still from the rebuild
spec, if an earlier attempt gave one). The rerun builds the task again from the plan's revision,
not from the parked snapshot.

Run-plan never delivers a held result (`final.deliveryHold.status: held`) and never passes
`--accept-held`: any held task parks, with the hold's reasons in its question when they come from
neither a rebuild nor a defect.

Repeat the same invocation to resume (run-plan doesn't use `--resume`). Answer parked tasks with
`--args-file`:

```json
{
  "planFile": "/absolute/path/plan.json",
  "answers": {
    "integration": {"answer": "Keep the existing retry API and use the feature tier.", "tier": "feature"}
  }
}
```

- An answer is a string or `{answer, tier?, noSplit?}`, or `{decisions: {G1: "…"}}` for
  [grooming questions](#grooming-before-the-first-task).
- A split proposal can be kept as one task with `noSplit: true`. A different decomposition or
  changed requirements need a revised plan with a new ID; the plan is immutable once started.
- A parked task stays idle until an answer requests a retry within its remaining limits. Answers
  never reset attempts or budgets, and are rejected once attempts are exhausted. The default two
  attempts allow one answered retry.

To raise limits on resume, keep the plan unchanged and add `extendLimits`:

```json
{
  "planFile": "/absolute/path/plan.json",
  "extendLimits": {
    "reason": "Allow the reviewed implementation to finish verification.",
    "limits": {"maxRunMin": 240, "taskMaxRunMin": 90, "maxAttempts": 3}
  },
  "answers": {"policy": "Retry with the increased allowance."}
}
```

Limits may only increase. The journal records the reason, old and new limits and prior usage;
spent time, turns and attempts stay charged. New limits apply to later attempts, not a running
child. The deadline stays a hard cap, including audits; intake sees it and can warn when the
process is unlikely to fit.

## The result

`report.markdown` ("How the plan went") lists every task (done with attempts and commit, parked
with its question, waiting on a dependency, or not started), then final acceptance, the budget
used, and the path to each task's own result. The runner logs each task as it finishes and passes
on each child run's progress lines.

A committed Pair task can leave [live checks](pair.md#live-checks) pending: criteria its run
checked only against a stand-in. They appear with their task IDs in `liveChecks` and
`final.readiness.liveChecks`, and change no commit, park or readiness state; run them before
relying on the plan.

Final acceptance checks the settled criteria without a new specification review; its Council must
return ready with every criterion met on the integrated repository. A failure is parked for
inspection; the run never invents repair scope or weakens criteria.

## Commits, state and budgets

- **Commits.** For tracked plans, completed code and the controller-owned `progress` field share
  a commit with `Factory-Plan` and `Factory-Task` trailers.
- **State.** `.council/run-plan-ID/state.json` retains unsuccessful attempts, questions, decisions
  and budget accounting, plus the engine's package digest and each task's base commit. Keep it
  and the child-run evidence.
- **Plugin updates.** Resuming after one is refused: finish the plan with the plugin that started
  it, or start a new plan. Older journals without the digest resume with a warning. When the
  engine lives inside the target repository, its digest follows the plan's own commits, so a
  change only warns; use a frozen export.
- **Budgets.** Before launching, the controller reserves an attempt's allowed turns and time. The
  task's runner gets the time in whole minutes and stops itself at that deadline with its result
  (blocked, so the task parks, unless review had finished and only the process retro was cut
  short); the controller stops a runner still running a minute later. A completed attempt settles to measured usage; an
  interrupted one keeps its full reservation, so restarting can't replenish the budget.
  Interrupted delivery reserves extra verification time before retrying; if none remains, the task
  is rolled back and parked. Time between completed invocations isn't charged.

## Interruption and recovery

There is no background supervisor: an interrupted run is resumable, but stops when its host closes.

- Recovery recognizes an exact prepared delivery or its completed commit.
- A failed delivery check or rejected commit hook restores the recorded base and parks the task,
  charging that attempt once. Rollback removes only the recorded delivery bytes; unexpected edits
  are preserved.
- Unexpected edits, a changed HEAD, branch or requirements, or a still-running child stop recovery
  with a diagnostic.
- Other interrupted tasks are parked with artifacts retained; an answer can retry them if attempts
  remain. Child checkpoints are validated as strictly as any other resume.

## Untracked control files

Untracked plans, named reference documents and root-level agent instruction files (`CLAUDE.md`,
`CLAUDE.local.md`, `AGENTS.md`, `GEMINI.md`) are allowed without committing or excluding them.
Their bytes are frozen and checked on resume, they are never staged or rewritten, and a task
can't overwrite them. Tracked edits and unrelated untracked files still stop the run.
