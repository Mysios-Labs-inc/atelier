import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createRun } from "../src/shared/collab";
import { checkTeam, type Preset } from "../src/shared/team";
import type { StartInput } from "../src/shared/views";
import { createDock, type DockGh } from "../src/worker/dock";
import { GhError, type GhIssue, type GhOpenPr, type GhRun } from "../src/worker/gh";
import { Store, type LeadSession, type MemberSession } from "../src/worker/store";

const T0 = "2026-12-01T10:00:00.000Z";

const checked = checkTeam({ version: 1, name: "Fix", mode: "team", lead: { agent: "omp", model: "anthropic/claude-sonnet-5-5" }, roles: [{ name: "api", agent: "omp", folders: [], instructions: "Writes the api." }] });
if (!checked.ok) throw new Error(checked.errors.join("\n"));
const FIX: Preset = { id: "preset_fix", team: checked.team, updatedAt: T0 };

const issue = (number: number, title = `Issue ${number}`): GhIssue => ({ number, title, url: `https://github.com/acme/web/issues/${number}`, labels: ["bug"], createdAt: T0 });
const pr = (number: number, over: Partial<GhOpenPr> = {}): GhOpenPr => ({ number, title: `PR ${number}`, url: `https://github.com/acme/web/pull/${number}`, author: "ana", draft: false, branch: `feat/${number}`, reviewers: [], checks: [], ...over });
const run = (id: number, branch: string, createdAt: string, over: Partial<GhRun> = {}): GhRun => ({ id, branch, sha: `sha${id}`, status: "completed", conclusion: "success", workflow: "CI", url: `https://github.com/acme/web/actions/runs/${id}`, createdAt, ...over });

/** A GitHub that says what the test set; `fail` makes a call to that repo throw. */
function fakeGh() {
  const state = {
    status: { ok: true, path: "/bin/gh" } as Awaited<ReturnType<DockGh["status"]>>,
    repos: { "/repos/web": "acme/web", "/repos/api": "acme/api" } as Record<string, string>,
    issues: { "acme/web": [issue(12), issue(13)], "acme/api": [] } as Record<string, GhIssue[]>,
    prs: { "acme/web": [] as GhOpenPr[], "acme/api": [] as GhOpenPr[] },
    runs: { "acme/web": [] as GhRun[], "acme/api": [] as GhRun[] },
    now: { "acme/web#12": { state: "OPEN", title: "Login\nfails" } } as Record<string, { state: string; title: string }>,
    broken: new Set<string>(),
    rerun: { ok: true, message: "" } as { ok: boolean; message: string; unsure?: boolean },
    reruns: [] as [string, number][],
    reads: 0,
    /** Called as a read reaches a repository's issues. */
    onRead: null as (() => void) | null,
    login: "boss",
    gate: null as Promise<void> | null,
  };
  const gh: DockGh = {
    status: async () => state.status,
    repoOf: async (path) => {
      const repo = state.repos[path];
      if (!repo) throw new GhError("no-repo", "The remote origin (/elsewhere) is not a github.com repository.");
      return repo;
    },
    defaultBranch: async () => "main",
    login: async () => state.login,
    issues: async (repo) => {
      state.reads += 1;
      state.onRead?.();
      if (state.broken.has(repo)) throw new GhError("gh-failed", "gh issue list: timed out");
      await state.gate;
      return state.issues[repo]!;
    },
    prs: async (repo) => state.prs[repo as "acme/web"]!,
    runs: async (repo) => state.runs[repo as "acme/web"]!,
    issueNow: async (repo, number) => {
      const found = state.now[`${repo}#${number}`];
      if (!found) throw new GhError("gh-failed", "gh issue view: not found");
      return found;
    },
    rerunFailed: async (repo, id) => {
      state.reruns.push([repo, id]);
      return state.rerun;
    },
  };
  return { state, gh };
}

const lead = (over: Partial<LeadSession> = {}): LeadSession => ({
  terminalId: "lead1", workspaceId: "w", path: "/repos/web", projectId: null, projectName: "web", source: { kind: "inline" }, team: checked.team, language: "en", mode: null, locked: null, roles: [], brief: null, agentSessionId: null, createdAt: T0, endedAt: null, ...over,
});
const hand = (branch: string, leadTerminalId = "lead1"): MemberSession => ({
  terminalId: `m-${branch}`, leadTerminalId, role: "api", agent: "omp", title: "api", createdAt: T0, worktree: { id: "wt", path: `/worktrees/${branch}`, name: "wt", branch, base: "main" },
});

let dir: string;
let store: Store;
let fake = fakeGh();
let started: StartInput[];
let logged: string[];
let presets: Preset[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "atelier-dock-"));
  store = new Store(join(dir, "data"));
  await store.load();
  fake = fakeGh();
  started = [];
  logged = [];
  presets = [FIX];
});

const dockOf = (now?: () => number) =>
  createDock({
    now,
    gh: fake.gh,
    store,
    dir: join(dir, "data"),
    projects: async () => [
      { name: "web", path: "/repos/web", kind: "git" },
      { name: "notes", path: "/repos/notes", kind: "git" },
      { name: "scratch", path: "/repos/scratch", kind: "folder" },
    ],
    presets: async () => presets,
    start: async (input) => {
      started.push(input);
      return { terminalId: "newlead" };
    },
    log: (message) => logged.push(message),
  });

/** A dock that has read once. */
async function ready() {
  const dock = dockOf();
  await dock.refresh();
  return dock;
}

describe("how often the dock reads GitHub", () => {
  const MINUTE = 60_000;

  it("reads each minute while someone looks at the dock, and every fifteen minutes otherwise", async () => {
    let clock = Date.parse(T0);
    const dock = dockOf(() => clock);
    await dock.tick();
    expect(fake.state.reads).toBe(1);
    // Nobody looks: the next minutes skip, the fifteenth reads.
    clock += MINUTE;
    expect(dock.tick()).toBeNull();
    clock += 14 * MINUTE;
    await dock.tick();
    expect(fake.state.reads).toBe(2);
    // Someone opens the dock: each minute reads, until two minutes pass without it asking.
    await dock.dock();
    clock += MINUTE;
    await dock.tick();
    expect(fake.state.reads).toBe(3);
    clock += 2 * MINUTE;
    expect(dock.tick()).toBeNull();
    expect(fake.state.reads).toBe(3);
  });

  it("reads at once when the dock opens after a quiet spell, and not again while it stays open", async () => {
    const start = Date.parse(T0);
    let clock = start;
    const dock = dockOf(() => clock);
    await dock.tick();
    // Opened five minutes later: the dock itself starts a read (nothing else does here).
    clock = start + 5 * MINUTE;
    const reached = new Promise<void>((resolve) => { fake.state.onRead = resolve; });
    await dock.dock();
    await reached;
    expect(fake.state.reads).toBe(2);
    await dock.refresh();
    // Asked again 15 s later, still open: no read. Had it read, the tick fifteen minutes after the read above would skip.
    clock = start + 5 * MINUTE + 15_000;
    await dock.dock();
    clock = start + 20 * MINUTE;
    const due = dock.tick();
    expect(due).not.toBeNull();
    await due;
  });
});

describe("the dock's lanes", () => {
  it("has a lane for each git project, and says so when one has no GitHub remote", async () => {
    fake.state.issues["acme/web"] = [issue(12)];
    const view = await (await ready()).dock();
    expect(view.lanes.map((lane) => lane.project)).toEqual(["web", "notes"]);
    const [web, notes] = view.lanes;
    expect(web).toMatchObject({ repo: "acme/web", problem: null, issues: [{ number: 12, title: "Issue 12", labels: ["bug"], ticket: null }] });
    expect(web!.checkedAt).not.toBeNull();
    expect(notes).toMatchObject({ repo: null, issues: [], checkedAt: null });
    expect(notes!.problem).toMatch(/^No GitHub remote: .*not a github\.com repository/);
  });

  it("answers at once with a note before the first read has finished", async () => {
    const view = await dockOf().dock();
    expect(view.lanes.map((lane) => lane.problem)).toEqual([expect.stringContaining("first time"), expect.stringContaining("first time")]);
  });

  it("reads one repository at a time, however many ask", async () => {
    const dock = dockOf();
    let open!: () => void;
    fake.state.gate = new Promise<void>((resolve) => (open = resolve));
    const first = dock.refresh();
    const second = dock.refresh();
    open();
    await Promise.all([first, second]);
    expect(fake.state.reads).toBe(1);
  });

  it("puts gh's own problem on every lane when it is signed out, and keeps what it showed", async () => {
    const dock = await ready();
    fake.state.status = { ok: false, reason: "gh-auth", message: "Run gh auth login." };
    await dock.refresh();
    const view = await dock.dock();
    expect(view.lanes.map((lane) => lane.problem)).toEqual(["Run gh auth login.", "Run gh auth login."]);
    expect(view.lanes[0]!.issues.map((entry) => entry.number)).toEqual([12, 13]);
  });

  it("keeps a lane's old data, with the reason and the old time, when its repository can't be read", async () => {
    const dock = await ready();
    const before = (await dock.dock()).lanes[0]!;
    fake.state.broken.add("acme/web");
    fake.state.issues["acme/web"] = [];
    await dock.refresh();
    const after = (await dock.dock()).lanes[0]!;
    expect(after.problem).toBe("gh issue list: timed out");
    expect(after.issues.map((entry) => entry.number)).toEqual([12, 13]);
    expect(after.checkedAt).toBe(before.checkedAt);
    fake.state.broken.clear();
    await dock.refresh();
    expect((await dock.dock()).lanes[0]).toMatchObject({ problem: null, issues: [] });
  });

  it("gives a pull request's checks as one word, and knows when the master's review is asked", async () => {
    const check = (conclusion: string, status = "COMPLETED") => ({ status, conclusion, state: "" });
    fake.state.prs["acme/web"] = [
      pr(1, { checks: [check("SUCCESS"), check("SUCCESS")] }),
      pr(2, { checks: [check("SUCCESS"), check("FAILURE"), check("", "IN_PROGRESS")] }),
      pr(3, { checks: [check("SUCCESS"), check("", "QUEUED")] }),
      pr(4),
      pr(5, { checks: [{ status: "", conclusion: "", state: "ERROR" }] }),
      pr(6, { checks: [{ status: "", conclusion: "", state: "PENDING" }, check("SUCCESS")], reviewers: ["Boss"] }),
    ];
    const prs = (await (await ready()).dock()).lanes[0]!.prs;
    expect(prs.map((entry) => entry.checks)).toEqual(["pass", "fail", "pending", "none", "fail", "pending"]);
    expect(prs.map((entry) => entry.reviewRequested)).toEqual([false, false, false, false, false, true]);
  });

  it("keeps the latest run per branch, the default branch's first", async () => {
    fake.state.runs["acme/web"] = [
      run(1, "feat/a", "2026-12-01T10:00:00Z"),
      run(2, "main", "2026-12-01T09:00:00Z"),
      run(3, "feat/a", "2026-12-01T11:00:00Z", { conclusion: "failure" }),
      run(4, "feat/b", "2026-12-01T12:00:00Z", { status: "in_progress", conclusion: "" }),
      run(5, "main", "2026-12-01T08:00:00Z"),
    ];
    const runs = (await (await ready()).dock()).lanes[0]!.runs;
    expect(runs.map((entry) => [entry.id, entry.branch])).toEqual([[2, "main"], [4, "feat/b"], [3, "feat/a"]]);
    expect(runs[1]).toMatchObject({ status: "in_progress", conclusion: null });
    expect(runs[2]).toMatchObject({ conclusion: "failure", rerun: { offered: true, reason: null } });
    expect(runs[0]!.rerun).toBeNull();
  });
});

describe("tickets", () => {
  it("puts an issue or a PR on the open commission of its project that names it", async () => {
    fake.state.prs["acme/web"] = [pr(20, { branch: "feat/cart" }), pr(21, { branch: "feat/other" }), pr(13, { branch: "x/13" })];
    await store.setLead(lead());
    await store.create(createRun({ id: "R1", leadAgentId: "lead1", workspaceId: "w", mode: "team", title: "Fix #12 login", language: "en", now: T0 }));
    await store.setMember(hand("feat/cart"));
    // Another project's commission and a finished one hold no ticket here.
    await store.setLead(lead({ terminalId: "lead2", projectName: "notes" }));
    await store.create(createRun({ id: "R2", leadAgentId: "lead2", workspaceId: "w", mode: "team", title: "Fix #13", language: "en", now: T0 }));
    await store.setLead(lead({ terminalId: "lead3", endedAt: T0 }));
    await store.create(createRun({ id: "R3", leadAgentId: "lead3", workspaceId: "w", mode: "team", title: "Plain", brief: { title: "Closes #13", goal: "", requirements: [], acceptance: [], constraints: [], outOfScope: [], userConfirmation: "" }, language: "en", now: T0 }));
    const lane = (await (await ready()).dock()).lanes[0]!;
    expect(lane.issues.map((entry) => entry.ticket)).toEqual([{ leadId: "lead1", title: "Fix #12 login" }, null]);
    expect(lane.prs.map((entry) => entry.ticket?.leadId ?? null)).toEqual(["lead1", null, null]);
  });

  it("names the brief's title too, and does not read an HTML entity as an issue", async () => {
    await store.setLead(lead());
    await store.create(createRun({ id: "R1", leadAgentId: "lead1", workspaceId: "w", mode: "team", title: "Don&#13;t", brief: { title: "Fix #13", goal: "", requirements: [], acceptance: [], constraints: [], outOfScope: [], userConfirmation: "" }, language: "en", now: T0 }));
    const lane = (await (await ready()).dock()).lanes[0]!;
    expect(lane.issues.map((entry) => entry.ticket?.leadId ?? null)).toEqual([null, "lead1"]);
  });
});

describe("commissionIssue", () => {
  it("starts the fix preset in the project's checkout with a request built only from the issue", async () => {
    const dock = await ready();
    const result = await dock.commissionIssue({ project: "web", number: 12 });
    expect(result).toEqual({ ok: true, leadId: "newlead" });
    expect(started).toEqual([{ workspacePath: "/repos/web", team: { kind: "preset", presetId: "preset_fix" }, request: "Fix GitHub issue acme/web#12: Login fails\nhttps://github.com/acme/web/issues/12", issue: "acme/web#12" }]);
    expect(logged.join("\n")).toContain("web #12");
  });

  it("keeps a commissioned issue on its ticket across a worker restart, until the commission ends", async () => {
    // The start records the issue on its lead, as api.start does.
    await store.setLead(lead({ terminalId: "newlead", issue: "acme/web#12" }));
    const restarted = await ready();
    expect((await restarted.dock()).lanes[0]!.issues[0]!.ticket).toMatchObject({ leadId: "newlead" });
    expect((await restarted.commissionIssue({ project: "web", number: 12 })).error).toMatch(/already on a task/);
    await store.patchLead("newlead", { endedAt: T0 });
    expect((await restarted.dock()).lanes[0]!.issues[0]!.ticket).toBeNull();
    expect((await restarted.commissionIssue({ project: "web", number: 12 })).ok).toBe(true);
  });

  it("starts only the preset named exactly fix", async () => {
    presets = [{ ...FIX, id: "preset_other", team: { ...checked.team, name: "Fix and ship" } }];
    const dock = await ready();
    expect((await dock.commissionIssue({ project: "web", number: 12 })).error).toMatch(/No preset named "fix" was found/);
    presets = [FIX, { ...FIX, id: "preset_fix2" }];
    expect((await dock.commissionIssue({ project: "web", number: 12 })).error).toMatch(/2 presets are named "fix"/);
    expect(started).toEqual([]);
  });

  it("gives two Orca projects with one name a lane that says so, and no actions", async () => {
    const twins = createDock({
      gh: fake.gh, store, dir: join(dir, "data"), presets: async () => presets, log: () => undefined,
      projects: async () => [{ name: "web", path: "/repos/web", kind: "git" }, { name: "web", path: "/repos/api", kind: "git" }],
      start: async (input) => (started.push(input), { terminalId: "newlead" }),
    });
    await twins.refresh();
    const view = await twins.dock();
    expect(view.lanes).toHaveLength(1);
    expect(view.lanes[0]).toMatchObject({ project: "web", repo: null, issues: [], problem: '2 Orca projects are named "web"; rename one to see it on the Repos page.' });
    expect((await twins.commissionIssue({ project: "web", number: 12 })).ok).toBe(false);
    expect(started).toEqual([]);
  });

  it("refuses an unknown project, a project without GitHub, and an issue that is not in the lane", async () => {
    const dock = await ready();
    expect((await dock.commissionIssue({ project: "nope", number: 12 })).error).toMatch(/does not know a project called "nope"/);
    expect((await dock.commissionIssue({ project: "notes", number: 12 })).error).toMatch(/no GitHub repository/);
    expect((await dock.commissionIssue({ project: "web", number: 99 })).error).toMatch(/#99 was not in the Repos page's last read of acme\/web/);
    expect((await dock.commissionIssue({ project: "web", number: 1.5 })).ok).toBe(false);
    expect((await dock.commissionIssue({ project: "web", number: "12" as unknown as number })).ok).toBe(false);
    expect(started).toEqual([]);
  });

  it("refuses an issue that was closed since the last read", async () => {
    const dock = await ready();
    fake.state.now["acme/web#12"] = { state: "CLOSED", title: "Login fails" };
    expect((await dock.commissionIssue({ project: "web", number: 12 })).error).toBe("acme/web#12 is closed on GitHub.");
    expect(started).toEqual([]);
  });

  it("refuses an issue on a ticket", async () => {
    await store.setLead(lead());
    await store.create(createRun({ id: "R1", leadAgentId: "lead1", workspaceId: "w", mode: "team", title: "Fix #12", language: "en", now: T0 }));
    const dock = await ready();
    expect((await dock.commissionIssue({ project: "web", number: 12 })).error).toMatch(/already on a task: "Fix #12"/);
    expect(started).toEqual([]);
  });

  it("says when there is no fix preset", async () => {
    presets = [];
    const dock = await ready();
    expect((await dock.commissionIssue({ project: "web", number: 12 })).error).toMatch(/No preset named "fix" was found/);
    expect(started).toEqual([]);
  });

  it("starts one commission for two taps at once", async () => {
    let open!: () => void;
    const hold = new Promise<void>((resolve) => (open = resolve));
    const slow = createDock({
      gh: fake.gh, store, dir: join(dir, "data"), projects: async () => [{ name: "web", path: "/repos/web", kind: "git" }], presets: async () => presets,
      start: async (input) => {
        started.push(input);
        await hold;
        return { terminalId: "newlead" };
      },
      log: () => undefined,
    });
    await slow.refresh();
    const first = slow.commissionIssue({ project: "web", number: 12 });
    // Let the first reach its start before the second taps.
    await new Promise((resolve) => setImmediate(resolve));
    const second = await slow.commissionIssue({ project: "web", number: 12 });
    expect(second.error).toMatch(/already being started as a task/);
    open();
    expect(await first).toEqual({ ok: true, leadId: "newlead" });
    expect(started).toHaveLength(1);
  });

  it("tells why a start failed, and that a foreman may already be running", async () => {
    const dock = createDock({ gh: fake.gh, store, dir: join(dir, "data"), projects: async () => [{ name: "web", path: "/repos/web", kind: "git" }], presets: async () => presets, start: async () => { throw new Error("Orca refused"); }, log: () => undefined });
    await dock.refresh();
    expect(await dock.commissionIssue({ project: "web", number: 12 })).toEqual({ ok: false, error: "The task could not start: Orca refused. An orchestrator may already be running for acme/web#12: check the Agents page before trying again." });
  });

  it("says why the projects could not be read, instead of waiting for a first read forever", async () => {
    const dock = createDock({ gh: { ...fake.gh, status: async () => { throw new Error("gh crashed"); } }, store, dir: join(dir, "data"), projects: async () => [{ name: "web", path: "/repos/web", kind: "git" }], presets: async () => presets, start: async () => ({ terminalId: "x" }), log: () => undefined });
    await expect(dock.refresh()).rejects.toThrow("gh crashed");
    expect((await dock.dock()).lanes[0]!.problem).toBe("Could not read the projects: gh crashed");
  });

  it("says so on lanes it read before, when a later read fails as a whole", async () => {
    const dock = await ready();
    const status = fake.gh.status;
    fake.gh.status = async () => { throw new Error("gh crashed"); };
    await expect(dock.refresh()).rejects.toThrow("gh crashed");
    const lane = (await dock.dock()).lanes[0]!;
    expect(lane.problem).toBe("Could not read the projects again: gh crashed");
    expect(lane.issues.map((entry) => entry.number)).toEqual([12, 13]);
    fake.gh.status = status;
    await dock.refresh();
    expect((await dock.dock()).lanes[0]!.problem).toBeNull();
  });
});

describe("rerunOnce", () => {
  beforeEach(() => {
    fake.state.runs["acme/web"] = [
      run(7, "feat/a", "2026-12-01T11:00:00Z", { conclusion: "failure", sha: "aaa1111" }),
      run(8, "main", "2026-12-01T10:00:00Z"),
      run(9, "feat/b", "2026-12-01T09:00:00Z", { status: "in_progress", conclusion: "" }),
    ];
  });

  it("reruns the failed jobs of a failed run once per commit, and remembers across a restart", async () => {
    const dock = await ready();
    expect(await dock.rerunOnce({ project: "web", runId: 7 })).toEqual({ ok: true });
    expect(fake.state.reruns).toEqual([["acme/web", 7]]);
    expect((await dock.dock()).lanes[0]!.runs.find((entry) => entry.id === 7)!.rerun).toEqual({ offered: false, reason: "already-rerun" });
    expect((await dock.rerunOnce({ project: "web", runId: 7 })).error).toMatch(/already rerun on this commit/);

    // A new worker reads the saved commits.
    const restarted = await ready();
    expect((await restarted.dock()).lanes[0]!.runs.find((entry) => entry.id === 7)!.rerun).toEqual({ offered: false, reason: "already-rerun" });
    expect((await restarted.rerunOnce({ project: "web", runId: 7 })).ok).toBe(false);
    expect(fake.state.reruns).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, "data", "dock-reruns.json"), "utf8"))).toEqual({ shas: ["aaa1111"] });
    expect(logged.join("\n")).toContain("web run 7");
  });

  it("refuses a run that did not fail, an unknown run and an unknown project, and writes nothing", async () => {
    const dock = await ready();
    expect((await dock.rerunOnce({ project: "web", runId: 8 })).error).toMatch(/did not fail \(success\)/);
    expect((await dock.rerunOnce({ project: "web", runId: 9 })).error).toMatch(/did not fail \(in_progress\)/);
    expect((await dock.rerunOnce({ project: "web", runId: 1000 })).error).toMatch(/Run 1000 was not in the Repos page's last read/);
    expect((await dock.rerunOnce({ project: "nope", runId: 7 })).error).toMatch(/does not know a project/);
    expect(fake.state.reruns).toEqual([]);
    expect(() => readFileSync(join(dir, "data", "dock-reruns.json"), "utf8")).toThrow();
  });

  it("gives gh's message when it refuses, and leaves the commit free to try again, after a restart too", async () => {
    const dock = await ready();
    fake.state.rerun = { ok: false, message: "run 7 cannot be rerun; its logs have expired" };
    expect(await dock.rerunOnce({ project: "web", runId: 7 })).toEqual({ ok: false, error: "run 7 cannot be rerun; its logs have expired" });
    fake.state.rerun = { ok: true, message: "" };
    expect((await (await ready()).rerunOnce({ project: "web", runId: 7 })).ok).toBe(true);
  });

  it("says when the saved commits can't be read or are not a list, offers no rerun, and reruns nothing", async () => {
    for (const text of ["{not json", "{}", '{"shas":[1]}']) {
      writeFileSync(join(dir, "data", "dock-reruns.json"), text);
      const dock = await ready();
      expect((await dock.rerunOnce({ project: "web", runId: 7 })).error).toMatch(/could not read dock-reruns\.json/);
      expect((await dock.dock()).lanes[0]!.runs.find((entry) => entry.id === 7)!.rerun).toMatchObject({ offered: false, reason: expect.stringContaining("could not read dock-reruns.json") });
    }
    expect(fake.state.reruns).toEqual([]);
  });

  it("keeps both commits when two reruns are saved at once", async () => {
    fake.state.runs["acme/web"]!.push(run(10, "feat/c", "2026-12-01T12:00:00Z", { conclusion: "failure", sha: "ccc3333" }));
    const dock = await ready();
    const both = await Promise.all([dock.rerunOnce({ project: "web", runId: 7 }), dock.rerunOnce({ project: "web", runId: 10 })]);
    expect(both).toEqual([{ ok: true }, { ok: true }]);
    expect(JSON.parse(readFileSync(join(dir, "data", "dock-reruns.json"), "utf8")).shas.sort()).toEqual(["aaa1111", "ccc3333"]);
  });

  it("keeps the commit counted when gh never answered, since GitHub may have taken the rerun", async () => {
    const dock = await ready();
    fake.state.rerun = { ok: false, message: "timed out", unsure: true };
    expect((await dock.rerunOnce({ project: "web", runId: 7 })).error).toMatch(/may have rerun run 7; it counts as rerun/);
    fake.state.rerun = { ok: true, message: "" };
    expect((await (await ready()).rerunOnce({ project: "web", runId: 7 })).ok).toBe(false);
    expect(fake.state.reruns).toHaveLength(1);
  });

  // Root ignores the folder's mode, so the save would not fail there.
  it.skipIf(process.getuid?.() === 0)("does not rerun a commit it could not save, so a restart can't allow a second", async () => {
    const dock = await ready();
    // The saved commits are read (none yet), then the folder stops taking files: only the save fails.
    await dock.dock();
    const data = join(dir, "data");
    chmodSync(data, 0o555);
    try {
      expect((await dock.rerunOnce({ project: "web", runId: 7 })).error).toMatch(/was not rerun: its commit could not be saved/);
    } finally {
      chmodSync(data, 0o755);
    }
    expect(fake.state.reruns).toEqual([]);
  });
});
