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
| [`docs/ATELIER.md`](docs/ATELIER.md) | The house rules: roles, the eight rules, how a commission flows, what to measure |
| [`docs/DESIGN.md`](docs/DESIGN.md) | The design: five layers, the commission lifecycle, running several commissions at once, the roadmap |
| [`presets/`](presets/) | Commission presets (fix, feature, epic, review, debug, chore) as Ensemble team files |
| [`config/`](config/) | Example omp role maps: Claude only, and Anthropic → Codex → Grok |
| [`plugins/atelier/`](plugins/atelier/) | The omp plugin: skills and a reviewer agent for each step of a commission |

## Install the skills (omp)

```sh
omp plugin marketplace add Mysios-Labs-inc/atelier
omp plugin install atelier@atelier
```

| Skill or agent | Use |
|---|---|
| `atelier-commission` | Run a commission as foreman: intake, plan, hands, review, ready, close |
| `atelier-prove` | A hand proves its piece with the checks that cover it, then pushes once |
| `atelier-review` | The foreman reviews a piece; large or risky pieces get several lenses |
| `atelier-correct` | Turn a correction made twice into a check |
| `atelier-reviewer` (agent) | Reviews a diff with the rubric on the `@review` role; finds, never fixes |

## Presets name roles, not models

Every preset says which omp **role** runs each agent (`@plan`, `@slow`, `@task`, `@review`), never a
model. Orca passes the role to omp (`orca agent launch --agent omp --model @task`), and your omp
`config.yml` decides which model each role runs and what it falls back to. Change providers in one
place and every preset follows. Use whatever providers you have: the roles stay the same.

To use the presets today with the [Ensemble](https://github.com/DueGin/orca-ensemble) Orca plugin:

```sh
orca-ensemble presets save presets/fix.team.json
orca-ensemble start ~/code/app --preset fix "The waitlist asks for a date it does not need"
```

Then merge a role map from [`config/`](config/) into `~/.omp/agent/config.yml` so each role resolves
to a model you can run.

Every preset passes Ensemble's own check (`orca-ensemble presets save`), and omp resolves the role
names they use (`omp --model @task`, `omp --model @review`).

## Status

The rules, the design, the presets and the omp skills are usable now. The engine (an Orca plugin
that runs the commission lifecycle with a global cap on hands, file claims, a prove step and cleanup)
is planned; see [`docs/DESIGN.md`](docs/DESIGN.md#roadmap).

## Credits

Atelier borrows ideas and formats from several open projects. See [`NOTICE.md`](NOTICE.md).

## License

MIT. See [`LICENSE`](LICENSE).
