// Presets and Start (1.0): the preset cards, and the one call a browser or a phone makes to start a commission.
// The contract is src/shared/presets-view.ts. This file builds the cards from the stored presets and the projects'
// team files, and checks every part of a commission before it reaches the worker's own `start`.
import { createHash } from "node:crypto";
import { isPromptLanguage, type PromptLanguage } from "../shared/modes";
import { modeOfWord, modeWord, type CommissionInput, type CommissionResult, type PresetCard, type PresetHand, type PresetsView, type StartProject } from "../shared/presets-view";
import { teamTitle, type Preset, type Team } from "../shared/team";
import type { ProjectView, StartInput } from "../shared/views";
import { teamFiles, type UnreadablePreset } from "./teams";

export const MAX_REQUEST_CHARS = 20_000;
export const MAX_WORKTREE_CHARS = 100;

export interface CommissionDeps {
  /** The stored presets, and the entries this version can't read; rejects when storage can't be read. */
  presets: () => Promise<{ presets: Preset[]; unreadable: readonly UnreadablePreset[] }>;
  /** Orca's projects; rejects when Orca can't list them (an empty list would read as "no projects"). */
  projects: () => Promise<ProjectView[]>;
  start: (input: StartInput) => Promise<{ terminalId: string }>;
  /** A foreman that started in the project at `path` (its checkout or a new worktree of it) since `sinceMs`, if any:
   *  after a failed start, whether one is running anyway. */
  foremanSince: (sinceMs: number, path: string) => string | null;
  log: (message: string) => void;
}

/** Control characters other than newline and tab, C1 ones included: a request from the phone is typed into a
 *  terminal, where a carriage return would send part of it early. Line ends become newlines first. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

function handsOf(team: Team): PresetHand[] {
  const hand = (entry: { name: string; agent: string; model?: string; effort?: string }, fixed: boolean): PresetHand => ({ name: entry.name, agent: entry.agent, model: entry.model ?? null, effort: entry.effort ?? null, fixed });
  return [...team.roles.map((role) => hand(role, true)), ...team.candidates.map((candidate) => hand(candidate, false))];
}

function cardOf(base: Pick<PresetCard, "key" | "kind" | "project" | "file" | "id">, name: string, team: Team | null, problems: string[], unreadable = false): PresetCard {
  return {
    ...base,
    name,
    goal: team?.goal ?? "",
    mode: modeWord(team?.mode ?? "auto"),
    language: team?.language ?? null,
    foreman: team ? { agent: team.lead.agent, model: team.lead.model ?? null, effort: team.lead.effort ?? null } : { agent: "", model: null, effort: null },
    hands: team ? handsOf(team) : [],
    problems,
    unreadable,
  };
}

/** A git checkout can start in a new worktree. The projects listed here are local, not hidden, and named once. */
export function startProjects(projects: readonly ProjectView[]): StartProject[] {
  const count = new Map<string, number>();
  for (const project of projects) count.set(project.name, (count.get(project.name) ?? 0) + 1);
  return projects.filter((project) => count.get(project.name) === 1).map((project) => ({ name: project.name, git: project.kind === "git" }));
}

export function createCommission(deps: CommissionDeps) {
  /** The cards and the projects they came from, read once: `commission` checks against the same list it starts in. */
  async function snapshot(): Promise<{ view: PresetsView; projects: ProjectView[] }> {
    const [{ presets, unreadable }, projects] = await Promise.all([deps.presets(), deps.projects()]);
    const stored = presets
      .map((preset) => cardOf({ key: `preset:${preset.id}`, kind: "preset", project: null, file: null, id: preset.id }, teamTitle(preset.team), preset.team, []))
      .sort((a, b) => a.name.localeCompare(b.name));
    const cards = [...stored];
    unreadable.forEach((entry, index) => {
      // With no id there is nothing to delete it by: say so rather than offer what can't be done.
      const why = `This version of Atelier can't read this stored preset (${entry.why}). It is kept as it is: ${entry.id ? `update Atelier, or delete it (its id is ${entry.id})` : "update Atelier to use it"}.`;
      cards.push(cardOf({ key: `preset:${entry.id ?? `unreadable-${index}`}`, kind: "preset", project: null, file: null, id: entry.id }, entry.name ?? entry.id ?? "Unnamed preset", null, [why], true));
    });
    for (const project of projects) {
      for (const file of await teamFiles(project.path)) {
        // A file that didn't parse has no mode, foreman or hands: the card shows its name, why, and the file to open.
        cards.push(cardOf({ key: `file:${project.name}:${file.file}`, kind: "project", project: project.name, file: file.file, id: null }, file.title, file.team, file.errors, file.team === null));
      }
    }
    return { view: { presets: cards, projects: startProjects(projects), at: new Date().toISOString() }, projects };
  }

  /** Stored presets first (by name), then each project's files, with why one can't start. */
  async function presetCards(): Promise<PresetsView> {
    return (await snapshot()).view;
  }

  /** Commissions in flight, by project, preset and request: a second tap on the same one starts nothing. */
  const starting = new Set<string>();

  async function commission(input: CommissionInput): Promise<CommissionResult> {
    const fail = (error: string): CommissionResult => ({ ok: false, error });
    if (!input || typeof input !== "object") return fail("Say which project, which preset and what to ask for.");
    const { project: projectName, preset: presetKey, request: asked, worktree, mode: modeInput, language: languageInput } = input;
    if (typeof projectName !== "string" || !projectName) return fail("Say which project to start in.");
    if (typeof presetKey !== "string" || !presetKey) return fail("Say which preset to start with.");

    const { view, projects } = await snapshot();
    const startable = view.projects.find((entry) => entry.name === projectName);
    const named = projects.filter((entry) => entry.name === projectName);
    const project = named[0];
    if (!startable || !project || named.length > 1) {
      return fail(named.length > 1 ? `${named.length} projects are called "${projectName}", so Atelier can't tell which you mean. Rename one in Orca.` : `Orca has no local project called "${projectName}". Pick one from the list.`);
    }

    const card = view.presets.find((entry) => entry.key === presetKey && (entry.kind === "preset" || entry.project === projectName));
    if (!card) return fail(`There is no preset ${presetKey} for ${projectName}: it may have been renamed, deleted or moved.`);
    if (card.problems.length) return fail(`The preset "${card.name}" can't start as it is: ${card.problems.join("; ")}`);

    if (typeof asked !== "string") return fail("Write what you want done.");
    const request = asked.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
    if (!request) return fail("Write what you want done: the request is empty.");
    if (request.length > MAX_REQUEST_CHARS) return fail(`The request is ${request.length} characters; the most a commission takes is ${MAX_REQUEST_CHARS}. Put the long part in a file in the project and point to it.`);

    let wantedWorktree: string | null = null;
    if (worktree !== undefined && worktree !== null) {
      if (typeof worktree !== "string") return fail("The worktree name must be text.");
      const bad = worktreeNameProblem(worktree);
      if (bad) return fail(bad);
      if (!startable.git) return fail(`${projectName} is not a git project, so it can't start in a new worktree. Start in its own folder instead.`);
      wantedWorktree = worktree;
    }

    let mode: StartInput["mode"];
    if (modeInput !== undefined && modeInput !== null) {
      const stored = modeOfWord(modeInput);
      if (!stored) return fail(`There is no mode "${String(modeInput)}": use auto, shared, solo or none.`);
      mode = stored;
    }
    let language: PromptLanguage | undefined;
    if (languageInput !== undefined && languageInput !== null) {
      if (!isPromptLanguage(languageInput)) return fail(`There is no language "${String(languageInput)}": use en or zh.`);
      language = languageInput;
    }

    const team: StartInput["team"] = card.kind === "preset" ? { kind: "preset", presetId: card.id! } : { kind: "file", file: card.file!, root: project.path };
    const lock = createHash("sha256").update(`${projectName}\0${card.key}\0${request}`).digest("hex");
    if (starting.has(lock)) return fail("This commission is already starting. Wait for it to appear on the floor before sending it again.");
    starting.add(lock);
    const since = Date.now();
    try {
      const started = await deps.start({
        team,
        request,
        ...(wantedWorktree ? { projectPath: project.path, newWorkspace: { name: wantedWorktree } } : { workspacePath: project.path }),
        ...(mode ? { mode } : {}),
        ...(language ? { language } : {}),
      });
      deps.log(`commission: started in ${projectName} with ${card.key}${wantedWorktree ? ` in worktree ${wantedWorktree}` : ""}, foreman ${started.terminalId}`);
      return { ok: true, leadId: started.terminalId };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      deps.log(`commission: could not start in ${projectName} with ${card.key}: ${why}`);
      // A foreman whose terminal opened before the failure is running anyway: say so, rather than invite a second one.
      // None found yet: its record may still be on its way, so the master looks before trying again.
      const running = deps.foremanSince(since, project.path);
      return running
        ? { ok: false, leadId: running, error: `The commission did not finish starting (${why}), but its foreman is running: open its ticket before trying again.` }
        : fail(`The commission could not start: ${why} If a foreman did open, it shows on the floor: check there before trying again.`);
    } finally {
      starting.delete(lock);
    }
  }

  return { presetCards, commission };
}

/** Why a name can't be a new worktree's branch (git's rules, kept simple), or null when it can. */
export function worktreeNameProblem(name: string): string | null {
  if (!name.trim()) return "Name the worktree, or leave it out to start in the project's own folder.";
  if (name.length > MAX_WORKTREE_CHARS) return `The worktree name is ${name.length} characters; the most is ${MAX_WORKTREE_CHARS}.`;
  if (!/^[A-Za-z0-9._/-]+$/.test(name)) return `The worktree name "${name}" has a character a branch name can't: use letters, digits, dots, dashes, underscores and slashes.`;
  if (name.includes("..") || name.includes("//") || name.includes("/.") || /^[-/.]|[/.]$|\.lock(\/|$)/.test(name)) return `"${name}" is not a valid branch name: no "..", no leading dash, slash or dot, no trailing dot or slash, no ".lock".`;
  return null;
}
