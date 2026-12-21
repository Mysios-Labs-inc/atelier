// The dock: for every git project Orca knows, its open issues, open pull requests and latest CI runs, read through gh's
// REST API (gh.ts says why), and two actions: commission an issue and rerun a red run once per commit. main.ts calls
// `tick` once a minute: it reads while someone has the dock open (a dock screen asked for it in the last two minutes) and
// every fifteen minutes otherwise, and a dock opened after a quiet spell starts a read at once.
//
// Tickets. An issue or a pull request belongs to a commission when an open commission of the same project names it: the
// issue the dock commissioned it for (kept on its lead, so a worker restart still knows), `#<number>` in the title of
// one of its runs or of a run's brief, or (a pull request) its branch is the branch of one of its members' worktrees. A
// commission that has ended no longer holds a ticket, so a failed commission's issue can be commissioned again.
//
// Projects are told apart by name, as the browser names them; two Orca projects with the same name get a lane that
// says so and no actions, so an issue of one can never start a commission in the other's checkout.
import { mkdirSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DockAction, DockIssue, DockLane, DockPr, DockRun, DockTicket, DockView } from "../shared/dock";
import { redactPaths } from "../shared/board";
import { baseName } from "../shared/paths";
import { teamTitle, type Preset } from "../shared/team";
import type { ProjectView, StartInput } from "../shared/views";
import * as realGh from "./gh";
import { GhError, type GhIssue, type GhOpenPr, type GhRun, type GhStatus } from "./gh";
import type { LeadSession, Store } from "./store";
import { errorCode } from "./tailnet";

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
  rerunFailed(repo: string, runId: number): Promise<{ ok: boolean; message: string; unsure?: boolean }>;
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
  /** The clock (tests pass their own). */
  now?: () => number;
}

const RERUNS_FILE = "dock-reruns.json";
/** A dock screen asked within this long ago: someone is looking, so each minute's tick reads. */
const WATCHED_MS = 2 * 60_000;
/** How often the dock reads while nobody looks. */
const UNWATCHED_READ_MS = 15 * 60_000;
/** A read this recent is fresh enough for a dock that just opened. */
const FRESH_MS = 60_000;
const FIRST_READ = "Reading GitHub for the first time; try again in a moment.";
/** Repositories read at once. */
const READERS = 4;
/** The reason code the UI words in the master's language (DockRun.rerun.reason). */
export const ALREADY_RERUN = "already-rerun";
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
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
  const now = deps.now ?? Date.now;
  const where = new Map<string, { path: string }>();
  /** When a dock screen last asked, and when the last read started (0: never). */
  let viewedAt = 0;
  let readAt = 0;
  let last: { lanes: DockLane[]; at: string } | null = null;
  /** Why the last read failed as a whole (the store, Orca's project list, gh's status); null after one that worked. */
  let readError: string | null = null;
  let reading: Promise<void> | null = null;
  const defaults = new Map<string, string>();
  let login: string | null = null;
  const commissioning = new Set<string>();
  const rerunning = new Set<string>();
  let reruns: Set<string> | null = null;

  // ----- The shas already rerun

  async function rerunShas(): Promise<Set<string>> {
    if (reruns) return reruns;
    let text: string;
    try {
      text = await readFile(join(deps.dir, RERUNS_FILE), "utf8");
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw new Error(`could not read ${RERUNS_FILE}: ${message(error)}`);
      return (reruns = new Set());
    }
    let list: unknown;
    try {
      list = JSON.parse(text);
    } catch (error) {
      throw new Error(`could not read ${RERUNS_FILE}: ${message(error)}`);
    }
    // A file of another shape would let every commit be rerun again: refuse instead.
    const shas = typeof list === "object" && list !== null && "shas" in list ? list.shas : null;
    if (!Array.isArray(shas) || !shas.every((sha) => typeof sha === "string")) throw new Error(`could not read ${RERUNS_FILE}: it is not a list of commits`);
    return (reruns = new Set(shas));
  }

  /** Saves the shas with `sha` added (or removed, when GitHub refused its rerun). Saves run one after another, each from
   *  the last one's set: two reruns at once (the panel and the phone) must not each write a file without the other. */
  let saving: Promise<void> = Promise.resolve();
  function saveRerun(sha: string, keep = true): Promise<void> {
    const next = saving.then(async () => {
      const shas = new Set(await rerunShas());
      if (keep) shas.add(sha);
      else shas.delete(sha);
      mkdirSync(deps.dir, { recursive: true });
      const file = join(deps.dir, RERUNS_FILE);
      const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temp, JSON.stringify({ shas: [...shas] }));
      await rename(temp, file);
      reruns = shas;
    });
    saving = next.catch(() => undefined);
    return next;
  }

  // ----- Tickets

  type Commission = { lead: LeadSession; title: string; numbers: Set<number> };

  /** The open commissions of a project: their title, and the numbers their runs name. Read once per lane. */
  function commissionsOf(project: { name: string; path: string }): Commission[] {
    const leads = store.leads()
      .filter((lead) => !lead.endedAt && (lead.projectName === project.name || lead.projectName === baseName(project.path)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!leads.length) return [];
    const runs = store.allRuns();
    return leads.map((lead) => {
      const own = runs.filter((run) => run.leadAgentId === lead.terminalId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const title = redactPaths(own[0]?.title || teamTitle(lead.team));
      const numbers = new Set(own.flatMap((run) => [...numbersIn(run.title), ...numbersIn(run.brief?.title ?? "")]));
      return { lead, title, numbers };
    });
  }

  function ticketOf(commissions: readonly Commission[], repo: string, kind: { issue: number } | { pr: number; branch: string }): DockTicket | null {
    const number = "issue" in kind ? kind.issue : kind.pr;
    const named = ("issue" in kind ? commissions.find((entry) => entry.lead.issue === `${repo}#${number}`) : undefined) ?? commissions.find((entry) => entry.numbers.has(number));
    if (named) return { leadId: named.lead.terminalId, title: named.title };
    if ("pr" in kind) {
      const member = store.members().find((entry) => entry.worktree?.branch === kind.branch && commissions.some((c) => c.lead.terminalId === entry.leadTerminalId));
      const owner = commissions.find((entry) => entry.lead.terminalId === member?.leadTerminalId);
      return owner ? { leadId: owner.lead.terminalId, title: owner.title } : null;
    }
    return null;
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
    const named = new Map<string, number>();
    for (const project of projects) named.set(project.name, (named.get(project.name) ?? 0) + 1);
    where.clear();
    for (const project of projects) if (named.get(project.name) === 1) where.set(project.name, { path: project.path });
    const before = new Map((last?.lanes ?? []).map((lane) => [lane.project, lane]));
    const status = await gh.status();
    const names = [...named.keys()];
    const lanes: DockLane[] = new Array(names.length);
    const laneOf = async (name: string): Promise<DockLane> => {
      const count = named.get(name)!;
      if (count > 1) return emptyLane(name, null, `${count} Orca projects are named "${name}"; rename one to see it on the Repos page.`);
      if (!status.ok) return { ...(before.get(name) ?? emptyLane(name, null, null)), problem: status.message };
      return readLane(projects.find((entry) => entry.name === name)!, before.get(name));
    };
    // A few repositories at a time: one by one, fifty projects keep the first read (after each update) over a minute.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(READERS, names.length) }, async () => {
      while (next < names.length) {
        const index = next++;
        lanes[index] = await laneOf(names[index]!);
      }
    }));
    last = { lanes, at: new Date(now()).toISOString() };
  }

  /** Reads every lane again; one read at a time, callers during one share it. */
  function refresh(): Promise<void> {
    if (!reading) readAt = now();
    reading ??= readAll()
      .then(() => {
        readError = null;
      }, (error: unknown) => {
        readError = message(error);
        throw error;
      })
      .finally(() => {
        reading = null;
      });
    return reading;
  }

  /** The worker's minute: a read while someone looks at the dock, else one every fifteen minutes; null when it skips. */
  function tick(): Promise<void> | null {
    const at = now();
    return at - viewedAt < WATCHED_MS || at - readAt >= UNWATCHED_READ_MS ? refresh() : null;
  }

  /** The last read with tickets and rerun offers as they are now. */
  async function dock(): Promise<DockView> {
    const at = now();
    // Opened after a quiet spell, on a read over a minute old: read now, so the screen's next ask (in 15 s) shows it.
    if (last && at - viewedAt >= WATCHED_MS && at - readAt >= FRESH_MS) refresh().catch((error) => deps.log(`dock: the read failed: ${String(error)}`));
    viewedAt = at;
    if (!last) {
      refresh().catch((error) => deps.log(`dock: the first read failed: ${String(error)}`));
      const projects = (await deps.projects()).filter((project) => project.kind === "git");
      // Until a read works, each lane says why: the first read is still running, or what made it fail.
      const problem = readError ? `Could not read the projects: ${readError}` : FIRST_READ;
      return { lanes: projects.map((project) => emptyLane(project.name, null, problem)), at: new Date().toISOString() };
    }
    await store.load();
    // Unreadable saved commits: no rerun is offered (rerunOnce would refuse it), and each red run says why.
    const shas = await rerunShas().then((set) => ({ set, problem: null }), (error: unknown) => {
      deps.log(`dock: ${String(error)}`);
      return { set: new Set<string>(), problem: message(error) };
    });
    const rerunOf = (run: DockRun): DockRun["rerun"] => {
      if (run.conclusion !== "failure") return null;
      if (shas.problem) return { offered: false, reason: shas.problem };
      return shas.set.has(run.sha) ? { offered: false, reason: ALREADY_RERUN } : { offered: true, reason: null };
    };
    const lanes = last.lanes.map((lane): DockLane => {
      const place = where.get(lane.project);
      const commissions = place ? commissionsOf({ name: lane.project, path: place.path }) : [];
      const repo = lane.repo ?? "";
      return {
        ...lane,
        // A later read that failed as a whole leaves these lanes as they were: they say so, with their old time.
        problem: lane.problem ?? (readError ? `Could not read the projects again: ${readError}` : null),
        issues: lane.issues.map((issue): DockIssue => ({ ...issue, ticket: ticketOf(commissions, repo, { issue: issue.number }) })),
        prs: lane.prs.map((pr): DockPr => ({ ...pr, ticket: ticketOf(commissions, repo, { pr: pr.number, branch: pr.branch }) })),
        runs: lane.runs.map((run): DockRun => ({ ...run, rerun: rerunOf(run) })),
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
    if (!lane || !place) return { ok: false, error: `The Repos page does not know a project called "${name}".` };
    if (!lane.repo) return { ok: false, error: `${name} has no GitHub repository: ${lane.problem ?? "no remote"}` };
    const repo = lane.repo;
    const issue = lane.issues.find((entry) => entry.number === number);
    if (!issue) return { ok: false, error: `Issue #${number} was not in the Repos page's last read of ${repo}; it may be new, or already closed. Wait for the next read.` };
    const key = `${repo}#${number}`;
    if (commissioning.has(key)) return { ok: false, error: `${key} is already being started as a task.` };
    commissioning.add(key);
    try {
      await store.load();
      const ticket = ticketOf(commissionsOf({ name, path: place.path }), repo, { issue: number });
      if (ticket) return { ok: false, error: `${key} is already on a task: "${ticket.title}".` };
      let now: { state: string; title: string };
      try {
        now = await gh.issueNow(repo, number);
      } catch (error) {
        return { ok: false, error: `Could not read ${key} on GitHub: ${message(error)}` };
      }
      if (now.state !== "OPEN") return { ok: false, error: `${key} is ${now.state.toLowerCase()} on GitHub.` };
      // The preset named exactly "fix", and only it: the phone can call this, so no near name is good enough.
      const fixes = (await deps.presets()).filter((preset) => teamTitle(preset.team).trim().toLowerCase() === "fix");
      if (fixes.length !== 1) return { ok: false, error: fixes.length ? `${fixes.length} presets are named "fix"; keep one to start a task from an issue.` : `No preset named "fix" was found, so no task was started for the issue. Check the Presets screen: it shows the presets, or why they could not be read.` };
      const title = now.title.replace(/\s+/g, " ").trim().slice(0, 200);
      try {
        const started = await deps.start({ workspacePath: place.path, team: { kind: "preset", presetId: fixes[0]!.id }, request: `Fix GitHub issue ${key}: ${title}\n${issue.url}`, issue: key });
        deps.log(`dock: started a task for ${name} #${number}, orchestrator ${started.terminalId}`);
        return { ok: true, leadId: started.terminalId };
      } catch (error) {
        // The foreman's terminal may have started before the failure: say so rather than invite a second one.
        deps.log(`dock: starting a task for ${name} #${number} failed: ${message(error)}`);
        return { ok: false, error: `The task could not start: ${message(error)}. An orchestrator may already be running for ${key}: check the Agents page before trying again.` };
      }
    } finally {
      commissioning.delete(key);
    }
  }

  async function rerunOnce(input: { project: string; runId: number }): Promise<DockAction> {
    const { project: name, runId } = input ?? {};
    if (typeof name !== "string" || !Number.isInteger(runId)) return { ok: false, error: "Say which project and which run." };
    const lane = last?.lanes.find((entry) => entry.project === name);
    if (!lane) return { ok: false, error: `The Repos page does not know a project called "${name}".` };
    if (!lane.repo) return { ok: false, error: `${name} has no GitHub repository: ${lane.problem ?? "no remote"}` };
    const repo = lane.repo;
    const run = lane.runs.find((entry) => entry.id === runId);
    if (!run) return { ok: false, error: `Run ${runId} was not in the Repos page's last read of ${repo}.` };
    if (run.conclusion !== "failure") return { ok: false, error: `Run ${runId} did not fail (${run.conclusion ?? run.status}); only a failed run is rerun.` };
    let shas: Set<string>;
    try {
      shas = await rerunShas();
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (shas.has(run.sha) || rerunning.has(run.sha)) return { ok: false, error: `Run ${runId} was already rerun on this commit (${run.sha.slice(0, 7)}); fix it or rerun it on GitHub.` };
    rerunning.add(run.sha);
    try {
      // The commit is saved first: a rerun that can't be remembered is not made, so a restart can't allow a second.
      try {
        await saveRerun(run.sha);
      } catch (error) {
        return { ok: false, error: `Run ${runId} was not rerun: its commit could not be saved to ${RERUNS_FILE}: ${message(error)}` };
      }
      const reran = await gh.rerunFailed(repo, runId);
      if (!reran.ok && reran.unsure) {
        // GitHub may have taken it: the commit stays counted, so "once per commit" holds either way.
        deps.log(`dock: rerun of ${name} run ${runId} got no answer from gh: ${reran.message}`);
        return { ok: false, error: `gh did not answer in time, so GitHub may have rerun run ${runId}; it counts as rerun on this commit. Check it on GitHub.` };
      }
      if (!reran.ok) {
        deps.log(`dock: rerun of ${name} run ${runId} refused: ${reran.message}`);
        // GitHub refused it, so the commit may be tried again.
        await saveRerun(run.sha, false).catch((error: unknown) => deps.log(`dock: could not free ${run.sha.slice(0, 7)} in ${RERUNS_FILE}: ${message(error)}`));
        return { ok: false, error: reran.message || `GitHub did not rerun run ${runId}.` };
      }
      deps.log(`dock: reran the failed jobs of ${name} run ${runId}`);
      return { ok: true };
    } finally {
      rerunning.delete(run.sha);
    }
  }

  return { dock, refresh, tick, commissionIssue, rerunOnce };
}
