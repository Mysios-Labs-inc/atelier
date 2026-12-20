// The dock: for every git project Orca knows, its open issues, open pull requests and latest CI runs, read through gh once
// a minute (`refresh`, started by main.ts), and two actions: commission an issue and rerun a red run once per commit.
//
// Tickets. An issue or a pull request belongs to a commission when an open commission of the same project names it:
// `#<number>` in the title of one of its runs or of a run's brief, or (a pull request) its branch is the branch of one of
// its members' worktrees. An issue the dock just commissioned is on its ticket at once, before the foreman has made a run.
// A commission that has ended no longer holds a ticket, so a failed commission's issue can be commissioned again.
import { mkdirSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DockAction, DockIssue, DockLane, DockPr, DockRun, DockTicket, DockView } from "../shared/dock";
import { redactPaths } from "../shared/board";
import { baseName } from "../shared/paths";
import { teamTitle, type Preset } from "../shared/team";
import type { ProjectView, StartInput } from "../shared/views";
import { pickPreset } from "./client";
import * as realGh from "./gh";
import { GhError, type GhIssue, type GhOpenPr, type GhRun, type GhStatus } from "./gh";
import type { Store } from "./store";

/** Everything the dock asks of GitHub; tests pass a fake. */
export interface DockGh {
  status(): Promise<GhStatus>;
  repoOf(path: string): Promise<string>;
  defaultBranch(repo: string): Promise<string>;
  login(): Promise<string>;
  issues(repo: string): Promise<GhIssue[]>;
  prs(repo: string): Promise<GhOpenPr[]>;
  runs(repo: string): Promise<GhRun[]>;
  issueNow(repo: string, number: number): Promise<{ state: string; title: string }>;
  rerunFailed(repo: string, runId: number): Promise<{ ok: boolean; message: string }>;
}

export const liveGh: DockGh = {
  status: realGh.ghStatus,
  repoOf: (path) => realGh.repoOfRemote(path, "origin"),
  defaultBranch: realGh.defaultBranch,
  login: realGh.signedInLogin,
  issues: realGh.openIssues,
  prs: realGh.openPrs,
  runs: realGh.recentRuns,
  issueNow: realGh.issueNow,
  rerunFailed: realGh.rerunFailed,
};

export interface DockDeps {
  gh: DockGh;
  store: Store;
  /** The plugin's data folder: the shas already rerun are kept there. */
  dir: string;
  projects(): Promise<Pick<ProjectView, "name" | "path" | "kind">[]>;
  presets(): Promise<Preset[]>;
  start(input: StartInput): Promise<{ terminalId: string }>;
  log(message: string): void;
}

const RERUNS_FILE = "dock-reruns.json";
const FIRST_READ = "Reading GitHub for the first time; try again in a moment.";
const ALREADY_RERUN = "already rerun on this commit";
/** A conclusion of a finished check or run that counts against it. */
const BAD: Record<string, true> = { FAILURE: true, TIMED_OUT: true, CANCELLED: true, ACTION_REQUIRED: true, STARTUP_FAILURE: true, ERROR: true };
const BAD_STATES: Record<string, true> = { FAILURE: true, ERROR: true };
const WAITING_STATES: Record<string, true> = { PENDING: true, EXPECTED: true };

/** A pull request's checks as one word: any failure fails it, else any unfinished check keeps it pending. */
export function checksOf(rows: readonly { status: string; conclusion: string; state: string }[]): DockPr["checks"] {
  if (!rows.length) return "none";
  let pending = false;
  for (const row of rows) {
    // A check run has a status and a conclusion; a commit status only a state.
    if (row.status) {
      if (row.status.toUpperCase() !== "COMPLETED") pending = true;
      else if (BAD[row.conclusion.toUpperCase()]) return "fail";
    } else if (BAD_STATES[row.state.toUpperCase()]) return "fail";
    else if (WAITING_STATES[row.state.toUpperCase()]) pending = true;
  }
  return pending ? "pending" : "pass";
}

/** The latest run of each branch, newest first, the default branch's first. */
export function latestRuns(runs: readonly GhRun[], defaultBranch: string): GhRun[] {
  const newestFirst = [...runs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const seen = new Set<string>();
  const latest = newestFirst.filter((run) => !seen.has(run.branch) && !!seen.add(run.branch));
  return [...latest.filter((run) => run.branch === defaultBranch), ...latest.filter((run) => run.branch !== defaultBranch)];
}

/** The issue and PR numbers a text names with `#<number>`. */
function numbersIn(text: string): number[] {
  return [...text.matchAll(/(?<!&)#(\d+)\b/g)].map((match) => Number(match[1]));
}

function emptyLane(project: string, repo: string | null, problem: string | null): DockLane {
  return { project, repo, problem, issues: [], prs: [], runs: [], checkedAt: null };
}

export function createDock(deps: DockDeps) {
  const { gh, store } = deps;
  const where = new Map<string, { path: string }>();
  let last: { lanes: DockLane[]; at: string } | null = null;
  let reading: Promise<void> | null = null;
  const defaults = new Map<string, string>();
  let login: string | null = null;
  /** `repo#number` of an issue just commissioned, with its lead; on its ticket until that commission ends. */
  const commissioned = new Map<string, { leadId: string; title: string }>();
  const commissioning = new Set<string>();
  const rerunning = new Set<string>();
  let reruns: Set<string> | null = null;

  // ----- The shas already rerun

  async function rerunShas(): Promise<Set<string>> {
    if (reruns) return reruns;
    let list: unknown = [];
    try {
      list = JSON.parse(await readFile(join(deps.dir, RERUNS_FILE), "utf8")).shas;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`could not read ${RERUNS_FILE}: ${error instanceof Error ? error.message : String(error)}`);
    }
    reruns = new Set(Array.isArray(list) ? list.filter((sha): sha is string => typeof sha === "string") : []);
    return reruns;
  }

  async function saveRerun(sha: string): Promise<void> {
    const shas = await rerunShas();
    shas.add(sha);
    mkdirSync(deps.dir, { recursive: true });
    const file = join(deps.dir, RERUNS_FILE);
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, JSON.stringify({ shas: [...shas] }));
    await rename(temp, file);
  }

  // ----- Tickets

  /** The open commissions of a project: their title, and the numbers their runs name. */
  function commissionsOf(project: { name: string; path: string }) {
    const runs = store.allRuns();
    return store.leads()
      .filter((lead) => !lead.endedAt && (lead.projectName === project.name || lead.projectName === baseName(project.path)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((lead) => {
        const own = runs.filter((run) => run.leadAgentId === lead.terminalId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const title = redactPaths(own[0]?.title || teamTitle(lead.team));
        const numbers = new Set(own.flatMap((run) => [...numbersIn(run.title), ...numbersIn(run.brief?.title ?? "")]));
        return { lead, title, numbers };
      });
  }

  function ticketOf(project: { name: string; path: string }, repo: string, kind: { issue: number } | { pr: number; branch: string }): DockTicket | null {
    const commissions = commissionsOf(project);
    const number = "issue" in kind ? kind.issue : kind.pr;
    const named = commissions.find((entry) => entry.numbers.has(number));
    if (named) return { leadId: named.lead.terminalId, title: named.title };
    if ("pr" in kind) {
      const member = store.members().find((entry) => entry.worktree?.branch === kind.branch && commissions.some((c) => c.lead.terminalId === entry.leadTerminalId));
      const owner = commissions.find((entry) => entry.lead.terminalId === member?.leadTerminalId);
      return owner ? { leadId: owner.lead.terminalId, title: owner.title } : null;
    }
    const started = commissioned.get(`${repo}#${number}`);
    return started && commissions.some((entry) => entry.lead.terminalId === started.leadId) ? { leadId: started.leadId, title: started.title } : null;
  }

  // ----- Reading

  async function readLane(project: { name: string; path: string }, previous: DockLane | undefined): Promise<DockLane> {
    let repo: string | null = null;
    try {
      repo = await gh.repoOf(project.path);
    } catch (error) {
      if (error instanceof GhError && error.reason === "no-repo") return emptyLane(project.name, null, `No GitHub remote: ${error.message}`);
      return { ...(previous ?? emptyLane(project.name, null, null)), problem: `Could not find the GitHub repository: ${error instanceof Error ? error.message : String(error)}` };
    }
    try {
      const me = (login ??= await gh.login());
      const base = defaults.get(repo) ?? (await gh.defaultBranch(repo));
      defaults.set(repo, base);
      const [issues, prs, runs] = await Promise.all([gh.issues(repo), gh.prs(repo), gh.runs(repo)]);
      return {
        project: project.name,
        repo,
        problem: null,
        issues: issues.map((issue) => ({ number: issue.number, title: issue.title, url: issue.url, labels: issue.labels, createdAt: issue.createdAt, ticket: null })),
        prs: prs.map((pr) => ({ number: pr.number, title: pr.title, url: pr.url, author: pr.author, draft: pr.draft, branch: pr.branch, ticket: null, checks: checksOf(pr.checks), reviewRequested: pr.reviewers.some((name) => name.toLowerCase() === me.toLowerCase()) })),
        runs: latestRuns(runs, base).map((run) => ({
          id: run.id,
          branch: run.branch,
          sha: run.sha,
          workflow: run.workflow,
          status: run.status === "completed" ? "completed" : run.status === "in_progress" ? "in_progress" : "queued",
          conclusion: run.conclusion || null,
          url: run.url,
          createdAt: run.createdAt,
          rerun: null,
        })),
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      // The lane keeps what it showed, and says why that is old.
      return { ...(previous ?? emptyLane(project.name, repo, null)), repo, problem: error instanceof Error ? error.message : String(error) };
    }
  }

  async function readAll(): Promise<void> {
    await store.load();
    const projects = (await deps.projects()).filter((project) => project.kind === "git");
    where.clear();
    for (const project of projects) where.set(project.name, { path: project.path });
    const before = new Map((last?.lanes ?? []).map((lane) => [lane.project, lane]));
    const status = await gh.status();
    const lanes: DockLane[] = [];
    for (const project of projects) {
      const previous = before.get(project.name);
      lanes.push(status.ok ? await readLane(project, previous) : { ...(previous ?? emptyLane(project.name, null, null)), problem: status.message });
    }
    last = { lanes, at: new Date().toISOString() };
  }

  /** Reads every lane again; one read at a time, callers during one share it. */
  function refresh(): Promise<void> {
    reading ??= readAll().finally(() => {
      reading = null;
    });
    return reading;
  }

  /** The last read with tickets and rerun offers as they are now. */
  async function dock(): Promise<DockView> {
    if (!last) {
      refresh().catch((error) => deps.log(`dock: the first read failed: ${String(error)}`));
      const projects = (await deps.projects()).filter((project) => project.kind === "git");
      return { lanes: projects.map((project) => emptyLane(project.name, null, FIRST_READ)), at: new Date().toISOString() };
    }
    await store.load();
    const shas = await rerunShas().catch((error) => {
      deps.log(`dock: ${String(error)}`);
      return new Set<string>();
    });
    const lanes = last.lanes.map((lane): DockLane => {
      const project = { name: lane.project, path: where.get(lane.project)?.path ?? "" };
      const repo = lane.repo ?? "";
      return {
        ...lane,
        issues: lane.issues.map((issue): DockIssue => ({ ...issue, ticket: ticketOf(project, repo, { issue: issue.number }) })),
        prs: lane.prs.map((pr): DockPr => ({ ...pr, ticket: ticketOf(project, repo, { pr: pr.number, branch: pr.branch }) })),
        runs: lane.runs.map((run): DockRun => ({ ...run, rerun: run.conclusion === "failure" ? (shas.has(run.sha) ? { offered: false, reason: ALREADY_RERUN } : { offered: true, reason: null }) : null })),
      };
    });
    return { lanes, at: last.at };
  }

  // ----- Actions

  async function commissionIssue(input: { project: string; number: number }): Promise<DockAction> {
    const { project: name, number } = input ?? {};
    if (typeof name !== "string" || !Number.isInteger(number) || number < 1) return { ok: false, error: "Say which project and which issue number." };
    const lane = last?.lanes.find((entry) => entry.project === name);
    const place = where.get(name);
    if (!lane || !place) return { ok: false, error: `The dock does not know a project called "${name}".` };
    if (!lane.repo) return { ok: false, error: `${name} has no GitHub repository: ${lane.problem ?? "no remote"}` };
    const repo = lane.repo;
    const issue = lane.issues.find((entry) => entry.number === number);
    if (!issue) return { ok: false, error: `Issue #${number} was not in the dock's last read of ${repo}; it may be new, or already closed. Wait for the next read.` };
    const key = `${repo}#${number}`;
    if (commissioning.has(key)) return { ok: false, error: `${key} is being commissioned right now.` };
    commissioning.add(key);
    try {
      await store.load();
      const ticket = ticketOf({ name, path: place.path }, repo, { issue: number });
      if (ticket) return { ok: false, error: `${key} is already on a commission: "${ticket.title}".` };
      let now: { state: string; title: string };
      try {
        now = await gh.issueNow(repo, number);
      } catch (error) {
        return { ok: false, error: `Could not read ${key} on GitHub: ${error instanceof Error ? error.message : String(error)}` };
      }
      if (now.state !== "OPEN") return { ok: false, error: `${key} is ${now.state.toLowerCase()} on GitHub.` };
      const picked = pickPreset(await deps.presets(), "fix");
      if (typeof picked === "string") return { ok: false, error: `The fix preset is needed to commission an issue. ${picked}` };
      const title = now.title.replace(/\s+/g, " ").trim().slice(0, 200);
      try {
        const started = await deps.start({ workspacePath: place.path, team: { kind: "preset", presetId: picked.id }, request: `Fix GitHub issue ${key}: ${title}\n${issue.url}` });
        commissioned.set(key, { leadId: started.terminalId, title: `Fix ${key}: ${title}` });
        deps.log(`dock: commissioned ${name} #${number}, lead ${started.terminalId}`);
        return { ok: true, leadId: started.terminalId };
      } catch (error) {
        return { ok: false, error: `The commission could not start: ${error instanceof Error ? error.message : String(error)}` };
      }
    } finally {
      commissioning.delete(key);
    }
  }

  async function rerunOnce(input: { project: string; runId: number }): Promise<DockAction> {
    const { project: name, runId } = input ?? {};
    if (typeof name !== "string" || !Number.isInteger(runId)) return { ok: false, error: "Say which project and which run." };
    const lane = last?.lanes.find((entry) => entry.project === name);
    if (!lane) return { ok: false, error: `The dock does not know a project called "${name}".` };
    if (!lane.repo) return { ok: false, error: `${name} has no GitHub repository: ${lane.problem ?? "no remote"}` };
    const repo = lane.repo;
    const run = lane.runs.find((entry) => entry.id === runId);
    if (!run) return { ok: false, error: `Run ${runId} was not in the dock's last read of ${repo}.` };
    if (run.conclusion !== "failure") return { ok: false, error: `Run ${runId} did not fail (${run.conclusion ?? run.status}); only a failed run is rerun.` };
    let shas: Set<string>;
    try {
      shas = await rerunShas();
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (shas.has(run.sha) || rerunning.has(run.sha)) return { ok: false, error: `Run ${runId} was ${ALREADY_RERUN} (${run.sha.slice(0, 7)}); fix it or rerun it on GitHub.` };
    rerunning.add(run.sha);
    try {
      const reran = await gh.rerunFailed(repo, runId);
      if (!reran.ok) {
        deps.log(`dock: rerun of ${name} run ${runId} refused: ${reran.message}`);
        return { ok: false, error: reran.message || `GitHub did not rerun run ${runId}.` };
      }
      deps.log(`dock: reran the failed jobs of ${name} run ${runId}`);
      try {
        await saveRerun(run.sha);
      } catch (error) {
        // The rerun is under way and this process remembers it; only a restart forgets.
        deps.log(`dock: reran ${name} run ${runId} but could not save its commit to ${RERUNS_FILE}: ${String(error)}`);
      }
      return { ok: true };
    } finally {
      rerunning.delete(run.sha);
    }
  }

  return { dock, refresh, commissionIssue, rerunOnce };
}
