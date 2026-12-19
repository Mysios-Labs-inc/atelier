import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { OrcaAdapter, type AgentRow, type OrcaWorker } from "../src/worker/adapter";
import { handleShim, initCollaboration } from "../src/worker/collab";
import { Store, type LeadSession } from "../src/worker/store";
import { checkTeam, type Team } from "../src/shared/team";

/** The plugin's settings as Orca's settings.get answers them; a test sets maxHands. */
let settings: Record<string, unknown> = {};

const worker: OrcaWorker = {
  api: { major: 1, minor: 9 },
  host: { call: async <T,>(method: string) => (method === "settings.get" ? { settings } : {}) as T, has: () => true },
  commands: { register: () => ({ dispose() {} }) },
  events: { on: () => ({ dispose() {} }) },
  hooks: { on: () => ({ dispose() {} }) },
  panels: { handle: () => ({ dispose() {} }), post() {} },
  storage: { get: async () => null, set: async () => undefined },
  settings: { get: async () => null },
  log() {},
};

/** Orca without Orca: launches become working terminals; `worktree create` answers like the CLI. */
class FakeOrca extends OrcaAdapter {
  launched: string[] = [];
  creates = 0;
  private next = 1;
  constructor() {
    super(worker);
  }
  override async runCli<T>(args: string[]): Promise<T> {
    if (args[0] === "worktree" && args[1] === "show") return { worktree: { repoId: "repo-7" } } as T;
    if (args[0] === "worktree" && args[1] === "create") {
      this.creates += 1;
      const name = args[args.indexOf("--name") + 1]!;
      return { worktree: { id: `repo::/worktrees/${name}`, path: `/worktrees/${name}`, branch: `refs/heads/member/${name}` } } as T;
    }
    return {} as T;
  }
  override async launch(input: { path: string; agent: string; prompt: string; surface?: "chat" | "terminal" }) {
    const terminalId = `term_m${this.next++}`;
    this.launched.push(terminalId);
    this.agents.set(terminalId, { terminalId, title: null, agent: input.agent, state: "working", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
    return { terminalId, surface: input.surface ?? ("terminal" as const) };
  }
  override async send() {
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
    name: "shop",
    mode: "delegation",
    lead: { agent: "omp", model: "@plan", surface: "terminal" },
    roles: ["api", "web", "docs"].map((name) => ({ name, agent: "omp", model: "@task", folders: [], instructions: `Writes the ${name}.`, surface: "terminal" })),
  });
  if (!checked.ok) throw new Error(checked.errors.join("\n"));
  return checked.team;
};

const lead = (terminalId: string, endedAt: string | null = null): LeadSession => ({
  terminalId,
  workspaceId: "w",
  path: "/repos/proj",
  projectId: null,
  projectName: "proj",
  source: { kind: "inline" },
  team: team(),
  language: "en",
  mode: null,
  locked: null,
  roles: [],
  brief: null,
  agentSessionId: null,
  createdAt: new Date().toISOString(),
  endedAt,
});

let fake: FakeOrca;
let store: Store;

const delegate = (leadId: string, tasks: unknown[]) => handleShim({ command: "delegate", input: { tasks, title: "Work" }, terminalId: leadId, workspaceId: "w", userDataPath: null, cwd: "/repos/proj" });

beforeEach(async () => {
  settings = {};
  fake = new FakeOrca();
  store = new Store(join(mkdtempSync(join(tmpdir(), "atelier-cap-")), ".data"));
  await store.load();
  initCollaboration(fake, store, async (session) => ({ team: session.team, source: "the test team" }), "/plugins/atelier/bin/atelier-team");
  await store.setLead(lead("lead1"));
  await store.setLead(lead("lead2"));
});

describe("the cap on hands working at once", () => {
  it("starts hands up to the limit and refuses the next one, across commissions", async () => {
    settings = { maxHands: 2 };
    await delegate("lead1", [{ role: "api", task: "a" }]);
    await delegate("lead2", [{ role: "web", task: "b" }, { role: "docs", task: "c" }]);
    expect(fake.launched).toHaveLength(2);
    const third = await delegate("lead1", [{ role: "docs", task: "d" }]);
    expect(third.text).toContain("not started");
    expect(third.text).toContain("the limit is 2");
    expect(fake.launched).toHaveLength(2);
  });

  it("refuses a worktree task before its worktree exists", async () => {
    settings = { maxHands: 1 };
    await delegate("lead1", [{ role: "api", task: "a" }]);
    const refused = await delegate("lead2", [{ role: "web", worktree: "web-x", base: "origin/main", task: "b" }]);
    expect(refused.text).toContain("the limit is 1");
    expect(fake.creates).toBe(0);
  });

  it("makes room when a hand goes idle", async () => {
    settings = { maxHands: 1 };
    await delegate("lead1", [{ role: "api", task: "a" }]);
    fake.idle(fake.launched[0]!);
    await delegate("lead2", [{ role: "web", task: "b" }]);
    expect(fake.launched).toHaveLength(2);
  });

  it("doesn't count the hands of a session that has ended", async () => {
    settings = { maxHands: 1 };
    await delegate("lead1", [{ role: "api", task: "a" }]);
    await store.setLead(lead("lead1", new Date().toISOString()));
    await delegate("lead2", [{ role: "web", task: "b" }]);
    expect(fake.launched).toHaveLength(2);
  });

  it("allows four at once when the setting is unset", async () => {
    await delegate("lead1", [{ role: "api", task: "a" }, { role: "web", task: "b" }, { role: "docs", task: "c" }]);
    const fourth = await delegate("lead2", [{ role: "api", task: "d" }]);
    expect(fake.launched).toHaveLength(4);
    const fifth = await delegate("lead2", [{ role: "web", task: "e" }]);
    expect(fourth.text).not.toContain("the limit is");
    expect(fifth.text).toContain("the limit is 4");
  });
});
