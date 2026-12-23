> **Atelier note.** This is the manual of [Ensemble](https://github.com/DueGin/orca-ensemble), which
> Atelier's engine is a fork of, kept for reference. In Atelier the plugin is called Atelier, the
> commands are `atelier` (was `orca-ensemble`) and `atelier-team` (was `agent-team`), `@atelier`
> replaces `@team`, and workers are never started with full access. In 1.0 the workspace's words are
> *task* (a run of work), *orchestrator* (the lead agent), *worker* (a member), *subtask* (a task),
> *preset* (a team; a `.team.json` in a project is a *project preset*), *worktree* (a worker's worktree),
> *shared mode* and *solo* (team and delegation modes). Stored data and JSON fields keep their old
> names. In 1.0 the Start and Teams tabs and the team editor are gone: the Start and Presets screens replace
> them, in the sidebar, full screen and on the phone. Command names keep their original words
> (`atelier commissions`, `atelier counter`, `atelier ticket`, `atelier-team brief|hand|piece`); the
> [guide](GUIDE.md#formerly) maps them to the current ones. See the
> [README](../README.md#install-the-engine-orca) for every change.

<p align="center"><img src="../assets/logo.png" width="128" alt="Ensemble logo: a round robot orca with an antenna and a black visor, two small robots in front of it"></p>

# Ensemble for Orca · Orca 智能体团队插件

**[English](#english)** · **[中文](#中文)**

![A task's task page: the eight lifecycle stages, the orchestrator's question with its options, and the subtasks by stage](images/ticket.png)

---

## English

**Ensemble** runs a request with a team of coding agents in [Orca](https://github.com/stablyai/orca). A **orchestrator** agent talks to you; **workers** run in their own Orca terminals, each on its own agent CLI and model (Claude, Codex, Gemini, OpenCode, …). The orchestrator works in one of two collaboration modes, or picks one per request:

| Mode | Pattern | How it goes |
| --- | --- | --- |
| **Shared mode** (stored as `team`) | MA-08, shared board | Intake with you first (the orchestrator restates the request and asks), then a spec and a subtask plan you confirm. Workers share a subtask board (dependencies, atomic claims, the plugin workers ready subtasks to idle workers), post on a board (questions, findings, answers), claim the files they edit, optionally get their plans approved, and review each other's done subtasks in a review round. |
| **Solo** (stored as `delegation`) | MA-04, orchestrator–workers | The orchestrator splits the request into self-contained packets, one per role; each worker works alone in its own context and reports only to the orchestrator, who sums up. |
| **Auto** | | The orchestrator picks shared mode or solo per request; the first workers it starts fix the task to that mode. |
| **None** | | No workers: the orchestrator works alone. |

Everything the team does is recorded as a **data flow**: who wrote into which part of the mode (the spec, the subtask board, plan approval, the board, file claims; or the split, the sub-agent contexts, the reports and the summary) and what each part handed to whom. The plugin shows it live.

### Screenshots

**Subtasks** of a task by stage (waiting, building, in CI, done), each with its worker, its plan and the files it holds:

![A task's subtasks in four columns, Waiting, Building, In CI and Done, each subtask with its worker, plan state and held files](images/pieces.png)

**The task page in the light theme**: a task in CI, with a red PR and the failing step on its subtask:

![A task page in the light theme: a task in CI, its subtasks by stage and the workers with their PRs](images/ticket-light.png)

**Atelier panel** in the right sidebar, here on a task's task page: the stages, the orchestrator's question, and the subtasks:

![The Atelier panel's Task page tab at sidebar width: the stages, the orchestrator's question with its options, and the subtasks by stage](images/sidebar.png)

**Presets**: the task kinds as cards, each with its orchestrator, workers and models, and what keeps one from starting:

![The Presets screen: preset cards with their orchestrator, workers and models, a preset that can't start saying why, and a project's own preset](images/presets.png)

<sub>All screenshots, English and Chinese, show the generated demo run of `dev/app-harness.html` (see `dev/build-app-harness.mjs`), not a real run.</sub>

### What you get in Orca

- **Atelier panel** (right sidebar), the same app as full screen in tabs: **Inbox** (what waits on you across every task, answered where it shows; the open tasks by project; the week's measures), **Task page** (one task: the focused workspace's newest, the one you opened from the Inbox, or any other from its picker), **Agents**, **Repos**, **Start** and **Presets**. The task page shows its stages, the spec or the orchestrator's question when they wait on you, the orchestrator's terminal, a message to the orchestrator, the mode (switch it, or see it locked), and **End** behind a second click: it closes the task's run, so the plugin no longer moves it along or messages its workers, and its agents stay open in Orca. **Full screen** opens the same task page as an Orca tab.
  - **Start**: pick a preset card (a stored preset, or a project preset of its project), the project, this workspace or a **new worktree** (a worktree), and write the request; the mode and the language are folded under "Mode and language". **Start…** asks first, naming the preset, the place and the mode, and starts exactly that (if the presets changed meanwhile, it says so instead). In the sidebar you can also make an agent already running here the orchestrator. The same screen runs full screen and on the phone, where it starts through a narrow call: a project Orca knows by name, one of your preset cards, your request.
  - **Presets**: the stored presets and each project's project presets as cards, with **Start…** on each. In the sidebar: **Edit** a stored preset (it opens as JSON in Orca's editor through `.agents/runs/presets/<id>.team.json`, in the folder the plugin keeps out of git; saving it updates the preset for every project, and a file that doesn't check is left as it is), **Copy** it into the project in focus, **Rename** or **Delete** it, **Open the file** of a project preset, and **Draft a preset with an agent** (an agent reads the project, checks which agent CLIs you have and writes a project preset). A name another preset has is refused (the preset keeps its name, and Orca tells you).
  - **Workers on their worktrees**: the task page lists each worker with its worktree's branch and its PR; click one to show its terminal. An ended task lists the worktrees its workers left on disk: ending removes none.
- **A preset's JSON** (`.agents/teams/*.team.json`, or a stored preset opened with **Edit**): the mode, the language, the orchestrator's agent/model/effort, fixed roles (folders, instructions) and the candidate pool (described by what each is good at and must not do). It opens in Orca's own editor; the Presets screen shows what keeps a preset from starting.
  - **Chat or terminal**: for an agent Orca can open as a chat, each runtime (orchestrator, role, candidate) takes a `surface`: `chat`, Orca's own chat client, or `terminal`. claude, codex, grok, cursor, kimi and copilot default to a chat; pi and opencode default to a terminal, because a pi chat starts and stays idle on Orca 1.4.261. Where Orca refuses a chat, the agent starts in a terminal instead and the run says so. A chat has no PATH from the launch hook, so its first message carries the `atelier-team` command's full path, and the plugin's messages reach it as Orca mail.
  - **Models**: a model is any id the agent's account or gateway takes, as Orca's own model picker shows them for that agent (for example `group/auto-claude-opus[1m]`), or a role alias such as omp's `@task`; the effort is one the model takes (Codex models that take `ultra` accept it).
  - **pi models**: Orca passes pi only a `provider/id` model (`pi --list-models` lists them, with the provider). One provider's model can be written bare (`deepseek-v4.1-flash`) and is completed at start; otherwise the preset shows the choices as a problem. On an Orca that can't give pi a model at launch (before 1.4.261), a pi worker starts in a terminal and the plugin adds pi's own `--model` and `--thinking` to its command line.
- **Task page**: one page per task, from the spec to the close: eight stages (Clarify, Plan, Build, Verify, Review, CI, Ready, Close) and a stamp for where it stands, then what waits on you there (the spec, the orchestrator's question). Its tabs: **Subtasks** (the run's subtasks by stage, each with its PR), **Flow** (the live data-flow diagram, who used each part of the run, and the history), **Messages** (the board with read progress), **Reports** (the workers' reports and, in delegation, the orchestrator's summary), **CI** (each PR's required checks) and **Spec**. **Full screen** (on the panel's Task page tab) opens it as an Orca tab, and `atelier ticket <foreman> --open` does the same. **Open in browser** (in the panel, or `atelier ticket <foreman> --browser`) shows the same live task page in a tab of your default browser, served by the plugin on 127.0.0.1 under a random key that changes when Orca restarts (a plugin update keeps it, unless its port was taken meanwhile, so open pages keep working); there it can show the task, focus agents in Orca, confirm a spec, change the mode, answer a permission or the orchestrator's question, write to the orchestrator and end the task, nothing more. There is no `.team-run.json` file any more: an old report link (`/report/<run>`) goes to the run's task page.
- **CI of worker PRs**: each subtask and worker on the task page shows its PR's verdict, and the task page's CI tab shows the required checks: state, why a check waits for an instabox box, where a red run failed, and when a human must merge.
- **All tasks in the browser** (in the panel, or `atelier commissions --browser`): one live page with a card per task that has not ended, across every workspace: team, workspace, the orchestrator's state, a spec waiting for you, the run's subtask progress and its workers. Each card opens that task's task page. Same server and key as the task page.
- **`@atelier` in Orca's own new agent**: start any agent in terminal mode with a first prompt such as

  ```
  @atelier web auto
  Add a dark mode toggle to the settings page
  ```

  and it becomes the orchestrator of the team `web` (a project preset or preset name; optional when the project has one team), in the given mode (optional). Turn it off in Settings → Plugins → Ensemble.
- **Status bar**: active runs, working workers and specs waiting for you; click to open the latest task page.
- **Chinese or English**: set per team (or follow Orca's language): the plugin's instructions to the agents, their replies, specs and board posts, and the plugin's own UI.

### Drive it from other agents (`atelier`)

Any agent or shell on the same Mac, inside Orca or not (Claude Code, Codex, a script), can start tasks with the `atelier` command. Run **Atelier: Install the atelier command (drive tasks from other agents)** in Orca's command palette once: it writes `~/.local/bin/atelier`, which always runs the plugin Orca is running now, even after updates.

```sh
atelier projects                                   # Orca's projects, their project presets, the stored presets
atelier presets                                    # the stored presets: orchestrator, roles, candidates, mode
atelier presets save .agents/teams/web.team.json --no-roles   # keep a project preset as a stored preset
atelier presets rm "Fast pair"                     # delete a stored preset (full name or id)
atelier start ~/code/app --preset web "Add a dark mode toggle to the settings page" --wait
atelier start ~/code/app --preset "Fast pair" "Fix the flaky login test"
atelier wait <orchestrator>             # until the orchestrator replies, a spec waits for confirmation, or it needs a permission
atelier say <orchestrator> "Keep the toggle in Appearance"     # answer the orchestrator, as the person
atelier confirm <orchestrator>          # confirm a shared-mode spec (as Confirm in Atelier does)
atelier ticket <orchestrator>           # the task's page: spec, subtasks, what each worker did
atelier ticket <orchestrator> --browser # the live task page in a browser tab
atelier counter --browser          # what waits on you, across every task, in a browser tab
atelier commissions (tasks) | status <orchestrator> | mode <orchestrator> <auto|shared|solo|none> | end <orchestrator>
```

`start` takes `--preset`, which looks a name up in this order: a project preset of the project (its name or its `.agents/teams/…` path), then a stored preset (its id, its name in any case, or a unique start of its name). A name that is both a project preset and an unrelated stored preset is refused, so give the file or the id; a project preset copied from that stored preset is used. A stored preset works in any project, even one without a project preset. Also `--mode auto|shared|solo|none`, `--language` and `--worktree <name>` (a new worktree; a project preset the project's checkout does not have, such as one merged on the remote but not pulled yet, is looked up in the new worktree, and a preset found in neither removes the worktree again). Without `--preset` it uses the project's only project preset, else the "Default preset" setting; `<foreman>` is the id `start` prints, and a prefix is enough. Add `--json` to any command for JSON. Tasks started this way are ordinary tasks: they show on the Inbox and on their task page.

`presets save <project preset>` keeps a project preset as a stored preset, from the terminal: the path is relative to where you run it (or absolute), the file is checked as the Presets screen checks it (an invalid one is refused with its problems), and a preset of the same name (`--name`, else the preset's name, else the file's) is updated instead of added twice. `--no-roles` leaves out the fixed roles, whose folders belong to one project, and keeps the orchestrator and the candidates. `presets rm` deletes a stored preset named in full or by id; tasks started from it keep their copy of it.

### How it works

Orca plugins can't give agents new tools, so the plugin puts a command, `atelier-team`, on the PATH of every agent Orca starts (an `agent.launch.before` hook). The orchestrator runs `atelier-team status`, `atelier-team hand '<json>'`, `atelier-team brief`, `atelier-team kickoff`, `atelier-team wait`, …; workers run `atelier-team read`, `piece`, `post`, `claim`, `report`. Each call goes over a Unix socket to the plugin's worker, which knows the caller by its Orca terminal (`ORCA_TERMINAL_HANDLE`). The socket lives in `~/.orca-ensemble`, a folder only you can open (on Windows it is a named pipe), and `atelier-team` and `atelier` only connect to a socket that belongs to you, so another user on the same machine can't answer in the plugin's place. `atelier-team help [command]` lists the commands and their JSON fields.

- Workers start with `orca agent launch` (a chat or a terminal, the role's model and effort) in the orchestrator's checkout; the launch hook ties each launch to its terminal and gives Claude its standing instructions as an appended system prompt (other agents get them in their first message).
- Messages to idle agents are typed with `orca terminal send`, never into an agent mid-turn. Messages to a busy agent arrive in the output of its next `atelier-team` command.
- The orchestrator never waits in a command for its workers: after handing out work it ends its turn, so its terminal or chat stays free while they work. The plugin messages it when it is needed: every worker of a solo batch has reported, a team round has finished, a plan waits for approval, a worker writes to it, or a worker waits for you on a permission prompt (it then tells you which one). `atelier-team wait` returns at once with what has come in; a notice the orchestrator was too busy for is sent when its turn ends, or by the minute sweep.
- A worker whose turn ends while it still holds a shared-worktree subtask (it waits for another worker, or for a background command) keeps the subtask, and its last reply goes on the board as an update, not as "done". The plugin reminds it twice; after that the orchestrator hears which subtask is still held and wakes the worker or gives the subtask to someone else. The review round starts only once every subtask is done. `atelier-team board '{"task":"T1"}'` (workers: `atelier-team read`) shows one subtask in full, with its whole result.
- Turn ends come from Orca's agent status and, for Claude, its session transcript (`stop_reason: end_turn`), so an agent's idle status while it starts up is not taken for a finished turn.
- The plugin follows the PR of each worktree worker's branch (found by its branch, in the repository of the subtask's `base` remote) and reads its required checks every sweep. When they finish on the latest commit it messages the orchestrator, so the orchestrator never waits in `gh pr checks --watch`. An infrastructure failure (a lost runner and the like) is rerun once by the plugin itself. PRs a human must merge (lockfiles, CI and deploy config, migrations, env files, agent instruction files, over 1500 changed lines) are flagged, and the orchestrator does not merge them.
- Shared mode's intake can't be skipped: `atelier-team kickoff` needs your own words confirming the spec, found in the orchestrator's transcript or on its screen after the spec was recorded, or your **Confirm** in the panel.
- State lives in `~/.orca-ensemble/<plugin>/` (tasks and runs). It and the socket belong to the plugin's install folder, not to one version, so updating the plugin keeps its tasks, and a running team's agents keep reaching it. The first start of 0.5.15 takes over the tasks an earlier version kept (as a copy), and serves the sockets the agents it started call. Project presets live in the project, `.agents/teams/*.team.json`, shared through git. A preset being edited is written to `.agents/runs/presets/`, which the plugin keeps out of git.

**Native hand-off.** When the orchestrator runs `atelier-team hand` or `kickoff`, the plugin has that command run `orca agent launch` in the orchestrator's own shell, so Orca treats the orchestrator as the one delegating: each worker shows in the orchestrator's chat as **Handed off to agent**, exactly as when an agent in Orca launches another one itself. In solo mode each subtask is also an Orca subtask assigned to its worker (`orchestration task-create` and `dispatch`, without injecting another turn); when the worker runs `atelier-team report`, the plugin sends Orca's `worker_done` from the worker's own shell, so the result shows in the orchestrator's chat as **Update from worker** and Orca settles the subtask. Shared-worktree workers work many turns (claims, reviews, mentions) and are tracked by the plugin. On an older Orca without `orca orchestration`, the plugin launches and reads workers itself.

**Parallel work in worktrees.** A delegated subtask can get its own child worktree of the orchestrator's workspace. `atelier-team hand` takes, per subtask, `worktree` (its name), `base` (required with it: the remote branch the PR will merge into, such as `origin/main`, or the fork's remote in a fork; there is no default, because Orca's project can point at a fork's upstream), `issue` (the GitHub issue it delivers, preferably its URL, which names the right repository) and `paths` (the files or folders it expects to change). Such a subtask always starts a new hand in the new worktree; the worker commits on its branch and doesn't push. The plugin warns, without refusing, when claimed paths overlap another worktree subtask of the call or a worker still working. For a request with several deliverables the orchestrator follows an epic flow: a spec, an epic and sub-issues opened with `gh`, waves of at most 4 sub-issues whose dependencies are merged, one worktree subtask per sub-issue. When a worker reports, the orchestrator reviews its branch, pushes it, opens the PR with `Closes #<issue>`, waits for the repo's required checks and merges. `atelier-team release '{"member":"<name>"}'` then removes the worker's worktree with `orca worktree rm`, never forced and never deleting the branch: Orca refuses a worktree with uncommitted changes (its message comes back and nothing changes), and the result says whether the branch was pushed.

**Permissions.** A worker the plugin starts in a terminal runs with full access (`--dangerously-skip-permissions` for Claude, `--dangerously-bypass-approvals-and-sandbox` for Codex, the same arguments Orca's own Full access uses), so delegated work never waits on a prompt. A chat's permission is Orca's per-agent setting (Settings → Agents), which a launch can't change: set the agents you delegate to as chats to **Full access** there, or choose **Terminal (CLI)** for them in the team.

**Model lists.** Orca gives plugins no method for its model lists, so the worker reads them as Orca's own `orca` CLI does: it reads `orca-runtime.json` in Orca's profile folder (the local socket and its token) and sends one request, `agentSession.modelCatalog`, over that socket. It sends nothing else with the token, keeps no copy of it, and only connects to a socket owned by you. This is an Orca-internal request: if an Orca update changes it, the editor quietly falls back to the plugin's own suggestions.

**Agents.** claude, codex, omp and grok open as chats by default; pi always runs in a terminal (its chat starts and does nothing). omp takes its own `provider/model` ids and roles; Orca lists their models, like every agent's. When Orca has no list for omp or pi, it asks the agent itself: `omp models --json` (OMP 19; `omp --list-models` before it) and `pi --list-models`.

### Requirements

- **Orca 1.4.274 or later** (plugin host API 1.9; 1.4.274 draws the plugin's own sidebar icon). Older Orca can't load this plugin.
- Node.js on the PATH for the `atelier-team` command (Orca's bundled runtime is used as a fallback).
- Agents in **terminal mode**. Orca's Chat UI sessions don't run launch hooks, so `@atelier` and `atelier-team` work only in terminal agents; the panel always starts terminal agents.
- Local workspaces. SSH and remote Orca servers are not supported yet.
- `gh` installed and signed in, for the CI of worker PRs. `instabox` is optional: it tells why a check waits.
- macOS, Linux or Windows. On Windows, set Orca's terminal shell to **Git Bash**: the plugin rewrites an agent's launch command as a POSIX shell command, and `atelier-team` is a shell script, so neither runs in PowerShell or cmd yet. An agent that runs its own commands in PowerShell can't use `atelier-team` yet either. Agents in WSL workspaces don't get `atelier-team`, and the panel doesn't start teams there.

### Install

```sh
orca plugin install https://github.com/Mysios-Labs-inc/atelier
```

or Orca → Settings → Plugins → install from the Git URL above. Review and enable it: it asks for workspace, agent, terminal, notification and storage access. `dist/` is committed, so a Git install needs no build.

From a folder (development):

```sh
npm install
npm run build
orca plugin dev load .        # asks you to approve its access once
```

### Project preset

```json
{
  "version": 1,
  "name": "web",
  "goal": "Ship features in the web app end to end",
  "mode": "auto",
  "language": "en",
  "lead": { "agent": "claude", "model": "opus", "effort": "high" },
  "roles": [
    { "name": "frontend", "agent": "claude", "model": "sonnet", "folders": ["web/src"], "instructions": "Builds the React UI." },
    { "name": "backend", "agent": "codex", "model": "gpt-5.5-codex", "folders": ["api"], "instructions": "Owns the HTTP API." }
  ],
  "candidates": [
    { "name": "", "agent": "gemini", "model": "gemini-2.5-flash", "notes": "Good at: quick research, reading large files\nDo not give it: changes to the API" }
  ]
}
```

Roles own stable areas; candidates are a pool the orchestrator assigns work to by their notes (and treats "do not give it" as a hard rule). Either may be empty, not both. `model` and `effort` are optional (the CLI's defaults). `language` is `zh`, `en`, or left out to follow Orca.

### Development

```sh
npm run typecheck && npm test   # unit tests, including a fake Orca that runs both modes end to end
npm run watch                    # rebuild dist/ on change; Orca reloads a development plugin
```

Layout: `src/worker/` (the plugin worker: hooks, the `atelier-team` server, runs, the panel API), `src/cli/atelier-team.ts` (the command), `src/shared/` (run model, subtask board, data flow, prompts in English and Chinese), `src/ui/` (the one app frame, React: the sidebar and the full-screen pages), `dev/` (static harnesses for the UI with a fake `window.orca`).

Versions: each release is a git tag `vX.Y.Z`, the version in `orca-plugin.json` and `package.json`. To release, bump both, run `npm run build`, commit, then tag and push the tag.

---

## 中文

**Ensemble** 在 [Orca](https://github.com/stablyai/orca) 里用一个智能体团队完成需求。你只和**协调器**对话；**工作者**各自运行在自己的 Orca 终端里，每个角色用自己的 agent CLI 和模型（Claude、Codex、Gemini、OpenCode……）。协调器按下面的协作模式工作，也可以按需求自动选择：

| 模式 | 模式编号 | 过程 |
| --- | --- | --- |
| **共享**（存储为 `team`） | MA-08，共享黑板 | 先需求对接：协调器复述需求、提问，再写出需求规格和子任务计划，由你确认。工作者共用子任务板（依赖、原子认领、插件把就绪子任务派给空闲工作者），在团队黑板上提问、报告问题、回答，认领要改的文件，可选计划审批，最后一轮互相评审已完成的子任务。 |
| **独立**（存储为 `delegation`） | MA-04，编排者-执行者 | 协调器把需求拆成独立的子任务，每个角色一个；工作者各自在自己的上下文里完成，只向协调器汇报，协调器汇总。 |
| **自动** | | 协调器按需求选择共享或独立；第一批工作者启动后整个任务固定为该模式。 |
| **无** | | 不启动工作者，协调器独自完成。 |

团队的每一步都会记录成**数据流**：谁写入了模式的哪个组件（需求规格、子任务板、计划审批、黑板、文件认领；或子任务拆分、子智能体上下文、结果汇报、汇总），以及组件交给了谁。插件实时展示。

### 截图

每个任务的**任务页**：八个阶段、等你处理的事项、协调器的控制，以及按阶段排列的子任务：

![任务页：八个阶段和按阶段排列的子任务](images/ticket-zh.png)

右侧边栏的 **Atelier 面板**（这里是一个任务的任务页）和**预设**页：

<p>
<img src="images/panel-zh.png" alt="Atelier 面板的任务页标签页：阶段和按阶段排列的子任务" width="300">
<img src="images/presets-zh.png" alt="预设页：每张预设卡片列出协调器、工作者和模型，不能开始的预设写明原因" width="300">
</p>

### 在 Orca 里能看到的

- **Atelier 面板**（右侧边栏）：**收件箱**（所有任务里等你处理的事项，就地处理；按项目排列的进行中任务；本周的度量）和**任务页**（一个任务：当前工作区最新的那个、你从收件箱打开的那个，或从选择器里换成别的）。任务页显示阶段、等你处理的规格或协调器的问题、协调器的终端、给协调器发消息、协作模式（可切换，锁定时显示），以及需要再点一次确认的**结束**：它会关闭任务的运行，插件不再推进它，也不再给工作者发消息，它的 agent 仍在 Orca 里保持打开。**全屏**会把同一张任务页在 Orca 标签页中打开。
  - **开始**：选一张预设卡片（已保存的预设，或项目自己的项目预设）、项目、当前工作区或**新建工作树**（worktree），写下需求；模式和语言收在“模式和语言”里。**开始…**会先询问，说明预设、位置和模式，然后只启动你确认的内容（如果预设在此期间变了，会提示而不是启动别的）。在侧边栏里还可以把当前工作区里已在运行的 agent 设为协调器。同一个页面也能全屏和在手机上使用，那里通过一个受限的调用启动：Orca 知道名字的项目、你的一张预设卡片、你的需求。
  - **预设**：已保存的预设和每个项目的项目预设都显示为卡片，每张都有**开始…**。在侧边栏里还可以：**编辑**已保存的预设（通过 `.agents/runs/presets/<id>.team.json` 以 JSON 在 Orca 的编辑器中打开，放在插件排除在 git 之外的目录里；保存即更新预设，对所有项目生效，检查不通过的文件保持原样）、**复制**到当前项目、**重命名**或**删除**、**打开**项目预设的文件，以及**让智能体起草预设**（一个 agent 阅读项目、查看你装了哪些 agent CLI，然后写出项目预设）。别的预设已占用的名字会被拒绝（预设保持原名，Orca 会告诉你）。
  - **工作树上的工作者**：任务页列出每名工作者及其工作树分支和 PR；点击可打开它的终端。已结束的任务会列出工作者留在磁盘上的工作树：结束不会删除任何工作树。
- **预设的 JSON**（`.agents/teams/*.team.json`，或用**编辑**打开的已保存预设）：模式、语言、协调器的 agent / 模型 / 推理强度、固定角色（目录、说明）和候选工作者池（写清擅长什么、不要交给它什么）。它在 Orca 自己的编辑器里打开；预设页会显示哪些问题让预设不能开始。
  - **图形界面或命令行**：对 Orca 能以聊天打开的智能体，协调器、角色和候选工作者各有一个 `surface`：`chat`（Orca 自带的聊天客户端）或 `terminal`（终端）。claude、codex、grok、cursor、kimi、copilot 默认图形界面；pi 和 opencode 默认命令行，因为在 Orca 1.4.261 上 pi 的聊天会启动后不干活。选图形界面但 Orca 打不开时，会改用终端启动，运行结果里会写明。聊天没有启动钩子给的 PATH，所以它的第一条消息里带着 `atelier-team` 的完整路径，插件给它的消息以 Orca 邮件送达。
  - **模型**：模型可以是智能体所用账号或网关接受的任意 id，即 Orca 自己的模型选择器为该智能体显示的那些（例如 `group/auto-claude-opus[1m]`），也可以是 omp 的 `@task` 这类角色别名；推理强度要是该模型支持的（支持 `ultra` 的 Codex 模型可用这一档）。
  - **pi 的模型**：Orca 只把 `provider/id` 形式的模型交给 pi（`pi --list-models` 里有，前面是 provider）。只有一个 provider 有的模型可以只写模型名（如 `deepseek-v4.1-flash`），启动时自动补全；否则预设会把可选值作为问题列出。在无法在启动时给 pi 指定模型的 Orca（1.4.261 之前）上，pi 工作者改用终端启动，插件把 pi 自己的 `--model` 和 `--thinking` 加到它的命令行上。
- **任务页**：每个任务一个页面，从规格到关闭：八个阶段（澄清、规划、执行、验证、评审、CI、就绪、收尾）和一个表示当前状态的印章，接着是等你处理的事项（规格、协调器的问题）。它的标签页：**子任务**（按阶段排列的子任务，各带其 PR）、**数据流**（实时数据流图、各部分的使用者和历史）、**消息**（带已读进度的团队黑板）、**报告**（工作者的汇报，独立模式下还有协调器的总结）、**CI**（每个 PR 的必需检查）和**规格**。在面板的「任务页」标签页点**全屏**即在 Orca 标签页中打开，`atelier ticket <foreman> --open` 效果相同。**在浏览器中打开**（面板里，或 `atelier ticket <foreman> --browser`）在默认浏览器的标签页里显示同一份实时任务页，由插件在 127.0.0.1 上用随机密钥提供，密钥在 Orca 重启后会变（更新插件不会变，除非其端口已被占用，已打开的页面继续可用）；在那里它可以显示任务、聚焦 Orca 里的 agent、确认规格、切换模式、回答权限请求或协调器的问题、给协调器发消息和结束任务，仅此而已。不再有 `.team-run.json` 文件：旧的报告链接（`/report/<run>`）会跳到该运行的任务页。
- **PR 的 CI**：任务页上的每个子任务和工作者都显示其 PR 的结论，任务页的 CI 标签页显示要求的检查：状态、检查为什么在等 instabox 机器、红色运行失败在哪里、什么时候必须由人合并。
- **在浏览器中查看所有任务**（面板里，或 `atelier commissions --browser`）：一个实时页面，每个未结束的任务一张卡片，覆盖所有工作区：团队、工作区、协调器状态、等待你确认的需求规格、运行的子任务进度和工作者。每张卡片可打开该任务的任务页。与任务页用同一个服务和密钥。
- **在 Orca 自带的新建 agent 里用 `@atelier`**：以终端模式新建任意 agent，第一条消息这样写：

  ```
  @atelier web auto
  给设置页加一个深色模式开关
  ```

  它就会成为团队 `web`（项目预设或预设的名字；项目里只有一个团队时可省略）的协调器，模式可选。可在 设置 → 插件 → Ensemble 里关闭。
- **状态栏**：进行中的运行、工作中的工作者、等你确认的规格；点击打开最新的任务页。
- **中文或英文**：按团队设置（或跟随 Orca 的界面语言），影响插件给智能体的指令、它们的回复、规格和黑板帖子，以及插件自己的界面。

### 让其他 agent 来驱动（`atelier`）

同一台 Mac 上的任何 agent 或终端，无论在不在 Orca 里（Claude Code、Codex、脚本），都可以用 `atelier` 命令开始任务。在 Orca 命令面板里运行一次 **Atelier: Install the atelier command (drive commissions from other agents)**：它会写入 `~/.local/bin/atelier`，这个命令总是调用 Orca 当前运行的插件，插件更新后也不用重装。

```sh
atelier projects                                   # Orca 里的项目、各自的项目预设、已保存的预设
atelier presets                                    # 已保存的预设：协调器、角色、候选工作者、模式
atelier presets save .agents/teams/web.team.json --no-roles   # 把项目预设存为预设
atelier presets rm "Fast pair"                     # 删除预设（完整名称或 id）
atelier start ~/code/app --preset web "给设置页加一个暗色模式开关" --wait
atelier start ~/code/app --preset "Fast pair" "修复不稳定的登录测试"
atelier wait <foreman>             # 等到协调器回复、规格待确认，或需要授权
atelier say <foreman> "开关放在外观设置里"                 # 以用户身份回复协调器
atelier confirm <foreman>          # 确认共享的需求规格（等同 Atelier 里的「确认」）
atelier ticket <foreman>           # 任务的任务页：规格、子任务、每个工作者做了什么
atelier ticket <foreman> --browser # 在浏览器标签页里查看实时任务页
atelier counter --browser          # 在浏览器标签页里查看所有任务里等你处理的事项
atelier commissions | status <foreman> | mode <foreman> <auto|shared|solo|none> | end <foreman>
```

`start` 用 `--preset` 按这个顺序查找名称：先找项目里的项目预设（名称或 `.agents/teams/…` 路径），再找已保存的预设（id、不区分大小写的名称，或能唯一区分的名称开头）。已保存的预设在任何项目里都能用，没有项目预设的项目也可以。另外支持 `--mode auto|shared|solo|none`、`--language` 和 `--worktree <名称>`（新建工作树；项目检出目录里没有的项目预设，比如已合并到远端但还没拉取的，会到新工作树里查找，两处都没有时会把新工作树删掉）。不带 `--preset` 时用项目里唯一的项目预设，否则用「默认预设」设置；`<foreman>` 是 `start` 打印的 id，写前缀即可。任何命令加 `--json` 输出 JSON。这样开始的任务就是普通任务：会显示在收件箱和它的任务页上。

`presets save <项目预设>` 在终端里把项目预设存为预设：路径相对于运行命令的目录（也可写绝对路径），文件按「预设」界面的规则校验（不合格会被拒绝并列出问题），已有同名预设（名称取 `--name`，否则取预设名，再否则取文件名）时更新它而不是再加一个。`--no-roles` 不保存固定角色（它们的目录只属于一个项目），保留协调器和候选工作者。`presets rm` 删除按完整名称或 id 指定的预设；已用它开始的任务保留自己的副本。

### 原理

Orca 插件不能给 agent 加工具，所以插件通过 `agent.launch.before` 钩子把一个命令 `atelier-team` 放进 Orca 启动的每个 agent 的 PATH。协调器运行 `atelier-team status`、`atelier-team hand '<json>'`、`brief`、`kickoff`、`wait`……，工作者运行 `read`、`piece`、`post`、`claim`、`report`。每次调用经 Unix socket 发给插件的 worker，worker 按调用者所在的 Orca 终端（`ORCA_TERMINAL_HANDLE`）识别身份。socket 放在只有你本人能打开的 `~/.orca-ensemble` 目录里（Windows 上是命名管道），`atelier-team` 和 `atelier` 只连接属于你本人的 socket，同一台机器上的其他用户无法冒充插件。`atelier-team help [命令]` 列出命令和 JSON 字段。

- 工作者用 `orca agent launch`（图形界面或终端、角色的模型和推理强度）启动在协调器的检出目录里；启动钩子把每次启动和它的终端对应起来，并以追加系统提示的方式给 Claude 常驻指令（其他 agent 在第一条消息里收到）。
- 给空闲 agent 的消息用 `orca terminal send` 输入，绝不打断进行中的回合；给忙碌 agent 的消息会附在它下一次 `atelier-team` 命令的输出里。
- 协调器不会停在命令里等工作者：派出工作后就结束本轮，工作者工作期间它的终端或任务保持空闲。需要它时插件会给它发消息：委派的一批工作者都已汇报、团队的一轮结束、有计划待审批、有工作者给它留言，或有工作者在等你处理权限请求（它会告诉你是哪一个）。`atelier-team wait` 立即返回已收到的内容；协调器正忙时错过的通知，会在它这一轮结束或每分钟的巡检时补发。
- 共享模式下，工作者在手上还有子任务时结束回合（比如在等别的工作者，或在等后台命令），子任务仍归它，它的最后回复会作为 update 而不是 done 贴到黑板上。插件会提醒它两次；之后协调器会收到哪个子任务还被占着的通知，由它叫醒工作者或把子任务交给别人。所有子任务完成后才进入互评轮。`atelier-team board '{"task":"T1"}'`（工作者用 `atelier-team read`）可读取单个子任务的全文和完整结果。
- 回合结束依据 Orca 的 agent 状态，Claude 还会读取它的任务记录（`stop_reason: end_turn`），不会把启动时的空闲状态误当成完成。
- 插件按工作者分支找到它的 PR（在子任务 `base` 远程所在的仓库里），每次巡检都读取 PR 要求的检查。检查在最新提交上结束时，插件给协调器发消息，协调器不必停在 `gh pr checks --watch` 里等。基础设施故障（丢了 runner 之类）插件会自己重跑一次；需要人合并的 PR（锁文件、CI 和部署配置、迁移、环境文件、agent 指令文件、改动超过 1500 行）会被标出，协调器不会自己合并。
- 共享模式的需求对接不能跳过：`atelier-team kickoff` 需要你在规格之后亲口确认的原话（从协调器的任务记录或屏幕里核对），或你在面板里按**确认**。
- 状态保存在 `~/.orca-ensemble/<plugin>/`。状态和 socket 属于插件的安装目录，而不是某个版本，所以更新插件后任务还在，正在运行的团队的 agent 也仍能连上插件。0.5.15 第一次启动时会接管旧版本保存的任务（复制一份），并继续服务旧版本启动的 agent 所用的 socket。项目预设保存在项目里的 `.agents/teams/*.team.json`，通过 git 共享。正在编辑的预设写在 `.agents/runs/presets/` 下，插件会把它排除在 git 之外。

**原生委派。** 协调器运行 `atelier-team hand` 或 `kickoff` 时，插件让这个命令在协调器自己的 shell 里执行 `orca agent launch`，所以在 Orca 看来是协调器自己在委派：每个工作者都会在协调器的聊天里显示为「**已移交给智能体**」，和在 Orca 里让一个 agent 直接启动另一个 agent 时完全一样。独立模式下，每个子任务还会登记为 Orca 子任务并派给对应工作者（`orchestration task-create` 和 `dispatch`，不额外注入回合）；工作者运行 `atelier-team report` 时，插件从工作者自己的 shell 发出 Orca 的 `worker_done`，结果会在协调器的聊天里显示为「**来自工作者的更新**」，Orca 同时把子任务标记为完成。共享模式的工作者会有很多回合（认领、互评、被 @），由插件跟踪。没有 `orca orchestration` 的旧版 Orca 上，仍由插件自己启动和读取工作者。

**在工作树里并行工作。** 委派的子任务可以有自己的工作树，作为协调器工作区的子工作树。`atelier-team hand` 的每个子任务可以带 `worktree`（工作树名）、`base`（与它一起必填：PR 要合并进的远程分支，例如 `origin/main`，在 fork 中是 fork 的远程；没有默认值，因为 Orca 的项目可能指向 fork 的上游）、`issue`（子任务要完成的 GitHub issue，最好填 URL，它会指明所属仓库）和 `paths`（子任务预计会改动的文件或文件夹）。这样的子任务总是在新工作树里启动一个新工作者；工作者在自己的分支上提交，不推送。声明的路径与本次调用中的其他工作树子任务、或仍在工作的工作者重叠时，插件会提醒（不会拒绝）。需求包含多个可以分别交付的部分时，协调器按 epic 流程进行：写需求说明，用 `gh` 开 epic 和子 issue，按依赖分波次（每波最多 4 个、依赖已合并的子 issue），每个子 issue 一个工作树子任务。工作者汇报后，协调器审查它的分支、推送、开 PR 并写上 `Closes #<issue>`，等仓库要求的检查通过后合并。之后 `atelier-team release '{"member":"<成员名>"}'` 用 `orca worktree rm` 删除该工作者的工作树，从不强制、也不删除分支：工作树里有未提交的改动时 Orca 会拒绝（返回它的消息，且不改变任何东西），结果会说明分支是否已推送。

**权限。** 插件以命令行（终端）启动的工作者一律完全访问（Claude 加 `--dangerously-skip-permissions`，Codex 加 `--dangerously-bypass-approvals-and-sandbox`，与 Orca 自己的「完全访问」用的参数相同），委派的工作不会停下来等授权。图形界面（聊天）的权限是 Orca 里按智能体的设置（设置 → 智能体），启动时无法改变：把要以图形界面委派的智能体在那里设为「**完全访问**」，或者在团队里给它们选「命令行」。

**模型列表。** Orca 没有给插件提供读取模型列表的方法，所以 worker 按 Orca 自带的 `orca` 命令行的方式去读：读取 Orca 配置目录里的 `orca-runtime.json`（本地 socket 和它的 token），通过这个 socket 只发一个请求 `agentSession.modelCatalog`。插件不会用这个 token 发任何其他请求，也不保存它，只连接属于你本人的 socket。这是 Orca 的内部接口：如果 Orca 更新后它变了，编辑器会悄悄退回插件自带的建议值。

**智能体。** claude、codex、omp、grok 默认以图形界面打开；pi 一律用命令行（它的聊天启动后不干活）。omp 使用它自己的 `provider/model` 和角色写法；它们的模型和其他智能体一样由 Orca 列出。Orca 没有 omp 或 pi 的列表时，直接问智能体本身：`omp models --json`（OMP 19；更早的版本用 `omp --list-models`）和 `pi --list-models`。

### 要求

- **Orca 1.4.274 或更新**（插件宿主 API 1.9；1.4.274 起才能显示插件自己的侧栏图标）。旧版 Orca 无法加载。
- `atelier-team` 命令需要 PATH 里有 Node.js（没有时用 Orca 自带的运行时）。
- agent 使用**终端模式**。Orca 的 Chat UI 会话不经过启动钩子，`@atelier` 和 `atelier-team` 只在终端 agent 里可用；面板启动的总是终端 agent。
- 仅本地工作区。暂不支持 SSH 和远程 Orca 服务器。
- 要显示 PR 的 CI，需要安装并登录 `gh`；`instabox` 可选（用来说明检查为什么在排队）。
- macOS、Linux 或 Windows。在 Windows 上，请把 Orca 的终端 shell 设为 **Git Bash**：插件会把 agent 的启动命令改写成 POSIX shell 命令，而 `atelier-team` 是 shell 脚本，两者暂时都无法在 PowerShell 或 cmd 中运行。在 PowerShell 里执行自身命令的 agent 也暂时用不了 `atelier-team`。WSL 工作区里的 agent 用不了 `atelier-team`，面板也不会在那里启动团队。

### 安装

```sh
orca plugin install https://github.com/Mysios-Labs-inc/atelier
```

或在 Orca → 设置 → 插件 里用上面的 Git 地址安装，查看并启用（它会请求工作区、agent、终端、通知和存储权限）。`dist/` 已提交到仓库，从 Git 安装无需构建。

从本地目录安装（开发）：

```sh
npm install
npm run build
orca plugin dev load .        # 第一次需要批准权限
```

### 项目预设

格式见上方英文部分的 [Team file](#team-file)。固定角色负责项目中稳定的区域；候选工作者是一个模型池，协调器按描述分工（"不要交给它"的工作一律不给）。两者可以只有其一，但不能都为空。`model` 和 `effort` 可省略（用该 CLI 的默认值）；`language` 填 `zh`、`en`，或省略以跟随 Orca。

### 开发

```sh
npm run typecheck && npm test   # 单元测试，包括用模拟的 Orca 把两种模式各跑一遍
npm run watch                    # 改动后重新构建 dist/；Orca 会重载开发中的插件
```

版本：每个发布版本都有对应的 git tag `vX.Y.Z`，与 `orca-plugin.json` 和 `package.json` 里的版本号一致。发布时同时改这两处的版本号，运行 `npm run build`，提交后打 tag 并推送。

## License

MIT
