import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { OrcaAdapter, pushStateOf, type AgentRow, type OrcaWorker } from "../src/worker/adapter";
import { createApi } from "../src/worker/api";
import { endLeadSession, handleShim, initCollaboration } from "../src/worker/collab";
import { Store, type LeadSession } from "../src/worker/store";
import { checkTeam, type Team } from "../src/shared/team";

const worker: OrcaWorker = {
  api: { major: 1, minor: 9 },
  host: { call: async <T,>() => ({}) as T, has: () => true },
  commands: { register: () => ({ dispose() {} }) },
  events: { on: () => ({ dispose() {} }) },
  hooks: { on: () => ({ dispose() {} }) },
  panels: { handle: () => ({ dispose() {} }), post() {} },
  storage: { get: async () => null, set: async () => undefined },
  settings: { get: async () => null },
  log() {},
};

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

/**
 * Orca without Orca. Without `repo`, worktrees are made-up paths and `worktree rm` succeeds (or fails with `rmError`).
 * With `repo` (a real git repository), `worktree create` runs `git worktree add -b` and `worktree rm` runs
 * `git worktree remove` without --force, so git's own refusal and branch behavior are what the tests see. A failed
 * `rm` rejects with Orca's message, like the CLI's `ok: false`: "Failed to delete worktree at <path>. <git's reason>".
 */
class FakeOrca extends OrcaAdapter {
  calls: string[][] = [];
  launched: { terminalId: string; path: string }[] = [];
  repo: string | null = null;
  rmError: string | null = null;
  /** Orca's error code for `worktree rm`, as the CLI gives it (`selector_not_found` for a worktree it no longer has). */
  rmCode: string | null = null;
  /** Like an older Orca host: `worktree rm` also deletes the branch. */
  deleteBranchOnRm = false;
  private nextTerminal = 1;
  constructor() {
    super(worker);
  }
  override async runCli<T>(args: string[]): Promise<T> {
    this.calls.push(args);
    const selector = args[args.indexOf("--worktree") + 1] ?? "";
    if (args[0] === "worktree" && args[1] === "show") return { worktree: { repoId: "repo-7", path: selector.replace(/^path:/, "") } } as T;
    if (args[0] === "worktree" && args[1] === "create") {
      const name = args[args.indexOf("--name") + 1]!;
      if (!this.repo) return { worktree: { id: `repo-7::/worktrees/${name}`, path: `/worktrees/${name}`, branch: `refs/heads/member/${name}` } } as T;
      const path = join(this.repo, "..", "wt", name);
      git(this.repo, "worktree", "add", "-b", `member/${name}`, path, args[args.indexOf("--base-branch") + 1]!);
      return { worktree: { id: `repo-7::${path}`, path, branch: `refs/heads/member/${name}` } } as T;
    }
    if (args[0] === "worktree" && args[1] === "rm") {
      const path = selector.replace(/^id:[^:]*::/, "");
      if (this.rmCode) throw Object.assign(new Error(this.rmCode), { code: this.rmCode });
      if (this.rmError) throw new Error(this.rmError);
      if (!this.repo) return { removed: true } as T;
      try {
        git(this.repo, "worktree", "remove", path);
      } catch (error) {
        throw new Error(`Failed to delete worktree at ${path}. ${(error as { stderr?: string }).stderr ?? String(error)}`);
      }
      if (this.deleteBranchOnRm) git(this.repo, "branch", "-D", `member/${path.split("/").pop()}`);
      return { removed: true } as T;
    }
    return {} as T;
  }
  removals(): string[][] {
    return this.calls.filter((args) => args[0] === "worktree" && args[1] === "rm");
  }
  override async launch(input: { path: string; agent: string }) {
    const terminalId = `term_m${this.nextTerminal++}`;
    this.launched.push({ terminalId, path: input.path });
    this.agents.set(terminalId, { terminalId, title: null, agent: input.agent, state: "working", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
    return { terminalId, surface: "terminal" as const };
  }
  override async send(terminalId: string) {
    this.noteWorking(terminalId);
    return true;
  }
  override async listAgents(): Promise<AgentRow[]> {
    return [...this.agents.values()];
  }
  override async terminalAlive() {
    return true;
  }
  override async readTerminal() {
    return [] as string[];
  }
  override async piModels() {
    return [];
  }
  idle(terminalId: string) {
    this.agents.set(terminalId, { ...this.agents.get(terminalId)!, state: "done", at: Date.now() });
  }
}

const team = (): Team => {
  const checked = checkTeam({
    version: 1,
    name: "notes",
    mode: "delegation",
    lead: { agent: "claude", model: "haiku", surface: "terminal" },
    roles: [{ name: "api", agent: "claude", model: "haiku", folders: ["src/api"], instructions: "Writes the api.", surface: "terminal" }],
  });
  if (!checked.ok) throw new Error(checked.errors.join("\n"));
  return checked.team;
};

const lead = (path: string): LeadSession => ({
  terminalId: "lead1", workspaceId: "w", path, projectId: null, projectName: "proj", source: { kind: "inline" }, team: team(), language: "en", mode: null, locked: null, roles: [], brief: null, agentSessionId: null, createdAt: new Date().toISOString(), endedAt: null,
});

let fake: FakeOrca;
let store: Store;
let root: string;

const shim = (command: string, input: unknown, terminalId = "lead1") => handleShim({ command, input, terminalId, workspaceId: "w", userDataPath: null, cwd: root });
const delegate = async (tasks: unknown[]) => {
  const reply = await shim("hand", { tasks, title: "Work" });
  // The lead's command is over and it ends its turn: the plugin's "member reported" mail goes in at once instead of
  // after its retries (about three seconds per report).
  fake.idle("lead1");
  return reply;
};
const release = (member: string) => shim("release", { member });
/** A member that delegated work to, reported, and is idle again. */
const finish = async (terminalId: string) => {
  expect((await shim("report", { result: "done" }, terminalId)).isError).toBe(false);
  fake.idle(terminalId);
};

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "omr-"));
  fake = new FakeOrca();
  store = new Store(join(root, ".data"));
  await store.load();
  initCollaboration(fake, store, async (session) => ({ team: session.team, source: "the test team" }), "/plugins/atelier/bin/atelier-team");
  await store.setLead(lead("/repos/proj"));
  fake.agents.set("lead1", { terminalId: "lead1", title: null, agent: "claude", state: "working", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
});

const ISSUE = "https://github.com/MRCORD/orca-ensemble/issues/12";
const withWorktree = () => delegate([{ role: "api", worktree: "auth-token", base: "fork/main", issue: ISSUE, task: "Add the token endpoint" }]);

describe("release", () => {
  it("removes a finished member's worktree without --force or --delete-branch, retires the member and keeps its record", async () => {
    expect((await withWorktree()).isError).toBe(false);
    const id = fake.launched[0]!.terminalId;
    await finish(id);
    const reply = await release("auth-token");
    expect(reply.isError).toBe(false);
    expect(fake.removals()).toEqual([["worktree", "rm", "--worktree", "id:repo-7::/worktrees/auth-token"]]);
    expect(reply.text).toContain("Removed the worktree auth-token");
    expect(store.leadRun("lead1", false)!.members.find((member) => member.agentId === id)!.retired).toBe(true);
    const kept = store.member(id)!.worktree!;
    expect(kept).toMatchObject({ name: "auth-token", branch: "member/auth-token", issue: ISSUE });
    expect(kept.removedAt).toBeTruthy();
  });

  it("is refused while the member works, names it, and runs nothing", async () => {
    await withWorktree();
    const id = fake.launched[0]!.terminalId;
    const reply = await release("auth-token");
    expect(reply.isError).toBe(true);
    expect(reply.text).toContain(store.member(id)!.title);
    expect(reply.text).toContain("still working");
    expect(fake.removals()).toEqual([]);
    expect(store.member(id)!.worktree!.removedAt).toBeUndefined();
  });

  it("is refused while a member that reported is still in a turn in Orca", async () => {
    await withWorktree();
    const id = fake.launched[0]!.terminalId;
    expect((await shim("report", { result: "done" }, id)).isError).toBe(false);
    const reply = await release("auth-token");
    expect(reply.isError).toBe(true);
    expect(fake.removals()).toEqual([]);
  });

  it("returns Orca's message when it refuses, and leaves the member and its record unchanged", async () => {
    await withWorktree();
    const id = fake.launched[0]!.terminalId;
    await finish(id);
    fake.rmError = "Failed to delete worktree at /worktrees/auth-token. ?? dirty.txt";
    const reply = await release("auth-token");
    expect(reply.isError).toBe(true);
    expect(reply.text).toContain("Failed to delete worktree at /worktrees/auth-token. ?? dirty.txt");
    expect(store.member(id)!.worktree!.removedAt).toBeUndefined();
    expect(store.leadRun("lead1", false)!.members.find((member) => member.agentId === id)!.retired).toBe(false);
  });

  it("retires the member of a worktree that was removed already (Orca no longer has it, its folder is gone)", async () => {
    await withWorktree();
    const id = fake.launched[0]!.terminalId;
    await finish(id);
    fake.rmCode = "selector_not_found";
    const reply = await release("auth-token");
    expect(reply.isError).toBe(false);
    expect(reply.text).toContain("The worktree auth-token (/worktrees/auth-token) was already removed: Orca no longer knows it and its folder is gone.");
    expect(reply.text).not.toContain("WARNING");
    expect(store.member(id)!.worktree!.removedAt).toBeTruthy();
    expect(store.leadRun("lead1", false)!.members.find((member) => member.agentId === id)!.retired).toBe(true);
  });

  it("is refused for a member without a worktree", async () => {
    await delegate([{ role: "api", task: "x" }]);
    await finish(fake.launched[0]!.terminalId);
    const reply = await release("api");
    expect(reply.isError).toBe(true);
    expect(reply.text).toContain("no worktree of its own");
    expect(fake.removals()).toEqual([]);
  });

  it("is refused for a worktree released already", async () => {
    await withWorktree();
    await finish(fake.launched[0]!.terminalId);
    expect((await release("auth-token")).isError).toBe(false);
    const again = await release("auth-token");
    expect(again.isError).toBe(true);
    expect(fake.removals()).toHaveLength(1);
  });

  it("is refused for a name that is no member of this lead", async () => {
    const reply = await release("ghost");
    expect(reply.isError).toBe(true);
    expect(fake.removals()).toEqual([]);
  });
});

describe("release in a real git repository", () => {
  let repo: string;
  beforeEach(async () => {
    repo = join(root, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.email", "t@example.com");
    git(repo, "config", "user.name", "t");
    git(repo, "config", "commit.gpgsign", "false");
    writeFileSync(join(repo, "a.txt"), "a\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "init");
    fake.repo = repo;
    await store.setLead(lead(repo));
  });
  const start = async () => {
    expect((await delegate([{ role: "api", worktree: "auth-token", base: "main", task: "x" }])).isError).toBe(false);
    const id = fake.launched[0]!.terminalId;
    await finish(id);
    return { id, path: join(root, "wt", "auth-token") };
  };

  it("refuses a worktree with uncommitted changes with git's message, and keeps the worktree and the member", async () => {
    const { id, path } = await start();
    writeFileSync(join(path, "dirty.txt"), "wip\n");
    const reply = await release("auth-token");
    expect(reply.isError).toBe(true);
    expect(reply.text).toContain("untracked files");
    expect(existsSync(join(path, "dirty.txt"))).toBe(true);
    expect(store.member(id)!.worktree!.removedAt).toBeUndefined();
    expect(store.leadRun("lead1", false)!.members.find((member) => member.agentId === id)!.retired).toBe(false);
  });

  it("removes a clean worktree whose branch was never pushed, keeps the branch and its commits, and says so", async () => {
    const { path } = await start();
    writeFileSync(join(path, "b.txt"), "b\n");
    git(path, "add", ".");
    git(path, "commit", "-q", "-m", "add b");
    const reply = await release("auth-token");
    expect(reply.isError).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(git(repo, "log", "--format=%s", "member/auth-token")).toContain("add b");
    expect(reply.text).toContain("NOT pushed");
    expect(fake.removals()[0]).not.toContain("--force");
    expect(fake.removals()[0]).not.toContain("--delete-branch");
  });

  it("warns when the host deleted the branch with the worktree, naming the commit that is no longer on a branch", async () => {
    const { path } = await start();
    writeFileSync(join(path, "b.txt"), "b\n");
    git(path, "add", ".");
    git(path, "commit", "-q", "-m", "add b");
    const head = git(path, "rev-parse", "HEAD").trim();
    fake.deleteBranchOnRm = true;
    const reply = await release("auth-token");
    expect(reply.isError).toBe(false);
    expect(reply.text).toContain("deleted the local branch member/auth-token");
    expect(reply.text).toContain(head);
  });

  it("warns about lost commits when the worktree and its branch were removed outside Atelier before any merge, not after one", async () => {
    const { id, path } = await start();
    // Removed outside Atelier, branch and all (closed in Orca, say): Orca no longer has it.
    git(repo, "worktree", "remove", path);
    git(repo, "branch", "-D", "member/auth-token");
    fake.rmCode = "selector_not_found";
    const lost = await release("auth-token");
    expect(lost.isError).toBe(false);
    expect(lost.text).toContain("was already removed");
    expect(lost.text).toContain("The local branch member/auth-token is gone too.");
    expect(lost.text).toContain("WARNING: no PR of it was merged");
    // The same after its PR merged: nothing was lost, and nothing alarms.
    await store.patchMember(id, { pr: { ...store.member(id)!.pr!, state: "merged" }, worktree: { ...store.member(id)!.worktree!, removedAt: undefined } });
    const merged = await release("auth-token");
    expect(merged).toMatchObject({ isError: false });
    expect(merged.text).toContain("The local branch member/auth-token is gone too.");
    expect(merged.text).not.toContain("WARNING");
  });

  it("does not warn when the branch is kept", async () => {
    await start();
    expect((await release("auth-token")).text).not.toContain("WARNING");
  });

  it("says the branch is pushed when it is on its upstream", async () => {
    const { path } = await start();
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "-q", "--bare", remote]);
    git(repo, "remote", "add", "origin", remote);
    git(path, "push", "-q", "-u", "origin", "member/auth-token");
    const reply = await release("auth-token");
    expect(reply.isError).toBe(false);
    expect(reply.text).toContain("is pushed");
    expect(reply.text).not.toContain("NOT pushed");
  });
});

describe("pushStateOf", () => {
  it("reads git status -sb's branch line", () => {
    expect(pushStateOf("## main...origin/main")).toBe("pushed");
    expect(pushStateOf("## main...origin/main [behind 2]")).toBe("pushed");
    expect(pushStateOf("## main...origin/main [ahead 1]")).toBe("unpushed");
    expect(pushStateOf("## main...origin/main [ahead 1, behind 2]")).toBe("unpushed");
    expect(pushStateOf("## member/x")).toBe("unpushed");
    expect(pushStateOf("## member/x...origin/member/x [gone]")).toBe("gone");
    expect(pushStateOf("## No commits yet on main")).toBe("unknown");
    expect(pushStateOf("")).toBe("unknown");
  });
});

describe("ending a session", () => {
  it("removes no worktree, and the session lists the member worktrees still present by name and branch", async () => {
    await withWorktree();
    await endLeadSession("lead1");
    expect(fake.removals()).toEqual([]);
    const api = createApi({ adapter: fake, store, settings: async () => ({ language: "auto", directive: true, defaultTeam: "", maxHands: 4 }), locale: () => "en", problems: () => [] });
    const view = await api.session({ terminalId: "lead1" });
    expect(view!.ended).toBe(true);
    expect(view!.worktrees).toEqual([{ name: "auth-token", branch: "member/auth-token", path: "/worktrees/auth-token" }]);
  });

  it("does not list a worktree that was released", async () => {
    await withWorktree();
    await finish(fake.launched[0]!.terminalId);
    expect((await release("auth-token")).isError).toBe(false);
    await endLeadSession("lead1");
    const api = createApi({ adapter: fake, store, settings: async () => ({ language: "auto", directive: true, defaultTeam: "", maxHands: 4 }), locale: () => "en", problems: () => [] });
    expect((await api.session({ terminalId: "lead1" }))!.worktrees).toEqual([]);
  });
});


describe("ask", () => {
  const options = [{ label: "Split it in two PRs", detail: "Smaller reviews" }, { label: "One PR" }];
  const ask = (input: Record<string, unknown>, terminalId = "lead1") => shim("ask", { question: "How should the migration ship?", options, ...input }, terminalId);

  it("stores the question for the master and tells the foreman where the answer comes from", async () => {
    const reply = await ask({ recommended: 1 });
    expect(reply.isError).toBe(false);
    expect(reply.text).toContain("[atelier]");
    expect(reply.text).toContain("do not guess");
    expect(store.lead("lead1")!.question).toMatchObject({
      text: "How should the migration ship?",
      options: [{ label: "Split it in two PRs", detail: "Smaller reviews" }, { label: "One PR", detail: null }],
      recommended: 1,
    });
    expect(store.lead("lead1")!.question!.id).toMatch(/^[0-9a-f]{8}$/);
  });

  it("works in every mode, also when the session does no collaboration", async () => {
    for (const mode of ["auto", "team", "delegation", "none"] as const) {
      await store.patchLead("lead1", { mode, question: null });
      expect((await ask({})).isError).toBe(false);
    }
  });

  it("refuses a second question while one is open, quotes it, and keeps the first untouched", async () => {
    expect((await ask({})).isError).toBe(false);
    const first = store.lead("lead1")!.question!;
    const second = await ask({ question: "A different thing?" });
    expect(second.isError).toBe(true);
    expect(second.text).toContain("How should the migration ship?");
    expect(second.text).toContain("Split it in two PRs / One PR");
    expect(second.text).toMatch(/cannot be withdrawn or replaced/);
    expect(store.lead("lead1")!.question).toEqual(first);
    // Two asks at the same moment open one question, not two.
    await store.patchLead("lead1", { question: null });
    const both = await Promise.all([ask({ question: "One?" }), ask({ question: "Two?" })]);
    expect(both.map((reply) => reply.isError).sort()).toEqual([false, true]);
  });

  it("gives the foreman a clear reason for each way the question can be wrong, and stores nothing", async () => {
    const wrong: [Record<string, unknown>, RegExp][] = [
      [{ question: "   " }, /question must be 1 to 500 characters/],
      [{ question: "x".repeat(501) }, /question must be 1 to 500 characters/],
      [{ options: [{ label: "Only one" }] }, /2 to 5 entries/],
      [{ options: ["a", "b", "c", "d", "e", "f"].map((label) => ({ label })) }, /2 to 5 entries/],
      [{ options: [{ label: "A" }, { label: "" }] }, /options\[1\]\.label must be 1 to 80/],
      [{ options: [{ label: "A" }, { label: "x".repeat(81) }] }, /options\[1\]\.label must be 1 to 80/],
      [{ options: [{ label: "A" }, { label: "two\nlines" }] }, /options\[1\]\.label must be one line/],
      [{ options: [{ label: "Same" }, { label: "same " }] }, /repeats another option/],
      [{ options: [{ label: "A" }, { label: "B", detail: "x".repeat(201) }] }, /options\[1\]\.detail must be at most 200/],
      [{ recommended: 2 }, /recommended must be a position from 0 to 1/],
      [{ recommended: -1 }, /recommended must be a position from 0 to 1/],
    ];
    for (const [patch, message] of wrong) {
      const reply = await ask(patch);
      expect(reply.isError, JSON.stringify(patch).slice(0, 60)).toBe(true);
      expect(reply.text).toMatch(message);
    }
    expect(store.lead("lead1")!.question ?? null).toBeNull();
    // The limits themselves are fine.
    expect((await ask({ question: "x".repeat(500), options: [{ label: "x".repeat(80), detail: "d".repeat(200) }, { label: "B" }], recommended: 0 })).isError).toBe(false);
  });

  it("survives a worker restart", async () => {
    await ask({ recommended: 0 });
    const saved = store.lead("lead1")!.question;
    const again = new Store(join(root, ".data"));
    await again.load();
    expect(again.lead("lead1")!.question).toEqual(saved);
  });

  it("is a lead's command only", async () => {
    const reply = await ask({}, "stranger");
    expect(reply.isError).toBe(true);
  });
});
