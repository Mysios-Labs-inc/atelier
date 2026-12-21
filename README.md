# Atelier

A way to build software with coding agents on your own machine and your own subscriptions: you give
a task to an orchestrator agent, it plans the work, and a few worker agents build it in their own git
worktrees. You confirm the spec, check what comes out, and merge it. The name comes from a workshop.

Atelier is the opposite of a software factory. Nothing starts work on a schedule, compute comes from
flat subscriptions instead of metered tokens, and humans steer the whole time instead of guarding the
ends of a pipeline.

It runs on [Orca](https://orca.dev) for worktrees, terminals and orchestration, and on
[omp](https://github.com/can1357/oh-my-pi) as the agent harness, so one setup can use any provider
omp supports.

## What is here

| Path | What it is |
|---|---|
| [`docs/GUIDE.md`](docs/GUIDE.md) | A one-page field guide: who is who, starting a task, its lifecycle, the Inbox and pages, the commands, tidying up |
| [`docs/ATELIER.md`](docs/ATELIER.md) | The house rules: roles, the eight rules, how a task flows, what to measure |
| [`docs/DESIGN.md`](docs/DESIGN.md) | The design: five layers, the task lifecycle, running several tasks at once, the roadmap |
| [`docs/REACH.md`](docs/REACH.md) | An always-on host and your phone: `orca serve` as a service on Tailscale, and `scripts/check-host.sh` |
| [`presets/`](presets/) | Task presets (fix, feature, epic, review, debug, chore) as `.team.json` files that become stored presets on first start |
| [`config/`](config/) | Example omp role maps: Claude only, and Anthropic → Codex → Grok |
| [`plugins/atelier/`](plugins/atelier/) | The omp plugin: skills and a reviewer agent for each step of a task |
| `orca-plugin.json`, [`src/`](src/), [`dist/`](dist/) | The engine: the Atelier Orca plugin that runs tasks (a fork of Ensemble) |

## Install the engine (Orca)

```sh
orca plugin install Mysios-Labs-inc/atelier
```

Orca shows what the plugin is granted and the command to approve it. The engine is a hard fork of
[Ensemble](https://github.com/DueGin/orca-ensemble) with these changes:

- **Named Atelier:** start a task from the Atelier panel, with `@atelier` as the first line of a
  new agent's prompt, or from any shell with the `atelier` command (Command palette → "Atelier:
  Install the atelier command"). Agents reach it through `atelier-team`. `@team` no longer starts a
  task. It uses its own plugin id, state folder and socket, but running it next to Ensemble is
  untested: both hook agent launches, so disable one while you try the other.
- **Never skips permissions:** workers keep the permission mode Orca launches them with (Settings →
  Agents). Ensemble ran terminal workers with full access.
- **Ships the presets:** each preset in `presets/` is added once, on the first start that finds it; a
  preset you delete stays deleted, and a preset of the same name you already have is kept for good.
  A plugin update never changes a preset you already have.
- **Caps workers across tasks:** at most `maxHands` workers work at once over every open task
  (Settings → Plugins → Atelier, default 4). An orchestrator that would go over is told to wait.
- **The Inbox:** what waits on you across every task (five first), answered where it shows:
  allow or deny an omp permission prompt the engine recognizes on screen, answer an orchestrator's question
  (`atelier-team ask`: a question with 2 to 5 options), confirm a spec, write to an orchestrator, end a
  task behind a confirm. Above it the workspace strip (workers against the cap, waits,
  red CI now, tasks, merges this week); beside it the tasks by project and the week's
  measures. In the panel's Inbox tab, full screen in an Orca tab ("Atelier: Open full screen") or any
  browser on this machine (`atelier counter --browser`), and as text (`atelier counter`). See
  [`docs/DESIGN.md`](docs/DESIGN.md#the-inbox).
- **The Agents page:** a room per project, a figure per orchestrator and worker (working, waiting on you, failed,
  idle) with its provider's mark, and the workers against the cap; pick one to open its terminal or
  task page. The panel's Agents tab, or `/floor` full screen.
- **The Repos page:** each git project's open issues, open pull requests and latest CI run per branch, the
  workspace's and everyone else's, read through `gh` each minute while the Repos page is open and every 15 minutes
  otherwise, with ETags so an unchanged repository costs nothing. "Start a task" starts the `fix` preset
  on an open issue (from the panel, a browser or the phone, after a confirm; one task per issue);
  "Rerun once" reruns a red run's failed jobs once per commit. The panel's Repos tab, or `/dock`.
- **Metrics:** the last four weeks drawn week by week (changes accepted, CI heads failed), from
  green to merged, cost per accepted change, and the CI steps that failed most. `/ledger`, or the
  Metrics button on the Inbox tab.
- **Tells you what waits:** the status bar counts what waits on you, and each new wait sends one
  desktop notification (setting "Notify me when something waits on me", on by default).
- **Reads omp's session files:** an omp agent's last reply and turn end come from its session file
  (omp draws in the alternate screen, so its terminal shows only the status bar).
- **Verify and review:** workers verify their work with the checks that cover it, integration tests
  included, and report what they could not verify; orchestrators review with a review agent when they have
  one (`atelier-reviewer` from the omp plugin below), otherwise themselves.

The rest of Ensemble's design (the shared and solo modes, the board of subtasks, workers on their own worktrees, CI watch,
the pages the task page shows) is unchanged; its manual is in [`docs/ENGINE.md`](docs/ENGINE.md).

Develop: `npm ci`, then `npm run typecheck`, `npm test` and `npm run build` (the built `dist/` is
committed so Orca can install from Git).

## Install the skills (omp)

```sh
omp plugin marketplace add Mysios-Labs-inc/atelier
omp plugin install atelier@atelier
```

| Skill or agent | Use |
|---|---|
| `atelier-commission` | Run a task as orchestrator: intake, plan, workers, review, ready, close |
| `atelier-prove` | A worker verifies its subtask with the checks that cover it and reports evidence; each subtask is pushed once |
| `atelier-review` | The orchestrator reviews a subtask; large or risky subtasks get several lenses |
| `atelier-correct` | Turn a correction made twice into a check |
| `atelier-reviewer` (agent) | Reviews a diff with the rubric on the `@review` role; finds, never fixes |

## Presets name roles, not models

Every preset says which omp **role** runs each agent (`@plan`, `@slow`, `@task`, `@review`), never a
model. Orca passes the role to omp (`orca agent launch --agent omp --model @task`), and your omp
`config.yml` decides which model each role runs and what it falls back to. Change providers in one
place and every preset follows. Use whatever providers you have: the roles stay the same.

The engine adds the presets on its first start. Start a task with one:

```sh
atelier start ~/code/app --preset fix "The waitlist asks for a date it does not need"
```

Then merge a role map from [`config/`](config/) into `~/.omp/agent/config.yml` so each role resolves
to a model you can run. A test checks that every shipped preset is a valid project preset naming roles,
and omp resolves those roles (`omp --model @task`, `omp --model @review`).

## Status

The rules, the design, the presets, the omp skills and the engine are usable now. The engine has run a
`fix` task end to end on a GitHub repository
([atelier-sandbox#2](https://github.com/Mysios-Labs-inc/atelier-sandbox/pull/2)): issue, a worktree
for an `@task` worker, its evidence report, the `@plan` orchestrator's review, the push and PR, the plugin
following the required check, the owner's merge, then the worktree released and the task closed. A
second task ([atelier-sandbox#4](https://github.com/Mysios-Labs-inc/atelier-sandbox/pull/4))
went red on a CI-only rule: the plugin told the orchestrator, the fix went back to the worker, the next push went
green, and the plugin told the orchestrator when the PR was merged on GitHub. The automatic rerun of an
infrastructure failure has not run live. The Inbox (phase 3) is built; its measures start from
the CI events the runs still keep, then count every verdict and merge. For an always-on host and your phone, follow
[`docs/REACH.md`](docs/REACH.md).

## Credits

Atelier borrows ideas and formats from several open projects. See [`NOTICE.md`](NOTICE.md).

## License

MIT. See [`LICENSE`](LICENSE).
