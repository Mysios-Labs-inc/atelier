import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { CommissionInput } from "../src/shared/presets-view";
import { blankTeam, TEAMS_DIR, type Preset, type Team } from "../src/shared/team";
import type { ProjectView, StartInput } from "../src/shared/views";
import { createCommission, MAX_REQUEST_CHARS } from "../src/worker/commission";
import type { UnreadablePreset } from "../src/worker/teams";

const T0 = "2026-12-01T10:00:00.000Z";

const team = (name: string, over: Partial<Team> = {}): Team => ({
  ...blankTeam(name),
  goal: `the ${name} work`,
  lead: { agent: "omp", model: "anthropic/claude-opus-5-5", effort: "high" },
  roles: [{ name: "api", agent: "omp", model: "anthropic/claude-haiku-5-5", effort: undefined, folders: [], instructions: "Writes the api." }],
  candidates: [{ name: "reader", agent: "claude", model: undefined, effort: undefined, notes: "Reads and reviews." }],
  ...over,
});
const stored = (id: string, name: string, over: Partial<Team> = {}): Preset => ({ id, team: team(name, over), updatedAt: T0 });

let root: string;
let starts: StartInput[];
let logs: string[];
let presets: Preset[];
let unreadable: UnreadablePreset[];
let projects: ProjectView[];
let gate: Promise<void> | null;
/** Called when a start begins, before it waits on `gate`. */
let entered: (() => void) | null;

function projectDir(name: string, files: Record<string, string | Team> = {}): string {
  const path = join(root, name);
  mkdirSync(join(path, TEAMS_DIR), { recursive: true });
  for (const [file, content] of Object.entries(files)) writeFileSync(join(path, TEAMS_DIR, `${file}.team.json`), typeof content === "string" ? content : JSON.stringify(content));
  return path;
}
const view = (name: string, path: string, kind: "git" | "folder" = "git"): ProjectView => ({ id: `id-${name}`, name, path, kind, hostId: "local", teams: [] });

function build() {
  return createCommission({
    presets: async () => ({ presets, unreadable }),
    projects: async () => projects,
    start: async (input) => {
      starts.push(input);
      entered?.();
      if (gate) await gate;
      return { terminalId: "term_foreman" };
    },
    foremanSince: () => null,
    log: (message) => logs.push(message),
  });
}

const ask = (over: Partial<CommissionInput> = {}): CommissionInput => ({ project: "web", preset: "preset:p1", request: "Fix the login bug", ...over });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atelier-presets-"));
  starts = [];
  logs = [];
  gate = null;
  entered = null;
  presets = [stored("p1", "Fix"), stored("p0", "Audit", { mode: "delegation" })];
  unreadable = [];
  projects = [view("web", projectDir("web", { release: team("Release", { mode: "team", language: "zh" }), broken: "{ not json" })), view("notes", projectDir("notes"), "folder")];
});

describe("the preset cards", () => {
  it("lists stored presets by name, then each project's files, with the shop's words", async () => {
    const { presets: cards, projects: startable } = await build().presetCards();
    expect(cards.map((card) => card.key)).toEqual(["preset:p0", "preset:p1", `file:web:${TEAMS_DIR}/broken.team.json`, `file:web:${TEAMS_DIR}/release.team.json`]);
    const [audit, fix, , release] = cards;
    expect(audit).toMatchObject({ kind: "preset", project: null, file: null, id: "p0", name: "Audit", mode: "solo", problems: [] });
    expect(fix).toMatchObject({ name: "Fix", goal: "the Fix work", mode: "auto", foreman: { agent: "omp", model: "anthropic/claude-opus-5-5", effort: "high" } });
    expect(fix!.hands).toEqual([
      { name: "api", agent: "omp", model: "anthropic/claude-haiku-5-5", effort: null, fixed: true },
      { name: "reader", agent: "claude", model: null, effort: null, fixed: false },
    ]);
    expect(release).toMatchObject({ kind: "project", project: "web", file: `${TEAMS_DIR}/release.team.json`, id: null, name: "Release", mode: "shared", language: "zh" });
    expect(startable).toEqual([{ name: "web", git: true }, { name: "notes", git: false }]);
  });

  it("shows a stored preset this version can't read, says why, and won't start it", async () => {
    unreadable = [{ id: "p9", name: "Future", why: "team.version: Invalid literal value, expected 1", entry: { id: "p9" } }];
    const card = (await build().presetCards()).presets.find((entry) => entry.key === "preset:p9");
    expect(card).toMatchObject({ kind: "preset", id: "p9", name: "Future", unreadable: true });
    expect(card!.problems[0]).toContain("team.version");
    expect(await build().commission(ask({ preset: "preset:p9" }))).toMatchObject({ ok: false, error: expect.stringContaining("can't start") });
    expect(starts).toEqual([]);
  });

  it("shows why a project file can't start, and leaves out projects whose name is not unique", async () => {
    projects.push(view("web", projectDir("web-copy")));
    const cards = (await build().presetCards()).presets;
    const broken = cards.find((card) => card.file?.endsWith("broken.team.json"));
    expect(broken!.problems.length).toBeGreaterThan(0);
    // Nothing was read from it: the card must not pass off the defaults ("auto", no hands) as its own.
    expect(broken!.unreadable).toBe(true);
    expect(cards.filter((card) => card.kind === "project" && card !== broken).every((card) => !card.unreadable)).toBe(true);
    expect((await build().presetCards()).projects.map((entry) => entry.name)).toEqual(["notes"]);
  });
});

describe("starting a commission", () => {
  it("starts a stored preset in the project's own checkout", async () => {
    expect(await build().commission(ask({ request: "  Fix the login bug \n" }))).toEqual({ ok: true, leadId: "term_foreman" });
    expect(starts).toEqual([{ team: { kind: "preset", presetId: "p1" }, request: "Fix the login bug", workspacePath: projects[0]!.path }]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("web");
    expect(logs[0]).toContain("preset:p1");
    expect(logs[0]).not.toContain("login");
  });

  it("starts a project preset from the project's checkout", async () => {
    const key = `file:web:${TEAMS_DIR}/release.team.json`;
    expect((await build().commission(ask({ preset: key, language: "zh" }))).ok).toBe(true);
    expect(starts[0]).toMatchObject({ team: { kind: "file", file: `${TEAMS_DIR}/release.team.json`, root: projects[0]!.path }, workspacePath: projects[0]!.path, language: "zh" });
  });

  it("starts in a new worktree of a git project", async () => {
    expect((await build().commission(ask({ worktree: "fix/login-2" }))).ok).toBe(true);
    expect(starts[0]).toMatchObject({ projectPath: projects[0]!.path, newWorkspace: { name: "fix/login-2" } });
    expect(starts[0]).not.toHaveProperty("workspacePath");
  });

  it("turns the shop's mode words into the stored modes", async () => {
    const commissions = build();
    await commissions.commission(ask({ mode: "shared" }));
    await commissions.commission(ask({ mode: "solo", request: "Another" }));
    expect(starts.map((input) => input.mode)).toEqual(["team", "delegation"]);
  });

  it("starts one commission for two taps on the same request, and one again after it has started", async () => {
    let release!: () => void;
    gate = new Promise<void>((resolve) => (release = resolve));
    const commissions = build();
    // The second tap comes once the first is inside its start, whatever the file reads before it took.
    const inside = new Promise<void>((resolve) => (entered = resolve));
    const first = commissions.commission(ask());
    await inside;
    entered = null;
    const second = await commissions.commission(ask());
    expect(second.ok).toBe(false);
    expect(second.error).toMatch(/already starting/);
    // A different request is another commission.
    const other = commissions.commission(ask({ request: "Something else" }));
    release();
    expect(await first).toEqual({ ok: true, leadId: "term_foreman" });
    expect((await other).ok).toBe(true);
    expect(starts).toHaveLength(2);
    gate = null;
    expect((await commissions.commission(ask())).ok).toBe(true);
  });

  it("names the foreman that started anyway when the start fails after launching it", async () => {
    const commissions = createCommission({ presets: async () => ({ presets, unreadable }), projects: async () => projects, start: async () => Promise.reject(new Error("the index could not be written")), foremanSince: (_, path) => (path === projects[0]!.path ? "term_late" : null), log: () => undefined });
    const result = await commissions.commission(ask());
    expect(result).toMatchObject({ ok: false, leadId: "term_late" });
    expect(result.error).toMatch(/its orchestrator is running: open its task/);
  });

  it("drops control characters from the request before it reaches a terminal, a carriage return among them", async () => {
    await build().commission(ask({ request: "Fix\u001b[2Jthe login\u0007 bug\r\nfast\rnow\u009b2J" }));
    expect(starts[0]!.request).toBe("Fix[2Jthe login bug\nfast\nnow2J");
  });

  it("names a foreman running in a new worktree after its start failed", async () => {
    const commissions = createCommission({ presets: async () => ({ presets, unreadable }), projects: async () => projects, start: async () => Promise.reject(new Error("timed out")), foremanSince: (_, path) => (path === projects[0]!.path ? "term_wt" : null), log: () => undefined });
    expect(await commissions.commission(ask({ worktree: "fix/login" }))).toMatchObject({ ok: false, leadId: "term_wt" });
  });

  it("refuses a worktree name git refuses, a leading dot among them", async () => {
    expect((await build().commission(ask({ worktree: ".hidden" }))).error).toMatch(/no leading dash, slash or dot/);
    expect(starts).toEqual([]);
  });

  it("shows a team file it can't read as a preset that can't start, saying why", async () => {
    mkdirSync(join(projects[0]!.path, TEAMS_DIR, "dir.team.json"));
    const card = (await build().presetCards()).presets.find((entry) => entry.file?.endsWith("dir.team.json"));
    expect(card?.problems[0]).toMatch(/could not read \.agents\/teams\/dir\.team\.json: EISDIR/);
  });

  it("says why a start failed and lets the master try again", async () => {
    const commissions = createCommission({ presets: async () => ({ presets, unreadable }), projects: async () => projects, start: async () => Promise.reject(new Error("Orca is not running.")), foremanSince: () => null, log: (message) => logs.push(message) });
    const result = await commissions.commission(ask());
    // No foreman found: the reason, and where to look in case one did open.
    expect(result).toEqual({ ok: false, error: "The task could not start: Orca is not running. If an orchestrator did open, it shows on the Agents page: check there before trying again." });
    expect((await commissions.commission(ask())).error).not.toMatch(/already starting/);
  });
});

describe("what a commission refuses", () => {
  const refused = async (input: Partial<CommissionInput>, pattern: RegExp) => {
    const result = await build().commission(ask(input));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(pattern);
    expect(starts).toEqual([]);
  };

  it("an unknown project, and one whose name two projects share", async () => {
    await refused({ project: "nowhere" }, /no local project called "nowhere"/);
    projects.push(view("web", projectDir("web-copy")));
    await refused({ project: "web" }, /2 projects are called "web"/);
  });

  it("an unknown preset, a project's file in another project, and a preset with problems", async () => {
    await refused({ preset: "preset:gone" }, /no preset preset:gone/);
    await refused({ preset: `file:web:${TEAMS_DIR}/release.team.json`, project: "notes" }, /no preset/);
    await refused({ preset: `file:web:${TEAMS_DIR}/broken.team.json` }, /can't start as it is/);
  });

  it("an empty request and a huge one", async () => {
    await refused({ request: "  \n " }, /request is empty/);
    await refused({ request: "x".repeat(MAX_REQUEST_CHARS + 1) }, /most a task takes is 20000/);
    expect((await build().commission(ask({ request: "x".repeat(MAX_REQUEST_CHARS) }))).ok).toBe(true);
  });

  it("a bad worktree name, and a worktree in a project that is not git", async () => {
    for (const name of ["", "  ", "a b", "../x", "feat..x", "-x", "x/", "a.lock", "é", "x".repeat(101)]) await refused({ worktree: name }, /worktree|branch/);
    await refused({ project: "notes", worktree: "fix-login" }, /not a git project/);
  });

  it("a mode or a language that is not one of the choices", async () => {
    await refused({ mode: "team" as never }, /no mode "team"/);
    await refused({ language: "fr" as never }, /no language "fr"/);
  });
});
