# Atelier design

Atelier is built in five layers. Each layer reuses an existing open tool where one exists; see
[`NOTICE.md`](../NOTICE.md) for where each idea comes from.

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ 5 REACH    always-on host · reaching Atelier from a phone               later │
│ 4 INBOX    what waits on you: queue capped at 5, lanes by project,            │
│            who is working, metrics                                            │
│ 3 ENGINE   the task lifecycle as an Orca plugin                               │
│ 2 METHOD   how each step is done well: rubrics and skills for omp             │
│ 1 HARNESS  omp: roles, routing, rules, task agents                            │
└───────────────────────────────────────────────────────────────────────────────┘
```

## 1. Harness: omp

Every agent in the workspace runs in omp, so one harness reaches every provider you have signed in to.
omp maps **roles** to models in `~/.omp/agent/config.yml`:

| Role | Used by | Notes |
|---|---|---|
| `@plan` | Orchestrator | Strong model, supervised |
| `@slow` | Orchestrator on hard debugging | Strongest model, supervised |
| `@task` | Workers | Cheap model; its fallbacks must never be a bigger model, since workers run unattended |
| `@review` | Reviewers | Best when it is a different model family from `@task` |

Orca's `orca agent launch --agent omp --model @task` passes a role straight to omp, so presets and
tools name roles and the routing lives in one file. Each role's `retry.fallbackChains` entry says
where work goes when a provider's quota runs out. See [`config/`](../config/) for examples.

## 2. Method

The quality of each step comes from short, reusable instructions, not from more agents:

- **Intake rubric:** restate the goal, separate it from the proposed solution, one question at a
  time, name the riskiest assumption.
- **Review rubric:** risk order; required, suggestion or nit; each required finding with scenario,
  evidence and how to verify. See [`ATELIER.md`](ATELIER.md#review-rubric).
- **Adversarial review** for large subtasks: several models try to break the diff, and only findings a
  run proves are kept.
- **Corrections become checks:** mine past sessions for corrections made twice and encode each one as
  a lint rule, type, test or CI check.
- **Decision log:** "Decided: X, because Y" in the issue or PR.

These ship as the `atelier` omp plugin in [`plugins/atelier/`](../plugins/atelier/):
`omp plugin marketplace add Mysios-Labs-inc/atelier`, then `omp plugin install atelier@atelier`. The
skills are `atelier-commission`, `atelier-prove`, `atelier-review` and `atelier-correct`; the
`atelier-reviewer` agent runs on the `@review` role.

## 3. Engine: the task lifecycle

```
 @atelier <task> + preset
   ├─ CLARIFY  spec → you confirm
   ├─ PLAN     subtasks, data shape, dependencies; owner-only decisions → inbox
   ├─ BUILD    one worktree each, launched with `--model @task`
   ├─ VERIFY   checks that cover what each subtask touched; the worker commits, reports evidence
   ├─ REVIEW   `@review` agents with the rubric; adversarial review for big subtasks
   ├─ CI       watched; red goes back to the worker that owns the subtask
   ├─ READY    one item to you with PRs, SHAs, checks and findings
   └─ CLOSE    release terminals, prune worktrees, log metrics
```

The engine records every task in Orca orchestration (an Orca run, its tasks, each worker's report), so
any Orca board can show it.

### Several tasks at once

```
   ORCHESTRATOR A (api) ─ workers ─┐
   ORCHESTRATOR B (web) ─ workers ─┼─► shared limits, checked before any worker starts:
   ORCHESTRATOR C (review) workers ┘     · workers ≤ N across all tasks
                                         · usage budget left (`omp usage`)
                                         · one task per repo area, or file claims
                                         · CI capacity
```

Each task has its own orchestrator. The inbox shows one queue across all of them, capped at five
decisions, with lanes by project.

### The inbox

The engine builds it from what it already follows. It is one app in three sizes: the panel's
**Inbox** tab, full screen in an Orca browser tab ("Atelier: Open full screen") or any browser on
this machine (`atelier counter --browser`, at `/<token>/counter`), and text (`atelier counter`). The
remake of the whole interface is planned in [`proposals/ui-remake.html`](proposals/ui-remake.html).

- **The status strip**, always in view: workers at work against `maxHands` (those stopped on a permission
  are marked), what waits on you, PRs whose CI is red now, open tasks, merges this week.
- **Waiting on you**, most urgent first, five shown, each answered on its card: an agent stopped on a
  permission (Allow once and Deny when the engine recognizes omp's "Allow tool:" prompt as the last
  thing on its screen, read again right before the key goes; otherwise Open terminal), a spec to
  confirm or correct, CI the plugin can't follow or that failed again after its rerun (tell the
  orchestrator), a green PR to merge (with the reasons to look first when the merge gate names some).
- **Tasks** in lanes by project: state, subtasks, workers, PRs and their CI, its task page, and End
  behind a confirm.
- **Measures** of the last 28 days (see [What we measure](ATELIER.md#what-we-measure)): merged PRs per
  week and month; the omp sessions' fresh tokens (cache reads left out) and API list price per merged
  PR; the median time from a PR's first green verdict to its merge; failed CI heads and the steps that
  fail most; merged PRs a later revert PR names.

The measures come from a ledger the engine appends to on every CI verdict and merge
(`ledger.jsonl` in its data folder; it starts once from the CI events the runs still keep, and the
board says from when it counts), from omp's session files, and from GitHub. The browser inbox carries
no task text; the one agent text it shows is a recognized permission prompt, with home paths as `~` and
tokens, auth headers and `key=value` secrets masked. Home paths in run titles and CI errors show as `~`.
In the browser the inbox can act (confirm, answer, write to an orchestrator, end): the secret address, this
machine only and JSON-only requests are its lock.

**On the phone.** Orca's phone app cannot show plugin panels, so the inbox can also listen on this Mac's
Tailscale address (the 100.x one). Turn on "Inbox on your tailnet" in Settings → Plugins → Atelier
(port 47700 unless you change it), then open the link the Inbox tab shows in Safari on a phone on the same
tailnet, and bookmark it. Unlike the address on this Mac, this link keeps its token across restarts: the
token is in `tailnet-token` in the engine's data folder. Deleting that file makes a new link and the old one
stops working; the engine notices on the next setting change, when the Inbox tab opens, or within two
minutes. The risk is plain: anyone on your tailnet who has the link can act as you do on this Mac. The
server listens on the Tailscale address only (found by its Tailscale IPv6 address on the same interface, so
a WARP or carrier address in 100.64.0.0/10 is not taken for it), never on every interface.

Note: omp asks for a permission only when its approval mode asks (for example
`--approval-mode=always-ask`); in its default mode its tools run without a prompt, so no permission
item appears.

What the Inbox does not show yet:

- An orchestrator's question put in plain chat (not with `atelier-team ask`) is in the inbox only while that
  agent waits for an answer in Orca's terms; a decision asked at the end of a turn is read in the orchestrator's chat.
- Whether a local check could have caught a CI failure is not measured; the steps that fail most are the
  candidates for one.
- Hotfixes after merge are not counted, only reverts.

### Asking the owner: `atelier-team ask`

An orchestrator puts one decision to you with `atelier-team ask '{"question":…,"options":[{"label":…,"detail":…}],"recommended":0}'`:
a question of 1 to 500 characters, 2 to 5 options (labels one line, up to 80 characters, unique without
regard to case; details up to 200), and optionally the position of its recommendation. It works in every
mode. The prompt tells the orchestrator to use it for anything that is yours (scope, tradeoffs,
anything hard to undo) instead of asking in chat, and not to guess while a question is open.

- **One open question per orchestrator.** A second `ask` is refused with the open question quoted, because
  you may be reading it. The orchestrator can't withdraw or replace a question in this version.
- **Stored with the task** (`question` on its orchestrator's entry in `index.json`), so it survives a worker restart.
- **In the inbox** it is a "question" item after permissions and before specs, waiting since it was
  asked. Its text, labels and details go through the same secret masking as a permission prompt.
- **Answering** (`api.answerQuestion`, which the browser and the phone may call) sends the orchestrator
  `[atelier] The owner answered your question "<question, cut to 120 characters>": <label>`, the label as
  stored. The question closes only once the message went out; if the terminal did not take it (or the
  orchestrator waits on a permission) the question stays open and the error comes back. Answers to one
  orchestrator go one at a time, so a double click or a second open Inbox gets "already answered or
  replaced".

### One task across several repos

The plan writes the contract first, each repo gets its own worker and PR, the PRs link to each other,
and the ready item states the merge order.

## Presets

A preset is a task kind: mode, orchestrator role, the pool of workers and their limits, and notes the
orchestrator treats as hard rules. Presets are [Ensemble](https://github.com/DueGin/orca-ensemble) team
files (`.team.json`, stored as presets) and name roles, not models.

| Preset | Mode | Orchestrator | Workers |
|---|---|---|---|
| [`fix`](../presets/fix.team.json) | solo | `@plan` | `@task` |
| [`feature`](../presets/feature.team.json) | solo | `@plan` | `@task` |
| [`epic`](../presets/epic.team.json) | solo | `@plan` | `@task`, one per repo |
| [`review`](../presets/review.team.json) | shared mode | `@plan` | `@task` scout, `@review` lenses |
| [`debug`](../presets/debug.team.json) | shared mode | `@slow` | `@task` racing hypotheses |
| [`chore`](../presets/chore.team.json) | solo | `@task` | `@task` |

## Roadmap

| Phase | What | Form |
|---|---|---|
| 0 | Rules, design, presets and role maps (this repository) — done | Docs and config |
| 1 | Method: the `atelier` omp plugin with the task, verify, review and correct skills and the reviewer agent — done | Markdown |
| 2 | Engine: the Atelier Orca plugin (a fork of Ensemble) with shipped presets, a global cap on workers, no permission skipping, and verify and review steps — done; run live end to end on a GitHub repository through PR, CI and merge | Code |
| 3 | Inbox: what waits on you (five first), workers against the cap, tasks in lanes by project, and the measures, in the engine's panel, the browser and `atelier counter` | Code |
| 4 | Reach: an always-on host and phone access — done: the guide ([`REACH.md`](REACH.md)) and `scripts/check-host.sh`, verified on a desk Mac with the phone through Orca's relay | Setup |

Phases 0 and 1 deliver most of the value without any plugin code.
