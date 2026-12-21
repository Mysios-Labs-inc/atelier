import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrcaAdapter, type AgentRow, type OrcaWorker } from "../src/worker/adapter";
import { advance, endLeadSession, handleShim, initCollaboration, onAgentStatus, startSweep } from "../src/worker/collab";
import { LAUNCH_MARKER, onAgentLaunch, parseDirective, shellQuote, shellTokens, shellWords, type HookDeps } from "../src/worker/hooks";
import { detectOrchestration, resetOrchestrationSupport } from "../src/worker/orchestra";
import { Store, type LeadSession } from "../src/worker/store";
import { lastReplyFromScreen, typedAfter } from "../src/worker/transcripts";
import { addTasks, claimTask, createRun, finishMember, updateMember, upsertMember, type Run } from "../src/shared/collab";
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

/** Orca without Orca: launches become terminal ids, sends are recorded, every agent is alive. */
class FakeOrca extends OrcaAdapter {
  launched: { terminalId: string; agent: string; model?: string; prompt: string; surface: string; path: string }[] = [];
  sent: { terminalId: string; text: string }[] = [];
  private next = 1;
  constructor(orca: OrcaWorker = worker) {
    super(orca);
  }
  override async launch(input: { path: string; agent: string; model?: string; effort?: string; prompt: string; surface?: "chat" | "terminal" }) {
    const terminalId = `term_m${this.next++}`;
    const surface = input.surface ?? "terminal";
    this.launched.push({ terminalId, agent: input.agent, model: input.model, prompt: input.prompt, surface, path: input.path });
    this.agents.set(terminalId, { terminalId, title: null, agent: input.agent, state: "working", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
    return { terminalId, surface };
  }
  override async send(terminalId: string, text: string) {
    this.sent.push({ terminalId, text });
    this.noteWorking(terminalId);
    return true;
  }
  /** Terminals that were closed: no agent row, not alive. */
  gone = new Set<string>();
  override async listAgents(_workspaceId?: string): Promise<AgentRow[]> {
    return [...this.agents.values()].filter((row) => !this.gone.has(row.terminalId ?? ""));
  }
  override async terminalAlive(terminalId?: string) {
    return !this.gone.has(terminalId ?? "");
  }
  /** The agent is busy in a turn of its own (a background command woke it). */
  busy(terminalId: string) {
    const row = this.agents.get(terminalId)!;
    this.agents.set(terminalId, { ...row, state: "working", at: Date.now() });
  }
  override async readTerminal() {
    return [] as string[];
  }
  override async runCli<T>(_args?: string[]): Promise<T> {
    return {} as T;
  }
  /** Help and other non-JSON probes answer like any other call (the CLI is "there"). */
  override async rawCli(args: string[]): Promise<string> {
    await this.runCli(args);
    return "";
  }
  override async piModels() {
    return ["fluxcode-国模/deepseek-v4.1-flash", "fluxcode-国模/qwen-max"];
  }
  idle(terminalId: string) {
    const row = this.agents.get(terminalId)!;
    this.agents.set(terminalId, { ...row, state: "done", at: Date.now() });
  }
}

/** Orca from before its orchestration: every verb is unknown to it. */
class PlainOrca extends FakeOrca {
  override async runCli<T>(args: string[]): Promise<T> {
    if (args[0] === "orchestration") throw new Error(`error: unknown command 'orchestration'`);
    return super.runCli<T>(args);
  }
}

/** An orca CLI that can't be run at all (not found, or every call fails): each call rejects. */
class OfflineOrca extends FakeOrca {
  calls: string[][] = [];
  override async runCli<T>(args: string[]): Promise<T> {
    this.calls.push(args);
    throw new Error("The orca CLI was not found next to Orca.");
  }
}

/** The CLI verb of a call, such as "orchestration send". */
const verb = (args: string[]) => args.slice(0, 2).join(" ");

/**
 * Orca with its orchestration: the CLI answers per verb from `responses` (a value, or a function of the call's args,
 * which may throw); a verb without one answers `{}`, so the support probe (`worker-start --help`) succeeds.
 */
class OrchestratingOrca extends FakeOrca {
  responses = new Map<string, unknown>();
  calls: string[][] = [];
  override async runCli<T>(args: string[]): Promise<T> {
    this.calls.push(args);
    const head = verb(args);
    if (this.responses.has(head)) {
      const answer = this.responses.get(head);
      if (typeof answer === "function") return (answer as (args: string[]) => unknown)(args) as T;
      return answer as T;
    }
    return {} as T;
  }
  /** The calls of one verb, without the support probe (`--help`). */
  callsOf(head: string): string[][] {
    return this.calls.filter((args) => verb(args) === head && !args.includes("--help"));
  }
}

const team = (mode: Team["mode"]): Team => {
  const checked = checkTeam({
    version: 1,
    name: "notes",
    mode,
    lead: { agent: "claude", model: "haiku", surface: "terminal" },
    roles: [
      { name: "writer", agent: "claude", model: "haiku", folders: ["notes"], instructions: "Writes notes.", surface: "terminal" },
      { name: "checker", agent: "codex", model: "gpt-5.5", folders: ["checks"], instructions: "Writes checks.", surface: "terminal" },
    ],
  });
  if (!checked.ok) throw new Error(checked.errors.join("\n"));
  return checked.team;
};

let fake: FakeOrca;
let store: Store;
let root: string;

const lead = (mode: Team["mode"], language: "en" | "zh" = "en"): LeadSession => ({
  terminalId: "lead1",
  workspaceId: "w",
  path: root,
  projectId: null,
  projectName: "proj",
  source: { kind: "inline" },
  team: team(mode),
  language,
  mode: null,
  locked: null,
  roles: [],
  brief: null,
  agentSessionId: null,
  createdAt: new Date().toISOString(),
  endedAt: null,
});

const shim = (terminalId: string, command: string, input: unknown = {}) => handleShim({ command, input, terminalId, workspaceId: "w", userDataPath: null, cwd: root });

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "oat-"));
  fake = new FakeOrca();
  store = new Store(join(root, ".data"));
  await store.load();
  initCollaboration(fake, store, async (session) => ({ team: session.team, source: "the test team" }), "/plugins/atelier/bin/atelier-team");
});

describe("atelier-team for terminals outside a team", () => {
  it("refuses, and says how to start a team", async () => {
    const reply = await shim("term_x", "status");
    expect(reply.isError).toBe(true);
    expect(reply.text).toContain("@atelier");
  });
});

describe("delegation through atelier-team", () => {
  it("starts members on their own agents and models, takes their reports, and gives them to the lead", async () => {
    await store.setLead(lead("delegation"));
    const status = await shim("lead1", "status");
    expect(status.isError).toBe(false);
    expect(status.text).toContain("You are the foreman of a commission in Orca");
    expect((await shim("lead1", "status")).text).not.toContain("You are the foreman of a commission in Orca");

    const delegated = await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }, { role: "checker", task: "Write checks/a.check" }], title: "Docs" });
    expect(delegated.isError).toBe(false);
    expect(fake.launched.map((entry) => [entry.agent, entry.model])).toEqual([["claude", "haiku"], ["codex", "gpt-5.5"]]);
    // Each launch carries the marker the launch hook ties to its terminal; codex gets its standing instructions inline.
    expect(fake.launched.every((entry) => LAUNCH_MARKER.test(entry.prompt))).toBe(true);
    expect(fake.launched[1]!.prompt).toContain('You are the "checker" hand');
    expect(store.members().map((member) => member.role).sort()).toEqual(["checker", "writer"]);

    const [writer, checker] = fake.launched.map((entry) => entry.terminalId) as [string, string];
    expect((await shim(writer, "report", { result: "Wrote notes/a.txt" })).isError).toBe(false);
    // Plain words, as the CLI sends them.
    expect((await shim(checker, "report", { text: "Wrote checks/a.check", message: "Wrote checks/a.check", result: "Wrote checks/a.check" })).isError).toBe(false);
    const run = store.leadRun("lead1", false)!;
    // Members are named after their roles.
    expect(run.members.map((member) => [member.title, member.state, member.result])).toEqual([["writer", "done", "Wrote notes/a.txt"], ["checker", "done", "Wrote checks/a.check"]]);

    const waited = await shim("lead1", "wait", { timeoutSeconds: 5 });
    expect(waited.text).toContain("Every hand has finished");
    expect(waited.text).toContain("Wrote checks/a.check");
    const flow = store.get(run.id)!.events.map((event) => `${event.component}:${event.action}`);
    expect(flow).toEqual(expect.arrayContaining(["split:split", "split:assign", "contexts:start", "reports:report", "reports:collect"]));
  });

  it("starts a member whose team asks for a chat as a chat, without the launch marker", async () => {
    const chatted = checkTeam({
      version: 1,
      name: "chat",
      mode: "delegation",
      lead: { agent: "claude", model: "haiku", surface: "terminal" },
      roles: [{ name: "writer", agent: "codex", model: "gpt-5.5", surface: "chat", folders: ["notes"], instructions: "Writes notes." }],
    });
    if (!chatted.ok) throw new Error(chatted.errors.join("\n"));
    await store.setLead({ ...lead("delegation"), team: chatted.team });
    const delegated = await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }], title: "Docs" });
    expect(delegated.isError).toBe(false);
    const launch = fake.launched[0]!;
    expect(launch.surface).toBe("chat");
    expect(LAUNCH_MARKER.test(launch.prompt)).toBe(false);
    expect(launch.prompt).toContain("'/plugins/atelier/bin/atelier-team' status");
    expect(delegated.text).toContain("- writer (codex/gpt-5.5): started");
    expect(store.member(launch.terminalId)?.surface).toBe("chat");
    expect(launch.prompt).toContain("Write notes/a.txt");
  });

  it("starts a pi member in a terminal even when its team asks for a chat, with the provider/id model", async () => {
    const piTeam = checkTeam({
      version: 1,
      name: "pi",
      mode: "delegation",
      lead: { agent: "claude", model: "haiku", surface: "terminal" },
      roles: [{ name: "writer", agent: "pi", model: "qwen-max", surface: "chat", folders: ["notes"], instructions: "Writes notes." }],
    });
    if (!piTeam.ok) throw new Error(piTeam.errors.join("\n"));
    await store.setLead({ ...lead("delegation"), team: piTeam.team });
    const delegated = await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }], title: "Docs" });
    expect(delegated.isError).toBe(false);
    const launch = fake.launched[0]!;
    // pi's chat starts and does nothing: always a terminal.
    expect(launch.surface).toBe("terminal");
    expect(LAUNCH_MARKER.test(launch.prompt)).toBe(true);
    // Orca gets the provider/id model; the bare team model was completed from the host's list.
    expect(launch.model).toBe("fluxcode-国模/qwen-max");
  });

  it("refuses delegation in a session set to none, and locks an auto session to its first run's mode", async () => {
    await store.setLead({ ...lead("none") });
    expect((await shim("lead1", "hand", { tasks: [{ role: "writer", task: "x" }] })).isError).toBe(true);
    await store.setLead({ ...lead("auto") });
    expect((await shim("lead1", "hand", { tasks: [{ role: "writer", task: "x" }] })).isError).toBe(false);
    expect(store.lead("lead1")!.locked).toBe("delegation");
  });

  it("explains a bad input with the command's fields", async () => {
    await store.setLead(lead("delegation"));
    const reply = await shim("lead1", "hand", { tasks: [] });
    expect(reply.isError).toBe(true);
    expect(reply.text).toContain("tasks");
    expect((await shim("lead1", "help", { command: "hand" })).text).toContain("tasks: object[]");
    expect((await shim("lead1", "nope")).text).toContain("Unknown command");
  });

  it("answers in Chinese for a Chinese team", async () => {
    await store.setLead(lead("delegation", "zh"));
    const reply = await shim("lead1", "hand", { tasks: [{ role: "nobody", task: "x" }] });
    expect(reply.text).toContain("未知角色");
  });
});

const pooled = (mode: Team["mode"]): Team => {
  const checked = checkTeam({
    version: 1,
    name: "pool",
    mode,
    lead: { agent: "claude", model: "haiku", surface: "terminal" },
    roles: [],
    candidates: [
      { name: "fast", agent: "claude", model: "haiku", surface: "terminal", notes: "Good at small edits." },
      { name: "gpt-5.5", agent: "codex", model: "gpt-5.5", surface: "terminal", notes: "Good at tests." },
    ],
  });
  if (!checked.ok) throw new Error(checked.errors.join("\n"));
  return checked.team;
};

describe("work for candidates", () => {
  it("goes under a job name: the role is formed on the candidate and its member is named after it", async () => {
    await store.setLead({ ...lead("delegation"), team: pooled("delegation") });
    const delegated = await shim("lead1", "hand", { tasks: [{ role: "tester", candidate: "gpt-5.5", task: "Write checks/a.check" }], title: "Checks" });
    expect(delegated.isError).toBe(false);
    expect(delegated.text).toContain("- tester (codex/gpt-5.5): started");
    expect(fake.launched.map((entry) => [entry.agent, entry.model])).toEqual([["codex", "gpt-5.5"]]);
    expect(store.sessionRoles("lead1")).toMatchObject([{ name: "tester", candidate: "gpt-5.5", agent: "codex", model: "gpt-5.5", folders: [], instructions: "Good at tests." }]);
    const run = store.leadRun("lead1", false)!;
    expect(run.members.map((member) => [member.role, member.title])).toEqual([["tester", "tester"]]);
    // Later work for the job uses the role alone.
    await shim(fake.launched[0]!.terminalId, "report", { result: "Wrote checks/a.check" });
    expect((await shim("lead1", "hand", { tasks: [{ role: "tester", task: "Write checks/b.check" }] })).isError).toBe(false);
  });

  it("refuses a candidate's own name as the role, and a formed role on another candidate", async () => {
    await store.setLead({ ...lead("delegation"), team: pooled("delegation") });
    const bare = await shim("lead1", "hand", { tasks: [{ role: "gpt-5.5", task: "Write checks/a.check" }] });
    expect(bare.isError).toBe(true);
    expect(bare.text).toContain('gpt-5.5 is a candidate, not a job. Name the job in role (such as api, tester or docs) and the candidate in candidate: {"role": "tester", "candidate": "gpt-5.5"}.');
    expect((await shim("lead1", "hand", { tasks: [{ role: "fast", candidate: "gpt-5.5", task: "x" }] })).text).toContain("fast is a candidate, not a job");
    expect((await shim("lead1", "hand", { tasks: [{ role: "tester", candidate: "slow", task: "x" }] })).text).toContain('There is no candidate "slow"');
    expect(fake.launched).toEqual([]);
    expect(store.sessionRoles("lead1")).toEqual([]);
    await shim("lead1", "hand", { tasks: [{ role: "tester", candidate: "gpt-5.5", task: "x" }] });
    expect((await shim("lead1", "hand", { tasks: [{ role: "tester", candidate: "fast", task: "y" }] })).text).toContain("tester runs on gpt-5.5");
  });

  it("forms the roles a brief names with candidates when it is recorded", async () => {
    await store.setLead({ ...lead("team"), team: pooled("team") });
    const recorded = await shim("lead1", "brief", {
      brief: { title: "Todo", goal: "A todo list", requirements: ["three items"], acceptance: ["three lines"] },
      tasks: [{ title: "Write the list", role: "writer", candidate: "fast" }, { title: "Write the checks", role: "tester", candidate: "gpt-5.5", after: [1] }],
    });
    expect(recorded.isError).toBe(false);
    expect(store.sessionRoles("lead1").map((role) => [role.name, role.candidate])).toEqual([["writer", "fast"], ["tester", "gpt-5.5"]]);
    await store.setPendingBrief("lead1", { ...store.pendingBrief("lead1")!, confirmedBy: "panel" });
    expect((await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" })).isError).toBe(false);
    expect(store.leadRun("lead1", true)!.members.map((member) => member.title).sort()).toEqual(["tester", "writer"]);
    const refused = await shim("lead1", "brief", { brief: { title: "Again", goal: "g", requirements: ["r"], acceptance: ["a"] }, tasks: [{ title: "t", role: "fast" }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("fast is a candidate, not a job");
  });
});

describe("atelier-team help", () => {
  it("lists the fields of a command's tasks with what they take", async () => {
    await store.setLead(lead("team"));
    const help = (await shim("lead1", "help", { command: "brief" })).text;
    expect(help).toContain("  tasks?: object[]");
    expect(help).toMatch(/\n      after\?: \(integer \| string\)\[\]  Earlier pieces in this list it waits for: by position \(1 is the first piece\) or by id \(the first piece becomes T1\)/);
    expect((await shim("lead1", "help", { command: "pieces" })).text).toContain("a bare 2 is T2");
  });
});

describe("team mode through atelier-team", () => {
  it("needs a brief and the user's confirmation, then fills the board and starts the roles", async () => {
    await store.setLead(lead("team"));
    expect((await shim("lead1", "kickoff", { userConfirmation: "yes" })).text).toContain("No brief is recorded");
    const recorded = await shim("lead1", "brief", {
      brief: { title: "Todo", goal: "A todo list", requirements: ["three items"], acceptance: ["three lines"] },
      tasks: [{ title: "Write the list", role: "writer", files: ["notes/todo.txt"] }, { title: "Write the checks", role: "checker", after: [1] }],
    });
    expect(recorded.isError).toBe(false);
    // Confirmation that isn't the user's: refused.
    expect((await shim("lead1", "kickoff", { userConfirmation: "go ahead" })).isError).toBe(true);
    // The user pressed Confirm in the panel.
    await store.setPendingBrief("lead1", { ...store.pendingBrief("lead1")!, confirmedBy: "panel" });
    const started = await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" });
    expect(started.isError).toBe(false);
    const run = store.leadRun("lead1", true)!;
    expect(run.mode).toBe("team");
    expect(run.tasks.map((task) => [task.id, task.role, task.state])).toEqual([["T1", "writer", "todo"], ["T2", "checker", "todo"]]);
    expect(run.posts[0]).toMatchObject({ author: "lead", kind: "brief" });

    const writer = fake.launched.find((entry) => entry.prompt.includes('You are "writer"'))!.terminalId;
    const claimed = await shim(writer, "piece", { action: "claim" });
    expect(claimed.text).toContain("T1 is yours");
    expect((await shim(writer, "piece", { action: "done", id: "T1", result: "wrote three lines" })).text).toContain("T1 is done");
    const posted = await shim(writer, "post", { kind: "question", text: "Which format?", to: ["lead"] });
    expect(posted.isError).toBe(false);
    // The lead hears it in its next command.
    expect((await shim("lead1", "board")).text).toContain("Which format?");
    expect(store.get(run.id)!.tasks.find((task) => task.id === "T1")!.state).toBe("done");
    // One task in full, for the lead and for members.
    expect((await shim("lead1", "board", { task: "t1" })).text).toMatch(/^T1 \[done\] Write the list\n.*\nResult:\n  wrote three lines/);
    expect((await shim(writer, "read", { task: "T1" })).text).toContain("Result:\n  wrote three lines");
    expect((await shim(writer, "piece", { action: "show", id: "T1" })).text).toContain("Result:\n  wrote three lines");
    expect((await shim(writer, "piece", { action: "show" })).isError).toBe(true);
    expect((await shim("lead1", "board", { task: "T9" })).text).toContain("There is no piece T9. Pieces: T1, T2.");
  });
});

/** A shared-bench commission past kickoff: the brief confirmed in the panel, its writer and checker hands started. */
async function kickedOff(): Promise<{ runId: string; writer: string; checker: string }> {
  await store.setLead(lead("team"));
  await shim("lead1", "brief", {
    brief: { title: "Todo", goal: "A todo list", requirements: ["three items"], acceptance: ["three lines"] },
    tasks: [{ title: "Write the list", role: "writer" }, { title: "Write the checks", role: "checker" }],
  });
  await store.setPendingBrief("lead1", { ...store.pendingBrief("lead1")!, confirmedBy: "panel" });
  expect((await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" })).isError).toBe(false);
  const hand = (role: string) => fake.launched.find((entry) => entry.prompt.includes(`You are "${role}"`))!.terminalId;
  return { runId: store.leadRun("lead1", true)!.id, writer: hand("writer"), checker: hand("checker") };
}

describe("atelier-team role", () => {
  it("refuses without candidate hands, and forms, updates and removes a role on a candidate", async () => {
    await store.setLead(lead("delegation"));
    const fixed = await shim("lead1", "role", { name: "api", candidate: "fast" });
    expect(fixed.isError).toBe(true);
    expect(fixed.text).toContain("no candidate hands, so it uses its fixed roles: writer, checker");

    await store.setLead({ ...lead("delegation"), team: pooled("delegation") });
    expect((await shim("lead1", "role", { name: "lead", candidate: "fast" })).text).toContain('"lead" is reserved');
    expect((await shim("lead1", "role", { name: "fast", candidate: "fast" })).text).toContain('"fast" is a candidate\'s name, not a job');
    expect((await shim("lead1", "role", { name: "api" })).text).toContain("Pick a candidate for the new role. Candidates: fast (");
    expect((await shim("lead1", "role", { name: "api", candidate: "slow" })).text).toContain('There is no candidate "slow"');
    expect(store.sessionRoles("lead1")).toEqual([]);

    const formed = await shim("lead1", "role", { name: "api", candidate: "fast", folders: [" src/api ", ""], instructions: "Owns the API." });
    expect(formed.isError).toBe(false);
    expect(formed.text).toContain("Formed api on fast (");
    expect(formed.text).toContain("folders src/api");
    expect(store.sessionRoles("lead1")).toMatchObject([{ name: "api", candidate: "fast", agent: "claude", model: "haiku", folders: ["src/api"], instructions: "Owns the API." }]);

    // Named in any case, it updates the same role and keeps what it isn't given.
    expect((await shim("lead1", "role", { name: "API", instructions: "Owns the HTTP API." })).text).toContain("Updated api on fast (");
    expect(store.sessionRoles("lead1")).toMatchObject([{ name: "api", candidate: "fast", folders: ["src/api"], instructions: "Owns the HTTP API." }]);
    expect(store.sessionRoles("lead1")).toHaveLength(1);

    expect((await shim("lead1", "role", { name: "api", remove: true })).text).toContain("Removed api.");
    expect(store.sessionRoles("lead1")).toEqual([]);
    expect((await shim("lead1", "role", { name: "api", remove: true })).text).toContain('There is no role "api" you formed.');
    // Forming a role starts nobody: a hand starts when the role is given work.
    expect(fake.launched).toEqual([]);
  });

  it("moves a role to another candidate only once its hand has reported, and retires that hand", async () => {
    await store.setLead({ ...lead("delegation"), team: pooled("delegation") });
    // The foreman's own terminal, as Orca lists it, so the test can end its turn below.
    fake.agents.set("lead1", { terminalId: "lead1", title: null, agent: "claude", state: "working", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
    await shim("lead1", "role", { name: "api", candidate: "fast" });
    expect((await shim("lead1", "hand", { tasks: [{ role: "api", task: "Add the endpoint" }] })).isError).toBe(false);
    const [hand] = fake.launched.map((entry) => entry.terminalId) as [string];

    const busy = await shim("lead1", "role", { name: "api", candidate: "gpt-5.5" });
    expect(busy.isError).toBe(true);
    expect(busy.text).toContain("A hand of api is still working on fast");
    expect(store.sessionRoles("lead1")).toMatchObject([{ name: "api", candidate: "fast" }]);

    // The foreman ends its turn, so the hand's report reaches it at once.
    fake.idle("lead1");
    await shim(hand, "report", { result: "Added the endpoint" });
    const moved = await shim("lead1", "role", { name: "api", candidate: "gpt-5.5" });
    expect(moved.isError).toBe(false);
    expect(moved.text).toContain("Updated api on gpt-5.5 (");
    expect(moved.text).toContain("Its earlier hand is retired.");
    expect(store.sessionRoles("lead1")).toMatchObject([{ name: "api", candidate: "gpt-5.5", agent: "codex", model: "gpt-5.5" }]);
    expect(store.leadRun("lead1", false)!.members.map((member) => [member.agentId, member.retired])).toEqual([[hand, true]]);
  });
});

describe("atelier-team broadcast", () => {
  it("is for a shared bench only", async () => {
    await store.setLead(lead("delegation"));
    const reply = await shim("lead1", "broadcast", { message: "Use ISO dates." });
    expect(reply.isError).toBe(true);
    expect(reply.text).toContain("There is no commission");
  });

  it("posts on the board, sends it to the idle hands now and to busy ones with their next command", async () => {
    const { runId, writer, checker } = await kickedOff();
    fake.idle(writer);
    fake.sent = [];
    const reply = await shim("lead1", "broadcast", { message: "Use ISO dates." });
    expect(reply.isError).toBe(false);
    expect(reply.text).toContain("Sent to: writer.");
    expect(reply.text).toContain("Still working, it reaches them with their next tool result: checker.");
    expect(store.get(runId)!.posts.at(-1)).toMatchObject({ author: "lead", kind: "note", text: "Use ISO dates.", to: ["all"] });
    expect(fake.sent.filter((entry) => entry.terminalId === writer).map((entry) => entry.text).join("\n")).toContain("Use ISO dates.");
    expect(fake.sent.some((entry) => entry.terminalId === checker)).toBe(false);
    // The busy hand gets it with its next command.
    expect((await shim(checker, "read")).text).toContain("Use ISO dates.");
  });

  it("sends only to the roles given, and says so when no hand matches", async () => {
    const { runId, writer, checker } = await kickedOff();
    fake.idle(writer);
    fake.idle(checker);
    fake.sent = [];
    const reply = await shim("lead1", "broadcast", { message: "Checks first.", roles: ["Checker"] });
    expect(reply.text).toContain("Sent to: checker.");
    expect(fake.sent.map((entry) => entry.terminalId)).toEqual([checker]);
    expect(store.get(runId)!.posts.at(-1)).toMatchObject({ text: "Checks first.", to: ["Checker"] });

    const posts = store.get(runId)!.posts.length;
    const none = await shim("lead1", "broadcast", { message: "Anyone?", roles: ["designer"] });
    expect(none.isError).toBe(true);
    expect(none.text).toContain("matches designer");
    expect(store.get(runId)!.posts).toHaveLength(posts);
  });
});

describe("atelier-team claim", () => {
  it("is for a shared bench only", async () => {
    await store.setLead(lead("delegation"));
    await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }] });
    expect((await shim(fake.launched[0]!.terminalId, "claim", { paths: ["notes/a.txt"] })).isError).toBe(true);
  });

  it("lets one hand at a time hold overlapping paths, and frees them on release", async () => {
    const { runId, writer, checker } = await kickedOff();
    const claimsOf = (agentId: string) => store.get(runId)!.claims.filter((claim) => claim.agentId === agentId).map((claim) => claim.path);

    expect((await shim(writer, "claim", { paths: ["notes/a.txt"] })).text).toContain("Claimed notes/a.txt.");
    expect(claimsOf(writer)).toEqual(["notes/a.txt"]);

    // A folder holding the writer's file overlaps it: nothing is claimed, and the conflict is logged.
    const refused = await shim(checker, "claim", { paths: ["checks/a.check", "notes"] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Nothing claimed: notes overlaps notes/a.txt, held by writer");
    expect(claimsOf(checker)).toEqual([]);
    expect(store.get(runId)!.events.some((event) => event.component === "claims" && event.action === "conflict" && event.from === checker)).toBe(true);

    expect((await shim(writer, "claim", { paths: ["notes/a.txt"], release: true })).text).toContain("Released notes/a.txt.");
    expect(claimsOf(writer)).toEqual([]);
    expect((await shim(checker, "claim", { paths: ["notes"] })).isError).toBe(false);
    expect(claimsOf(checker)).toEqual(["notes"]);
  });
});

describe("the 1.0 command names", () => {
  it("refuse the 0.x names with the new one, and the help lists only the new names", async () => {
    await store.setLead(lead("delegation"));
    const leadHelp = (await shim("lead1", "help")).text;
    expect(leadHelp).toMatch(/^ {2}hand {2}Hand out pieces$/m);
    expect(leadHelp).toMatch(/^ {2}pieces {2}/m);
    expect(leadHelp).not.toMatch(/^ {2}(delegate|tasks) /m);
    // A removed name is refused with the new one, and runs nothing, even with a payload the new command takes.
    const payload = { tasks: [{ role: "writer", task: "Write notes/a.txt" }], title: "Docs" };
    expect(await shim("lead1", "delegate", payload)).toMatchObject({ isError: true, text: '"delegate" was renamed to "hand" in 1.0.' });
    expect(fake.launched).toEqual([]);
    expect(await shim("lead1", "tasks")).toMatchObject({ isError: true, text: '"tasks" was renamed to "pieces" in 1.0.' });
    expect(await shim("lead1", "help", { command: "delegate" })).toMatchObject({ isError: true, text: '"delegate" was renamed to "hand" in 1.0.' });
    // A word that is a property of every object is no old name.
    expect((await shim("lead1", "constructor")).text).toContain('Unknown command "constructor"');
    const handed = await shim("lead1", "hand", payload);
    expect(handed.isError).toBe(false);
    expect(handed.text).toContain("- writer (claude/haiku): started");
    // An unknown name is reported as typed.
    expect((await shim("lead1", "nope")).text).toContain('Unknown command "nope"');
  });

  it("starts a shared bench's hands in one worktree of the commission, and releases it with all of them", async () => {
    execFileSync("git", ["-C", root, "init", "-q", "-b", "main"]);
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "base"]);
    const made: { parentPath: string; name: string; base: string }[] = [];
    const removed: string[] = [];
    fake.knowsWorktree = async (path) => path === root;
    fake.createChildWorktree = async (input) => {
      made.push(input);
      return { id: "wt-bench", path: `/work/${input.name}`, branch: `me/${input.name}` };
    };
    fake.removeWorktree = async (input) => {
      removed.push(input.path);
      return { removed: true, push: "pushed", branch: { kept: true, head: null } };
    };
    await store.setLead(lead("team"));
    await shim("lead1", "brief", { brief: { title: "Two helpers", goal: "g", requirements: ["r"], acceptance: ["a"] }, tasks: [{ title: "A", role: "writer" }, { title: "B", role: "checker" }], roles: ["writer", "checker"] });
    await store.setPendingBrief("lead1", { ...store.pendingBrief("lead1")!, confirmedBy: "panel" });
    // No hand can start at kickoff (Orca refuses): the commission still starts, and its worktree is kept on it.
    const launch = fake.launch.bind(fake);
    fake.launch = async () => {
      throw new Error("Orca refused");
    };
    const started = await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" });
    expect(started.isError).toBe(false);
    expect(started.text).toContain("- writer: not started: Orca refused");
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ parentPath: root, base: "main" });
    const bench = `/work/${made[0]!.name}`;
    expect(made[0]!.name).toMatch(/^two-helpers-[a-z0-9]{4}$/);
    expect(started.text).toContain(`The hands work in the commission's worktree ${bench}, on the branch me/${made[0]!.name}`);
    // Staffed on a later pass, both hands start in it (never in the checkout), told that it is shared.
    fake.launch = launch;
    await advance(store.leadRun("lead1", true)!.id);
    expect(fake.launched.map((entry) => entry.path)).toEqual([bench, bench]);
    expect(fake.launched.every((entry) => entry.prompt.includes("the commission's worktree, shared with the other hands"))).toBe(true);
    // Released through either hand once both are done: the worktree goes once, and both retire.
    const ids = fake.launched.map((entry) => entry.terminalId);
    const run = store.leadRun("lead1", true)!;
    await store.mutate(run.id, (current) => ids.reduce((next, id) => updateMember(next, id, { state: "done" }, new Date().toISOString()), current));
    for (const id of ids) fake.idle(id);
    const released = await shim("lead1", "release", { member: "writer" });
    expect(released.isError).toBe(false);
    expect(released.text).toContain(`Removed the commission's worktree ${made[0]!.name} (${bench}); writer, checker are retired.`);
    expect(removed).toEqual([bench]);
    expect(store.leadRun("lead1", true)!.members.every((member) => member.retired)).toBe(true);
    // Pieces still open after the release wait: no hand starts anywhere. The foreman is told once its message goes
    // through: the first one is refused, so a later pass tells it, and only once.
    const told: string[] = [];
    let refuse = true;
    fake.agents.set("lead1", { terminalId: "lead1", title: null, agent: "claude", state: "done", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
    const send = fake.send.bind(fake);
    fake.send = async (terminalId, text) => {
      if (terminalId !== "lead1") return send(terminalId, text);
      if (!text.includes("its worktree was released")) return true;
      if (refuse) return (refuse = false);
      told.push(text);
      return true;
    };
    await advance(run.id);
    expect(refuse).toBe(false);
    expect(told).toHaveLength(0);
    await advance(run.id);
    await advance(run.id);
    expect(fake.launched).toHaveLength(2);
    expect(told).toHaveLength(1);
  });

  it("keeps a shared bench's brief when Orca can't say whether it knows the folder, and starts it in the checkout only when Orca says no", async () => {
    execFileSync("git", ["-C", root, "init", "-q", "-b", "main"]);
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "base"]);
    let failure: Error = new Error("orca CLI timed out");
    fake.runCli = async () => {
      throw failure;
    };
    await store.setLead(lead("team"));
    await shim("lead1", "brief", { brief: { title: "Notes", goal: "g", requirements: ["r"], acceptance: ["a"] }, tasks: [{ title: "A", role: "writer" }], roles: ["writer"] });
    await store.setPendingBrief("lead1", { ...store.pendingBrief("lead1")!, confirmedBy: "panel" });
    const refused = await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toContain("Could not ask Orca about your folder's worktree: orca CLI timed out");
    expect(store.pendingBrief("lead1")).not.toBeNull();
    expect(fake.launched).toHaveLength(0);
    // Orca's own "no such worktree": the hands work in the checkout, and kickoff says so.
    failure = Object.assign(new Error("selector_not_found"), { code: "selector_not_found" });
    const started = await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" });
    expect(started.isError).toBe(false);
    expect(started.text).toContain("Orca reports no worktree for your folder");
    expect(fake.launched.map((entry) => entry.path)).toEqual([root]);
  });

  it("releases a commission's worktree that no hand started in, by its name", async () => {
    execFileSync("git", ["-C", root, "init", "-q", "-b", "main"]);
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "base"]);
    const removed: string[] = [];
    fake.knowsWorktree = async () => true;
    fake.createChildWorktree = async (input) => ({ id: "wt-empty", path: `/work/${input.name}`, branch: `me/${input.name}` });
    fake.removeWorktree = async (input) => {
      removed.push(input.path);
      return { removed: true, push: "unpushed", branch: { kept: true, head: null } };
    };
    fake.launch = async () => {
      throw new Error("Orca refused");
    };
    await store.setLead(lead("team"));
    await shim("lead1", "brief", { brief: { title: "Notes", goal: "g", requirements: ["r"], acceptance: ["a"] }, tasks: [{ title: "A", role: "writer" }], roles: ["writer"] });
    await store.setPendingBrief("lead1", { ...store.pendingBrief("lead1")!, confirmedBy: "panel" });
    expect((await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" })).text).toContain("- writer: not started: Orca refused");
    const name = store.leadRun("lead1", true)!.bench!.name;
    // The refusal for an unknown name lists it among what can be released.
    expect((await shim("lead1", "release", { member: "nope" })).text).toContain(`Hands and worktrees with a bench: ${name}.`);
    const released = await shim("lead1", "release", { member: name });
    expect(released.isError).toBe(false);
    expect(released.text).toContain(`Removed the commission's worktree ${name} (/work/${name}); no hand had started in it.`);
    expect(removed).toEqual([`/work/${name}`]);
    expect(store.leadRun("lead1", true)!.bench!.removedAt).toBeDefined();
  });

  it("runs the piece and pieces commands of a shared bench under their new names", async () => {
    await store.setLead(lead("team"));
    await shim("lead1", "brief", { brief: { title: "Todo", goal: "A todo list", requirements: ["three items"], acceptance: ["three lines"] }, tasks: [{ title: "Write the list", role: "writer" }], roles: ["writer"] });
    await store.setPendingBrief("lead1", { ...store.pendingBrief("lead1")!, confirmedBy: "panel" });
    expect((await shim("lead1", "kickoff", { userConfirmation: "confirmed in panel" })).isError).toBe(false);
    const writer = fake.launched.find((entry) => entry.prompt.includes('You are "writer"'))!.terminalId;
    expect((await shim(writer, "help")).text).toMatch(/^ {2}piece {2}/m);
    expect((await shim(writer, "help")).text).not.toMatch(/^ {2}task /m);
    expect((await shim(writer, "piece", { action: "claim" })).text).toContain("T1 is yours");
    expect((await shim("lead1", "pieces", { changes: [{ id: "T1", state: "todo" }] })).isError).toBe(false);
  });
});

describe("whether a terminal is alive", () => {
  it("reads Orca's terminal record: closed with its removed worktree is gone; in no pane or disconnected while its worktree stands is not", async () => {
    const probe = new OrcaAdapter(worker);
    const answer = (terminal: object) => {
      probe.runCli = async <T,>() => ({ terminal }) as T;
    };
    // As Orca 1.x answers: no status field at all.
    answer({ status: null, connected: true });
    expect(await probe.terminalAlive("term_a")).toBe(true);
    answer({ connected: false });
    expect(await probe.terminalAlive("term_a")).toBe(true);
    // In no pane and disconnected for a moment, while Orca restarts: its worktree stands, so it still runs.
    answer({ connected: true, orphaned: true, worktreePath: root });
    expect(await probe.terminalAlive("term_a")).toBe(true);
    answer({ connected: false, orphaned: true, worktreePath: root });
    expect(await probe.terminalAlive("term_a")).toBe(true);
    // An empty path alone says nothing: the folder can't be checked.
    answer({ connected: false, orphaned: true, worktreePath: "" });
    expect(await probe.terminalAlive("term_a")).toBe(true);
    // As Orca shows a terminal it closed with its removed worktree: an empty path, and an id naming a folder that is gone.
    answer({ connected: false, orphaned: true, worktreePath: "", worktreeId: `repo-1::${join(root, "removed")}` });
    expect(await probe.terminalAlive("term_a")).toBe(false);
    answer({ connected: false, orphaned: true, worktreePath: "", worktreeId: `repo-1::${root}` });
    expect(await probe.terminalAlive("term_a")).toBe(true);
    answer({ connected: false, orphaned: true, worktreePath: join(root, "removed") });
    expect(await probe.terminalAlive("term_a")).toBe(false);
    answer({ status: "exited" });
    expect(await probe.terminalAlive("term_a")).toBe(false);
  });
});

describe("Orca status", () => {
  it("doesn't end a member's turn on the idle status it reports while starting", async () => {
    await store.setLead(lead("delegation"));
    await shim("lead1", "hand", { tasks: [{ role: "checker", task: "Write checks/a.check" }] });
    const checker = fake.launched[0]!.terminalId;
    fake.idle(checker);
    await onAgentStatus({ terminalId: checker, state: "done" });
    expect(store.leadRun("lead1", true)!.members[0]!.state).toBe("working");
  });
});

describe("members that ride Orca's orchestration", () => {
  let on: OrchestratingOrca;
  let runs = 0;
  /**
   * A team run with one terminal member, dispatched a minute ago: its last round and no work left, so finishing the
   * member needs no next round.
   */
  const memberRun = async (terminalId: string, dispatchId?: string, surface: "chat" | "terminal" = "terminal"): Promise<Run> => {
    await store.setLead(lead("team"));
    const at = new Date(Date.now() - 60_000).toISOString();
    runs += 1;
    const run = await store.create({ ...createRun({ id: `run_probe${runs}`, leadAgentId: "lead1", workspaceId: "w", mode: "team", title: "t", rounds: 1, language: "en", now: at }), members: [] });
    await store.setMember({ terminalId, leadTerminalId: "lead1", role: "writer", agent: "claude", surface, title: "writer#1", createdAt: at, ...(dispatchId ? { dispatchId } : {}) });
    return store.mutate(run.id, (current) => upsertMember(current, { role: "writer", agentId: terminalId, title: "writer#1", task: "" }, at));
  };

  beforeEach(async () => {
    on = new OrchestratingOrca();
    resetOrchestrationSupport();
    root = mkdtempSync(join(tmpdir(), "oat-"));
    store = new Store(join(root, ".data"));
    await store.load();
    initCollaboration(on, store, async (session) => ({ team: session.team, source: "the test team" }), "/plugins/atelier/bin/atelier-team");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetOrchestrationSupport();
  });

  it("judges a member's end of turn by its dispatch, not by the agent's screen", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-19T12:00:00Z"));
    const run = await memberRun("term_d1", "ctx_live");
    on.responses.set("orchestration worker-show", { dispatchId: "ctx_live", taskId: "task_1", runId: "run_1", state: "running", activity: "working" });
    on.idle("term_d1");
    // The plugin's own reading would end the turn here: the agent went idle after work.
    await onAgentStatus({ terminalId: "term_d1", state: "done" });
    expect(store.get(run.id)!.members[0]!.state).toBe("working");
    expect(on.calls.some((args) => args.slice(0, 2).join(" ") === "orchestration worker-show" && args.join(" ").includes("ctx_live"))).toBe(true);

    // The dispatch's outcome is the member's, not the plugin's guess from the screen.
    on.responses.set("orchestration worker-show", { dispatchId: "ctx_live", taskId: "task_1", runId: "run_1", state: "failed", activity: "idle" });
    await onAgentStatus({ terminalId: "term_d1", state: "done" });
    expect(store.get(run.id)!.members[0]!.state).toBe("failed");
  });

  it("finishes a member as completed when the dispatch says it settled", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-19T12:00:00Z"));
    const run = await memberRun("term_d2", "ctx_done");
    on.responses.set("orchestration worker-show", { dispatchId: "ctx_done", taskId: "task_2", runId: "run_1", state: "succeeded", activity: "idle" });
    on.idle("term_d2");
    await onAgentStatus({ terminalId: "term_d2", state: "done" });
    expect(store.get(run.id)!.members[0]!.state).toBe("done");
  });

  it("falls through to the plugin's own reading when the dispatch can't be read", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-19T12:00:00Z"));
    const run = await memberRun("term_d3", "ctx_gone");
    on.responses.set("orchestration worker-show", null);
    on.idle("term_d3");
    await onAgentStatus({ terminalId: "term_d3", state: "done" });
    // The same reading as without orchestration: idle while starting is not the end of a turn.
    expect(store.get(run.id)!.members[0]!.state).toBe("working");
  });

  it("stops each member's worker before the plugin closes its terminal", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-19T12:00:00Z"));
    const run = await memberRun("term_d4", "ctx_stop");
    const closed = vi.spyOn(on, "closeTerminal");
    on.idle("term_d4");
    // Both members finished: a run with one still working can't be closed.
    await store.mutate(run.id, (current) => finishMember(current, "term_d4", "completed", "done", new Date().toISOString()));
    const reply = await shim("lead1", "close", { closeMembers: true });
    expect(reply.isError).toBe(false);
    expect(reply.text).toContain("Stopped 1 hand worker");
    expect(on.calls.some((args) => args.slice(0, 2).join(" ") === "orchestration worker-stop" && args.join(" ").includes("ctx_stop"))).toBe(true);
    expect(closed).toHaveBeenCalledWith("term_d4");
    expect(store.get(run.id)!.status).toBe("closed");
  });

  it("ends a session: marks it ended, closes its run with members still working, settles their dispatches, and stops moving it", async () => {
    await detectOrchestration(on);
    const run = await memberRun("term_d9", "ctx_end");
    await store.mutate(run.id, (current) => addTasks(current, [{ title: "Write the notes", role: "writer" }], "lead", new Date().toISOString()).run);
    expect(store.get(run.id)!.members[0]!.state).toBe("working");
    await endLeadSession("lead1");
    expect(store.lead("lead1")!.endedAt).not.toBeNull();
    expect(store.get(run.id)!.status).toBe("closed");
    expect(on.callsOf("orchestration worker-abandon")).toEqual([["orchestration", "worker-abandon", "--dispatch", "ctx_end"]]);
    expect(store.member("term_d9")!.dispatchId).toBeUndefined();
    // The member's later turn end and the sweep's catch-up no longer reach the closed run.
    on.idle("term_d9");
    await onAgentStatus({ terminalId: "term_d9", state: "done" });
    await advance(run.id);
    expect(on.sent).toEqual([]);
    expect(store.get(run.id)!.status).toBe("closed");
  });

  it("closes, without asking Orca for its agents, a run left active by a session that ended before ending closed runs", async () => {
    await detectOrchestration(on);
    await store.setLead(lead("team"));
    const run = await memberRun("term_d8", "ctx_old");
    // What a session ended under 0.5.16 left behind: ended, its run still active with a member at work.
    await store.patchLead("lead1", { endedAt: new Date().toISOString() });
    const listed = vi.spyOn(on, "listAgents");
    vi.useFakeTimers({ toFake: ["setInterval"] });
    const stop = startSweep();
    try {
      vi.advanceTimersByTime(30_000);
      await vi.waitFor(() => expect(store.get(run.id)!.status).toBe("closed"));
    } finally {
      stop();
      vi.useRealTimers();
    }
    expect(listed).not.toHaveBeenCalled();
    expect(on.callsOf("orchestration worker-abandon")).toEqual([["orchestration", "worker-abandon", "--dispatch", "ctx_old"]]);
    expect(store.activeRuns()).toEqual([]);
  });

  it("types into a terminal member rather than sending to its dispatch", async () => {
    const run = await memberRun("term_d6", "ctx_typed");
    on.idle("term_d6");
    await shim("lead1", "send", { agentId: "term_d6", message: "Check the header again." });
    // Verified: a dispatch send reaches a terminal worker only as a new follow-up task, never as a message.
    expect(on.calls.some((args) => args.slice(0, 2).join(" ") === "orchestration send")).toBe(false);
    expect(on.sent.map((entry) => entry.terminalId)).toContain("term_d6");
    // The dispatch the plugin sent work past no longer tells the member's turn: its state can't end it.
    on.responses.set("orchestration worker-show", { dispatchId: "ctx_typed", taskId: "task_6", runId: "run_1", state: "succeeded", activity: "idle" });
    on.idle("term_d6");
    await onAgentStatus({ terminalId: "term_d6", state: "done" });
    expect(store.get(run.id)!.members[0]!.state).toBe("working");
  });

  it("closes the run as before when Orca has no orchestration", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-19T12:00:00Z"));
    const run = await memberRun("term_d7", "ctx_none");
    const older = new PlainOrca();
    // Detection is one probe per plugin run: settle it before anything asks whether orchestration is on.
    initCollaboration(older, store, async (session) => ({ team: session.team, source: "the test team" }), "/plugins/atelier/bin/atelier-team");
    expect(await detectOrchestration(older)).toBe(false);
    const closed = vi.spyOn(older, "closeTerminal");
    await store.mutate(run.id, (current) => finishMember(current, "term_d7", "completed", "done", new Date().toISOString()));
    older.idle("term_d7");
    const reply = await shim("lead1", "close", { closeMembers: true });
    expect(reply.isError).toBe(false);
    expect(reply.text).not.toContain("Stopped");
    expect(closed).toHaveBeenCalledWith("term_d7");
    expect(store.get(run.id)!.status).toBe("closed");
  });

  /** Orca makes one Run when asked, records every task, and dispatches each: tasks `task_w1`…, dispatches `ctx_w1`…. */
  const takeWorkers = () => {
    let tasks = 0;
    let dispatches = 0;
    on.responses.set("orchestration run-create", { runId: "run_orca1" });
    on.responses.set("orchestration task-create", () => ({ taskId: `task_w${++tasks}` }));
    on.responses.set("orchestration dispatch", () => ({ dispatch: { id: `ctx_w${++dispatches}` } }));
  };

  it("attaches every member to the team run's one Orca Run as a worker, and keeps its dispatch", async () => {
    takeWorkers();
    expect(await detectOrchestration(on)).toBe(true);
    await store.setLead(lead("delegation"));
    const delegated = await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }, { role: "checker", task: "Write checks/a.check" }], title: "Docs" });
    expect(delegated.isError).toBe(false);
    expect(delegated.text).not.toContain("did not take this hand");
    const [writer, checker] = on.launched.map((entry) => entry.terminalId) as [string, string];
    const run = store.leadRun("lead1", true)!;

    // One Run for the team run, made on the lead's behalf; the team run and each member remember it.
    expect(on.callsOf("orchestration run-create")).toEqual([["orchestration", "run-create", "--objective", `${run.id} Docs`, "--from", "lead1"]]);
    expect(run.orcaRunId).toBe("run_orca1");
    expect(store.member(writer)).toMatchObject({ dispatchId: "ctx_w1", orcaTaskId: "task_w1", orcaRunId: "run_orca1" });
    expect(store.member(checker)).toMatchObject({ dispatchId: "ctx_w2", orcaTaskId: "task_w2", orcaRunId: "run_orca1" });

    // Each member's task is recorded in the Run and dispatched to the member's own terminal (its surface and model stay
    // the plugin's launch) without --inject: the task is already in the launch prompt, and Orca types nothing more.
    const created = on.callsOf("orchestration task-create");
    expect(created).toHaveLength(2);
    expect(created[0]).toEqual(["orchestration", "task-create", "--spec", expect.any(String), "--task-title", store.member(writer)!.title, "--run", "run_orca1", "--from", "lead1"]);
    const spec = created[0]![created[0]!.indexOf("--spec") + 1]!;
    expect(spec).toContain("Writes notes.");
    expect(spec).not.toContain("Write notes/a.txt");
    const dispatched = on.callsOf("orchestration dispatch");
    expect(dispatched[0]).toEqual(["orchestration", "dispatch", "--task", "task_w1", "--to", writer, "--run", "run_orca1", "--from", "lead1"]);
    expect(dispatched[1]).toEqual(expect.arrayContaining(["--to", checker]));
    expect(dispatched.flat()).not.toContain("--inject");
  });

  it("sends a reporting member's worker_done from its own shell, so Orca settles its dispatch", async () => {
    takeWorkers();
    expect(await detectOrchestration(on)).toBe(true);
    await store.setLead(lead("delegation"));
    await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }], title: "Docs" });
    const writer = on.launched[0]!.terminalId;
    expect(store.member(writer)).toMatchObject({ dispatchId: "ctx_w1", orcaTaskId: "task_w1" });
    const execs: string[][] = [];
    const caller = { handle: writer, exec: async (args: string[]) => (execs.push(args), {}) };
    const reply = await handleShim({ command: "report", input: { result: "Wrote notes/a.txt" }, terminalId: writer, workspaceId: "w", userDataPath: null, cwd: root, protocol: 2 }, caller as never);
    expect(reply.isError).toBe(false);
    expect(execs).toEqual([["orchestration", "send", "--type", "worker_done", "--task-id", "task_w1", "--dispatch-id", "ctx_w1", "--outcome", "succeeded", "--subject", store.member(writer)!.title, "--body", "Wrote notes/a.txt"]]);
    // Settled by Orca: nothing left for the plugin to abandon.
    expect(store.member(writer)?.dispatchId).toBeUndefined();
    expect(store.leadRun("lead1", false)!.members[0]!.state).toBe("done");
  });

  it("keeps the plugin's own dispatch for a member Orca won't take, and says so", async () => {
    on.responses.set("orchestration run-create", { runId: "run_orca2" });
    on.responses.set("orchestration worker-start", (args: string[]) => {
      if (args.includes("--help")) return {};
      throw new Error("worker-start: terminal is not an agent");
    });
    expect(await detectOrchestration(on)).toBe(true);
    await store.setLead(lead("delegation"));
    const delegated = await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }], title: "Docs" });
    expect(delegated.isError).toBe(false);
    expect(delegated.text).toContain("writer: Orca's orchestration did not take this hand; the plugin dispatches it itself.");
    const writer = on.launched[0]!.terminalId;
    expect(store.member(writer)?.dispatchId).toBeUndefined();
    expect(store.leadRun("lead1", true)!.members[0]!.state).toBe("working");
  });

  it.each([
    { state: "succeeded", member: "done", task: "done", result: "" },
    { state: "failed", member: "failed", task: "dropped", result: "failed:" },
    { state: "stopped", member: "done", task: "dropped", result: "canceled:" },
  ])("finishes a delegated member whose dispatch $state as $member, its task $task", async ({ state, member, task, result }) => {
    takeWorkers();
    expect(await detectOrchestration(on)).toBe(true);
    await store.setLead(lead("delegation"));
    await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }], title: "Docs" });
    const writer = on.launched[0]!.terminalId;
    expect(store.member(writer)?.dispatchId).toBe("ctx_w1");
    // A minute on, so the end of turn is well past the task's dispatch.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    on.responses.set("orchestration worker-show", { dispatchId: "ctx_w1", taskId: "task_w1", runId: "run_orca1", state, activity: "idle" });
    on.idle(writer);
    // An idle lead takes the plugin's notice at once, rather than after its retries.
    on.idle("lead1");
    await onAgentStatus({ terminalId: writer, state: "done" });
    expect(on.callsOf("orchestration worker-show").at(-1)).toEqual(["orchestration", "worker-show", "--dispatch", "ctx_w1"]);
    const run = store.leadRun("lead1", false)!;
    expect(run.members[0]!.state).toBe(member);
    const board = run.tasks.find((entry) => entry.owner === writer)!;
    expect(board.state).toBe(task);
    if (result) expect(board.result?.startsWith(result)).toBe(true);
  });

  it("sends a chat member's message through its dispatch, and follows the follow-up dispatch Orca makes", async () => {
    expect(await detectOrchestration(on)).toBe(true);
    const run = await memberRun("term_c1", "ctx_chat", "chat");
    on.responses.set("orchestration send", { delivery: "follow_up", followUpOf: "ctx_chat", dispatchId: "ctx_chat2", taskId: "task_c2", state: "ready" });
    on.idle("term_c1");
    const reply = await shim("lead1", "send", { agentId: "term_c1", message: "Check the header again." });
    expect(reply.isError).toBe(false);
    expect(on.callsOf("orchestration send")).toEqual([
      ["orchestration", "send", "--from", "lead1", "--to", "dispatch:ctx_chat", "--subject", "Atelier", "--body", expect.stringContaining("Check the header again.")],
    ]);
    // Nothing typed into the chat: the message went through Orca.
    expect(on.sent.filter((entry) => entry.terminalId === "term_c1")).toEqual([]);
    expect(store.member("term_c1")?.dispatchId).toBe("ctx_chat2");

    // The follow-up is the dispatch that now tells the member's turn; the settled parent no longer does.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    on.responses.set("orchestration worker-show", (args: string[]) => ({ dispatchId: args[3], taskId: "task_c", runId: "run_1", state: args[3] === "ctx_chat2" ? "succeeded" : "running", activity: "idle" }));
    on.idle("term_c1");
    on.idle("lead1");
    await onAgentStatus({ terminalId: "term_c1", state: "done" });
    expect(on.callsOf("orchestration worker-show").at(-1)).toEqual(["orchestration", "worker-show", "--dispatch", "ctx_chat2"]);
    expect(store.get(run.id)!.members[0]!.state).toBe("done");
  });

  it("runs a delegation end to end when every orca CLI call rejects", async () => {
    const offline = new OfflineOrca();
    initCollaboration(offline, store, async (session) => ({ team: session.team, source: "the test team" }), "/plugins/atelier/bin/atelier-team");
    expect(await detectOrchestration(offline)).toBe(false);
    await store.setLead(lead("delegation"));
    const delegated = await shim("lead1", "hand", { tasks: [{ role: "writer", task: "Write notes/a.txt" }], title: "Docs" });
    expect(delegated.isError).toBe(false);
    expect(delegated.text).not.toContain("orchestration");
    const writer = offline.launched[0]!.terminalId;
    expect(store.member(writer)?.dispatchId).toBeUndefined();
    expect(store.member(writer)?.orcaRunId).toBeUndefined();
    expect(store.leadRun("lead1", true)!.orcaRunId ?? null).toBeNull();
    // The support probe is the only orchestration call: no Run, no worker, no send was tried.
    expect(offline.calls.filter((args) => args[0] === "orchestration" && !args.includes("--help"))).toEqual([]);

    offline.idle("lead1");
    expect((await shim(writer, "report", { result: "Wrote notes/a.txt" })).isError).toBe(false);
    // A follow-up is typed into the idle member by the plugin.
    offline.idle(writer);
    expect((await shim("lead1", "send", { agentId: writer, message: "Add a title line." })).isError).toBe(false);
    expect(offline.sent.filter((entry) => entry.terminalId === writer).at(-1)?.text).toContain("Add a title line.");
    offline.idle("lead1");
    expect((await shim(writer, "report", { result: "Added the title line" })).isError).toBe(false);
    const waited = await shim("lead1", "wait", { timeoutSeconds: 5 });
    expect(waited.text).toContain("Every hand has finished");
    expect(waited.text).toContain("Added the title line");

    offline.idle(writer);
    const closed = vi.spyOn(offline, "closeTerminal");
    const reply = await shim("lead1", "close", { closeMembers: true });
    expect(reply.isError).toBe(false);
    expect(reply.text).not.toContain("Stopped");
    expect(closed).toHaveBeenCalledWith(writer);
    expect(store.leadRun("lead1", false)!.status).toBe("closed");
  });
});

describe("the launch hook", () => {
  const deps = (): HookDeps => ({ orca: worker, store, pluginRoot: "/plugins/atelier-team", socket: "/tmp/s.sock", nodeBin: "/bin/node", settings: async () => ({ directive: true, defaultTeam: "", language: "auto" }), locale: () => "en" });

  it("quotes and splits commands as a shell does", () => {
    const words = ["claude", "--model", "haiku", "it's \"fine\"\nline two"];
    expect(shellWords(words.map(shellQuote).join(" "))).toEqual(words);
    expect(shellWords(`claude '--dangerously-skip-permissions' 'a'\\''b'`)).toEqual(["claude", "--dangerously-skip-permissions", "a'b"]);
  });

  it("puts atelier-team on every agent's PATH", async () => {
    const event = await onAgentLaunch(deps(), { agent: "codex", workspaceId: "p::/repo", terminalId: "t1", command: "codex", env: {} });
    expect(event.env.PATH?.startsWith(`${join("/plugins/atelier-team", "bin")}${delimiter}`)).toBe(true);
    expect(event.env.AGENT_TEAM_SOCKET).toBe("/tmp/s.sock");
    // With the launcher that outlives updates, agents get its folder instead of this version's.
    const launched = await onAgentLaunch({ ...deps(), teamBinDir: "/home/me/.atelier/abc/bin" }, { agent: "codex", workspaceId: "p::/repo", terminalId: "t1", command: "codex", env: {} });
    expect(launched.env.PATH?.startsWith(`/home/me/.atelier/abc/bin${delimiter}`)).toBe(true);
    expect(launched.env.AGENT_TEAM_BIN).toBe("/home/me/.atelier/abc/bin");
  });

  it("ties a launch to its terminal, drops the marker, and gives Claude its standing instructions", async () => {
    await store.addLaunch({ id: "L0000ABCD", kind: "member", prompt: "the task", systemPrompt: "You are writer", member: { leadTerminalId: "lead1", role: "writer", agent: "claude", model: "haiku", title: "writer#1" }, createdAt: new Date().toISOString() });
    const event = await onAgentLaunch(deps(), { agent: "claude", workspaceId: "p::/repo", terminalId: "t9", command: `claude '--model' 'haiku' '[atelier:L0000ABCD]\nthe task'`, env: {} });
    expect(shellWords(event.command)).toEqual(["claude", "--model", "haiku", "--append-system-prompt", "You are writer", "the task"]);
    expect(store.member("t9")?.role).toBe("writer");
  });

  it("puts a member's flags before the -- that Orca ends Claude's options with, where Claude reads them as flags", async () => {
    await store.addLaunch({ id: "L0000DDDD", kind: "member", prompt: "the task", systemPrompt: "You are writer", member: { leadTerminalId: "lead1", role: "writer", agent: "claude", model: "haiku", title: "writer#1" }, createdAt: new Date().toISOString() });
    const event = await onAgentLaunch(deps(), { agent: "claude", workspaceId: "p::/repo", terminalId: "t8", command: `claude '--plugin-dir' '/orca/agent-view' '--' '[atelier:L0000DDDD]\nthe task'`, env: {} });
    expect(shellWords(event.command)).toEqual(["claude", "--plugin-dir", "/orca/agent-view", "--append-system-prompt", "You are writer", "--", "the task"]);
  });

  it("keeps the permission mode Orca launched a member with", async () => {
    await store.addLaunch({ id: "L0000EEEE", kind: "member", prompt: "the task", systemPrompt: "You are writer", member: { leadTerminalId: "lead1", role: "writer", agent: "claude", model: "haiku", title: "writer#1" }, createdAt: new Date().toISOString() });
    const event = await onAgentLaunch(deps(), { agent: "claude", workspaceId: "p::/repo", terminalId: "t4", command: `claude '--permission-mode' 'auto' '--plugin-dir' '/orca/agent-view' '--' '[atelier:L0000EEEE]\nthe task'`, env: {} });
    const words = shellWords(event.command);
    expect(words).toEqual(["claude", "--permission-mode", "auto", "--plugin-dir", "/orca/agent-view", "--append-system-prompt", "You are writer", "--", "the task"]);
    expect(words).not.toContain("--dangerously-skip-permissions");
  });

  it("puts a new lead's standing instructions before Orca's --", async () => {
    const repo = mkdtempSync(join(tmpdir(), "oat-repo-"));
    mkdirSync(join(repo, ".agents", "teams"), { recursive: true });
    writeFileSync(join(repo, ".agents", "teams", "web.team.json"), JSON.stringify(team("auto")));
    const event = await onAgentLaunch(deps(), { agent: "claude", workspaceId: `p::${repo}`, terminalId: "t6", command: `claude '--plugin-dir' '/orca/agent-view' '--' '@atelier web delegation\nAdd a dark mode toggle'`, env: {} });
    const words = shellWords(event.command);
    expect(words.slice(0, 4)).toEqual(["claude", "--plugin-dir", "/orca/agent-view", "--append-system-prompt"]);
    expect(words.at(-2)).toBe("--");
    expect(words.at(-1)).toContain("Add a dark mode toggle");
  });

  it("adds pi's own model flags when the launch could not carry the model", async () => {
    await store.addLaunch({ id: "L0000BBBB", kind: "member", prompt: "the task", systemPrompt: "", member: { leadTerminalId: "lead1", role: "worker", agent: "pi", title: "worker#1" }, model: "fluxcode-国模/deepseek-v4.1-flash", effort: "high", createdAt: new Date().toISOString() });
    const event = await onAgentLaunch(deps(), { agent: "pi", workspaceId: "p::/repo", terminalId: "t7", command: `pi '[atelier:L0000BBBB]\nthe task'`, env: {} });
    expect(shellWords(event.command)).toEqual(["pi", "--model", "fluxcode-国模/deepseek-v4.1-flash", "--thinking", "high", "the task"]);
  });

  it("keeps the shell syntax of Orca's compound omp launch, so omp still gets its fresh config", async () => {
    // Orca starts omp behind a check that its fresh-session config exists, and points --config at it through the shell.
    const check = `printenv ORCA_OMP_FRESH_CONFIG >/dev/null && test -f "$ORCA_OMP_FRESH_CONFIG"`;
    const orca = (prompt: string) => `${check} || printf '%s\\n' 'Orca: fresh OMP settings are unavailable on this host.' >&2; ${check} && omp '--model' 'anthropic/claude-sonnet-5-5' --config "$ORCA_OMP_FRESH_CONFIG" ${shellQuote(prompt)}`;
    await store.addLaunch({ id: "L0000FFFF", kind: "member", prompt: "the task", systemPrompt: "", member: { leadTerminalId: "lead1", role: "api", agent: "omp", title: "api#1" }, createdAt: new Date().toISOString() });
    const event = await onAgentLaunch(deps(), { agent: "omp", workspaceId: "p::/repo", terminalId: "t10", command: orca("[atelier:L0000FFFF]\nthe task"), env: {} });
    expect(event.command).toBe(orca("the task"));
    expect(store.member("t10")?.role).toBe("api");
    if (process.platform === "win32") return;
    // Run as a shell runs it: a stand-in omp prints the arguments it got.
    const dir = mkdtempSync(join(tmpdir(), "oat-omp-"));
    writeFileSync(join(dir, "omp"), `#!/bin/sh\nprintf '%s\\n' "$@"\n`);
    chmodSync(join(dir, "omp"), 0o755);
    writeFileSync(join(dir, "fresh-session.yml"), "autoResume: false\n");
    const out = execFileSync("/bin/sh", ["-c", event.command], { env: { PATH: `${dir}:/usr/bin:/bin`, ORCA_OMP_FRESH_CONFIG: join(dir, "fresh-session.yml") }, encoding: "utf8" });
    expect(out).toBe(`--model\nanthropic/claude-sonnet-5-5\n--config\n${join(dir, "fresh-session.yml")}\nthe task\n`);
  });

  it("keeps a word's source text and splits it as a shell does", () => {
    expect(shellTokens(`omp --config "$CFG" a\\ b 'c d'`)).toEqual([
      { value: "omp", source: "omp" },
      { value: "--config", source: "--config" },
      { value: "$CFG", source: `"$CFG"` },
      { value: "a b", source: "a\\ b" },
      { value: "c d", source: "'c d'" },
    ]);
  });

  it("turns a new agent whose first prompt starts with @atelier into a lead", async () => {
    const repo = mkdtempSync(join(tmpdir(), "oat-repo-"));
    mkdirSync(join(repo, ".agents", "teams"), { recursive: true });
    writeFileSync(join(repo, ".agents", "teams", "web.team.json"), JSON.stringify(team("auto")));
    // "delegation" is no longer a mode word, so it stays in the name; the foreman is told the new word.
    expect(parseDirective("@atelier web delegation\nAdd a toggle")).toEqual({ name: "web delegation", mode: null, request: "Add a toggle" });
    const old = await onAgentLaunch(deps(), { agent: "claude", workspaceId: `p::${repo}`, terminalId: "t4", command: `claude '@atelier web delegation\nAdd a dark mode toggle'`, env: {} });
    expect(shellWords(old.command).at(-1)).toContain('"delegation" was renamed to "solo" in 1.0');
    // The shop's words name the same modes.
    expect(parseDirective("@atelier web solo\nAdd a toggle")).toEqual({ name: "web", mode: "delegation", request: "Add a toggle" });
    expect(parseDirective("@atelier Fast pair Shared\nAdd a toggle")).toEqual({ name: "Fast pair", mode: "team", request: "Add a toggle" });
    const event = await onAgentLaunch(deps(), { agent: "claude", workspaceId: `p::${repo}`, terminalId: "t5", command: `claude '@atelier web solo\nAdd a dark mode toggle'`, env: {} });
    const words = shellWords(event.command);
    expect(words.at(-1)).toContain("You are the foreman of the commission");
    expect(words.at(-1)).toContain("Add a dark mode toggle");
    expect(words).toContain("--append-system-prompt");
    const session = store.lead("t5")!;
    expect(session.source).toEqual({ kind: "file", file: ".agents/teams/web.team.json" });
    expect(session.mode).toBe("delegation");
  });
});

describe("reading screens", () => {
  it("takes an agent's last reply without the TUI around it", () => {
    const screen = ["❯ do it", "⏺ Working on it.", "  ran 1 command", "⏺ Done: wrote notes/a.txt.", "  Checked with cat.", "✻ Baked for 3s", "────────", "❯ ", "────────", "  ⏵⏵ bypass permissions on"];
    expect(lastReplyFromScreen(screen)).toBe("Done: wrote notes/a.txt.\n  Checked with cat.");
  });

  it("finds what the user typed after the brief was shown", () => {
    const before = ["⏺ Here is the brief.", "  Please confirm."];
    const after = [...before, "❯ Confirmed, go ahead with", "  exactly that brief.", "⏺ Starting the team."];
    expect(typedAfter(after, before).map((message) => message.text)).toEqual(["Confirmed, go ahead with exactly that brief."]);
    expect(typedAfter(before, before)).toEqual([]);
  });
});

describe("team members whose turn ends before their work does", () => {
  const minuteAgo = () => new Date(Date.now() - 60_000).toISOString();
  /** A team run of two codex members, both at work for a minute; `tasks` go on its board. */
  const teamRun = async (rounds: number, tasks: { title: string; role: string }[] = []): Promise<{ runId: string; writer: string; checker: string }> => {
    await store.setLead(lead("team"));
    const at = minuteAgo();
    let run = createRun({ id: "run_turns", leadAgentId: "lead1", workspaceId: "w", mode: "team", title: "t", rounds, language: "en", now: at });
    for (const [role, terminalId] of [["writer", "term_w"], ["checker", "term_c"]] as const) {
      await store.setMember({ terminalId, leadTerminalId: "lead1", role, agent: "codex", surface: "terminal", title: role, createdAt: at });
      fake.agents.set(terminalId, { terminalId, title: null, agent: "codex", state: "working", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
      run = upsertMember(run, { role, agentId: terminalId, title: role, task: "" }, at);
    }
    run = addTasks(run, tasks, "lead", at).run;
    await store.create(run);
    return { runId: run.id, writer: "term_w", checker: "term_c" };
  };
  /** The member worked, and its turn ended a moment ago. */
  const turnEnds = async (terminalId: string) => {
    await onAgentStatus({ terminalId, state: "working" });
    fake.idle(terminalId);
    await onAgentStatus({ terminalId, state: "done" });
  };
  /** Backdates a member's current work, so its next turn end counts (a codex turn needs 15 s). */
  const backdate = (runId: string, terminalId: string) => store.mutate(runId, (current) => updateMember(current, terminalId, { dispatchedAt: minuteAgo() }, new Date().toISOString()));
  const member = (runId: string, terminalId: string) => store.get(runId)!.members.find((entry) => entry.agentId === terminalId)!;

  it("reminds a member of the task it still holds, and keeps the task with it", async () => {
    const { runId, writer } = await teamRun(1, [{ title: "Write the list", role: "writer" }]);
    await store.mutate(runId, (current) => claimTask(current, writer, "T1", minuteAgo()).run);
    await turnEnds(writer);
    const run = store.get(runId)!;
    expect(run.tasks[0]).toMatchObject({ state: "doing", owner: writer });
    expect(run.posts.filter((post) => post.kind === "done")).toEqual([]);
    expect(fake.sent.at(-1)).toMatchObject({ terminalId: writer });
    expect(fake.sent.at(-1)!.text).toContain('your turn ended while you still hold T1 "Write the list"');
    expect(member(runId, writer)).toMatchObject({ state: "working", reminders: 1 });
  });

  it("gives a busy member the round's prompt once its own turn ends, instead of failing it", { timeout: 30_000 }, async () => {
    const { runId, writer, checker } = await teamRun(2);
    await turnEnds(checker);
    // A background command woke the checker again before round 2 could reach it.
    fake.busy(checker);
    await turnEnds(writer);
    expect(store.get(runId)!.round).toBe(2);
    expect(member(runId, checker)).toMatchObject({ state: "working", roundOwed: 2 });
    expect(fake.sent.filter((entry) => entry.terminalId === checker)).toEqual([]);
    await backdate(runId, checker);
    await turnEnds(checker);
    expect(fake.sent.filter((entry) => entry.terminalId === checker).map((entry) => entry.text.split("\n")[0])).toEqual(["[atelier] Commission run_turns, round 2 of 2: review."]);
    expect(member(runId, checker)).toMatchObject({ state: "working", roundOwed: 0 });
    expect(store.get(runId)!.posts.some((post) => /could not start round/.test(post.text))).toBe(false);
  });

  it("fails a member whose agent is gone when its work can't reach it", { timeout: 30_000 }, async () => {
    const { runId, writer, checker } = await teamRun(2);
    await turnEnds(checker);
    fake.gone.add(checker);
    fake.agents.delete(checker);
    await turnEnds(writer);
    expect(member(runId, checker).state).toBe("failed");
    expect(member(runId, writer).state).toBe("working");
  });
});

describe("chat members after the plugin's worker restarts", () => {
  /** Orca's agent list, which outlives the worker: it names a chat only by its agent's session. */
  let listed: AgentRow[] = [];
  /** Orca whose agent list is the real adapter's reading of `agents.list`, scoped by workspace (host API 1.10). */
  class ListingOrca extends FakeOrca {
    constructor() {
      super({ ...worker, api: { major: 1, minor: 10 }, host: { call: async <T,>(method: string) => (method === "agents.list" ? { agents: listed } : {}) as T, has: () => true } });
    }
    override listAgents(workspaceId?: string) {
      return OrcaAdapter.prototype.listAgents.call(this, workspaceId);
    }
  }
  const readTeam = async (session: LeadSession) => ({ team: session.team, source: "the test team" });
  const chat = "structured-agent-session-orca-api";

  it("finds an idle chat member in Orca's agent list, without a probe, and hands it an open task", { timeout: 30_000 }, async () => {
    listed = [];
    const before = new ListingOrca();
    initCollaboration(before, store, readTeam, "/plugins/atelier/bin/atelier-team");
    await store.setLead(lead("team"));
    const at = new Date(Date.now() - 60_000).toISOString();
    await store.setMember({ terminalId: chat, leadTerminalId: "lead1", role: "writer", agent: "codex", surface: "chat", title: "writer", createdAt: at });
    let run = createRun({ id: "run_chat", leadAgentId: "lead1", workspaceId: "w", mode: "team", title: "t", rounds: 1, language: "en", now: at });
    run = upsertMember(run, { role: "writer", agentId: chat, title: "writer", task: "" }, at);
    await store.create(finishMember(run, chat, "completed", "Wrote the notes.", at));
    // Orca's status event for the chat, as the worker gets it: a pane key and its agent's session.
    const status = { paneKey: `${chat}:main`, workspaceId: "w", state: "done" as const, sessionId: "codex-session-1" };
    before.noteStatus(status);
    await onAgentStatus({ ...status, terminalId: chat });

    // The worker restarts: a new adapter and a store read back from disk; Orca still lists the chat, idle.
    listed = [{ terminalId: null, title: "writer", agent: "codex", state: "done", stateStartedAt: Date.now(), sessionId: "codex-session-1" }];
    const restarted = new Store(store.dir);
    await restarted.load();
    const after = new ListingOrca();
    initCollaboration(after, restarted, readTeam, "/plugins/atelier/bin/atelier-team");
    const probe = vi.spyOn(after, "probeState");
    expect((await after.listAgents("w")).map((row) => row.terminalId)).toEqual([chat]);

    await restarted.mutate("run_chat", (current) => addTasks(current, [{ title: "Write the API notes", role: "writer" }], "lead", new Date().toISOString()).run);
    await advance("run_chat");
    expect(after.sent.map((entry) => entry.terminalId)).toEqual([chat]);
    expect(after.sent[0]!.text).toContain("Write the API notes");
    expect(restarted.get("run_chat")!.tasks[0]).toMatchObject({ state: "doing", owner: chat });
    expect(probe).not.toHaveBeenCalled();
  });
});
