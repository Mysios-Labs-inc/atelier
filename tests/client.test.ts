import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { OrcaAdapter, OrcaWorker } from "../src/worker/adapter";
import { createApi, type Api } from "../src/worker/api";
import { handleClient, parseArgs, type ClientDeps } from "../src/worker/client";
import type { LeadView, ProjectView, StartInput } from "../src/shared/views";
import type { Store } from "../src/worker/store";

const team = { version: 1 as const, name: "web", goal: "", mode: "auto" as const, lead: { agent: "claude", model: undefined, effort: undefined }, roles: [], candidates: [] };

const lead = (over: Partial<LeadView> = {}): LeadView => ({
  terminalId: "term_abc123",
  workspaceId: "w1",
  workspaceName: "app",
  path: "/code/app",
  teamTitle: "web",
  source: ".agents/teams/web.team.json",
  team: team as never,
  language: "en",
  configured: "auto",
  override: null,
  locked: null,
  effective: "auto",
  state: "working",
  createdAt: "2026-11-30T00:00:00Z",
  ended: false,
  roles: [],
  members: [],
  pendingBrief: null,
  questionWaits: false,
  run: null,
  runCount: 0,
  worktrees: [],
  ...over,
});

const project: ProjectView = { id: "p1", name: "app", path: "/code/app", kind: "git", hostId: "local", teams: [{ file: ".agents/teams/web.team.json", title: "web", errors: [], mode: "auto" }, { file: ".agents/teams/docs.team.json", title: "docs", errors: [], mode: "delegation" }] };

function harness(options: { presetsProblem?: string; stored?: string[]; unreadable?: { id: string | null; name: string | null; why: string }[]; leads?: LeadView[]; projects?: ProjectView[]; states?: string[]; session?: (calls: number) => LeadView | null; members?: { state: string; collected: boolean }[][]; confirm?: { ok: boolean; notified?: boolean; error?: string }; end?: { ok: boolean; error?: string } } = {}) {
  const started: StartInput[] = [];
  const sent: [string, string][] = [];
  const modes: unknown[] = [];
  let clock = 0;
  let stateCalls = 0;
  let sessionCalls = 0;
  let detailCalls = 0;
  const states = options.states ?? [];
  const api = {
    state: async () => ({ leads: options.leads ?? [], projects: options.projects ?? [project], presets: [
      { id: "p-9", team: { ...team, name: "Fast pair", candidates: [{ name: "", agent: "codex", model: "gpt-5.5", notes: "" }] }, updatedAt: "" },
      { id: "p-7", team: { ...team, name: "Fast review", mode: "delegation" }, updatedAt: "" },
      { id: "p-5", team: { ...team, name: "web" }, updatedAt: "" },
    ].filter(() => !options.presetsProblem), presetsProblem: options.presetsProblem ?? null, unreadablePresets: options.unreadable ?? [], pluginReady: { cli: true, problems: options.presetsProblem ? [options.presetsProblem] : [] }, settings: { language: "auto", directive: true, defaultTeam: "", maxHands: 4 } }),
    presets: async () => [],
    deletePreset: async ({ id }: { id: string }) => {
      const at = (options.stored ?? []).indexOf(id);
      if (at < 0) return { ok: false, error: "missing" };
      options.stored!.splice(at, 1);
      return { ok: true };
    },
    start: async (input: StartInput) => {
      started.push(input);
      return { terminalId: "term_new", workspaceId: "w1", path: input.workspacePath ?? "/wt/new", team: "the team named in the worktree" };
    },
    session: async () => (options.session ? options.session(sessionCalls++) : (options.leads ?? [])[0] ?? null),
    confirmBrief: async () => options.confirm ?? { ok: true, notified: true },
    setMode: async (input: unknown) => (modes.push(input), { ok: true }),
    board: async () => ({ waiting: [], hands: { working: 0, cap: 4, byModel: [] }, lanes: [], metrics: { since: null, accepted: { week: 0, month: 0 }, costPerAccepted: null, tokensPerAccepted: null, readyToMerge: { medianMinutes: null, samples: 0 }, ci: { failed: 0, finished: 0, infra: 0, topSteps: [] }, reverts: null } }),
    runDetail: async () => (options.members ? { members: options.members[Math.min(detailCalls++, options.members.length - 1)]!.map((member, index) => ({ ...member, title: `m${index}`, retired: false })) } : null),
    openTicket: async () => ({ ok: true }),
    endSession: async () => options.end ?? { ok: true },
  } as unknown as Api;
  const deps: ClientDeps = {
    api,
    lastReply: async () => "Done: added the toggle.",
    send: async (id, text) => (sent.push([id, text]), true),
    state: () => states[Math.min(stateCalls++, states.length - 1)] ?? null,
    workspaces: async () => [{ path: "/code/app", projectId: "p1" }, { path: "/wt/feature", projectId: "p1" }],
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  };
  const run = (command: string, ...args: string[]) => handleClient({ command, input: { args }, terminalId: null, workspaceId: null, userDataPath: null, cwd: "/", client: true }, deps);
  return { run, started, sent, modes };
}

describe("atelier's arguments", () => {
  it("takes values only for flags that have them, so a switch never swallows the request", () => {
    expect(parseArgs({ args: ["~/app", "--team", "web", "--wait", "Add", "dark mode"] })).toEqual({ words: ["~/app", "Add", "dark mode"], flags: { team: "web", wait: true } });
    expect(parseArgs({ args: ["--wait", "120", "x"] })).toEqual({ words: ["x"], flags: { wait: "120" } });
    expect(parseArgs({ args: ["--mode=shared", "--", "--not-a-flag"] })).toEqual({ words: ["--not-a-flag"], flags: { mode: "shared" } });
  });
});

describe("starting a commission", () => {
  it("uses the project preset of the project the path is in, with the request", async () => {
    const { run, started } = harness();
    const answer = await run("start", "/code/app", "--preset", "docs", "--mode", "solo", "Write", "the", "docs");
    expect(answer.isError).toBe(false);
    expect(answer.text).toContain("Orchestrator: term_new");
    expect(answer.text).toContain("Started the project preset docs");
    expect(started).toEqual([{ workspacePath: "/code/app", team: { kind: "file", file: ".agents/teams/docs.team.json", root: "/code/app" }, request: "Write the docs", mode: "delegation" }]);
  });

  it("runs on the bench the path is in, takes a stored preset by name, or a new bench", async () => {
    const { run, started } = harness();
    await run("start", "/wt/feature/src", "--preset", "fast pair", "Fix it");
    expect(started[0]).toMatchObject({ workspacePath: "/wt/feature", team: { kind: "preset", presetId: "p-9" } });
    await run("start", "/code/app", "--preset", "web", "--worktree", "dark-mode", "Add it");
    expect(started[1]).toMatchObject({ projectPath: "/code/app", newWorkspace: { name: "dark-mode" }, team: { kind: "named", name: "web", root: "/code/app", presetId: "p-5" } });
  });

  it("leaves a new bench's preset to the worker, which looks in the worktree first (#27)", async () => {
    const { run, started } = harness();
    // Not in the checkout's teams or the presets: the remote base may have it.
    const answer = await run("start", "/code/app", "--preset", "console", "--worktree", "lint", "Fix it");
    expect(answer.isError).toBe(false);
    expect(answer.text).toContain("Started the team named in the worktree in /wt/new.");
    expect(started[0]).toEqual({ projectPath: "/code/app", newWorkspace: { name: "lint" }, team: { kind: "named", name: "console", root: "/code/app" }, request: "Fix it" });
    // No --preset: the worker picks the worktree's only team, else the default.
    await run("start", "/code/app", "--worktree", "lint-2", "Fix it");
    expect(started[1]?.team).toEqual({ kind: "named", name: null, root: "/code/app" });
  });

  it("asks again when a name is both a project preset and a stored preset, instead of picking one by order", async () => {
    const { run, started } = harness();
    const answer = await run("start", "/code/app", "--preset", "web", "Do it");
    expect(answer).toMatchObject({ isError: true });
    expect(answer.text).toContain('"web" is both a project preset (.agents/teams/web.team.json) and a stored preset (p-5)');
    // Named by its file or by its id, each is clear.
    await run("start", "/code/app", "--preset", ".agents/teams/web.team.json", "Do it");
    await run("start", "/code/app", "--preset", "p-5", "Do it");
    expect(started.map((input) => input.team)).toEqual([{ kind: "file", file: ".agents/teams/web.team.json", root: "/code/app" }, { kind: "preset", presetId: "p-5" }]);
  });

  it("takes the project's copy of a stored preset by their shared name", async () => {
    // "Copy to project" made the project's web from the stored web (p-5).
    const copied: ProjectView = { ...project, teams: project.teams.map((entry) => (entry.title === "web" ? { ...entry, presetId: "p-5" } : entry)) };
    const { run, started } = harness({ projects: [copied] });
    expect((await run("start", "/code/app", "--preset", "web", "Do it")).isError).toBe(false);
    expect(started.map((input) => input.team)).toEqual([{ kind: "file", file: ".agents/teams/web.team.json", root: "/code/app" }]);
  });

  it("refuses a flag given without its value, and a name that matches several presets on a new bench", async () => {
    const { run, started } = harness();
    expect((await run("start", "/code/app", "--preset", "docs", "--worktree", "--wait", "Do it")).text).toContain("--worktree takes a value.");
    expect((await run("start", "/code/app", "--preset", "fast", "--worktree", "x", "Do it")).text).toContain('"fast" matches 2 presets: "Fast pair", "Fast review".');
    expect(started).toEqual([]);
  });

  it("asks which preset when the project has several, and refuses unknown places, presets and modes", async () => {
    const { run, started } = harness();
    expect((await run("start", "/code/app", "Do it")).text).toContain("app has 2 project presets: name one with --preset (project presets: web, docs; presets: Fast pair, Fast review, web)");
    expect((await run("start", "/elsewhere", "Do it")).text).toContain("Orca has no project at /elsewhere");
    expect((await run("start", "/code/app", "--preset", "nope", "Do it")).text).toContain('No preset "nope" for app. Project presets: web, docs; presets: Fast pair, Fast review, web.');
    const badMode = await run("start", "/code/app", "--preset", "web", "--mode", "everyone", "Do it");
    expect(badMode).toMatchObject({ isError: true });
    expect(badMode.text).toContain("--mode takes auto, shared, solo or none.");
    expect((await run("start", "/code/app", "--preset", "web")).text).toContain("Usage");
    expect(started).toEqual([]);
  });
});

describe("starting from a preset", () => {
  it("takes --preset by id, by name in any case, or by a name it alone starts with", async () => {
    const { run, started } = harness();
    expect((await run("start", "/code/app", "--preset", "p-7", "Review it")).text).toContain("Started the preset Fast review");
    await run("start", "/code/app", "--preset", "FAST PAIR", "Fix it");
    await run("start", "/code/app", "--preset", "fast p", "Fix it");
    expect(started.map((input) => input.team)).toEqual([{ kind: "preset", presetId: "p-7" }, { kind: "preset", presetId: "p-9" }, { kind: "preset", presetId: "p-9" }]);
  });

  it("takes a project preset or a stored preset by name", async () => {
    const { run, started } = harness();
    await run("start", "/code/app", "--preset", "docs", "Do it");
    await run("start", "/code/app", "--preset", "p-5", "Do it");
    expect(started.map((input) => input.team)).toEqual([{ kind: "file", file: ".agents/teams/docs.team.json", root: "/code/app" }, { kind: "preset", presetId: "p-5" }]);
  });

  it("refuses an ambiguous or unknown preset, both flags, and an empty --preset", async () => {
    const { run, started } = harness();
    expect((await run("start", "/code/app", "--preset", "fast", "Do it")).text).toContain('"fast" matches 2 presets');
    expect((await run("start", "/code/app", "--preset", "nope", "Do it")).text).toContain('No preset "nope" for app.');
    expect((await run("start", "/code/app", "--preset", "p-9", "--team", "web", "Do it")).text).toContain('"--team" was renamed to "--preset" in 1.0.');
    expect((await run("start", "/code/app", "Do it", "--preset")).isError).toBe(true);
    expect(started).toEqual([]);
  });

  it("lists the presets with their foreman, roles and candidates", async () => {
    const { run } = harness();
    const answer = await run("presets");
    expect(answer.text).toContain("Fast pair (p-9) · auto · orchestrator claude · 0 roles · candidates codex/gpt-5.5");
    expect((answer.data as { presets: { id: string }[] }).presets.map((preset) => preset.id)).toEqual(["p-9", "p-7", "p-5"]);
  });
});

describe("stored presets that can't be read", () => {
  it("say why instead of listing none or calling a preset missing", async () => {
    const problem = "Could not read the stored presets: disk busy";
    const { run, started } = harness({ presetsProblem: problem });
    expect(await run("presets")).toMatchObject({ isError: true, text: problem });
    expect(await run("start", "/code/app", "--preset", "Fast pair", "Do it")).toMatchObject({ isError: true, text: problem });
    expect(started).toEqual([]);
    expect((await run("projects")).text).toContain(`Problems:\n  ${problem}`);
  });

  it("list one this version can't read, and refuse to start it by name with why", async () => {
    const { run, started } = harness({ unreadable: [{ id: "p-future", name: "future", why: "team.version: expected 1" }] });
    expect((await run("presets")).text).toContain("future (p-future) · this version of Atelier can't read it (team.version: expected 1); remove it with `atelier presets rm p-future`");
    expect(await run("start", "/code/app", "--preset", "future", "Do it")).toMatchObject({ isError: true, text: 'This version of Atelier can\'t read the stored preset "future" (team.version: expected 1).' });
    expect(started).toEqual([]);
  });

  it("delete one this version can't read by the id the Presets screen shows", async () => {
    const stored = ["p-future"];
    const { run } = harness({ stored });
    expect((await run("presets", "rm", "p-future")).text).toContain("Deleted the stored preset p-future");
    expect(stored).toEqual([]);
    expect((await run("presets", "rm", "p-future")).isError).toBe(true);
  });
});

describe("the old names", () => {
  it("are refused with the new name, without running: sessions, board, report and --team", async () => {
    const { run, started } = harness({ leads: [lead()] });
    expect(await run("sessions")).toMatchObject({ isError: true, text: '"sessions" was renamed to "commissions" in 1.0.' });
    expect(await run("board")).toMatchObject({ isError: true, text: '"board" was renamed to "counter" in 1.0.' });
    expect(await run("report", "term_abc")).toMatchObject({ isError: true, text: '"report" was renamed to "ticket" in 1.0.' });
    expect(await run("start", "/code/app", "--team", "docs", "Write the docs")).toMatchObject({ isError: true, text: '"--team" was renamed to "--preset" in 1.0.' });
    expect(started).toEqual([]);
  });

  it("are not in the help, which names the commission words instead", async () => {
    const { run } = harness();
    const help = (await run("help")).text;
    for (const old of ["atelier sessions", "atelier board", "atelier report", "--team", "--mode auto|team|delegation"]) expect(help, old).not.toContain(old);
    for (const word of ["atelier commissions", "atelier counter", "atelier ticket", "--preset <name|id|file>", "--mode auto|shared|solo|none", "orchestrator"]) expect(help, word).toContain(word);
    expect(help).not.toMatch(/\b(lead|members?|team session|team file)\b/i);
    // The order a preset name is looked up in is stated.
    expect(help).toMatch(/project preset of the\s+project[\s\S]*then a stored preset/);
  });
});

describe("the mode words", () => {
  it("map --mode shared and solo to the stored team and delegation, and refuse the old words", async () => {
    const { run, started } = harness();
    for (const mode of ["shared", "solo", "auto", "none"]) await run("start", "/code/app", "--preset", "docs", "--mode", mode, "Do it");
    expect(started.map((input) => input.mode)).toEqual(["team", "delegation", "auto", "none"]);
    expect((await run("start", "/code/app", "--preset", "docs", "--mode", "team", "Do it")).text).toBe('"team" was renamed to "shared" in 1.0.');
    expect((await run("start", "/code/app", "--preset", "docs", "--mode", "everyone", "Do it")).text).toContain("--mode takes auto, shared, solo or none.");
    expect(started).toHaveLength(4);
  });

  it("switches a commission's mode by the same words, and says which it is in", async () => {
    const { run, modes } = harness({ leads: [lead()] });
    expect((await run("mode", "term_abc", "solo")).text).toContain("The task runs in solo mode now.");
    expect((await run("mode", "term_abc", "shared")).text).toContain("shared mode");
    expect(modes.map((input) => Reflect.get(Object(input), "mode"))).toEqual(["delegation", "team"]);
    expect((await run("mode", "term_abc", "delegation")).text).toBe('"delegation" was renamed to "solo" in 1.0.');
    expect((await run("mode", "term_abc", "everyone")).text).toContain("<auto|shared|solo|none>");
  });
});

describe("waiting for the foreman", () => {
  it("returns once the foreman stopped working after it worked, with its last reply", async () => {
    const { run } = harness({ leads: [lead()], states: ["working", "working", "done"] });
    const answer = await run("wait", "term_abc");
    expect(answer.text).toContain("The orchestrator finished its turn.");
    expect(answer.text).toContain("Done: added the toggle.");
    expect((answer.data as { outcome: string }).outcome).toBe("replied");
  });

  it("stops for a brief waiting for confirmation, and for a permission prompt", async () => {
    const brief = { brief: { title: "Dark mode", goal: "A toggle", requirements: [], acceptance: ["Persists"], constraints: [], outOfScope: [] }, roles: ["ui"], rounds: 2, planApproval: false, tasks: [{ title: "Toggle", detail: "", role: "ui", after: [], files: [] }], at: "", confirmed: false };
    const waiting = harness({ leads: [lead({ pendingBrief: brief })], states: ["done"] });
    const answer = await waiting.run("wait", "term_abc123");
    expect((answer.data as { outcome: string }).outcome).toBe("brief");
    expect(answer.text).toContain("Spec (waiting for confirmation");
    expect(answer.text).toContain("Toggle (ui)");
    const blocked = harness({ leads: [lead()], states: ["blocked"] });
    expect(((await blocked.run("wait", "term_abc123")).data as { outcome: string }).outcome).toBe("blocked");
  });

  it("gives up after the time asked, and doesn't take an idle start for a reply too soon", async () => {
    const { run } = harness({ leads: [lead()], states: ["working"] });
    expect(((await run("wait", "term_abc123", "--timeout", "10")).data as { outcome: string }).outcome).toBe("timeout");
    // Idle from the start (it may still be starting): a reply only after 30 s without work.
    const idle = harness({ leads: [lead({ state: "done" })], states: ["done"] });
    const answer = await idle.run("wait", "term_abc123");
    expect((answer.data as { outcome: string }).outcome).toBe("replied");
  });
});

describe("waiting while the foreman is idle and its hands work", () => {
  const active = { id: "R1", status: "active" } as LeadView["run"];
  it("keeps waiting until the hands reported and the foreman took their results", async () => {
    const { run } = harness({
      leads: [lead({ run: active })],
      states: ["working", "done", "done", "done", "working", "done"],
      members: [[{ state: "working", collected: false }], [{ state: "working", collected: false }], [{ state: "done", collected: false }], [{ state: "done", collected: true }]],
    });
    const answer = await run("wait", "term_abc123");
    expect((answer.data as { outcome: string }).outcome).toBe("replied");
  });

  it("stops for a member that waits for a person in Orca", async () => {
    const { run } = harness({ leads: [lead({ run: active })], states: ["done"], members: [[{ state: "attention", collected: false }]] });
    const answer = await run("wait", "term_abc123");
    expect((answer.data as { outcome: string }).outcome).toBe("member");
    expect(answer.text).toContain("A worker waits for a person in Orca");
  });

  it("times out rather than calling a commission with uncollected results done at once", async () => {
    const { run } = harness({ leads: [lead({ run: active })], states: ["working", "done"], members: [[{ state: "done", collected: false }]] });
    expect(((await run("wait", "term_abc123", "--timeout", "60")).data as { outcome: string }).outcome).toBe("timeout");
  });
});

describe("talking to a commission", () => {
  it("sends a message as the person, confirms a brief, and finds a commission by a prefix", async () => {
    const brief = { brief: { title: "Dark mode", goal: "", requirements: [], acceptance: [], constraints: [], outOfScope: [] }, roles: [], rounds: 1, planApproval: false, tasks: [], at: "", confirmed: false };
    const { run, sent } = harness({ leads: [lead({ pendingBrief: brief }), lead({ terminalId: "term_zzz", ended: true })] });
    expect((await run("say", "term_ab", "Keep", "it", "simple")).isError).toBe(false);
    expect(sent).toEqual([["term_abc123", "Keep it simple"]]);
    expect((await run("confirm", "term_abc")).text).toContain('Confirmed "Dark mode"');
    expect((await run("say", "term_q", "hi")).text).toContain('No task "term_q"');
    // One open commission: no id needed.
    expect((await run("status")).text).toContain("term_abc123");
  });

  it("reports why a brief could not be confirmed and why a commission could not be ended", async () => {
    const brief = { brief: { title: "Dark mode", goal: "", requirements: [], acceptance: [], constraints: [], outOfScope: [] }, roles: [], rounds: 1, planApproval: false, tasks: [], at: "", confirmed: false };
    const error = "Confirmed, but the foreman's terminal did not take the kickoff message: open it and tell it to start.";
    const confirm = await harness({ leads: [lead({ pendingBrief: brief })], confirm: { ok: false, notified: false, error } }).run("confirm", "term_abc");
    expect(confirm).toMatchObject({ isError: true });
    expect(confirm.text).toContain(error);
    const end = await harness({ leads: [lead()], end: { ok: false, error: "That session has already ended." } }).run("end", "term_abc");
    expect(end).toMatchObject({ isError: true });
    expect(end.text).toContain("That session has already ended.");
  });

  it("lists commissions and projects, and explains itself", async () => {
    const { run } = harness({ leads: [lead()] });
    expect((await run("commissions")).text).toContain("term_abc123  web · auto · working · /code/app");
    expect((await run("projects")).text).toContain("project preset docs (.agents/teams/docs.team.json) · solo");
    expect((await run("help")).text).toContain("atelier start <path>");
    expect((await run("nonsense")).isError).toBe(true);
  });
});

describe("saving presets from a project preset", () => {
  /** The plugin's preset API over an Orca storage in memory, and a command run from a project folder. */
  const setup = () => {
    const storage = new Map<string, unknown>();
    const orca = { storage: { get: async (key: string) => storage.get(key) ?? null, set: async (key: string, value: unknown) => void storage.set(key, value) } } as unknown as OrcaWorker;
    const api = createApi({ adapter: { orca } as unknown as OrcaAdapter, store: null as unknown as Store, settings: async () => ({ language: "auto", directive: true, defaultTeam: "", maxHands: 4 }), locale: () => "en", problems: () => [] });
    const dir = mkdtempSync(join(tmpdir(), "ens-presets-"));
    const deps = { api, lastReply: async () => null, send: async () => false, state: () => null, workspaces: async () => [] } as unknown as ClientDeps;
    const run = (command: string, ...args: string[]) => handleClient({ command, input: { args }, terminalId: null, workspaceId: null, userDataPath: null, cwd: dir, client: true }, deps);
    const write = (name: string, team: unknown) => writeFileSync(join(dir, name), JSON.stringify(team));
    return { api, dir, run, write };
  };
  const fileTeam = {
    version: 1,
    name: "web",
    mode: "team",
    lead: { agent: "claude", model: "opus" },
    roles: [{ name: "api", agent: "codex", model: "gpt-5.5", folders: ["server"], instructions: "Owns the API." }],
    candidates: [{ name: "fast", agent: "claude", model: "haiku", notes: "Small edits." }],
    preset: { id: "p-old", name: "old" },
  };

  it("saves a valid project preset, relative to the folder the command ran in or absolute, without the preset it came from", async () => {
    const { api, dir, run, write } = setup();
    write("web.team.json", fileTeam);
    const saved = await run("presets", "save", "web.team.json");
    expect(saved.isError).toBe(false);
    expect(saved.text).toMatch(/^Saved the preset "web" \(p-[0-9a-f]{8}\)\./);
    const [preset] = await api.presets();
    expect(preset!.team).toMatchObject({ name: "web", mode: "team", roles: [{ name: "api", folders: ["server"] }], candidates: [{ name: "fast" }] });
    expect(preset!.team.preset).toBeUndefined();
    // An unnamed preset is named after its file; --name names it otherwise.
    write("docs.team.json", { ...fileTeam, name: "" });
    expect((await run("presets", "save", join(dir, "docs.team.json"))).text).toContain('Saved the preset "docs"');
    expect((await run("presets", "save", "docs.team.json", "--name", "Docs crew")).text).toContain('Saved the preset "Docs crew"');
    expect((await api.presets()).map((entry) => entry.team.name)).toEqual(["web", "docs", "Docs crew"]);
  });

  it("leaves out the fixed roles with --no-roles, and refuses a preset that has nothing left", async () => {
    const { api, run, write } = setup();
    write("web.team.json", fileTeam);
    const saved = await run("presets", "save", "web.team.json", "--no-roles", "--name", "Web pool");
    expect(saved.text).toContain('Saved the preset "Web pool"');
    expect(saved.text).toContain("without its 1 fixed role");
    expect((await api.presets())[0]!.team).toMatchObject({ roles: [], candidates: [{ name: "fast" }] });
    write("roles.team.json", { ...fileTeam, name: "roles only", candidates: [] });
    const refused = await run("presets", "save", "roles.team.json", "--no-roles");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("a preset needs at least one role or one candidate worker");
    expect(await api.presets()).toHaveLength(1);
  });

  it("updates the preset of the same name, in any case, instead of adding a second", async () => {
    const { api, run, write } = setup();
    write("web.team.json", fileTeam);
    await run("presets", "save", "web.team.json");
    const [first] = await api.presets();
    write("web.team.json", { ...fileTeam, name: "WEB", mode: "delegation" });
    const updated = await run("presets", "save", "web.team.json");
    expect(updated.text).toContain(`Updated the preset "WEB" (${first!.id})`);
    expect((updated.data as { preset: { updated: boolean } }).preset.updated).toBe(true);
    const presets = await api.presets();
    expect(presets.map((entry) => [entry.id, entry.team.name, entry.team.mode])).toEqual([[first!.id, "WEB", "delegation"]]);
  });

  it("refuses an invalid or unreadable file with the schema's errors, and saves nothing", async () => {
    const { api, dir, run, write } = setup();
    write("bad.team.json", { ...fileTeam, lead: { model: "opus" }, mode: "solo" });
    const bad = await run("presets", "save", "bad.team.json");
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain(`${join(dir, "bad.team.json")} is not a valid project preset:`);
    expect(bad.text).toContain("  - mode:");
    expect(bad.text).toContain("  - lead.agent:");
    write("twice.team.json", { ...fileTeam, roles: [fileTeam.roles[0], fileTeam.roles[0]] });
    expect((await run("presets", "save", "twice.team.json")).text).toContain('  - roles.1.name: duplicate role name "api"');
    writeFileSync(join(dir, "broken.team.json"), "{ not json");
    expect((await run("presets", "save", "broken.team.json")).text).toContain("project preset file is not valid JSON");
    expect((await run("presets", "save", "missing.team.json")).text).toContain("Can't read the project preset");
    expect((await run("presets", "save")).text).toContain("Usage");
    expect(await api.presets()).toEqual([]);
  });

  it("deletes a preset named in full or by id, never by a start of its name", async () => {
    const { api, run, write } = setup();
    write("web.team.json", fileTeam);
    await run("presets", "save", "web.team.json");
    await run("presets", "save", "web.team.json", "--name", "Web pool");
    const pool = (await api.presets()).find((entry) => entry.team.name === "Web pool")!;
    expect((await run("presets", "rm", "we")).text).toContain('No preset "we" (name it in full, or by id)');
    expect((await run("presets", "rm", "WEB")).text).toContain('Deleted the preset "web"');
    expect((await run("presets", "rm", pool.id)).text).toContain(`Deleted the preset "Web pool" (${pool.id})`);
    expect(await api.presets()).toEqual([]);
    expect((await run("presets", "drop", "x")).isError).toBe(true);
  });
});

describe("the command installed in ~/.local/bin", () => {
  it("runs the atelier of the plugin Orca runs now, with its socket and Node", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync, rmSync, statSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { execFileSync } = await import("node:child_process");
    const { installClientCommand, writeCurrent, removeCurrent, currentFile } = await import("../src/worker/client-install");
    const home = mkdtempSync(join(tmpdir(), "ens-home-"));
    try {
      const installed = installClientCommand(home);
      expect(statSync(installed).mode & 0o777).toBe(0o755);
      // No plugin running: a clear error.
      expect(() => execFileSync("/bin/sh", [installed, "commissions"], { env: { HOME: home, PATH: "/usr/bin:/bin" }, stdio: "pipe" })).toThrow();
      // A plugin folder whose atelier prints what it got.
      const root = join(home, "plugin dir");
      mkdirSync(join(root, "bin"), { recursive: true });
      writeFileSync(join(root, "bin", "atelier"), '#!/bin/sh\necho "$ATELIER_SOCKET|$AGENT_TEAM_NODE|$*"\n', { mode: 0o755 });
      writeCurrent(home, { socket: "/tmp/x.sock", pluginRoot: root, node: "/Apps/Orca", pid: 4242 });
      expect(statSync(currentFile(home)).mode & 0o777).toBe(0o600);
      const out = execFileSync("/bin/sh", [installed, "start", "/code/app", "Add dark mode"], { env: { HOME: home, PATH: "/usr/bin:/bin" } }).toString();
      expect(out.trim()).toBe("/tmp/x.sock|/Apps/Orca|start /code/app Add dark mode");
      // Only the process that wrote it removes it.
      removeCurrent(home, 1);
      expect(statSync(currentFile(home)).isFile()).toBe(true);
      removeCurrent(home, 4242);
      expect(() => statSync(currentFile(home))).toThrow();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
