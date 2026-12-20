// What the panel and the ticket ask the worker for (`plugin.request`).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { excerpt, runFinished, taskOf, type Run } from "../shared/collab";
import { effectiveMode, isPromptLanguage, isTeamMode, languageFromLocale, PLUGIN_MESSAGE_PREFIX, type PromptLanguage, type TeamMode } from "../shared/modes";
import { modeOfWord, modeWord, type ModeWord } from "../shared/presets-view";
import { promptsFor } from "../shared/prompts";
import { plannerPrompt } from "../shared/planner";
import { teamFileName, TEAMS_DIR } from "../shared/team";
import { blankTeam, checkTeam, newPresetId, teamTitle, type Preset, type Team } from "../shared/team";
import type { AppState, LeadView, MemberWorktreeView, PendingBriefView, ProjectView, RunDetail, RunView, StartInput } from "../shared/views";
import { ledgerViewOf, handsAtWork, lanesOf, metricsOf, readySinceOf, redactPaths, revertedBy, waitingItems, type BoardLead, type BoardMetrics, type BoardView, type LedgerEntry } from "../shared/board";
import type { LedgerView } from "../shared/ledger-view";
import { prCiView } from "../shared/ci";
import { lifecycleOf, stampOf } from "../shared/lifecycle";
import type { TicketHand, TicketView } from "../shared/ticket";
import { createCommission } from "./commission";
import { createDock, liveGh, type DockGh } from "./dock";
import { screenOf, type Screen } from "../shared/pages";
import { mergedReverts } from "./gh";
import { floorOf, type FloorView } from "../shared/floor";
import { readLedger } from "./ledger";
import { ompUsage } from "./transcripts";
import { answerKeys, maskQuestion, recognizePrompt } from "./permission-prompt";
import type { Question } from "../shared/ticket";
import type { OrcaAdapter, WorkspaceRow } from "./adapter";
import { isChatHandle, surfaceOf, type Surface } from "../shared/agents";
import { LaunchRefused } from "./adapter";
import { advance, endLeadSession, resolveModel } from "./collab";
import { newLaunchId, type LeadSession, type MemberSession, type Store, type TeamSource } from "./store";
import { cannotRead, readPresets, readPresetsOrProblem, readPresetStore, saveTeamFile, teamFiles, teamOfLead, updatePresets } from "./teams";
import { modelChoices } from "./model-choices";
import { baseName, isWslPath } from "../shared/paths";
import { OrcaModels } from "./orca-models";
import { PresetEdits } from "./preset-edits";
import type { PhoneUrl } from "./tailnet";

export interface ApiDeps {
  /** When an answer re-reads the screen after its key, in ms since the last read (tests pass zeros). */
  answerSettleMs?: readonly number[];
  /** An agent's state, events first, then a probe of its terminal. */
  live?: (terminalId: string) => string | null;
  adapter: OrcaAdapter;
  /** Orca's own model lists (tests pass their own). */
  models?: OrcaModels;
  store: Store;
  settings(): Promise<AppState["settings"]>;
  locale(): string;
  problems(): string[];
  /** The platform the worker and its agents run on; the worker's own unless a test sets it. */
  platform?: NodeJS.Platform;
  /** The browser view: its URL (null until the worker's web server listens) for a page under the token (`c/<lead>` is a
   *  commission's ticket), or for the counter without one; and how to open a URL. */
  browser?: { url(route?: string): string | null; open(url: string): Promise<void>; /** True once the server failed to listen. */ failed?(): boolean };
  /** The counter's address on the master's tailnet (the worker's own, which starts or stops that server by the settings). */
  phone?: () => Promise<PhoneUrl>;
  /** Presets opened as files (the worker's own, which follows saves after a restart; tests pass theirs). */
  presetEdits?: PresetEdits;
  /** The worker's log, for what the counter hides from the master (a screen it could not read). */
  log?: (message: string) => void;
  /** What the dock reads from GitHub (tests pass a fake). */
  dockGh?: DockGh;
}

export function runView(run: Run, memberOf: (agentId: string) => Pick<MemberSession, "agent" | "model" | "pr" | "ciError"> | undefined = () => undefined): RunView {
  return {
    id: run.id,
    mode: run.mode,
    title: run.title,
    status: run.status,
    round: run.round,
    rounds: run.rounds,
    planApproval: run.planApproval,
    language: run.language,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    brief: run.brief ? { title: run.brief.title, goal: run.brief.goal, acceptance: run.brief.acceptance } : null,
    members: run.members.map((member) => {
      const record = memberOf(member.agentId);
      return { role: member.role, agentId: member.agentId, title: member.title, state: member.state, task: excerpt(member.task, 280), retired: member.retired, agent: record?.agent ?? null, model: record?.model ?? null, pr: record?.pr ? prCiView(record.pr) : null, ciError: record?.ciError?.message ?? null };
    }),
    tasks: run.tasks.map((task) => ({ id: task.id, title: excerpt(task.title, 160), role: task.role, state: task.state, ownerTitle: task.ownerTitle, waitingOn: task.state === "todo" ? task.deps.filter((dep) => taskOf(run, dep)?.state !== "done") : [], plan: task.plan?.status ?? null, sentBack: task.feedback !== "" && task.state !== "done" })),
    posts: run.posts.slice(-40).map((post) => ({ seq: post.seq, round: post.round, author: post.author, kind: post.kind, text: excerpt(post.text, 600), to: post.to, at: post.at })),
    postCount: run.posts.length,
    claims: run.claims.map((claim) => ({ role: claim.role, path: claim.path || "." })),
    events: run.events.slice(-60),
    batches: run.batches.map((batch) => ({ round: batch.round, title: excerpt(batch.title, 120), packets: batch.taskIds.length, warnings: batch.warnings.length, followUp: batch.followUp, summarized: batch.summaryAt !== null })),
  };
}

function detailView(run: Run, deps: ApiDeps): RunDetail {
  return {
    id: run.id,
    leadAgentId: run.leadAgentId,
    mode: run.mode,
    title: run.title,
    reason: run.reason,
    status: run.status,
    round: run.round,
    rounds: run.rounds,
    planApproval: run.planApproval,
    language: run.language,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    brief: run.brief,
    leadReadSeq: run.leadReadSeq,
    members: run.members.map((member) => {
      const record = deps.store.member(member.agentId);
      return { role: member.role, agentId: member.agentId, title: member.title, state: member.state, task: excerpt(member.task, 6000), result: member.result, collected: member.collected, readSeq: member.readSeq, inboxSeq: member.inboxSeq, retired: member.retired, dispatchedAt: member.dispatchedAt, agent: record?.agent ?? null, model: record?.model ?? null, live: deps.adapter.stateOf(member.agentId), pr: record?.pr ? prCiView(record.pr) : null, ciError: record?.ciError?.message ?? null };
    }),
    tasks: run.tasks.map((task) => ({ id: task.id, title: task.title, detail: task.detail, role: task.role, deps: task.deps, waitingOn: task.state === "todo" ? task.deps.filter((dep) => taskOf(run, dep)?.state !== "done") : [], files: task.files, state: task.state, owner: task.owner, ownerTitle: task.ownerTitle, result: task.result, plan: task.plan ? { text: task.plan.text, status: task.plan.status, feedback: task.plan.feedback, delivered: task.plan.delivered } : null, feedback: task.feedback, createdBy: task.createdBy, updatedAt: task.updatedAt })),
    posts: run.posts.slice(-300).map((post) => ({ ...post, text: excerpt(post.text, 6000) })),
    claims: run.claims.map((claim) => ({ ...claim, path: claim.path || "." })),
    events: run.events,
    batches: run.batches.map((batch) => ({ ...batch })),
  };
}

function pendingView(lead: LeadSession): PendingBriefView | null {
  const pending = lead.brief;
  if (!pending) return null;
  return {
    brief: pending.brief,
    roles: pending.roles,
    rounds: pending.rounds,
    planApproval: pending.planApproval,
    tasks: (pending.tasks ?? []).map((task) => ({ title: task.title, detail: task.detail ?? "", role: task.role ?? null, after: (task.after ?? []).map(String), files: task.files ?? [] })),
    at: pending.at,
    confirmed: pending.confirmedBy === "panel",
  };
}

const sourceText = (lead: LeadSession) => (lead.source.kind === "file" ? lead.source.file : lead.source.kind === "preset" ? "preset" : "inline");

/** A task's issue: a URL names it and its trailing number; a bare number has no link. */
function issueView(issue: string | number): { number: number | null; url: string | null } {
  const text = String(issue);
  if (/^\d+$/.test(text)) return { number: Number(text), url: null };
  const trailing = /(\d+)\/?$/.exec(text);
  return { number: trailing ? Number(trailing[1]) : null, url: text };
}

/** A member's worktree for the panel: `removed` once the lead released it (`removedAt`). */
function memberWorktreeView(worktree: NonNullable<MemberSession["worktree"]>, pr: MemberSession["pr"], ciError: MemberSession["ciError"]): MemberWorktreeView {
  return { name: worktree.name, branch: worktree.branch, path: worktree.path, removed: worktree.removedAt !== undefined, issue: worktree.issue === undefined ? null : issueView(worktree.issue), pr: pr ? prCiView(pr) : null, ciError: ciError?.message ?? null };
}

async function leadView(deps: ApiDeps & { live: (terminalId: string) => string | null }, lead: LeadSession): Promise<LeadView> {
  const { team, source } = await teamOfLead(deps.adapter.orca, lead);
  const run = deps.store.leadRun(lead.terminalId, false);
  const state = (lead.endedAt ? "ended" : deps.live(lead.terminalId) ?? "unknown") as LeadView["state"];
  const name = baseName(lead.path);
  return {
    terminalId: lead.terminalId,
    workspaceId: lead.workspaceId,
    workspaceName: name,
    path: lead.path,
    teamTitle: teamTitle(team, source),
    source: sourceText(lead),
    team,
    language: lead.language,
    configured: team.mode,
    override: lead.mode,
    locked: lead.locked,
    effective: effectiveMode(team.mode, lead.mode, lead.locked),
    state,
    createdAt: lead.createdAt,
    ended: lead.endedAt !== null,
    roles: lead.roles.map((role) => ({ name: role.name, candidate: role.candidate, agent: role.agent, model: role.model })),
    members: deps.store.members().filter((member) => member.leadTerminalId === lead.terminalId).map((member) => ({ terminalId: member.terminalId, role: member.role, title: member.title, agent: member.agent, model: member.model, state: deps.live(member.terminalId) ?? "unknown", worktree: member.worktree ? memberWorktreeView(member.worktree, member.pr, member.ciError) : null })),
    pendingBrief: pendingView(lead),
    questionWaits: !!lead.question,
    run: run ? runView(run, (agentId) => deps.store.member(agentId)) : null,
    runCount: deps.store.allRuns().filter((entry) => entry.leadAgentId === lead.terminalId).length,
    // Once per worktree: a shared bench's hands all hold the same one, and a commission's worktree no hand started in
    // is listed too.
    worktrees: [...new Map([
      ...deps.store.allRuns().flatMap((entry) => (entry.leadAgentId === lead.terminalId && entry.bench && !entry.bench.removedAt ? [[entry.bench.id, { name: entry.bench.name, branch: entry.bench.branch, path: entry.bench.path }] as const] : [])),
      ...deps.store.members().flatMap((member) => (member.leadTerminalId === lead.terminalId && member.worktree && !member.worktree.removedAt ? [[member.worktree.id, { name: member.worktree.name, branch: member.worktree.branch, path: member.worktree.path }] as const] : [])),
    ]).values()],
  };
}

/** How long one board read answers later callers. */
const BOARD_REUSE_MS = 2000;
/** How long the measures are kept: they read every session file of the last 28 days' commissions. */
const METRICS_REUSE_MS = 60_000;
/** How long GitHub's revert PRs are kept per repository. */
const REVERTS_REUSE_MS = 10 * 60_000;
const MONTH_MS = 28 * 86_400_000;

const toLanguage = (value: unknown, fallback: PromptLanguage): PromptLanguage => (isPromptLanguage(value) ? value : fallback);

export function createApi(deps: ApiDeps) {
  const { adapter, store } = deps;
  const orca = adapter.orca;
  const orcaModels = deps.models ?? new OrcaModels(() => adapter.profilePath);
  const presetEdits = deps.presetEdits ?? new PresetEdits(orca);

  /** Orca's local projects with their team files. `strict`: a failed project list rejects, for Start and Presets, where
   *  an empty list would read as "no projects"; the app state keeps showing the rest of the sidebar without them. */
  async function projects(strict = false): Promise<ProjectView[]> {
    const [list, workspaces] = await Promise.all([
      orca.host.call<{ projects: { id: string; name: string; kind: "git" | "folder"; hostId: string; path: string; hidden?: boolean }[] }>("project.list", {}).then((result) => result.projects).catch((error: unknown) => {
        if (strict) throw new Error(`Orca did not list its projects: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }),
      adapter.listWorkspaces().catch(() => []),
    ]);
    const views: ProjectView[] = [];
    for (const project of list.filter((entry) => !entry.hidden && entry.hostId === "local")) {
      // Team files come from the project's main checkout.
      const root = workspaces.find((workspace) => workspace.projectId === project.id && workspace.path === project.path)?.path ?? project.path;
      const files = await teamFiles(root);
      views.push({ id: project.id, name: project.name, path: project.path, kind: project.kind, hostId: project.hostId, teams: files.map((file) => ({ file: file.file, title: file.title, errors: file.errors, mode: file.team?.mode ?? null, ...(file.team?.preset ? { presetId: file.team.preset.id } : {}) })) });
    }
    return views;
  }

  /** Agent states by workspace from Orca, at most every 10 s per workspace; a restarted worker has none yet. */
  const refreshedAt = new Map<string, number>();
  async function refreshStates(workspaces: { id: string; path: string }[]): Promise<void> {
    const wanted = new Set<string>();
    for (const lead of store.leads().filter((entry) => !entry.endedAt)) {
      const row = workspaces.find((entry) => entry.path === lead.path);
      if (row) wanted.add(row.id);
      if (!lead.workspaceId && row) await store.patchLead(lead.terminalId, { workspaceId: row.id });
    }
    await Promise.all([...wanted].filter((id) => Date.now() - (refreshedAt.get(id) ?? 0) > 10_000).map(async (id) => {
      refreshedAt.set(id, Date.now());
      for (const row of await adapter.listAgents(id)) {
        if (!row.terminalId) continue;
        const was = adapter.agents.get(row.terminalId);
        if (!was || Date.now() - was.at > 10_000) adapter.agents.set(row.terminalId, { ...(was ?? {}), ...row, terminalId: row.terminalId, workspaceId: was?.workspaceId ?? id, at: Date.now() });
      }
    }));
  }

  /** Fills in states no event reported yet, for the sessions the panel shows. */
  async function probeStates(): Promise<void> {
    const terminals = [...store.leads().filter((lead) => !lead.endedAt).map((lead) => lead.terminalId), ...store.members().filter((member) => !store.lead(member.leadTerminalId)?.endedAt).map((member) => member.terminalId)];
    const probed = await Promise.all(terminals.filter((id) => !adapter.stateOf(id)).slice(0, 12).map(async (id) => [id, await adapter.probeState(id)] as const));
    probeCache = new Map(probed);
  }
  let probeCache = new Map<string, string | null>();
  const liveState = (terminalId: string) => adapter.stateOf(terminalId) ?? probeCache.get(terminalId) ?? null;

  /** The workspace Orca shows, as a row of `workspace.list` and its path: its id is the row's, or `<repo>::<path>`. */
  function focusedOf(focusedId: string | null, workspaces: readonly WorkspaceRow[]): { row: WorkspaceRow | undefined; path: string | null } {
    const row = focusedId ? workspaces.find((entry) => entry.id === focusedId || focusedId.endsWith(`::${entry.path}`)) : undefined;
    return { row, path: row?.path ?? (focusedId?.includes("::") ? focusedId.slice(focusedId.indexOf("::") + 2) : null) };
  }

  async function state(): Promise<AppState> {
    await store.load();
    const settings = await deps.settings();
    const context = await adapter.focusedWorkspace().catch(() => null);
    const focusedId = context?.workspaceId ?? null;
    const workspaces = await adapter.listWorkspaces().catch(() => []);
    await refreshStates(workspaces).catch(() => undefined);
    await probeStates().catch(() => undefined);
    const { row: focusedRow, path: focusedPath } = focusedOf(focusedId, workspaces);
    const projectList = await projects();
    const focusedProject = projectList.find((project) => project.id === focusedRow?.projectId) ?? projectList.find((project) => focusedPath === project.path);
    const agents = focusedId ? await adapter.listAgents(focusedId) : [];
    for (const row of agents) if (row.terminalId && !adapter.agents.has(row.terminalId)) adapter.agents.set(row.terminalId, { ...row, terminalId: row.terminalId, workspaceId: focusedId, at: Date.now() });
    const leads = await Promise.all(store.leads().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 40).map((lead) => leadView({ ...deps, live: liveState }, lead)));
    // The sidebar still opens when the stored presets can't be read; the problem shows with the plugin's others.
    const presetRead = await readPresetsOrProblem(orca);
    const inFocus = (lead: LeadView) => (focusedPath ? lead.path === focusedPath : false);
    leads.sort((a, b) => Number(inFocus(b)) - Number(inFocus(a)) || Number(a.ended) - Number(b.ended) || b.createdAt.localeCompare(a.createdAt));
    return {
      focused: context ? {
        workspaceId: focusedId,
        name: context.displayName,
        branch: context.branch,
        path: focusedPath,
        projectId: focusedProject?.id ?? null,
        projectPath: focusedProject?.path ?? null,
        projectName: focusedProject?.name ?? null,
        projectKind: focusedProject?.kind ?? null,
        agents: agents.filter((row) => row.terminalId).map((row) => ({ terminalId: row.terminalId!, title: row.title, agent: row.agent, state: row.state, role: store.lead(row.terminalId) ? "lead" : store.member(row.terminalId) ? "member" : null })),
      } : null,
      leads,
      planners: store.planners().filter((job) => job.root === focusedPath).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 5),
      projects: projectList,
      presets: presetRead.presets,
      presetsProblem: presetRead.problem,
      unreadablePresets: presetRead.unreadable.map(({ id, name, why }) => ({ id, name, why })),
      settings,
      locale: deps.locale(),
      pluginReady: { cli: adapter.cliPath !== null, problems: presetRead.problem ? [...deps.problems(), presetRead.problem] : deps.problems() },
    };
  }

  /**
   * Starts the lead in a terminal or a chat, as its team says; a chat Orca refuses here falls back to a terminal. Orca's
   * launch takes the model; where it refuses one for an agent, the terminal launch's hook adds the CLI's own flags.
   */
  async function startLead(input: { path: string; team: Team; prompts: { chat: string; terminal: string } }): Promise<{ terminalId: string; surface: Surface }> {
    const lead = input.team.lead;
    const wanted = surfaceOf(lead);
    const model = lead.model && lead.agent === "pi" ? await resolveModel(lead.model) : lead.model;
    try {
      return await adapter.launch({ path: input.path, agent: lead.agent, model, effort: lead.effort, prompt: wanted === "chat" ? input.prompts.chat : input.prompts.terminal, focus: true, surface: wanted });
    } catch (error) {
      if (!(error instanceof LaunchRefused) || wanted !== "chat") throw error;
      // The terminal's prompt carries the launch marker, which gives the lead its system prompt.
      return adapter.launch({ path: input.path, agent: lead.agent, model, effort: lead.effort, prompt: input.prompts.terminal, focus: true, surface: "terminal" });
    }
  }

  /** Refuses a workspace in WSL: the plugin leaves its agents' launches alone, so they have no `atelier-team`. */
  function notInWsl(path: string | null | undefined): void {
    if ((deps.platform ?? process.platform) === "win32" && isWslPath(path)) throw new Error("Commissions can't run in a WSL workspace yet: its agents can't reach the plugin. Pick a Windows workspace.");
  }

  /** Starts a lead in a workspace (existing, or a new worktree of a project) on a team, with the user's request. */
  async function start(input: StartInput): Promise<{ terminalId: string; workspaceId: string | null; path: string; team: string }> {
    // Where the lead will run: a new worktree of the project, else the workspace (or the project) named.
    notInWsl(input.newWorkspace && input.projectPath ? input.projectPath : (input.workspacePath ?? input.projectPath));
    const settings = await deps.settings();
    if (input.newWorkspace && input.projectPath) {
      // A team file the project's checkout has wins, as the panel shows and edits it; one only the new worktree has
      // (merged on the remote, not pulled yet) is found there. A team found nowhere, or a lead that fails to start,
      // removes the worktree again; once the lead runs in it, an error leaves the worktree to the lead.
      const made = await adapter.createWorkspace({ projectPath: input.projectPath, name: input.newWorkspace.name, baseBranch: input.newWorkspace.baseBranch });
      let leadRuns = false;
      try {
        const picked = await resolveTeam(input.team, settings.defaultTeam, made.path);
        return await launchLead(input, settings, picked, { path: made.path, workspaceId: made.workspaceId, projectName: baseName(input.projectPath), onStarted: () => (leadRuns = true) });
      } catch (error) {
        if (leadRuns) throw error;
        const left = await adapter.discardWorkspace(made.workspaceId).then(() => null, (failure: unknown) => failure);
        if (!left) throw error;
        throw new Error(`${error instanceof Error ? error.message : String(error)} The new worktree at ${made.path} could not be removed: ${left instanceof Error ? left.message : String(left)}`);
      }
    }
    const path = input.workspacePath ?? input.projectPath;
    if (!path) throw new Error("Pick a workspace or a project.");
    const picked = await resolveTeam(input.team, settings.defaultTeam);
    return launchLead(input, settings, picked, { path, workspaceId: null, projectName: baseName(path) });
  }

  async function launchLead(input: StartInput, settings: Awaited<ReturnType<ApiDeps["settings"]>>, picked: { team: Team; source: TeamSource }, where: { path: string; workspaceId: string | null; projectName: string; onStarted?: () => void }): Promise<{ terminalId: string; workspaceId: string | null; path: string; team: string }> {
    const source = picked.source;
    let team = picked.team;
    const override = input.mode && isTeamMode(input.mode) && input.mode !== team.mode ? input.mode : null;
    const language = toLanguage(input.language ?? team.language, settings.language === "auto" ? languageFromLocale(deps.locale()) : settings.language);
    team = { ...team, language };
    const P = promptsFor(language);
    const launchId = newLaunchId();
    const sourceLabel = source.kind === "file" ? source.file : source.kind === "preset" ? `the preset "${teamTitle(team)}"` : "the preset chosen at start";
    const prompt = P.leadStartPrompt(team, sourceLabel, input.request);
    const systemPrompt = P.orchestratorPrompt(team, sourceLabel);
    const prompts = { chat: `${P.chatNote(adapter.teamBin)}\n\n${prompt}`, terminal: `[atelier:${launchId}]\n${prompt}` };
    const base = { projectId: null, projectName: "", source, team, language, mode: override, locked: null, roles: [], brief: null };
    // The issue goes on the launch too: Orca's launch hook writes the lead from it, and may do so after the index update below.
    await store.addLaunch({ id: launchId, kind: "lead", prompt, systemPrompt, lead: { ...base, workspaceId: null, path: where.path, ...(input.issue ? { issue: input.issue } : {}) }, createdAt: new Date().toISOString() });
    const { terminalId } = await startLead({ path: where.path, team, prompts });
    where.onStarted?.();
    await store.updateIndex((index) => {
      const lead = index.leads[terminalId];
      index.leads[terminalId] = { ...(lead ?? { ...base, terminalId, workspaceId: null, agentSessionId: null, createdAt: new Date().toISOString(), endedAt: null }), workspaceId: lead?.workspaceId ?? where.workspaceId, path: where.path, projectName: where.projectName, ...(input.issue ? { issue: input.issue } : {}) } as LeadSession;
    });
    return { terminalId, workspaceId: store.lead(terminalId)?.workspaceId ?? where.workspaceId, path: where.path, team: source.kind === "file" ? `the project preset ${teamTitle(picked.team, source.file)}` : sourceLabel };
  }

  /** Makes an agent already running in the focused workspace a team's lead. */
  async function adopt(input: { terminalId: string; workspaceId: string | null; path: string; team: StartInput["team"]; mode?: TeamMode; language?: PromptLanguage }): Promise<{ ok: true }> {
    notInWsl(input.path);
    const settings = await deps.settings();
    const picked = await resolveTeam(input.team, settings.defaultTeam);
    let team = picked.team;
    const override = input.mode && input.mode !== team.mode ? input.mode : null;
    const language = toLanguage(input.language ?? team.language, settings.language === "auto" ? languageFromLocale(deps.locale()) : settings.language);
    team = { ...team, language };
    await store.setLead({ terminalId: input.terminalId, workspaceId: input.workspaceId, path: input.path, projectId: null, projectName: baseName(input.path), source: picked.source, team, language, mode: override, locked: null, roles: [], brief: null, agentSessionId: null, createdAt: new Date().toISOString(), endedAt: null });
    const label = picked.source.kind === "file" ? picked.source.file : `the preset "${teamTitle(team)}"`;
    const sent = await adapter.sendIfIdle(input.terminalId, promptsFor(language).leadStartPrompt(team, label, ""));
    if (!sent) await adapter.send(input.terminalId, promptsFor(language).leadStartPrompt(team, label, ""));
    return { ok: true };
  }

  /**
   * The team a start or an adoption names. In a new worktree (`worktree`), a team file is looked up in the project's
   * checkout first, as before (the panel shows and edits that copy), then in the worktree, which has one merged on the
   * remote that the checkout has not pulled.
   */
  async function resolveTeam(choice: StartInput["team"], defaultTeam: string, worktree?: string): Promise<{ team: Team; source: TeamSource }> {
    if (choice.kind === "file" || choice.kind === "named") {
      const roots = worktree && worktree !== choice.root ? [choice.root, worktree] : [choice.root];
      // Each file keeps the folder it was found in: the session re-reads it from there, not from its own worktree.
      const lists = await Promise.all(roots.map(async (root) => (await teamFiles(root)).map((entry) => ({ ...entry, root }))));
      const fromFile = (entry: (typeof lists)[number][number]) => {
        if (!entry.team) throw new Error(`The project preset ${entry.file} has problems: ${entry.errors.join("; ")}`);
        return { team: entry.team, source: { kind: "file", file: entry.file, root: entry.root } as TeamSource };
      };
      const named = (name: string) => {
        const key = name.toLowerCase();
        for (const list of lists) {
          const found = list.find((entry) => entry.file === name || entry.title.toLowerCase() === key || entry.file.toLowerCase().endsWith(`/${key}.team.json`));
          if (found) return found;
        }
        return undefined;
      };
      if (choice.kind === "file") {
        const found = lists.map((list) => list.find((entry) => entry.file === choice.file)).find(Boolean);
        if (!found) throw new Error(`The project preset ${choice.file} could not be read.`);
        return fromFile(found);
      }
      // The first place with team files decides the "only team".
      const here = lists.find((list) => list.length) ?? [];
      const wanted = choice.name ?? (here.length === 1 ? here[0]!.file : defaultTeam || null);
      const found = wanted ? named(wanted) : undefined;
      if (found) return fromFile(found);
      if (choice.presetId) return resolveTeam({ kind: "preset", presetId: choice.presetId }, defaultTeam);
      const titlesOf = (list: { file: string; title: string }[]) => list.map((entry) => entry.title).join(", ") || "none";
      const seen = new Set<string>();
      const all = lists.flat().filter((entry) => !seen.has(entry.file) && seen.add(entry.file));
      const stored = await readPresetStore(orca);
      const presets = stored.presets.map((entry) => teamTitle(entry.team)).join(", ") || "none";
      const project = baseName(choice.root);
      // A stored entry this version can't read, by name or id: say so, not that there is no such preset.
      const stuck = wanted ? stored.unreadable.find((entry) => entry.id === wanted || entry.name?.toLowerCase() === wanted.toLowerCase()) : undefined;
      if (stuck) throw new Error(cannotRead(stuck));
      if (wanted) throw new Error(`No preset "${wanted}" for ${project}. Project presets: ${titlesOf(all)}; presets: ${presets}.`);
      throw new Error(`${project} has ${here.length ? `${here.length} project presets` : "no project preset"}: name one with --preset (project presets: ${titlesOf(here)}; presets: ${presets}).`);
    }
    if (choice.kind === "preset") {
      const preset = (await readPresets(orca)).find((entry) => entry.id === choice.presetId);
      if (!preset) throw new Error("The preset was not found.");
      return { team: { ...preset.team, preset: { id: preset.id, name: teamTitle(preset.team) } }, source: { kind: "preset", presetId: preset.id } };
    }
    const checked = checkTeam(choice.team);
    if (!checked.ok) throw new Error(checked.errors.join("\n"));
    return { team: checked.team, source: { kind: "inline" } };
  }

  async function setMode(input: { terminalId: string; mode: TeamMode | ModeWord }): Promise<{ ok: boolean; error?: string; notified?: boolean }> {
    // A browser or phone posts this JSON too: the mode is checked here, not trusted from the caller's types. The shop's
    // words (shared, solo) and the stored names (team, delegation) both work.
    const mode = modeOfWord(input.mode) ?? (isTeamMode(input.mode) ? input.mode : null);
    if (!mode) return { ok: false, error: `There is no mode "${String(input.mode)}": use auto, shared, solo or none.` };
    await store.load();
    const lead = store.lead(input.terminalId);
    if (!lead) return { ok: false, error: "That commission is gone." };
    if (lead.endedAt) return { ok: false, error: "That commission has ended." };
    if (lead.locked) return { ok: false, error: lead.language === "zh" ? `本委托已锁定为${lead.locked === "team" ? "共享工作台" : "独立"}模式。` : `This commission is locked to ${modeWord(lead.locked)} mode.` };
    const { team } = await teamOfLead(orca, lead);
    const next = mode === team.mode ? null : mode;
    await store.setSessionMode(input.terminalId, next);
    const notified = await adapter.sendIfIdle(input.terminalId, promptsFor(lead.language).modeChangedPrompt(next, team.mode));
    return { ok: true, notified };
  }

  /** Briefs being confirmed now, so two clicks at once can't send the kickoff twice. */
  const confirming = new Set<string>();

  /** Confirms the brief a lead waits on and tells the lead to start; nothing is sent for a session that is gone, ended or has no brief waiting. */
  async function confirmBrief(input: { terminalId: string }): Promise<{ ok: boolean; notified?: boolean; error?: string }> {
    await store.load();
    const lead = store.lead(input.terminalId);
    if (!lead) return { ok: false, error: "That commission is gone." };
    if (lead.endedAt) return { ok: false, error: "That commission has ended." };
    if (!lead.brief || lead.brief.confirmedBy === "panel" || confirming.has(lead.terminalId)) return { ok: false, error: "No brief waits for confirmation in that commission." };
    confirming.add(lead.terminalId);
    try {
      await store.setPendingBrief(lead.terminalId, { ...lead.brief, confirmedBy: "panel" });
      const text = lead.language === "zh"
        ? `${PLUGIN_MESSAGE_PREFIX} 用户在 Atelier 里确认了需求简报和工件计划。现在运行 atelier-team kickoff，userConfirmation 填 "confirmed in panel"。`
        : `${PLUGIN_MESSAGE_PREFIX} The user confirmed the brief and piece plan in Atelier. Run atelier-team kickoff now, with userConfirmation "confirmed in panel".`;
      const notified = await adapter.send(lead.terminalId, text);
      if (!notified) return { ok: false, notified: false, error: "Confirmed, but the foreman's terminal did not take the kickoff message: open it and tell it to start." };
      return { ok: true, notified: true };
    } finally {
      confirming.delete(lead.terminalId);
    }
  }

  /** Why the browser view has no address: its server failed to listen (permanent), or has not listened yet. */
  function browserMissing(): string {
    return deps.browser?.failed?.() ? "The browser view did not start; see the plugin log." : "The browser view is not available yet; try again in a moment.";
  }

  /** The browser view's address: the ticket of a run's commission with `runId`, else the counter. Opens it in the
   *  default browser unless `open` is false. */
  async function openInBrowser(input: { runId?: string; open?: boolean }): Promise<{ ok: boolean; url?: string; error?: string }> {
    const run = input.runId === undefined ? undefined : store.get(input.runId);
    if (input.runId !== undefined && !run) return { ok: false, error: "The commission was not found." };
    const url = deps.browser?.url(run ? `c/${encodeURIComponent(run.leadAgentId)}` : undefined);
    if (!url) return { ok: false, error: browserMissing() };
    if (input.open === false) return { ok: true, url };
    try {
      await deps.browser!.open(url);
      return { ok: true, url };
    } catch (error) {
      return { ok: false, url, error: `The browser could not be opened: ${String(error)}` };
    }
  }

  /**
   * Opens a page of the browser view (the counter, or a ticket at `route`) in a new Orca browser tab of the current
   * worktree, shown without switching to that worktree. `page` names it in the messages.
   */
  async function openTab(route: string | undefined, page: Screen | "ticket", fallbackPath: string | null = null): Promise<{ ok: boolean; url?: string; error?: string }> {
    const url = deps.browser?.url(route);
    if (!url) return { ok: false, error: browserMissing() };
    // The CLI resolves `--worktree active` through the caller's folder, and the worker runs in the plugin's own folder,
    // which no workspace contains (seen live: "No Orca workspace contains the current directory"). So the tab goes to
    // the workspace Orca shows now, named by its path as the other CLI calls here name workspaces; with none shown, to
    // `fallbackPath` (a ticket's own checkout).
    let focusedId: string | null;
    try {
      focusedId = (await adapter.focusedWorkspace())?.workspaceId ?? null;
    } catch (error) {
      if (!fallbackPath) return { ok: false, url, error: `Orca did not say which workspace is open: ${String(error)}` };
      deps.log?.(`open ${page}: Orca did not say which workspace is open (${String(error)}); opening it in the commission's checkout`);
      focusedId = null;
    }
    // A list that fails still leaves a `<repo>::<path>` id readable (focusedOf).
    const path = focusedOf(focusedId, focusedId ? await adapter.listWorkspaces().catch(() => []) : []).path ?? fallbackPath;
    if (!path) return { ok: false, url, error: `Open a workspace in Orca first: the ${page} opens as a tab of the workspace you are in.` };
    try {
      await adapter.runCli(["tab", "create", "--url", url, "--worktree", `path:${path}`, "--focus"], 30_000);
      return { ok: true, url };
    } catch (error) {
      return { ok: false, url, error: `The browser tab could not be opened: ${String(error)}` };
    }
  }

  /** Opens one of the shop's pages (the counter unless another is named) in an Orca tab. */
  const openFullScreen = (input: { screen?: string }) => {
    const screen = screenOf(input.screen) ?? "counter";
    return openTab(screen === "counter" ? undefined : screen, screen);
  };

  /** Opens a commission's ticket in an Orca tab, as Open full screen opens the counter. */
  async function openTicket(input: { leadId: string }): Promise<{ ok: boolean; url?: string; error?: string }> {
    await store.load();
    const lead = store.lead(input.leadId);
    if (!lead) return { ok: false, error: "That commission is gone." };
    return openTab(`c/${encodeURIComponent(input.leadId)}`, "ticket", lead.path);
  }

  /** The merged PRs (`repo#number`) GitHub's revert PRs name, per repository, kept for a while; null when gh can't be asked. */
  const revertReads = new Map<string, { at: number; keys: Promise<string[] | null> }>();
  function revertsOf(repo: string): Promise<string[] | null> {
    const known = revertReads.get(repo);
    if (known && Date.now() - known.at < REVERTS_REUSE_MS) return known.keys;
    const keys = mergedReverts(repo).then((prs) => revertedBy(repo, prs), () => null);
    revertReads.set(repo, { at: Date.now(), keys });
    return keys;
  }

  /**
   * What the omp sessions of the commissions active in the last 28 days spent in that time: each lead's and member's
   * session once. Null when none of their sessions was found (agents other than omp, or files gone).
   */
  async function usageOfMonth(nowMs: number): Promise<{ cost: number; tokens: number } | null> {
    const since = nowMs - MONTH_MS;
    return usageOfLeads(new Set(store.allRuns().filter((run) => Date.parse(run.updatedAt) >= since).map((run) => run.leadAgentId)), since);
  }

  /** What the omp sessions of these leads and their members spent since `sinceMs`, each session once; null when none was found. */
  async function usageOfLeads(leadIds: ReadonlySet<string>, sinceMs: number): Promise<{ cost: number; tokens: number } | null> {
    const sessions = new Map<string, string>();
    for (const leadId of leadIds) {
      const lead = store.lead(leadId);
      if (!lead) continue;
      if (lead.agentSessionId) sessions.set(lead.agentSessionId, lead.path);
      for (const member of store.members()) if (member.leadTerminalId === leadId && member.agentSessionId) sessions.set(member.agentSessionId, member.worktree?.path ?? lead.path);
    }
    let found = false;
    let cost = 0;
    let tokens = 0;
    for (const [sessionId, cwd] of sessions) {
      const used = await ompUsage(cwd, sessionId, sinceMs);
      if (!used) continue;
      found = true;
      cost += used.cost;
      tokens += used.tokens;
    }
    return found ? { cost, tokens } : null;
  }

  /** The ledger's CI verdicts of a run's PRs since it started (one per PR head, the last recorded) and its first green. */
  function ciOfRun(ledger: readonly LedgerEntry[], runId: string, prKeys: ReadonlySet<string>, since: string): { finished: number; failed: number; firstPass: string | null } {
    const heads = new Map<string, LedgerEntry & { kind: "ci" }>();
    for (const entry of ledger) {
      if (entry.kind !== "ci" || entry.at < since || !(entry.runId === runId || prKeys.has(`${entry.repo}#${entry.pr}`))) continue;
      heads.set(`${entry.repo}#${entry.pr}@${entry.sha}`, entry);
    }
    const verdicts = [...heads.values()];
    const passes = verdicts.filter((entry) => entry.verdict === "pass").map((entry) => entry.at).sort();
    return { finished: verdicts.length, failed: verdicts.filter((entry) => entry.verdict === "fail").length, firstPass: passes[0] ?? null };
  }

  /** A ticket's spend, kept for a moment: the ticket is read every few seconds and working agents' transcripts change
   *  all the time, so each read would parse them again. */
  const ticketUsage = new Map<string, { at: number; usage: Promise<{ cost: number; tokens: number } | null> }>();
  /**
   * What the foreman and the hands of its latest run spent, or null unless every one of their sessions was read: a total
   * with a session missing (another agent than omp, a session not known yet, a transcript that can't be read) would
   * show part of the spend as all of it.
   */
  function usageOfTicket(lead: LeadSession, hands: readonly MemberSession[]): Promise<{ cost: number; tokens: number } | null> {
    const known = ticketUsage.get(lead.terminalId);
    if (known && Date.now() - known.at < METRICS_REUSE_MS) return known.usage;
    const crew = [{ agent: lead.team.lead.agent, sessionId: lead.agentSessionId, cwd: lead.path }, ...hands.map((hand) => ({ agent: hand.agent, sessionId: hand.agentSessionId, cwd: hand.worktree?.path ?? lead.path }))];
    const usage = (async () => {
      if (crew.some((agent) => agent.agent !== "omp" || !agent.sessionId)) return null;
      const read = await Promise.all(crew.map((agent) => ompUsage(agent.cwd, agent.sessionId, 0)));
      if (read.some((used) => used === null)) return null;
      return read.reduce<{ cost: number; tokens: number }>((sum, used) => ({ cost: sum.cost + used!.cost, tokens: sum.tokens + used!.tokens }), { cost: 0, tokens: 0 });
    })();
    ticketUsage.set(lead.terminalId, { at: Date.now(), usage });
    usage.catch(() => ticketUsage.delete(lead.terminalId));
    return usage;
  }

  /**
   * One commission on one page: the eight punches, the foreman and hands, the question and brief that wait on the master,
   * the run, and the measures. Null for a session that is not known. The agents' states are the ones the board last read.
   */
  async function ticket(input: { leadId: string }): Promise<TicketView | null> {
    await store.load();
    const lead = store.lead(input.leadId);
    if (!lead) return null;
    const view = await leadView({ ...deps, live: liveState }, lead);
    const run = store.leadRun(lead.terminalId, false) ?? null;
    const ended = lead.endedAt !== null;
    // The lead's hands across all its runs stay on record: the ticket is about the latest run, so only its hands count
    // (an earlier run's red PR must not fail this one's CI).
    const inRun = run ? new Set(run.members.map((member) => member.agentId)) : null;
    const members = store.members().filter((member) => member.leadTerminalId === lead.terminalId && (!inRun || inRun.has(member.terminalId)));
    const retired = new Set((run?.members ?? []).filter((member) => member.retired).map((member) => member.agentId));
    const hands: TicketHand[] = members.map((member) => ({
      terminalId: member.terminalId,
      title: member.title,
      role: member.role,
      agent: member.agent,
      model: member.model ?? null,
      state: liveState(member.terminalId) ?? "unknown",
      retired: retired.has(member.terminalId),
      worktree: member.worktree ? { name: member.worktree.name, branch: member.worktree.branch } : null,
      pr: member.pr ? { number: member.pr.number, url: member.pr.url, state: member.pr.state, verdict: member.pr.verdict } : null,
    }));
    // The ticket reaches browsers and the phone: the question is masked as the counter masks it.
    const question = lead.question ? maskQuestion(lead.question) : null;
    // A hand owes its branch's PR once it reported (the run says done, or the engine already marked `noPr`), while it
    // still works on a worktree and that branch has no open or merged PR: released hands and removed worktrees owe
    // nothing. Not waiting for the engine's next sweep to set `noPr` keeps the ticket from reading Ready in between
    // (seen live: Ready with "no PR" for half a minute before the PR showed).
    const reportedInRun = new Set((run?.members ?? []).filter((member) => member.state === "done").map((member) => member.agentId));
    // A shared bench's one PR is owed once, by the hand still on the commission that holds its worktree, and only once
    // the commission has finished (its first hand being done is not the commission being done).
    const reported = (member: MemberSession) => (run?.mode === "team" ? runFinished(run) : reportedInRun.has(member.terminalId));
    // The PR is looked for on every hand of the worktree: the engine follows it through the earliest one, retired or not.
    const hasPr = (member: MemberSession) => store.benchmates(member).some((entry) => !!entry.pr && entry.pr.state !== "closed");
    const owesPr = (member: MemberSession) => !!member.worktree && !member.worktree.removedAt && !retired.has(member.terminalId) && store.holdsBench(member, retired) && !hasPr(member) && (!!member.noPr || reported(member));
    const lifecycle = {
      pendingBrief: view.pendingBrief,
      run,
      hands: members.map((member) => ({ agentId: member.terminalId, pr: member.pr ? prCiView(member.pr) : null, ciError: member.ciError?.message ?? null, owesPr: owesPr(member) })),
      ended,
      question: question !== null,
      personWaiting: !ended && [view.state, ...hands.filter((hand) => !hand.retired).map((hand) => hand.state)].some((state) => state === "blocked" || state === "waiting"),
      // The notes in the session's language, as its prompts and the ticket around them.
      language: lead.language,
    };
    const punches = lifecycleOf(lifecycle);

    const prKeys = new Set(members.flatMap((member) => (member.pr ? [`${member.pr.repo}#${member.pr.number}`] : [])));
    const ci = run ? ciOfRun(await readLedger(store.dir), run.id, prKeys, run.createdAt) : { finished: 0, failed: 0, firstPass: null };
    // From the brief's confirmation (the run starts then) to the first green PR; with no PR at all and none owed, to the
    // last piece a hand finished (a report in delegation, a done piece in a team run), not to the run's last change,
    // which closing it or a late post would move.
    const lastDone = run?.events.filter((event) => event.action === "report" || event.action === "collect" || event.action === "done").map((event) => event.at).sort().at(-1) ?? null;
    const readyAt = ci.firstPass ?? (run && prKeys.size === 0 && !members.some(owesPr) && runFinished(run) ? lastDone : null);
    const readyMinutes = run && readyAt ? Math.max(0, Math.round((Date.parse(readyAt) - Date.parse(run.createdAt)) / 60_000)) : null;
    const usage = await usageOfTicket(lead, members);

    return {
      leadId: lead.terminalId,
      runId: run?.id ?? null,
      project: lead.projectName || view.workspaceName,
      // The foreman's own words, which may name a checkout: redacted as the board redacts them.
      title: redactPaths(run?.title || view.pendingBrief?.brief.title || view.teamTitle),
      team: view.teamTitle,
      mode: view.effective,
      modeFromFile: view.override === null,
      locked: lead.locked,
      round: run?.round ?? null,
      rounds: run?.rounds ?? null,
      stamp: stampOf(lifecycle, punches),
      ended,
      worktreesLeft: ended ? view.worktrees.map(({ name, branch }) => ({ name, branch })) : [],
      createdAt: lead.createdAt,
      punches,
      foreman: { terminalId: lead.terminalId, agent: lead.team.lead.agent, model: lead.team.lead.model ?? null, state: view.state },
      hands,
      pendingBrief: view.pendingBrief,
      question,
      run: run ? detailView(run, deps) : null,
      measures: { tokens: usage?.tokens ?? null, cost: usage?.cost ?? null, ciRounds: { finished: ci.finished, failed: ci.failed }, readyMinutes },
    };
  }

  /** What the measures and the ledger screen need beyond the ledger: the month's usage and the reverts, read at `nowMs`. */
  interface MeasureInputs {
    nowMs: number;
    usage: { cost: number; tokens: number } | null;
    reverted: string[] | null;
  }
  let inputsRead: { at: number; inputs: Promise<MeasureInputs> } | null = null;
  function measureInputs(ledger: readonly LedgerEntry[]): Promise<MeasureInputs> {
    if (inputsRead && Date.now() - inputsRead.at < METRICS_REUSE_MS) return inputsRead.inputs;
    const nowMs = Date.now();
    const next = (async () => {
      const repos = [...new Set(ledger.filter((entry) => entry.kind === "merged" && Date.parse(entry.at) >= nowMs - MONTH_MS).map((entry) => entry.repo))];
      const reverts = await Promise.all(repos.map(revertsOf));
      const reverted = reverts.some((keys) => keys === null) ? null : reverts.flatMap((keys) => keys ?? []);
      return { nowMs, usage: await usageOfMonth(nowMs), reverted };
    })();
    inputsRead = { at: nowMs, inputs: next };
    next.catch(() => {
      if (inputsRead?.inputs === next) inputsRead = null;
    });
    return next;
  }
  async function metrics(ledger: readonly LedgerEntry[]): Promise<BoardMetrics> {
    const { nowMs, usage, reverted } = await measureInputs(ledger);
    return metricsOf(ledger, nowMs, usage, reverted);
  }

  /** The ledger screen: the last 28 days week by week, with the same numbers as the board's measures. */
  async function ledgerScreen(): Promise<LedgerView> {
    const entries = await readLedger(store.dir);
    const { nowMs, usage, reverted } = await measureInputs(entries);
    return ledgerViewOf(entries, nowMs, usage, reverted);
  }

  /** The agent a terminal runs, as Orca's events report it, else as the commission launched it. */
  function agentOf(terminalId: string): string | null {
    return adapter.agents.get(terminalId)?.agent ?? store.member(terminalId)?.agent ?? store.lead(terminalId)?.team.lead.agent ?? null;
  }

  /** Terminals whose screen read already failed once; each is logged once, not on every board refresh. */
  const readFailureLogged = new Set<string>();

  /**
   * The permission prompt on an agent's screen when its keys are known and the screen shows one pending, else null;
   * "unreadable" when the screen could not be read (the first failure per terminal is logged). The counter shows an
   * unreadable screen as no prompt and offers "Open terminal"; typing to the foreman refuses it.
   */
  async function promptOf(terminalId: string): Promise<{ lines: string[]; truncated: boolean } | null | "unreadable"> {
    const agent = agentOf(terminalId);
    // An agent whose keys are unknown never gets a button, so its screen is not read; a chat has no screen prompt (it
    // takes words as a message), so it has none to read either.
    if (!agent || answerKeys(agent, "deny") === null || isChatHandle(terminalId)) return null;
    const screen = await adapter.readScreen(terminalId);
    if ("error" in screen) {
      if (!readFailureLogged.has(terminalId)) {
        readFailureLogged.add(terminalId);
        deps.log?.(`counter: could not read the screen of ${terminalId}: ${screen.error}`);
      }
      return "unreadable";
    }
    return recognizePrompt(agent, screen.rows);
  }

  /** Whether the terminal is a lead or a member of an open commission; a member whose lead record is missing is not. */
  function inOpenCommission(terminalId: string): boolean {
    const lead = store.lead(terminalId);
    if (lead) return !lead.endedAt;
    const member = store.member(terminalId);
    const owner = member ? store.lead(member.leadTerminalId) : undefined;
    return !!owner && !owner.endedAt;
  }

  /** Answers in flight, so a double click can't send a second key to whatever the first one opened. */
  const answering = new Set<string>();
  /** When the screen is read again after a key, in ms since the last read: omp repaints a closed prompt after a moment
   *  (seen live: still on screen 300 ms after Esc), so one early read would call a taken key lost. About 2.5 s in all. */
  const ANSWER_SETTLE_MS = deps.answerSettleMs ?? [300, 700, 1500];

  type AnswerResult = { ok: true } | { ok: false; reason: "not-waiting" | "not-recognized" | "not-sent" | "read-failed" | "busy"; error?: string };

  /**
   * Allows once or denies the permission prompt an agent of an open commission waits on, and only the prompt the master
   * saw: the screen is read again right before the keys go out, and they go only when the prompt shown now is the one in
   * `expect` (a key sent to a screen that moved on would land in the agent's input or approve another call). A prompt
   * cut to fit the counter is never allowed, since the master did not see all of it. After the keys the screen is read
   * again a few times: the answer is ok once that prompt is gone, and not sent if it is still there at the end.
   */
  async function answer(input: { terminalId: string; choice: "allow" | "deny"; expect: string[] }): Promise<AnswerResult> {
    await store.load();
    const { terminalId, choice } = input;
    const waiting = adapter.stateOf(terminalId);
    if (!inOpenCommission(terminalId) || (waiting !== "blocked" && waiting !== "waiting")) return { ok: false, reason: "not-waiting" };
    const agent = agentOf(terminalId);
    // An agent whose keys are unknown, or an answer that is neither: no prompt this plugin can answer.
    const keys = agent && (choice === "allow" || choice === "deny") ? answerKeys(agent, choice) : null;
    if (!agent || keys === null) return { ok: false, reason: "not-recognized" };
    const seen = input.expect;
    if (!Array.isArray(seen) || seen.some((row) => typeof row !== "string")) return { ok: false, reason: "not-recognized" };
    if (answering.has(terminalId)) return { ok: false, reason: "busy" };
    answering.add(terminalId);
    try {
      const before = await adapter.readScreen(terminalId);
      if ("error" in before) return { ok: false, reason: "read-failed", error: before.error };
      const found = recognizePrompt(agent, before.rows);
      if (!found || !sameRows(found.lines, seen) || (choice === "allow" && found.truncated)) return { ok: false, reason: "not-recognized" };
      const sent = await adapter.sendKeys(terminalId, keys);
      if (!sent.ok) return { ok: false, reason: "not-sent", error: sent.error };
      // Orca accepting the bytes does not mean the agent took them: look again before saying so.
      for (const wait of ANSWER_SETTLE_MS) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        const after = await adapter.readScreen(terminalId);
        if ("error" in after) return { ok: false, reason: "read-failed", error: after.error };
        const still = recognizePrompt(agent, after.rows);
        if (still && sameRows(still.lines, found.lines)) continue;
        adapter.noteWorking(terminalId);
        forgetReads();
        return { ok: true };
      }
      return { ok: false, reason: "not-sent", error: "The agent did not take the key; it may have just opened the prompt. Try again." };
    } finally {
      answering.delete(terminalId);
    }
  }

  const sameRows = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((row, at) => row === b[at]);

  const SAY_MAX = 4000;
  /** C0 controls other than tab and newline, and DEL: Enter, Esc and the like would act on the foreman's terminal, not be typed. */
  const SAY_CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f]/;

  /**
   * Types `text` into a foreman's terminal. Not while the foreman waits on a permission: typing into that prompt denies
   * the tool call.
   */
  async function typeToForeman(lead: LeadSession, text: string): Promise<{ ok: boolean; error?: string }> {
    const permissionWait = "The foreman waits on a permission; answer it first.";
    // An answer in flight has just sent a key there: typing now could land in the prompt it is waiting to see leave.
    if (answering.has(lead.terminalId) || adapter.stateOf(lead.terminalId) === "blocked") return { ok: false, error: permissionWait };
    const prompt = await promptOf(lead.terminalId);
    // Typed into a permission prompt the words would deny the tool call and be lost. A screen that can't be read is
    // typed into only when the foreman's last known state (Orca's, else the board's probe) says it is working or has
    // finished its turn: "waiting" may be a prompt, and no state tells nothing.
    if (prompt === "unreadable") {
      const state = liveState(lead.terminalId);
      if (state !== "working" && state !== "done") return { ok: false, error: "The foreman's screen could not be read; open its terminal and try again." };
    } else if (prompt) return { ok: false, error: permissionWait };
    return (await adapter.send(lead.terminalId, text)) ? { ok: true } : { ok: false, error: "Orca did not take the message: the foreman's terminal may be gone." };
  }

  /**
   * Sends the master's words to a foreman of an open commission, the way `atelier say` does. A newline would submit the
   * message early, so line breaks and tabs become single spaces.
   */
  async function say(input: { terminalId: string; text: string }): Promise<{ ok: boolean; error?: string }> {
    await store.load();
    const lead = store.lead(input.terminalId);
    if (!lead || lead.endedAt) return { ok: false, error: "That commission is gone." };
    if (typeof input.text === "string" && SAY_CONTROLS.test(input.text)) return { ok: false, error: "The message has control characters." };
    const text = typeof input.text === "string" ? input.text.replace(/[\n\t]/g, " ").replace(/ {2,}/g, " ").trim() : "";
    if (!text) return { ok: false, error: "The message is empty." };
    if (text.length > SAY_MAX) return { ok: false, error: `The message is longer than ${SAY_MAX} characters.` };
    return typeToForeman(lead, text);
  }

  /** Answers to a foreman's question, one at a time per lead, so a second click waits for the first and then finds the question closed. */
  const questionTails = new Map<string, Promise<unknown>>();
  const QUESTION_ECHO_MAX = 120;

  /**
   * Gives the master's choice to the foreman that asked (`atelier-team ask`): the option's label goes back as stored,
   * word for word. The question closes only after the message went out; when it did not, it stays open and the error
   * comes back. `questionId` must be the open one, so a second click or a second counter finds it already answered.
   */
  function answerQuestion(input: { terminalId: string; questionId: string; option: number }): Promise<{ ok: boolean; error?: string }> {
    const run = async (): Promise<{ ok: boolean; error?: string }> => {
      await store.load();
      const lead = store.lead(input.terminalId);
      if (!lead || lead.endedAt) return { ok: false, error: "That commission is gone." };
      const open = lead.question;
      if (!open) return { ok: false, error: "That question was already answered or replaced." };
      if (open.id !== input.questionId) return { ok: false, error: "That question was already answered or replaced." };
      const chosen = Number.isInteger(input.option) ? open.options[input.option] : undefined;
      if (!chosen) return { ok: false, error: `The question has no option ${String(input.option)}.` };
      // Labels are one line (checked when the foreman asked); the question text may not be, so it is flattened and cut.
      const flat = open.text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/ {2,}/g, " ").trim();
      const echo = flat.length > QUESTION_ECHO_MAX ? `${flat.slice(0, QUESTION_ECHO_MAX - 1).trimEnd()}…` : flat;
      const sent = await typeToForeman(lead, `${PLUGIN_MESSAGE_PREFIX} The master answered your question "${echo}": ${chosen.label}`);
      if (!sent.ok) return sent;
      forgetReads();
      try {
        // The store closes it in memory first, so this worker never offers it again; only the file may lag.
        await store.closeQuestion(lead.terminalId, open.id);
      } catch (error) {
        // The foreman has the answer: saying it failed would invite a second one. A restart before the next save may
        // show the question again; the log says why.
        deps.log?.(`ask: the answer to ${open.id} reached ${lead.terminalId} but closing the question was not saved: ${String(error)}`);
      }
      return { ok: true };
    };
    const tail = (questionTails.get(input.terminalId) ?? Promise.resolve()).then(run, run);
    questionTails.set(input.terminalId, tail);
    const forget = () => {
      if (questionTails.get(input.terminalId) === tail) questionTails.delete(input.terminalId);
    };
    tail.then(forget, forget);
    return tail;
  }

  /**
   * The board: what waits on the master across every open commission, the commissions in lanes by project, the hands at
   * work against the cap, and the measures. The panel's counter and the browser counter refresh it on every change and on a timer,
   * and each read probes Orca's agents, so concurrent reads share one, kept for a moment.
   */
  let leadsRead: { at: number; leads: Promise<BoardLead[]> } | null = null;
  let boardRead: { at: number; view: Promise<BoardView> } | null = null;
  /** Drops the kept leads and board: called where a lead or its agent changes, so the next read is fresh. */
  function forgetReads(): void {
    leadsRead = null;
    boardRead = null;
  }
  /** The open leads with their views, after probing Orca's agents; kept for a moment, as the board is. */
  function leadsOf(): Promise<BoardLead[]> {
    if (leadsRead && Date.now() - leadsRead.at < BOARD_REUSE_MS) return leadsRead.leads;
    const leads = (async () => {
      await store.load();
      const workspaces = await adapter.listWorkspaces().catch(() => []);
      await refreshStates(workspaces).catch(() => undefined);
      await probeStates().catch(() => undefined);
      const live = store.leads().filter((lead) => !lead.endedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 40);
      const views = await Promise.all(live.map((lead) => leadView({ ...deps, live: liveState }, lead)));
      return live.map((lead, index) => ({ view: views[index]!, project: lead.projectName, question: lead.question ? maskQuestion(lead.question) : null }));
    })();
    leadsRead = { at: Date.now(), leads };
    leads.catch(() => {
      if (leadsRead?.leads === leads) leadsRead = null;
    });
    return leads;
  }
  function board(): Promise<BoardView> {
    if (boardRead && Date.now() - boardRead.at < BOARD_REUSE_MS) return boardRead.view;
    const view = (async () => {
      const leads = await leadsOf();
      const ledger = await readLedger(store.dir);
      const readySince = readySinceOf(ledger);
      // Each agent stopped on a permission is read once, in parallel; a failed read is no prompt (the counter then offers
      // "Open terminal").
      const prompts = new Map<string, { lines: string[]; truncated: boolean }>();
      const stoppedSince = new Map<string, string>();
      await Promise.all(waitingItems(leads, readySince).filter((item) => item.kind === "permission").map(async (item) => {
        const agent = adapter.agents.get(item.terminalId);
        if (agent) stoppedSince.set(item.terminalId, new Date(agent.stateStartedAt).toISOString());
        const read = await promptOf(item.terminalId);
        const found = read === "unreadable" ? null : read;
        if (found) prompts.set(item.terminalId, found);
      }));
      const waiting = waitingItems(leads, readySince, prompts, stoppedSince);
      const settings = await deps.settings();
      return { waiting, hands: handsAtWork(leads, settings.maxHands), lanes: lanesOf(leads, waiting), metrics: await metrics(ledger), at: new Date().toISOString() };
    })();
    boardRead = { at: Date.now(), view };
    // A failed read is not kept: the next caller tries again.
    view.catch(() => {
      if (boardRead?.view === view) boardRead = null;
    });
    return view;
  }
  /** The floor: every open commission's foreman and hands by project, and the hands at work against the cap. */
  async function floor(): Promise<FloorView> {
    const leads = await leadsOf();
    const settings = await deps.settings();
    return floorOf(leads, settings.maxHands, new Date().toISOString());
  }

  /** Opens a file of the checkout at `root` in Orca's editor. */
  async function openFileAt(root: string, file: string): Promise<{ ok: boolean; error?: string }> {
    const workspaces = await adapter.listWorkspaces().catch(() => []);
    const row = workspaces.find((entry) => entry.path === root);
    if (!row) return { ok: false, error: "That checkout is not a workspace in Orca." };
    try {
      await adapter.openFile(row.id, file);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // Strict: a failed project list fails the read, so the lanes keep what they showed and say why, not vanish.
  const dock = createDock({ gh: deps.dockGh ?? liveGh, store, get dir() { return store.dir; }, projects: () => projects(true), presets: () => readPresets(orca), start, log: (message) => deps.log?.(message) });
  const commissions = createCommission({
    projects: () => projects(true),
    presets: () => readPresetStore(orca),
    start,
    // In the project's checkout, or a new worktree of it (whose lead names the project).
    foremanSince: (sinceMs, path) => store.leads().find((lead) => Date.parse(lead.createdAt) >= sinceMs && (lead.path === path || lead.projectName === baseName(path)))?.terminalId ?? null,
    log: (message) => deps.log?.(message),
  });

  return {
    state,
    openTeamFile: async ({ root, file }: { root: string; file: string }) => openFileAt(root, file),
    /** Starts a planner agent that reads the project and writes a team file, opened in Orca's editor when done. */
    planTeam: async ({ root, goal, name, language, agent, model }: { root: string; goal: string; name: string; language?: PromptLanguage; agent?: string; model?: string }) => {
      notInWsl(root);
      const settings = await deps.settings();
      const lang = toLanguage(language, settings.language === "auto" ? languageFromLocale(deps.locale()) : settings.language);
      let file = `${TEAMS_DIR}/${teamFileName(name || "team")}`;
      for (let index = 2; existsSync(join(root, file)); index += 1) file = `${TEAMS_DIR}/${teamFileName(`${name || "team"}-${index}`)}`;
      const launchId = newLaunchId();
      const prompt = plannerPrompt(goal, file, lang);
      await store.addLaunch({ id: launchId, kind: "planner", prompt, systemPrompt: "", planner: { root, file, goal }, createdAt: new Date().toISOString() });
      const { terminalId } = await adapter.launch({ path: root, agent: agent || "claude", model, prompt: `[atelier:${launchId}]\n${prompt}`, focus: false });
      if (!store.planner(terminalId)) await store.setPlanner({ terminalId, root, file, goal, status: "planning", errors: [], startedAt: new Date().toISOString(), endedAt: null });
      return { terminalId, file };
    },
    createTeam: async ({ root, name, presetId }: { root: string; name: string; presetId?: string }) => {
      const preset = presetId ? (await readPresets(orca)).find((entry) => entry.id === presetId) : undefined;
      // A copy of a preset deleted meanwhile is not a blank preset under its name.
      if (presetId && !preset) return { file: null, opened: false, error: "missing" as const };
      const team: Team = preset ? { ...structuredClone(preset.team), name: name.trim() || teamTitle(preset.team), preset: { id: preset.id, name: teamTitle(preset.team) } } : { ...blankTeam(name.trim()), language: undefined };
      const file = await saveTeamFile(root, team);
      const opened = await openFileAt(root, file);
      return { file, opened: opened.ok, error: opened.error };
    },
    session: async ({ terminalId }: { terminalId: string }) => {
      const lead = store.lead(terminalId);
      return lead ? leadView({ ...deps, live: liveState }, lead) : null;
    },
    runDetail: async ({ runId }: { runId: string }) => {
      await store.load();
      const run = store.get(runId);
      return run ? detailView(run, deps) : null;
    },
    leadRuns: async ({ terminalId }: { terminalId: string }) => store.allRuns().filter((run) => run.leadAgentId === terminalId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((run) => runView(run, (agentId) => store.member(agentId))),
    setMode,
    confirmBrief,
    ticket,
    openTicket,
    openInBrowser,
    openFullScreen,
    /** The counter's address for a phone on the tailnet. The panel's only: it is not in BROWSER_CALLS. */
    phoneUrl: async (): Promise<PhoneUrl> => (deps.phone ? deps.phone() : { url: null, reason: "off" }),
    board,
    floor,
    ledger: ledgerScreen,
    /** The dock: the last read of every git project's issues, pull requests and runs; see dock.ts. */
    dock: dock.dock,
    /** The worker's minute timer: reads the dock while someone looks at it, else every 15 minutes (dock.ts). */
    tickDock: dock.tick,
    commissionIssue: dock.commissionIssue,
    /** The preset cards and the projects a commission can start in (Presets and Start). */
    presetCards: commissions.presetCards,
    /** The browser's and the phone's way to start a commission; see commission.ts. */
    commission: commissions.commission,
    rerunOnce: dock.rerunOnce,
    answer,
    say,
    answerQuestion,
    start,
    adopt,
    focus: async ({ terminalId }: { terminalId: string }): Promise<{ ok: boolean; error?: string }> =>
      (await adapter.focusTerminal(terminalId)) ? { ok: true } : { ok: false, error: "Orca could not show that terminal: it may be closed." },
    /** Ends a commission: only the lead id of one still open; its agents stay open in Orca. */
    endSession: async ({ terminalId }: { terminalId: string }): Promise<{ ok: boolean; error?: string }> => {
      await store.load();
      const lead = store.lead(terminalId);
      if (!lead) return { ok: false, error: "That commission is gone." };
      if (lead.endedAt) return { ok: false, error: "That commission has already ended." };
      await endLeadSession(terminalId);
      return { ok: true };
    },
    nudge: async ({ runId }: { runId: string }) => {
      await advance(runId);
      return { ok: true };
    },
    // An agent's models for the preset forms: Orca's own list, else its CLI's, else suggestions. `wait`: when Orca has no
    // list yet, have it list them (as its model picker does when opened), which runs the agent's CLI.
    agentModels: async ({ agent, wait }: { agent: string; wait?: boolean }) =>
      modelChoices(agent, wait === true, { orca: (name, waiting) => orcaModels.list(name, waiting), cli: (name) => adapter.agentModels(name) }),
    validateTeam: async ({ team }: { team: unknown }) => {
      const checked = checkTeam(team);
      return checked.ok ? { ok: true as const, team: checked.team } : { ok: false as const, errors: checked.errors };
    },
    saveTeam: async ({ root, team, file }: { root: string; team: Team; file?: string }) => ({ file: await saveTeamFile(root, team, file) }),
    teamFiles: async ({ root }: { root: string }) => teamFiles(root),
    presets: async () => readPresets(orca),
    savePreset: async ({ preset }: { preset: { id?: string; team: Team } }) => {
      const checked = checkTeam(preset.team);
      if (!checked.ok) return { ok: false as const, errors: checked.errors };
      // Saving a team as a preset again updates the preset of the same name.
      return updatePresets(orca, (list) => {
        const id = preset.id ?? list.find((item) => teamTitle(item.team).toLowerCase() === teamTitle(checked.team).toLowerCase())?.id ?? newPresetId();
        const entry: Preset = { id, team: checked.team, updatedAt: new Date().toISOString() };
        return { presets: list.some((item) => item.id === id) ? list.map((item) => (item.id === id ? entry : item)) : [...list, entry], result: { ok: true as const, id } };
      });
    },
    renamePreset: async ({ id, name }: { id: string; name: string }) => {
      const title = name.trim();
      if (!title) return { ok: false as const, error: "empty" as const };
      return updatePresets<{ ok: true } | { ok: false; error: "missing" | "taken" }>(orca, (list) => {
        if (!list.some((item) => item.id === id)) return { presets: null, result: { ok: false as const, error: "missing" as const } };
        if (list.some((item) => item.id !== id && teamTitle(item.team).toLowerCase() === title.toLowerCase())) return { presets: null, result: { ok: false as const, error: "taken" as const } };
        return { presets: list.map((item) => (item.id === id ? { ...item, team: { ...item.team, name: title }, updatedAt: new Date().toISOString() } : item)), result: { ok: true as const } };
      });
    },
    /** Opens a preset as a file in the checkout at `root`, in Orca's editor; saving the file updates the preset. */
    editPreset: async ({ id, root }: { id: string; root: string }) => {
      const preset = (await readPresets(orca)).find((item) => item.id === id);
      if (!preset) return { ok: false as const, error: "The preset was not found." };
      notInWsl(root);
      const file = await presetEdits.open(root, preset);
      const opened = await openFileAt(root, file);
      return opened.ok ? { ok: true as const, file } : { ok: false as const, error: opened.error ?? "Orca could not open the preset." };
    },
    /** Deletes the stored preset with this id, also one this version can't read; "missing": none has it (gone already). */
    deletePreset: async ({ id }: { id: string }): Promise<{ ok: true } | { ok: false; error: "missing" }> => {
      const found = await updatePresets(orca, (list, unreadable) => {
        const has = list.some((item) => item.id === id) || unreadable.some((entry) => entry.id === id);
        return { presets: has ? list.filter((item) => item.id !== id) : null, result: has, drop: id };
      });
      if (!found) return { ok: false, error: "missing" };
      await presetEdits.forget(id);
      return { ok: true };
    },
  };
}

export type Api = ReturnType<typeof createApi>;
