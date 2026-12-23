# Atelier

**Build software with coding agents on your own machine and your own subscriptions.** You give a task
to an orchestrator agent, it plans the work, and a few worker agents build it in their own git
worktrees. You confirm the spec, check what comes out, and merge it.

It runs on [Orca](https://orca.dev) for worktrees, terminals and orchestration, and on
[omp](https://github.com/can1357/oh-my-pi) as the agent harness, so one setup can use any provider
omp supports.

![The Atelier Inbox: permission prompts and a spec to confirm on the left, open tasks and the week's measures on the right](docs/images/inbox.png)

<sub>Screenshots show the real UI with invented demo data.</sub>

## Why

Atelier is the opposite of a software factory. The name comes from a workshop.

- **You start every task.** Nothing starts work on a schedule.
- **Flat subscriptions** pay for the compute, not metered tokens.
- **You steer the whole time**, not only at the two ends of a pipeline.
- **Nothing leaves without you.** You do the merging.

## How a task flows

```mermaid
flowchart LR
  A[Clarify] -- "you confirm the spec" --> B[Plan] --> C[Build] --> D[Verify] --> E[Review] --> F[CI] --> G[Ready] -- "you merge" --> H[Close]
  F -. "red: back to the worker" .-> C
```

The orchestrator writes the spec, splits it into subtasks and reviews the results. Each worker takes a
subtask, verifies it with the checks that cover it, and reports what it could not verify. At most
`maxHands` workers (default 4) run at once across all your tasks.

## Quick start

You need:

- Orca 1.4.274 or later, with local workspaces (SSH and remote Orca servers are not supported yet)
- [omp](https://github.com/can1357/oh-my-pi), signed in to at least one provider
- Node.js, and `gh` signed in (for pull requests and CI)

**1. Install the engine** (the Orca plugin). Orca shows what the plugin is granted and the command to
approve it.

```sh
orca plugin install Mysios-Labs-inc/atelier
```

**2. Install the skills** (the omp plugin).

```sh
omp plugin marketplace add Mysios-Labs-inc/atelier
omp plugin install atelier@atelier
```

**3. Map roles to models.** Merge a role map from [`config/`](config/) into `~/.omp/agent/config.yml`.

**4. Start a task** from the Atelier panel, with `@atelier` as the first line of a new terminal agent's
prompt, or from any shell (first run "Atelier: Install the atelier command" from the Command palette):

```sh
atelier start ~/code/app --preset fix "The waitlist asks for a date it does not need"
```

The [field guide](docs/GUIDE.md) covers daily use on one page.

## A tour

The same pages open in Orca's sidebar, in a full-screen tab, in a browser on this machine
(`atelier counter --browser`) and on your phone.

### Inbox: what waits on you

Permission prompts, the orchestrator's questions, specs to confirm, stuck CI and pull requests ready
to merge, across every task, answered where they show. The status bar counts them and each new one
sends a desktop notification.

### Task: one task, start to close

The eight stages, the orchestrator's question with its options, and subtasks by stage, plus the flow,
messages and spec.

![A task page: the eight lifecycle stages, the orchestrator's question with three options, and subtasks in Waiting, Building, In CI and Done columns](docs/images/ticket.png)

### Agents: who is doing what

A room per project and a figure per agent: working, waiting on you, failed or idle. Pick one to open
its terminal or task.

![The Agents page: six projects with their tasks, and a figure for each orchestrator and worker](docs/images/agents.png)

### Repos: issues, pull requests and CI

Each project's GitHub state, read through `gh`. Start a `fix` task from an open issue, or rerun a red
run's failed jobs once.

![The Repos page: per project, open issues, pull requests with check status, and the latest CI run per branch](docs/images/repos.png)

### Metrics: is it working?

Four weeks of accepted changes, failed CI, time from green to merged, cost per accepted change, and
the steps that fail most.

![The Metrics page: four summary numbers, a weekly bar chart and the CI steps that failed most](docs/images/metrics.png)

### On your phone

Turn on "Inbox on your tailnet" in Settings → Plugins → Atelier and open the link the Inbox tab shows
on any device on your Tailscale network. It is off by default, because anyone on your tailnet who has
the link can act as you. For a host that stays on, see [`docs/REACH.md`](docs/REACH.md).

<img src="docs/images/phone.png" alt="The Inbox on a phone-sized screen, with Allow once, Deny and Open terminal buttons" width="320">

## Presets name roles, not models

A preset says which omp **role** runs each agent, never a model. Your omp `config.yml` decides which
model each role runs and what it falls back to, so you change providers in one place and every preset
follows.

| Preset | For | Orchestrator | Workers |
|---|---|---|---|
| [`fix`](presets/fix.team.json) | One defect: reproduce, fix at the root, add a test | `@plan` | `@task` |
| [`feature`](presets/feature.team.json) | One feature, split into independent subtasks | `@plan` | `@task` |
| [`epic`](presets/epic.team.json) | One change across several repositories | `@plan` | `@task` |
| [`review`](presets/review.team.json) | One change, only verified findings kept | `@plan` | `@task`, `@review` |
| [`debug`](presets/debug.team.json) | Find a root cause by testing hypotheses | `@slow` | `@task` |
| [`chore`](presets/chore.team.json) | One mechanical change | `@task` | `@task` |

The engine adds them on its first start. It never overwrites a preset you already have, and one you
delete stays deleted.

## Skills (omp plugin)

| Skill or agent | Use |
|---|---|
| `atelier-commission` | Run a task as orchestrator: intake, plan, workers, review, ready, close |
| `atelier-prove` | A worker verifies its subtask with the checks that cover it and reports evidence; each subtask is pushed once |
| `atelier-review` | The orchestrator reviews a subtask; large or risky subtasks get several lenses |
| `atelier-correct` | Turn a correction made twice into a check |
| `atelier-reviewer` (agent) | Reviews a diff with the rubric on the `@review` role; finds, never fixes |

## The engine

The engine is a hard fork of [Ensemble](https://github.com/DueGin/orca-ensemble). Its manual is
[`docs/ENGINE.md`](docs/ENGINE.md). What Atelier changes:

- **Never skips permissions.** Workers keep the permission mode Orca launches them with (Settings →
  Agents). Ensemble ran terminal workers with full access.
- **Caps workers across tasks**, not per task.
- **Adds** the presets, the Inbox, the Agents, Repos and Metrics pages, and notifications.
- **Reads omp's session files** for an agent's last reply and turn end.
- **Has its own identity:** plugin id, state folder, socket and the `@atelier` trigger (`@team` no
  longer starts a task). Running it next to Ensemble is untested: both hook agent launches, so disable
  one while you try the other.

To develop it, run `npm ci`, then `npm run typecheck`, `npm test` and `npm run build`. The built
`dist/` is committed so Orca can install from Git.

## What is here

| Path | What it is |
|---|---|
| [`docs/GUIDE.md`](docs/GUIDE.md) | Field guide: who is who, starting a task, its lifecycle, the commands, tidying up |
| [`docs/ATELIER.md`](docs/ATELIER.md) | House rules: roles, the eight rules, how a task flows, what to measure |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Design: five layers, the task lifecycle, the roadmap |
| [`docs/REACH.md`](docs/REACH.md) | An always-on host and your phone |
| [`presets/`](presets/) | Task presets as `.team.json` files |
| [`config/`](config/) | Example omp role maps: Claude only, and Anthropic → Codex → Grok |
| [`plugins/atelier/`](plugins/atelier/) | The omp plugin: skills and the reviewer agent |
| `orca-plugin.json`, [`src/`](src/), [`dist/`](dist/) | The engine: the Atelier Orca plugin |

## Status

The rules, design, presets, skills and engine are usable now.

- A `fix` task has run end to end on GitHub, from issue to merge
  ([atelier-sandbox#2](https://github.com/Mysios-Labs-inc/atelier-sandbox/pull/2)).
- A second went red on a CI-only rule; the fix went back to the worker and the next push went green
  ([atelier-sandbox#4](https://github.com/Mysios-Labs-inc/atelier-sandbox/pull/4)).
- The automatic rerun of an infrastructure failure has not run live.
- Metrics start from the CI events the runs still keep, then count every verdict and merge.

## Credits

Atelier borrows ideas and formats from several open projects. See [`NOTICE.md`](NOTICE.md).

## License

MIT. See [`LICENSE`](LICENSE).
