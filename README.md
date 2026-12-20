# Atelier

A way to build software with coding agents on your own machine and your own subscriptions: a master
(you) takes a commission, a foreman agent plans it, and a few hands build it at their own benches.
The master checks what leaves the shop and merges it.

Atelier is the opposite of a software factory. Nothing starts work on a schedule, compute comes from
flat subscriptions instead of metered tokens, and humans steer the whole time instead of guarding the
ends of a pipeline.

It runs on [Orca](https://orca.dev) for worktrees, terminals and orchestration, and on
[omp](https://github.com/can1357/oh-my-pi) as the agent harness, so one setup can use any provider
omp supports.

## What is here

| Path | What it is |
|---|---|
| [`docs/GUIDE.md`](docs/GUIDE.md) | A one-page field guide: who is who, starting a commission, its lifecycle, the counter and pages, the commands, tidying up |
| [`docs/ATELIER.md`](docs/ATELIER.md) | The house rules: roles, the eight rules, how a commission flows, what to measure |
| [`docs/DESIGN.md`](docs/DESIGN.md) | The design: five layers, the commission lifecycle, running several commissions at once, the roadmap |
| [`docs/REACH.md`](docs/REACH.md) | An always-on host and your phone: `orca serve` as a service on Tailscale, and `scripts/check-host.sh` |
| [`presets/`](presets/) | Commission presets (fix, feature, epic, review, debug, chore) as `.team.json` files that become stored presets on first start |
| [`config/`](config/) | Example omp role maps: Claude only, and Anthropic → Codex → Grok |
| [`plugins/atelier/`](plugins/atelier/) | The omp plugin: skills and a reviewer agent for each step of a commission |
| `orca-plugin.json`, [`src/`](src/), [`dist/`](dist/) | The engine: the Atelier Orca plugin that runs commissions (a fork of Ensemble) |

## Install the engine (Orca)

```sh
orca plugin install Mysios-Labs-inc/atelier
```

Orca shows what the plugin is granted and the command to approve it. The engine is a hard fork of
[Ensemble](https://github.com/DueGin/orca-ensemble) with these changes:

- **Named Atelier:** start a commission from the Atelier panel, with `@atelier` as the first line of a
  new agent's prompt, or from any shell with the `atelier` command (Command palette → "Atelier:
  Install the atelier command"). Agents reach it through `atelier-team`. `@team` no longer starts a
  commission. It uses its own plugin id, state folder and socket, but running it next to Ensemble is
  untested: both hook agent launches, so disable one while you try the other.
- **Never skips permissions:** hands keep the permission mode Orca launches them with (Settings →
  Agents). Ensemble ran terminal hands with full access.
- **Ships the presets:** each preset in `presets/` is added once, on the first start that finds it; a
  preset you delete stays deleted, and a preset of the same name you already have is kept for good.
  A plugin update never changes a preset you already have.
- **Caps hands across commissions:** at most `maxHands` hands work at once over every open commission
  (Settings → Plugins → Atelier, default 4). A foreman that would go over is told to wait.
- **The counter:** what waits on you across every commission (five first), answered where it shows:
  allow or deny an omp permission prompt the engine recognizes on screen, answer a foreman's question
  (`atelier-team ask`: a question with 2 to 5 options), confirm a brief, write to a foreman, end a
  commission behind a confirm. Above it the shop strip (hands against the cap, waits,
  red CI now, commissions, merges this week); beside it the commissions by project and the week's
  measures. In the panel's Counter tab, full screen in an Orca tab ("Atelier: Open full screen") or any
  browser on this machine (`atelier counter --browser`), and as text (`atelier counter`). See
  [`docs/DESIGN.md`](docs/DESIGN.md#the-counter).
- **The floor:** a room per project, a figure per foreman and hand (working, waiting on you, failed,
  idle) with its provider's mark, and the hands against the cap; pick one to open its terminal or
  ticket. The panel's Floor tab, or `/floor` full screen.
- **The dock:** each git project's open issues, open pull requests and latest CI run per branch, the
  shop's and everyone else's, read through `gh` each minute while the dock is open and every 15 minutes
  otherwise, with ETags so an unchanged repository costs nothing. "Commission it" starts the `fix` preset
  on an open issue (from the panel, a browser or the phone, after a confirm; one commission per issue);
  "Rerun once" reruns a red run's failed jobs once per commit. The panel's Dock tab, or `/dock`.
- **The ledger:** the last four weeks drawn week by week (changes accepted, CI heads failed), from
  green to merged, cost per accepted change, and the CI steps that failed most. `/ledger`, or the
  Ledger button on the Counter tab.
- **Tells you what waits:** the status bar counts what waits on you, and each new wait sends one
  desktop notification (setting "Notify me when something waits on me", on by default).
- **Reads omp's session files:** an omp agent's last reply and turn end come from its session file
  (omp draws in the alternate screen, so its terminal shows only the status bar).
- **Prove and review:** hands prove their work with the checks that cover it, integration tests
  included, and report what they could not verify; foremen review with a review agent when they have
  one (`atelier-reviewer` from the omp plugin below), otherwise themselves.

The rest of Ensemble's design (the shared bench and solo modes, the board of pieces, hands on their own benches, CI watch,
the pages the ticket shows) is unchanged; its manual is in [`docs/ENGINE.md`](docs/ENGINE.md).

Develop: `npm ci`, then `npm run typecheck`, `npm test` and `npm run build` (the built `dist/` is
committed so Orca can install from Git).

## Install the skills (omp)

```sh
omp plugin marketplace add Mysios-Labs-inc/atelier
omp plugin install atelier@atelier
```

| Skill or agent | Use |
|---|---|
| `atelier-commission` | Run a commission as foreman: intake, plan, hands, review, ready, close |
| `atelier-prove` | A hand proves its piece with the checks that cover it and reports evidence; each piece is pushed once |
| `atelier-review` | The foreman reviews a piece; large or risky pieces get several lenses |
| `atelier-correct` | Turn a correction made twice into a check |
| `atelier-reviewer` (agent) | Reviews a diff with the rubric on the `@review` role; finds, never fixes |

## Presets name roles, not models

Every preset says which omp **role** runs each agent (`@plan`, `@slow`, `@task`, `@review`), never a
model. Orca passes the role to omp (`orca agent launch --agent omp --model @task`), and your omp
`config.yml` decides which model each role runs and what it falls back to. Change providers in one
place and every preset follows. Use whatever providers you have: the roles stay the same.

The engine adds the presets on its first start. Start a commission with one:

```sh
atelier start ~/code/app --preset fix "The waitlist asks for a date it does not need"
```

Then merge a role map from [`config/`](config/) into `~/.omp/agent/config.yml` so each role resolves
to a model you can run. A test checks that every shipped preset is a valid project preset naming roles,
and omp resolves those roles (`omp --model @task`, `omp --model @review`).

## Status

The rules, the design, the presets, the omp skills and the engine are usable now. The engine has run a
`fix` commission end to end on a GitHub repository
([atelier-sandbox#2](https://github.com/Mysios-Labs-inc/atelier-sandbox/pull/2)): issue, a worktree
for an `@task` hand, its evidence report, the `@plan` foreman's review, the push and PR, the plugin
following the required check, the master's merge, then the bench released and the commission closed. A
second commission ([atelier-sandbox#4](https://github.com/Mysios-Labs-inc/atelier-sandbox/pull/4))
went red on a CI-only rule: the plugin told the foreman, the fix went back to the hand, the next push went
green, and the plugin told the foreman when the PR was merged on GitHub. The automatic rerun of an
infrastructure failure has not run live. The counter (phase 3) is built; its measures start from
the CI events the runs still keep, then count every verdict and merge. For an always-on host and your phone, follow
[`docs/REACH.md`](docs/REACH.md).

## Credits

Atelier borrows ideas and formats from several open projects. See [`NOTICE.md`](NOTICE.md).

## License

MIT. See [`LICENSE`](LICENSE).
