# Notice

Atelier is MIT-licensed. Its engine (the Orca plugin: `orca-plugin.json`, `src/`, `bin/`, `dist/`,
`tests/`, `dev/`, `scripts/`, `build.mjs`, `docs/ENGINE.md`, `docs/images/`) is a fork of
[Ensemble](https://github.com/DueGin/orca-ensemble) by DueGin, taken through MRCORD/orca-ensemble at
commit 2df49f6; Ensemble's MIT license and copyright notice are kept in
[`LICENSE-ensemble`](LICENSE-ensemble). Atelier also borrows ideas and formats from these, with thanks:

| Project | License | What Atelier borrows |
|---|---|---|
| [Ensemble](https://github.com/DueGin/orca-ensemble) by DueGin | MIT | The engine's code (see above); the team file format used by `presets/` |
| [Regia](https://github.com/cryptosecco/orca-regia-plugin) by Danilo Giudice (cryptosecco) | MIT | The board: a decision queue capped at five, the priority title format, lanes by project |
| ["How I built my agent orchestrator for 30+ agents"](https://stocasticparrot.ai/en/explainers/agent-orchestrator-30-agents/) by Danilo Giudice | Article | Three levels of who decides, "Never" rules, quoting the master's yes word for word, restarting a session from a written handoff |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan | MIT | Encoding lessons as checks, adversarial review that keeps only proven findings, prove-it-works, the decision log, the kitchen framing over the factory |
| [Orca Bot Factory](https://github.com/ngoclinh93qt/orca-bot-factory) by ngoclinh93qt | MIT | The reviewer and navigator rubrics, "Decided: X, because Y", treating issue text as untrusted data, a cap on work in flight |
| [Herdr](https://github.com/herdrdev/herdr) | Apache-2.0 | Rolling "needs you" state up to the project; helpers reporting back to the agent that started them |
| [T3 Code](https://github.com/pingdotgg/t3code) | MIT | Bring your own subscription; one thread per task with its own worktree |
| [omp](https://github.com/can1357/oh-my-pi) | MIT | The harness: model roles, fallback chains, task agents |
| [Orca](https://github.com/stablyai/orca) | MIT | Worktrees, terminals, orchestration, bots and plugins |

Code copied from any other project keeps its copyright notice and license and is listed here.
