# Atelier: a field guide

How to use Atelier day to day, on one page. The rules behind it are in [ATELIER.md](ATELIER.md), the design in
[DESIGN.md](DESIGN.md), and the engine's manual in [ENGINE.md](ENGINE.md).

## Formerly

Earlier versions used other words. This table maps them to the current ones.

| Earlier name | Now |
|---|---|
| Commission | Task |
| Foreman | Orchestrator |
| Hand | Worker |
| Piece | Subtask |
| Bench | Worktree |
| Brief | Spec |
| Counter | Inbox |
| Ticket | Task page |
| Floor | Agents |
| Dock | Repos |
| Ledger | Metrics |
| Hand raised | Waiting on you |
| Prove | Verify |
| INTAKE / HANDS / PROVE | CLARIFY / BUILD / VERIFY |
| Shared bench | Shared |
| Master | you |

The Chinese UI and prompts follow the same renaming: 委托 → 任务, 工头 → 协调器, 帮手 → 工作者,
工件 → 子任务, 工作台 → 工作树, 简报 → 规格, 柜台 → 收件箱, 工单 → 任务页, 车间 → 智能体,
码头 → 仓库, 账本 → 指标, 接单 / 执行 / 结单 → 澄清 / 构建 / 收尾.

Command names keep the old words: `atelier commissions`, `atelier counter`, `atelier ticket`, and
`atelier-team brief|hand|piece`. So do the URLs `/floor`, `/dock` and `/ledger`.

```text
 ╔════════════════════════════════════════════════════════════════════════╗
 ║                     ATELIER  ·  A  FIELD  GUIDE                        ║
 ║   You give a task. An orchestrator plans it. A few workers build it in ║
 ║   their own worktrees. You check what leaves the workspace, and merge. ║
 ╚════════════════════════════════════════════════════════════════════════╝

 0. WHO IS WHO
 ─────────────────────────────────────────────────────────────────────────────
    YOU ──────────────── decide, confirm, answer, merge
          │
          ▼
    ORCHESTRATOR (@plan) ─ clarify, spec, splits work into subtasks, reviews
          │
          ├──► WORKER (@task) ── one subtask, own worktree, verifies, reports
          ├──► WORKER (@task)
          └──► …            at most maxHands at work across ALL tasks
                            (Settings → Plugins → Atelier, default 4)

    Presets name ROLES (@plan @slow @task @review), never models.
    Your ~/.omp/agent/config.yml decides which model each role runs.


 1. SET UP ONCE
 ─────────────────────────────────────────────────────────────────────────────
    [1] Install the engine        orca plugin install Mysios-Labs-inc/atelier
                                  (approve what Orca shows)
    [2] Install the omp skills    omp plugin marketplace add \
                                    Mysios-Labs-inc/atelier
                                  omp plugin install atelier@atelier
    [3] Map roles to models       merge a file from config/ into
                                  ~/.omp/agent/config.yml
    [4] Shell command (optional)  Command palette →
                                  "Atelier: Install the atelier command"
                                  → ~/.local/bin/atelier (needs it on PATH);
                                  it follows plugin updates by itself
    [5] Phone (optional)          Settings → Plugins → Atelier →
                                  "Inbox on your tailnet" → bookmark the link
                                  the Inbox tab shows


 2. START A TASK  (three doors, same workspace)
 ─────────────────────────────────────────────────────────────────────────────
    ┌─ Sidebar ───────────┐  ┌─ New agent ────────────┐  ┌─ Any shell ─────────┐
    │ Atelier → Start     │  │ first line of prompt:  │  │ atelier start <path>│
    │ pick preset         │  │   @atelier <request>   │  │   --preset fix      │
    │ write request       │  │ (uses the project's    │  │   [--worktree name] │
    │ where: checkout or  │  │  preset)               │  │   "the request"     │
    │   a new worktree    │  └────────────────────────┘  └─────────────────────┘
    │ Start… → confirm    │
    └─────────────────────┘

    PRESETS (shipped)   fix · feature · epic · review · debug · chore
                        + any project preset in .agents/teams/*.team.json

    MODES               auto ........ orchestrator picks per request
                        solo ........ each worker alone on its subtask,
                                      reports back to the orchestrator
                        shared ...... workers share a board of subtasks and
                                      claim the files they edit; you confirm
                                      the spec first
                        orchestrator alone, no workers


 3. THE LIFE OF A TASK   (the stages on every task)
 ─────────────────────────────────────────────────────────────────────────────
   ●───────●───────●───────●───────●───────●───────●───────●
 CLARIFY  PLAN   BUILD  VERIFY REVIEW    CI    READY   CLOSE
   │        │       │       │       │       │       │       │
   │        │       │       │       │       │       │       └ frees terminals,
   │        │       │       │       │       │       │         prunes worktrees
   │        │       │       │       │       │       └ ONE item to you: PRs,
   │        │       │       │       │       │         SHAs, checks, findings
   │        │       │       │       │       └ watched; red goes back to the
   │        │       │       │       │         worker that owns the subtask
   │        │       │       │       └ @review agents; several lenses if big
   │        │       │       └ checks that cover the change; worker commits,
   │        │       │         reports what it could NOT verify
   │        │       └ solo: a worktree per worker; shared: one for all
   │        └ subtasks, data shape, dependencies; your decisions → Inbox
   └ spec → YOU confirm


 4. WHAT WAITS ON YOU  →  the INBOX  (most urgent first, five as cards)
 ─────────────────────────────────────────────────────────────────────────────
    ┌──────────────────────────────────────────────────────────────────────┐
    │ ▮▮▮▯ 3/4 workers   9 wait on you   1 CI red   3 tasks   2 merged     │
    ├──────────────────────────────────────────────────────────────────────┤
    │ [lock]  PERMISSION  builder#2 waits      [Allow once] [Deny] [Term.] │
    │ [?]     QUESTION    orchestrator asks    [option A] [option B *] …   │
    │ [v]     SPEC        confirm the spec     [Confirm] [Correct it…]     │
    │ [!]     CI          PR #41 failed again  [Open the checks] [Tell…]   │
    │ [merge] MERGE       PR #413 is green     [Open PR to merge]          │
    ├──────────────────────────────────────────────────────────────────────┤
    │ Also waiting:  3 PRs to merge ˅    2 specs to confirm ˅   …         │
    └──────────────────────────────────────────────────────────────────────┘
    · Allow once only shows when the WHOLE command fits on the card;
      a cut prompt offers Deny + Open terminal.
    · Permission cards appear only if omp asks (--approval-mode=always-ask);
      in omp's default mode its tools run without a prompt.
    · A new wait = one desktop notification + the count in the status bar.


 5. THE PAGES   (sidebar tabs = full-screen pages = browser = phone)
 ─────────────────────────────────────────────────────────────────────────────
    [Inbox] Task  Agents  Repos  Metrics  Start  Presets
       │       │      │      │       │       │      └ kinds of task;
       │       │      │      │       │       │        broken files say why
       │       │      │      │       │       └ preset · request · where
       │       │      │      │       └ 4 weeks: accepted, green→merged,
       │       │      │      │         cost per change, steps failing most
       │       │      │      └ per repo: issues, PRs, CI runs
       │       │      │        "Start a task" on an issue · "Rerun once"
       │       │      └ a room per project, a figure per agent:
       │       │          ● working   ● waiting on you   ● failed   ○ idle
       │       │        tap a worker → its subtask, "given work 7 min ago",
       │       │        Terminal · Open the task · Its card in the Inbox
       │       └ one task: stages, orchestrator's question, subtasks by stage
       │         (Waiting · Building · In CI · Done), flow, messages, spec,
       │         Mode, End the task…
       └ always first; its count stays in view

    Elsewhere:  "Atelier: Open full screen"  ·  atelier counter --browser
                phone: the tailnet link (anyone with it acts as you)


 6. THE `atelier` COMMAND   (for you, or an agent driving tasks)
 ─────────────────────────────────────────────────────────────────────────────
    PRESETS AND PROJECTS
    atelier projects                   projects + their presets (and problems)
    atelier presets                    stored presets
    atelier presets save <file>        project preset → stored preset
    atelier presets rm <name|id>       delete a stored preset

    START                              (prints the orchestrator's id)
    atelier start <path> --preset X [--worktree N] [--mode M] [--wait] "request"

    FOLLOW
    atelier counter [--browser]        what waits on you, as text (the Inbox)
    atelier commissions [--all]        tasks and their state
    atelier status <orchestrator>      mode, workers, spec, last reply
    atelier wait <orchestrator>        until it replies, a spec waits, or it
                                       needs a permission (default 540 s)
    atelier ticket <orchestrator> [--open]
                                       spec, subtasks, each worker's result

    STEER
    atelier say <orchestrator> "message"  write to the orchestrator as you
    atelier confirm <orchestrator>     confirm the spec (shared mode)
    atelier mode <orchestrator> <mode> auto|shared|solo|none, until auto picks
    atelier end <orchestrator>         end it  (agents stay open in Orca!)

    --json on any command · <orchestrator> = the id start printed (prefix ok)

    AN AGENT DRIVING ONE
    start … --wait ─► spec or question? show it to YOU; say / confirm only
                      on your word ─► wait ─► ticket ─► you decide ─► end


 7. WHAT THE AGENTS RUN   (`atelier-team`: Orca gives it to each orchestrator
                          and worker; it survives plugin updates and refuses
                          in a terminal that is not part of a task)
 ─────────────────────────────────────────────────────────────────────────────
    ORCHESTRATOR  status role hand brief kickoff pieces broadcast send wait
                  board close release ask
    WORKER        read piece post claim report
    `atelier-team ask` = one decision to you, 2–5 options, one open at a time.
    Command names keep the old words: hand = start a worker, brief = record
    the spec, piece/pieces = a subtask / the subtask board.


 8. END AND TIDY UP
 ─────────────────────────────────────────────────────────────────────────────
    End the task…  (task page, Inbox lane, or `atelier end`)
       └─► the record closes, but its TERMINALS AND WORKTREES STAY
           → orca worktree rm --worktree id:<…>   (stops its terminals too)
           → git branch -D <the workers' branches>  (if never pushed)


 9. HOUSE HABITS
 ─────────────────────────────────────────────────────────────────────────────
    · Decide in the Inbox, not in chat: the orchestrator asks with options.
    · A worker pushes once, after the checks that cover its change pass.
    · Red CI goes back to the worker that owns the subtask, not to a new one.
    · Merge yourself. Nothing leaves the workspace without you.
```
