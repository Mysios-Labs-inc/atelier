# Atelier: a field guide

How to use Atelier day to day, on one page. The rules behind it are in [ATELIER.md](ATELIER.md), the design in
[DESIGN.md](DESIGN.md), and the engine's manual in [ENGINE.md](ENGINE.md).

```text
 ╔══════════════════════════════════════════════════════════════════════════╗
 ║                        ATELIER  ·  A  FIELD  GUIDE                       ║
 ║   You take a commission. A foreman plans it. A few hands build it at     ║
 ║   their own benches. You check what leaves the shop, and you merge.      ║
 ╚══════════════════════════════════════════════════════════════════════════╝

 0. WHO IS WHO
 ─────────────────────────────────────────────────────────────────────────────
    YOU (the master) ─── decide, confirm, answer, merge
          │
          ▼
    FOREMAN (@plan) ──── intake, brief, splits work into pieces, reviews
          │
          ├──► HAND (@task) ── one piece, own worktree, proves it, reports
          ├──► HAND (@task)
          └──► …            at most maxHands at work across ALL commissions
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
                                  "Counter on your tailnet" → bookmark the link
                                  the Counter tab shows


 2. START A COMMISSION  (three doors, same shop)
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

    MODES               auto ........ foreman picks per request
                        solo pieces . each hand alone on its piece, reports back
                        shared bench  hands share a board of pieces, review each
                                      other; you confirm the brief first
                        foreman alone no hands


 3. THE LIFE OF A COMMISSION   (the punches on every ticket)
 ─────────────────────────────────────────────────────────────────────────────
   ●───────●───────●───────●───────●───────●───────●───────●
 INTAKE   PLAN   HANDS   PROVE  REVIEW    CI    READY   CLOSE
   │        │       │       │       │       │       │       │
   │        │       │       │       │       │       │       └ frees terminals,
   │        │       │       │       │       │       │         prunes worktrees
   │        │       │       │       │       │       └ ONE item to you: PRs,
   │        │       │       │       │       │         SHAs, checks, findings
   │        │       │       │       │       └ watched; red goes back to the
   │        │       │       │       │         hand that owns the piece
   │        │       │       │       └ @review agents; several lenses if big
   │        │       │       └ checks that cover the change; hand commits,
   │        │       │         reports what it could NOT verify
   │        │       └ one worktree per hand
   │        └ pieces, data shape, dependencies; your decisions → Counter
   └ brief → YOU confirm


 4. WHAT WAITS ON YOU  →  the COUNTER  (most urgent first, five as cards)
 ─────────────────────────────────────────────────────────────────────────────
    ┌──────────────────────────────────────────────────────────────────────┐
    │ ▮▮▮▯ 3/4 hands   9 wait on you   1 CI red   3 commissions   2 merged │
    ├──────────────────────────────────────────────────────────────────────┤
    │ [lock]  PERMISSION  builder#2 waits      [Allow once] [Deny] [Term.] │
    │ [?]     QUESTION    foreman asks         [option A] [option B *] …   │
    │ [v]     BRIEF       confirm the brief    [Confirm] [Correct it…]     │
    │ [!]     CI          PR #41 failed again  [Open the checks] [Tell…]   │
    │ [merge] MERGE       PR #413 is green     [Open PR to merge]          │
    ├──────────────────────────────────────────────────────────────────────┤
    │ Also waiting:  3 PRs to merge ˅    2 briefs to confirm ˅   …         │
    └──────────────────────────────────────────────────────────────────────┘
    · Allow once only shows when the WHOLE command fits on the card;
      a cut prompt offers Deny + Open terminal.
    · Permission cards appear only if omp asks (--approval-mode=always-ask);
      in omp's default mode its tools run without a prompt.
    · A new wait = one desktop notification + the count in the status bar.


 5. THE PAGES   (sidebar tabs = full-screen pages = browser = phone)
 ─────────────────────────────────────────────────────────────────────────────
    [Counter] Ticket  Floor  Dock  Ledger  Start  Presets
       │       │       │      │      │       │      └ kinds of commission;
       │       │       │      │      │       │        broken files say why
       │       │       │      │      │       └ preset · request · where
       │       │       │      │      └ 4 weeks: accepted, green→merged,
       │       │       │      │        cost per change, steps failing most
       │       │       │      └ per repo: issues, PRs, CI runs
       │       │       │        "Commission it" on an issue · "Rerun once"
       │       │       └ a room per project, a figure per agent:
       │       │           ● working   ● hand raised (waits)   ● failed   ○ idle
       │       │         tap a hand → its piece, "given work 7 min ago",
       │       │         Terminal · Open the ticket · Its card on the Counter
       │       └ one commission: punches, foreman's question, pieces by stage
       │         (Waiting · Building · In CI · Done), flow, messages, brief,
       │         Mode, End the commission…
       └ always first; its count stays in view

    Elsewhere:  "Atelier: Open full screen"  ·  atelier counter --browser
                phone: the tailnet link (anyone with it acts as you)


 6. THE `atelier` COMMAND   (for you, or an agent driving commissions)
 ─────────────────────────────────────────────────────────────────────────────
    PRESETS AND PROJECTS
    atelier projects                   projects + their presets (and problems)
    atelier presets                    stored presets
    atelier presets save <file>        project preset → stored preset
    atelier presets rm <name|id>       delete a stored preset

    START                              (prints the foreman's id)
    atelier start <path> --preset X [--worktree N] [--mode M] [--wait] "request"

    FOLLOW
    atelier counter [--browser]        what waits on you, as text
    atelier commissions [--all]        commissions and their state
    atelier status <foreman>           mode, hands, brief, last reply
    atelier wait <foreman>             until it replies, a brief waits, or it
                                       needs a permission (default 540 s)
    atelier ticket <foreman> [--open]  brief, pieces, each hand's result

    STEER
    atelier say <foreman> "message"    write to the foreman as the master
    atelier confirm <foreman>          confirm the brief (shared bench)
    atelier mode <foreman> <mode>      auto|shared|solo|none, until auto picks
    atelier end <foreman>              end it  (agents stay open in Orca!)

    --json on any command · <foreman> = the id start printed (a prefix will do)

    AN AGENT DRIVING ONE
    start … --wait ─► brief or question? show it to YOU; say / confirm only
                      on your word ─► wait ─► ticket ─► you decide ─► end


 7. WHAT THE AGENTS RUN   (`atelier-team`: Orca gives it to each foreman and
                          hand; it survives plugin updates and refuses in a
                          terminal that is not part of a commission)
 ─────────────────────────────────────────────────────────────────────────────
    FOREMAN  status role hand brief kickoff pieces broadcast send wait
             board close release ask
    HAND     read piece post claim report
    `atelier-team ask` = one decision to you, 2–5 options, one open at a time.


 8. END AND TIDY UP
 ─────────────────────────────────────────────────────────────────────────────
    End the commission…  (ticket, Counter lane, or `atelier end`)
       └─► the record closes, but its TERMINALS AND WORKTREES STAY
           → orca worktree rm --worktree id:<…>   (stops its terminals too)
           → git branch -D <the hands' branches>  (if never pushed)


 9. HOUSE HABITS
 ─────────────────────────────────────────────────────────────────────────────
    · Decide on the Counter, not in chat: the foreman asks with options.
    · A hand pushes once, after the checks that cover its change pass.
    · Red CI goes back to the hand that owns the piece, not to a new one.
    · Merge yourself. Nothing leaves the shop without you.
```
