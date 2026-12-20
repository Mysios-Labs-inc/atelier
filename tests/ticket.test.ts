import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRun, type Brief, type Run } from "../src/shared/collab";
import type { PrCi } from "../src/shared/ci";
import { OrcaAdapter, type OrcaWorker } from "../src/worker/adapter";
import { createApi } from "../src/worker/api";
import { appendLedger } from "../src/worker/ledger";
import { Store, type LeadSession, type MemberSession } from "../src/worker/store";
import { checkTeam } from "../src/shared/team";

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

const T0 = "2026-12-01T10:00:00.000Z";
const BRIEF: Brief = { title: "Dark mode", goal: "A theme switch.", requirements: [], acceptance: [], constraints: [], outOfScope: [], userConfirmation: "go" };

const checked = checkTeam({ version: 1, name: "notes", mode: "team", lead: { agent: "omp", model: "anthropic/claude-sonnet-5-5" }, roles: [{ name: "api", agent: "omp", folders: [], instructions: "Writes the api." }] });
if (!checked.ok) throw new Error(checked.errors.join("\n"));

const lead = (over: Partial<LeadSession> = {}): LeadSession => ({
  terminalId: "lead1", workspaceId: "w", path: "/repos/proj", projectId: null, projectName: "proj", source: { kind: "inline" }, team: checked.team, language: "en", mode: null, locked: null, roles: [], brief: null, agentSessionId: null, createdAt: T0, endedAt: null, ...over,
});

const hand = (over: Partial<MemberSession> = {}): MemberSession => ({ terminalId: "m1", leadTerminalId: "lead1", role: "api", agent: "omp", model: "anthropic/claude-haiku-5-5", title: "api", createdAt: T0, ...over });

const pr = (over: Partial<PrCi> = {}): PrCi => ({
  number: 142, url: "https://github.com/acme/web/pull/142", repo: "acme/web", headSha: "abc1234", state: "open", draft: false, checks: [], verdict: "pass", queue: null, failure: null, gate: { ok: true, reasons: [] }, rerunSha: null, notified: null, headSince: T0, checkedAt: T0, ...over,
});

const finishedRun = (over: Partial<Run> = {}): Run => ({
  ...createRun({ id: "R1", leadAgentId: "lead1", workspaceId: "w", mode: "team", title: "Dark mode", rounds: 1, brief: BRIEF, language: "en", now: T0 }),
  members: [{ role: "api", agentId: "m1", title: "api", task: "", state: "done", result: "done", collected: true, doneRound: 1, readSeq: 0, nudges: 0, dispatchedAt: T0, dispatches: 0, inboxSeq: 0, retired: false, attentionTold: "", reminders: 0, roundOwed: 0 }],
  tasks: [{ id: "T1", title: "The api", detail: "", role: "api", deps: [], files: [], state: "done", owner: "m1", ownerTitle: "api", result: "done", plan: null, feedback: "", returnedBy: null, createdBy: "lead", updatedAt: T0 }],
  ...over,
});

const line = (entry: object) => JSON.stringify(entry);
const usage = (tokens: number, cost: number) => ({ input: tokens / 2, output: tokens / 4, cacheWrite: tokens / 4, cacheRead: 100_000, cost: { total: cost } });
/** An omp session file with one reply that spent the given tokens and cost. */
function session(root: string, id: string, tokens: number, cost: number): void {
  mkdirSync(join(root, "sessions", "--ticket-test--"), { recursive: true });
  const reply = line({ type: "message", timestamp: T0, message: { role: "assistant", stopReason: "stop", content: [], usage: usage(tokens, cost) } });
  writeFileSync(join(root, "sessions", "--ticket-test--", `2026-12-01T10-00-00-000Z_${id}.jsonl`), [line({ type: "session", version: 3, id, timestamp: T0, cwd: "/repos/proj" }), reply, ""].join("\n"));
}

let previous: string | undefined;
let ompRoot: string;
let adapter: OrcaAdapter;
let store: Store;

beforeAll(() => {
  previous = process.env.PI_CODING_AGENT_DIR;
  ompRoot = mkdtempSync(join(tmpdir(), "omp-agent-"));
  process.env.PI_CODING_AGENT_DIR = ompRoot;
});
afterAll(() => {
  if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previous;
});

beforeEach(async () => {
  adapter = new OrcaAdapter(worker);
  store = new Store(join(mkdtempSync(join(tmpdir(), "atelier-ticket-")), ".data"));
  await store.load();
  for (const terminalId of ["lead1", "m1"]) adapter.agents.set(terminalId, { terminalId, title: null, agent: "omp", state: "working", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
});

const api = (browser?: { url(route?: string): string | null }) =>
  createApi({ adapter, store, settings: async () => ({ language: "auto", directive: true, defaultTeam: "", maxHands: 4 }), locale: () => "en", problems: () => [], ...(browser ? { browser: { ...browser, open: async () => undefined } } : {}) });

describe("api.setMode", () => {
  it("takes the shop's words as the phone sends them, stores the old names, and says what it takes", async () => {
    await store.setLead(lead());
    expect(await api().setMode({ terminalId: "lead1", mode: "solo" })).toMatchObject({ ok: true });
    expect(store.lead("lead1")!.mode).toBe("delegation");
    expect(await api().setMode({ terminalId: "lead1", mode: "everyone" as never })).toEqual({ ok: false, error: 'There is no mode "everyone": use auto, shared, solo or none.' });
  });
});

describe("api.ticket", () => {
  it("is null for a session that is not known", async () => {
    expect(await api().ticket({ leadId: "nobody" })).toBeNull();
  });

  it("shows a commission whose brief waits: intake, the brief and no run yet, and no measure it can't know", async () => {
    await store.setLead(lead({ brief: { brief: { title: "Dark mode", goal: "g", requirements: [], acceptance: [], constraints: [], outOfScope: [] }, roles: ["api"], rounds: 2, reason: "", tasks: [], planApproval: false, seq: 0, at: T0 } }));
    const ticket = (await api().ticket({ leadId: "lead1" }))!;
    expect(ticket).toMatchObject({ leadId: "lead1", runId: null, run: null, title: "Dark mode", stamp: "intake", ended: false, question: null, hands: [], project: "proj", locked: null, round: null, rounds: null });
    expect(ticket.pendingBrief).toMatchObject({ confirmed: false, brief: { title: "Dark mode" } });
    expect(ticket.punches.map((punch) => punch.state)).toEqual(["now", "ahead", "ahead", "ahead", "ahead", "ahead", "ahead", "ahead"]);
    expect(ticket.measures).toEqual({ tokens: null, cost: null, ciRounds: { finished: 0, failed: 0 }, readyMinutes: null });
    expect(ticket.foreman).toEqual({ terminalId: "lead1", agent: "omp", model: "anthropic/claude-sonnet-5-5", state: "working" });
  });

  it("builds the ticket of a finished commission from its run, its hands and their PRs, ready to close", async () => {
    await store.setLead(lead({ locked: "team" }));
    await store.setMember(hand({ worktree: { id: "wt", path: "/worktrees/api", name: "api-1", branch: "feat/api", base: "main" }, pr: pr() }));
    await store.create(finishedRun());
    const ticket = (await api().ticket({ leadId: "lead1" }))!;
    expect(ticket).toMatchObject({ runId: "R1", title: "Dark mode", team: "notes", mode: "team", locked: "team", round: 1, rounds: 1, stamp: "ready", ended: false, worktreesLeft: [] });
    expect(ticket.punches.map((punch) => punch.state)).toEqual(["passed", "passed", "passed", "passed", "passed", "passed", "passed", "now"]);
    expect(ticket.punches.find((punch) => punch.step === "ci")!.note).toBe("PR #142 green");
    expect(ticket.hands).toEqual([{ terminalId: "m1", title: "api", role: "api", agent: "omp", model: "anthropic/claude-haiku-5-5", state: "working", retired: false, worktree: { name: "api-1", branch: "feat/api" }, pr: { number: 142, url: "https://github.com/acme/web/pull/142", state: "open", verdict: "pass" } }]);
    expect(ticket.run).toMatchObject({ id: "R1", tasks: [{ id: "T1", state: "done" }] });
  });

  it("waits on the master while the foreman has a question, and carries the question as it was asked", async () => {
    const question = { id: "q1", text: "Ship the old API too?", options: [{ label: "Yes", detail: null }, { label: "No", detail: "Drop it" }], recommended: 1, at: T0 };
    await store.setLead(lead({ question }));
    await store.create(finishedRun({ tasks: [], members: [] }));
    const ticket = (await api().ticket({ leadId: "lead1" }))!;
    expect(ticket.stamp).toBe("waits");
    expect(ticket.question).toEqual(question);
  });

  it("waits while an agent is stopped on a permission", async () => {
    await store.setLead(lead());
    await store.setMember(hand());
    await store.create(finishedRun());
    adapter.agents.set("m1", { terminalId: "m1", title: null, agent: "omp", state: "blocked", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
    expect((await api().ticket({ leadId: "lead1" }))!.stamp).toBe("waits");
  });

  it("is closed once the session ended, and lists the worktrees its hands left, not the one a lead released", async () => {
    await store.setLead(lead({ endedAt: "2026-12-01T12:00:00.000Z" }));
    await store.setMember(hand({ worktree: { id: "wt", path: "/worktrees/api", name: "api-1", branch: "feat/api", base: "main" } }));
    await store.setMember(hand({ terminalId: "m2", worktree: { id: "wt2", path: "/worktrees/old", name: "old", branch: "feat/old", base: "main", removedAt: T0 } }));
    await store.create(finishedRun());
    const ticket = (await api().ticket({ leadId: "lead1" }))!;
    // No path: the ticket reaches browsers, and a path names the master's home folder.
    expect(ticket).toMatchObject({ stamp: "closed", ended: true, worktreesLeft: [{ name: "api-1", branch: "feat/api" }] });
    expect(ticket.worktreesLeft[0]).not.toHaveProperty("path");
    expect(ticket.punches.at(-1)).toMatchObject({ step: "close", state: "passed" });
  });

  it("reads a shared bench ready on its green PR after the hand it was followed through retired", async () => {
    // The PR was followed through the earliest hand, since retired; the hand still on the bench has no PR of its own.
    const bench = { id: "wt", path: "/worktrees/dark", name: "dark-1a2b", branch: "me/dark-1a2b", base: "main" };
    await store.setLead(lead({ locked: "team" }));
    await store.setMember(hand({ worktree: bench, pr: pr() }));
    await store.setMember(hand({ terminalId: "m2", title: "api#2", createdAt: "2026-12-01T10:05:00.000Z", worktree: bench }));
    adapter.agents.set("m2", { terminalId: "m2", title: null, agent: "omp", state: "done", stateStartedAt: Date.now(), workspaceId: "w", at: Date.now() });
    const base = finishedRun();
    await store.create({ ...base, members: [{ ...base.members[0]!, retired: true }, { ...base.members[0]!, agentId: "m2", title: "api#2" }] });
    const ticket = (await api().ticket({ leadId: "lead1" }))!;
    expect(ticket.stamp).toBe("ready");
    expect(ticket.punches.find((punch) => punch.step === "ci")!.note).toBe("PR #142 green");
  });

  it("lists a shared bench's worktree once when the session ended, and a commission's worktree no hand started in", async () => {
    const bench = { id: "wt", path: "/worktrees/dark", name: "dark-1a2b", branch: "me/dark-1a2b", base: "main" };
    await store.setLead(lead({ endedAt: "2026-12-01T12:00:00.000Z" }));
    await store.setMember(hand({ worktree: bench }));
    await store.setMember(hand({ terminalId: "m2", title: "api#2", worktree: bench }));
    await store.create(finishedRun());
    await store.create(finishedRun({ id: "R2", createdAt: "2026-12-01T11:00:00.000Z", members: [], tasks: [], bench: { id: "wt-empty", path: "/worktrees/empty", name: "empty-3c4d", branch: "me/empty-3c4d", base: "main" } }));
    const ticket = (await api().ticket({ leadId: "lead1" }))!;
    expect(ticket.worktreesLeft).toEqual(expect.arrayContaining([{ name: "dark-1a2b", branch: "me/dark-1a2b" }, { name: "empty-3c4d", branch: "me/empty-3c4d" }]));
    expect(ticket.worktreesLeft).toHaveLength(2);
  });

  it("has null tokens and cost, never 0, when no session file can be read", async () => {
    await store.setLead(lead({ agentSessionId: "s-unseen-lead" }));
    await store.setMember(hand({ agentSessionId: "s-unseen-hand" }));
    await store.create(finishedRun());
    expect((await api().ticket({ leadId: "lead1" }))!.measures).toMatchObject({ tokens: null, cost: null });
  });

  it("sums the foreman's and the hands' omp sessions", async () => {
    await store.setLead(lead({ agentSessionId: "s-lead" }));
    await store.setMember(hand({ agentSessionId: "s-hand", worktree: { id: "wt", path: "/worktrees/api", name: "api-1", branch: "feat/api", base: "main" } }));
    await store.create(finishedRun());
    session(ompRoot, "s-lead", 1000, 1.5);
    session(ompRoot, "s-hand", 400, 0.25);
    expect((await api().ticket({ leadId: "lead1" }))!.measures).toMatchObject({ tokens: 1400, cost: 1.75 });
  });

  it("is not ready while a worktree hand that reported has no PR yet, before the engine's sweep marks it", async () => {
    // Seen live: the ticket read Ready with "no PR" for half a minute, between the hand's report and its PR.
    await store.setLead(lead());
    await store.setMember(hand({ worktree: { id: "wt", path: "/worktrees/api", name: "api-1", branch: "feat/api", base: "main" } }));
    await store.create(finishedRun());
    const ticket = (await api().ticket({ leadId: "lead1" }))!;
    expect(ticket.stamp).not.toBe("ready");
    expect(ticket.punches.find((punch) => punch.step === "ci")).toMatchObject({ state: "now", note: "1 hand reported with no PR yet" });
    // Released after its work, the hand owes nothing.
    await store.create(finishedRun({ id: "R2", createdAt: "2026-12-01T11:00:00.000Z", updatedAt: "2026-12-01T11:00:00.000Z", members: [{ ...finishedRun().members[0]!, retired: true }] }));
    expect((await api().ticket({ leadId: "lead1" }))!.punches.find((punch) => punch.step === "ci")).toMatchObject({ state: "passed", note: "no PR" });
  });

  it("shows no total when one session of the crew can't be read: part of the spend is not all of it", async () => {
    await store.setLead(lead({ agentSessionId: "s-lead" }));
    await store.setMember(hand({ agentSessionId: "s-hand-missing", worktree: { id: "wt", path: "/worktrees/api", name: "api-1", branch: "feat/api", base: "main" } }));
    await store.create(finishedRun());
    session(ompRoot, "s-lead", 1000, 1.5);
    expect((await api().ticket({ leadId: "lead1" }))!.measures).toMatchObject({ tokens: null, cost: null });
  });

  it("counts the CI rounds of its PRs from the ledger: one per PR head, the last verdict, and no other commission's", async () => {
    await store.setLead(lead());
    await store.setMember(hand({ pr: pr({ number: 142 }) }));
    await store.create(finishedRun());
    const entry = (over: object) => ({ kind: "ci" as const, at: T0, repo: "acme/web", pr: 142, sha: "a1", verdict: "fail" as const, job: null, step: null, project: "proj", runId: "R1", ...over });
    await appendLedger(store.dir, entry({ sha: "a1", verdict: "fail" }));
    await appendLedger(store.dir, entry({ sha: "b2", verdict: "pass", at: "2026-12-01T10:30:00.000Z" }));
    await appendLedger(store.dir, entry({ sha: "b2", verdict: "pass", at: "2026-12-01T10:31:00.000Z" }));
    await appendLedger(store.dir, entry({ repo: "acme/other", pr: 9, sha: "z9", runId: "R9" }));
    expect((await api().ticket({ leadId: "lead1" }))!.measures.ciRounds).toEqual({ finished: 2, failed: 1 });
  });

  it("measures the minutes from the brief's confirmation to the first green PR, null until there is one", async () => {
    await store.setLead(lead());
    await store.setMember(hand({ pr: pr({ verdict: "pending" }) }));
    await store.create(finishedRun());
    expect((await api().ticket({ leadId: "lead1" }))!.measures.readyMinutes).toBeNull();
    await appendLedger(store.dir, { kind: "ci", at: "2026-12-01T10:42:00.000Z", repo: "acme/web", pr: 142, sha: "a1", verdict: "pass", job: null, step: null, project: "proj", runId: "R1" });
    expect((await api().ticket({ leadId: "lead1" }))!.measures.readyMinutes).toBe(42);
  });

  it("measures a commission with no PR to its hands' last report, not to the run's last change", async () => {
    await store.setLead(lead());
    await store.setMember(hand());
    const report = { seq: 1, at: "2026-12-01T10:17:00.000Z", component: "reports" as const, action: "report" as const, direction: "in" as const, from: "m1", to: ["lead"], subject: "", note: "", count: 1 };
    // Closing the run or a late post moves updatedAt: the measure must not move with it.
    await store.create(finishedRun({ updatedAt: "2026-12-01T11:50:00.000Z", events: [report] }));
    expect((await api().ticket({ leadId: "lead1" }))!.measures.readyMinutes).toBe(17);
  });
});

describe("api.openTicket", () => {
  const focused = async () => ({ workspaceId: "repo-1::/work/web", branch: "main", displayName: "web", terminals: [] });

  it("opens the ticket's page in a tab of the workspace Orca shows, named by its path", async () => {
    await store.setLead(lead());
    const calls: string[][] = [];
    Object.assign(adapter, { focusedWorkspace: focused, listWorkspaces: async () => [{ id: "repo-1::/work/web", kind: "worktree", name: "web", path: "/work/web", branch: "main", hostId: "local" }], runCli: async (args: string[]) => (calls.push(args), {}) });
    const routes: (string | undefined)[] = [];
    const result = await api({ url: (route) => (routes.push(route), `http://127.0.0.1:9/token/${route ?? "counter"}`) }).openTicket({ leadId: "lead1" });
    expect(result).toEqual({ ok: true, url: "http://127.0.0.1:9/token/c/lead1" });
    expect(routes).toEqual(["c/lead1"]);
    expect(calls).toEqual([["tab", "create", "--url", "http://127.0.0.1:9/token/c/lead1", "--worktree", "path:/work/web", "--focus"]]);
  });

  it("says so, and opens nothing, for a session that is gone", async () => {
    const calls: string[][] = [];
    Object.assign(adapter, { runCli: async (args: string[]) => (calls.push(args), {}) });
    expect(await api({ url: () => "http://127.0.0.1:9/token/c/x" }).openTicket({ leadId: "gone" })).toEqual({ ok: false, error: "That commission is gone." });
    expect(calls).toEqual([]);
  });

  it("opens in the commission's own checkout when Orca shows no workspace, and when Orca can't say which", async () => {
    await store.setLead(lead());
    const calls: string[][] = [];
    Object.assign(adapter, { focusedWorkspace: async () => null, listWorkspaces: async () => [], runCli: async (args: string[]) => (calls.push(args), {}) });
    expect(await api({ url: () => "http://127.0.0.1:9/token/c/lead1" }).openTicket({ leadId: "lead1" })).toMatchObject({ ok: true });
    Object.assign(adapter, { focusedWorkspace: async () => { throw new Error("orca is restarting"); } });
    expect(await api({ url: () => "http://127.0.0.1:9/token/c/lead1" }).openTicket({ leadId: "lead1" })).toMatchObject({ ok: true });
    expect(calls.map((args) => args[args.indexOf("--worktree") + 1])).toEqual(["path:/repos/proj", "path:/repos/proj"]);
  });
});
