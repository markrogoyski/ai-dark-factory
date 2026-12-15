![AI Dark Factory Logo](https://github.com/markrogoyski/ai-dark-factory/blob/main/docs/image/AIDarkFactoryLogo.png?raw=true)

# AI Dark Factory

**Autonomous agent workflows that plan and implement on their own, checked by independent multi-agent review that can span models from different vendors.**

Dark Factory is a workflow engine for Claude Code and Codex. Agents write the code, and other
agents check it: Claude Opus and Sonnet, Codex Astra, Gemini, or any model OpenRouter serves, and
most default lineups mix vendors. Every run works in its own git worktrees, reviewers start in
fresh contexts, the verification gate runs on a frozen snapshot, and code rather than a model
decides whether the result is ready. Nothing reaches your checkout until you deliver it.

## The Workflows

| Workflow | Use It For | What You Get Back | Rough Cost |
|---|---|---|---|
| [`factory`](docs/factory.md) | Any task, when you don't know how much review it needs. It picks the lightest process that fits and moves up if needed. | The finished result. | 8–52 turns, by tier. |
| [`pair`](docs/pair.md) | A scoped change that one agent should own. One author and one reviewer repeat until review passes. | A reviewed snapshot, or the open findings. | 12–17 turns, plus 2 that settle the goal. |
| [`council`](docs/council.md) | A subtle bug, a design with real trade-offs, or a problem with several plausible answers. Several seats solve it blind, then debate. | One converged result, or the scorecard's pick. | 30–50 turns, plus 2 that settle the goal. |
| [`ensemble`](docs/ensemble.md) | A task worth several attempts. Independent solvers each try it, and every attempt is reviewed. | Ranked candidates for you to pick or merge. | About 18 turns. |
| [`run-plan`](docs/run-plan.md) | A whole plan of tasks. Each goes through factory or pair and is committed once verified. | Local commits, parked questions, and a final acceptance check. | Per task. |
| [`groom`](docs/groom.md) | Getting a ticket ready before a run. A skill that loops with you; each pass runs the [`brief`](docs/groom.md#the-brief-workflow) workflow. | `TICKET.md` to paste into Jira. | 2 turns a pass, 1 on a groomed ticket. |

Factory, pair and council first settle the goal: a shaper writes the outcome and a fresh
challenger asks only what the repository can't settle. A [groomed ticket](docs/groom.md) gets
one re-check turn instead, and `--no-brief` skips the stage.

## How Each Workflow Works

Every run follows the same rules:

- **Isolated worktrees.** Each run works in its own git worktrees, and nothing reaches your
  checkout until you deliver it.
- **Fresh reviewers.** Each reviewer starts in a fresh context, without the author's session.
- **Other vendors, by default in Claude Code.** There the defaults put another vendor's model
  among a change's reviewers: a Claude author is checked by Codex or Gemini, and the reverse.
  Not everywhere: Ensemble's defaults use one vendor; on the Codex host, and in Run-plan on
  either host, Simple, the audits, spec review and panel default to Codex models (the council
  keeps an Opus seat, Pair an Opus reviewer); a Claude model stands in for the rest of a run
  when another vendor's quota runs out; and a lineup you choose mixes vendors only if you do.
  [Choosing the models](docs/models.md#defaults) lists each host's defaults.
- **Criteria first.** Setup writes the acceptance criteria before anyone starts.
- **Code decides readiness.** A neutral check runs the gate on a frozen snapshot. A change is
  ready only when every criterion is met, the checks pass and no blocker or major finding is
  open.

### Factory

**Solves:** you don't know how much process a task needs. Too little lets bugs through; too much
costs dozens of turns.

1. **Goal brief.** The goal is shaped and challenged.
2. **Intake.** An Opus agent reads the task and the code, then picks the lowest tier that
   plausibly suffices:
   - **Simple:** Sonnet implements and Codex reviews, with one fix pass.
   - **Fix:** a two-seat council.
   - **Feature:** two plans are written blind, debated, then built in up to 4 checked
     increments and audited.
   - **Architecture:** designs are written blind and debated. The result is a milestone plan,
     and nothing is built.
3. **Escalation.** It moves up only, on evidence: an oversized diff, an upheld design finding or
   a failing gate. The higher tier starts blind.

[More](docs/factory.md)

### Pair

**Solves:** a scoped change that one agent should own, reviewed before any code exists and
after every revision.

1. **Goal brief, setup and spec review.** One reviewer checks the criteria against the task.
2. **Design loop.** The author writes a design and a test contract. For every criterion, the
   reviewer names a plausible wrong implementation and the checks that reject it. This repeats
   until the design is approved.
3. **Code loop.** The author implements, the helper measures the snapshot, and a fresh reviewer
   reviews that exact snapshot. This repeats until no blocker or major finding is open.
4. **Polish.** Minor findings never block. They get one polish pass.

[More](docs/pair.md)

### Council

**Solves:** a subtle bug or a design with real trade-offs, where the obvious answer may be wrong
and one agent's first idea isn't trusted.

1. **Goal brief, setup and spec review.** Two reviewers attack the criteria before any seat
   starts.
2. **Blind round.** Opus, Sonnet, Codex and Gemini each solve the task alone.
3. **Neutral checks.** Each claim is ruled verified, refuted or fabricated on an evidence
   ledger.
4. **Debate.** Seats file findings, concede, adopt each other's ideas and vote. Consensus needs
   two-thirds of the seats across two vendors; otherwise a scorecard picks.
5. **Synthesis, ratification and audit.** The chosen author folds in the adopted ideas, the
   other seats endorse or object, and auditors who never saw the debate review the result.

[More](docs/council.md)

### Ensemble

**Solves:** you want to see several approaches before choosing, instead of agents arguing
until they agree.

1. **Setup.** One worktree per candidate.
2. **Blind solvers.** Four solvers each work alone under their own stance, such as minimal,
   root-cause, edge-cases or contrarian.
3. **Review.** Each candidate is measured and reviewed through two lenses.
4. **Compare.** An advisory comparison ranks the candidates and proposes a merge plan. You pick
   or merge.

[More](docs/ensemble.md)

### Run-plan

**Solves:** a whole multi-task plan built and committed without you supervising each task.

1. **Groom.** Every task gets one grooming pass, and all open questions are asked at once.
2. **Run tasks.** Each task runs in dependency order through factory or pair.
3. **Commit or park.** A ready task is applied, verified and committed locally. A blocked task
   parks, and the tasks that depend on it wait.
4. **Acceptance.** Once every task is done, a fresh council checks the integrated result.

[More](docs/run-plan.md)

### Groom

**Solves:** a ticket that allows two outcomes its owner would judge differently. Agents guess,
and the result passes every check while being the wrong thing.

1. **Shape.** A shaper writes the outcome, scope and examples.
2. **Challenge.** A fresh challenger tests the wording against the repository and asks only what
   the code can't settle.
3. **Verdict.** The pass returns `ready`, `needs-answers`, `needs-split` or `not-actionable`. The
   `groom` skill repeats it with you until the verdict is `ready`.

[More](docs/groom.md)

## Install

### Claude Code

In a session:

    /plugin marketplace add markrogoyski/ai-dark-factory
    /plugin install dark-factory@ai-dark-factory

Then add this permission to `~/.claude/settings.json` (a plugin can't grant it, and the relay
and vendor seats need it), and start a new session:

    "permissions": { "allow": [ "Bash(dark-factory:*)" ] }

The default lineups also use the [`codex`](https://github.com/openai/codex) and `agy`
(Antigravity) CLIs, each installed and logged in. Gemini seats also need
`"toolPermission": "proceed-in-sandbox"` in `~/.gemini/antigravity-cli/settings.json`. Without
those CLIs, pick Claude-only models (see the examples below).

### Codex

Clone the repository somewhere it can stay and link the skill into your project:

```sh
git clone https://github.com/markrogoyski/ai-dark-factory.git ~/ai-dark-factory
~/ai-dark-factory/install-codex.sh --repo /path/to/project
```

[Installing](docs/install.md) has the full requirements, why each setting is needed, and how to
update and uninstall.

## Examples

Run from a repository with a clean working tree.

### Small Change

Factory spends two turns on a clear goal before intake picks a tier. A shaper writes the outcome
and purpose. A fresh challenger asks only when the wording permits outcomes you would judge
differently and repository evidence cannot settle them. Use `--no-brief` to skip this stage.
This change goes to the Simple tier for one implementer and one reviewer.

    /dark-factory:factory Add a debug log line with the retry count in Fetcher::retry

### Scoped Feature

You have a scoped feature and want one agent to own it end to end. Pair drafts a design, gets
it reviewed, implements it, and fixes findings until the measured result passes review:

    /dark-factory:pair Implement the retry policy with jittered exponential backoff in HttpClient

### Tricky Bug

You have a bug where the obvious fix might be wrong. The council's seats investigate
independently, then debate until they agree:

    /dark-factory:council Fix the race condition that lets two workers claim the same job

### Several Approaches

You want to see several approaches before choosing. Ensemble returns ranked, cross-reviewed
candidates and leaves the choice to you:

    /dark-factory:ensemble Find why pagination skips the last item when the page size divides the total

### Groom a Ticket

You are writing a Jira story and want it ready before anyone runs it. The `groom` skill runs
the `brief` workflow on it in a checkout of the repository: a fresh challenger looks for wording
that allows outcomes you would judge differently, and you answer or edit until it is ready. You
get a `TICKET.md` to paste into Jira and to hand to a pair, council or factory run
([Groom](docs/groom.md)):

    /dark-factory:groom Groom the story in ~/notes/retry-log.md

### Whole Plan

You have a plan and want it built and committed task by task. Run-plan works the tasks in
dependency order and parks any that need your answer ([plan format](docs/run-plan.md)):

    /dark-factory:run-plan {planFile: "/absolute/path/plan.json", repo: "/path/to/project"}

### Claude Only

You only have Claude. Name the models:

    /dark-factory:pair --author opus --reviewer sonnet Implement the retry policy
    /dark-factory:council --seats opus,sonnet,fable Fix the race condition that lets two workers claim the same job

### Codex Only

You only have Codex. Name the seats:

    /dark-factory:council --seats astra,sol,luna Fix the race condition that lets two workers claim the same job

### In Codex

The same workflows go through one skill:

```text
$dark-factory Add a debug log line with the retry count in Fetcher::retry
$dark-factory --tier fix Find why the sync drops the last page
$dark-factory --workflow pair Implement the retry policy
$groom Groom the story in ~/notes/retry-log.md
```

## During a Run

In Claude Code, `/workflows` shows the running workflow's milestones as they happen. To follow it
from another terminal, run the helper's `watch` in the directory you started the workflow from. It
prints a line as each step starts and finishes, with a short summary of its result, and the run's
milestones when it ends:

    ~/.claude/plugins/cache/ai-dark-factory/dark-factory/*/bin/dark-factory watch

(From a clone installed with `./install.sh`, it's `plugins/dark-factory/bin/dark-factory watch`.)
In Codex, the runner already prints progress as it goes. See
[Following a run as it goes](docs/results.md#following-a-run-as-it-goes).

## After a Run

Each run returns a result with a `final.readiness`. A ready change stays in its worktree until
you deliver it with `dark-factory apply`, which stages the reviewed snapshot without committing,
and `dark-factory verify-delivery`, which checks the delivered bytes and reruns the gate in your
checkout. [Reading a result](docs/results.md) explains the statuses, and
[Verification and delivery](docs/verification-and-delivery.md) the commands.

## Documentation

Everything else is in [`docs/`](docs/README.md):

| | |
|---|---|
| **Workflows** | [Factory](docs/factory.md) · [Pair](docs/pair.md) · [Council](docs/council.md) · [Ensemble](docs/ensemble.md) · [Run-plan](docs/run-plan.md) · [Groom and brief](docs/groom.md) |
| **Using them** | [Installing](docs/install.md) · [Reading a result](docs/results.md) · [Choosing the models](docs/models.md) · [Running in Codex](docs/codex.md) · [Process controls and resume](docs/process-controls.md) · [Verification and delivery](docs/verification-and-delivery.md) |
| **Measuring and tuning** | [Evaluating process value](docs/evaluation.md) · [Process retro](docs/process-retro.md) |
| **Internals** | [Architecture](docs/architecture.md) · [Pinning the engine](docs/engine-pinning.md) · [Development](docs/development.md) · [Gotchas and troubleshooting](docs/gotchas.md) |
