// Teams: files in the project (`.agents/teams/*.team.json`) and presets in the plugin's storage.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { toJson } from "../shared/json";
import { checkTeam, newPresetId, parseTeam, PresetSchema, serializeTeam, teamFileName, teamTitle, TEAM_SUFFIX, TEAMS_DIR, type Preset, type Team } from "../shared/team";
import type { OrcaWorker } from "./adapter";
import { errorCode } from "./tailnet";
import type { LeadSession, TeamSource } from "./store";

export interface TeamFile {
  /** Relative to the workspace root, such as `.agents/teams/web.team.json`. */
  file: string;
  title: string;
  team: Team | null;
  errors: string[];
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The team files in a checkout. A checkout without the folder has none; a folder or file that can't be read is listed
 *  with why, so it shows as a preset that can't start instead of vanishing. */
export async function teamFiles(root: string): Promise<TeamFile[]> {
  const dir = join(root, TEAMS_DIR);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    return [{ file: TEAMS_DIR, title: TEAMS_DIR, team: null, errors: [`could not read ${TEAMS_DIR}: ${reason(error)}`] }];
  }
  const files: TeamFile[] = [];
  for (const name of names.filter((entry) => entry.endsWith(TEAM_SUFFIX)).sort()) {
    const file = `${TEAMS_DIR}/${name}`;
    const title = name.slice(0, -TEAM_SUFFIX.length);
    let text: string;
    try {
      text = await readFile(join(dir, name), "utf8");
    } catch (error) {
      files.push({ file, title, team: null, errors: [`could not read ${file}: ${reason(error)}`] });
      continue;
    }
    const parsed = parseTeam(text);
    files.push(parsed.ok ? { file, title: teamTitle(parsed.team, file), team: parsed.team, errors: [] } : { file, title, team: null, errors: parsed.errors });
  }
  return files;
}

/**
 * Keeps preset edit files (under `.agents/runs/`) out of git, by writing `.agents/.gitignore`
 * when the checkout has none; an existing one, which the project may track, is left alone. Team files are shared.
 */
export async function ensureIgnored(root: string): Promise<void> {
  const ignore = join(root, ".agents", ".gitignore");
  if (!existsSync(ignore)) await writeFile(ignore, "# Atelier plugin: preset edits are local; team files are shared.\nruns/\n").catch(() => undefined);
}

/** Writes a team into a checkout; a new file gets a name from the team's title. Returns the relative path. */
export async function saveTeamFile(root: string, team: Team, file?: string): Promise<string> {
  const checked = checkTeam(team);
  if (!checked.ok) throw new Error(checked.errors.join("\n"));
  await mkdir(join(root, TEAMS_DIR), { recursive: true });
  await ensureIgnored(root);
  let relative = file;
  if (!relative) {
    const base = teamFileName(teamTitle(checked.team));
    relative = `${TEAMS_DIR}/${base}`;
    for (let index = 2; existsSync(join(root, relative)); index += 1) relative = `${TEAMS_DIR}/${base.slice(0, -TEAM_SUFFIX.length)}-${index}${TEAM_SUFFIX}`;
  }
  await writeFile(join(root, relative), serializeTeam(checked.team));
  return relative;
}

// ----- Presets

const PRESETS_KEY = "presets";

export async function readPresets(orca: OrcaWorker): Promise<Preset[]> {
  const value = await orca.storage.get(PRESETS_KEY).catch(() => null);
  const list = Array.isArray(value) ? value : [];
  return list.flatMap((entry) => {
    const parsed = PresetSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

export async function writePresets(orca: OrcaWorker, presets: readonly Preset[]): Promise<void> {
  await orca.storage.set(PRESETS_KEY, toJson(presets.map((preset) => PresetSchema.parse(preset))));
}

/** Preset changes waiting their turn: each one reads the list it changes inside the queue, so none overwrites another. */
let presetQueue: Promise<unknown> = Promise.resolve();

/**
 * Changes the presets one change at a time: `change` gets the stored list and returns the list to store (null: no
 * write) and what the caller gets back. Every preset write goes through here (the panel, the CLI, an editor's save).
 */
export function updatePresets<T>(orca: OrcaWorker, change: (list: Preset[]) => { presets: Preset[] | null; result: T }): Promise<T> {
  const next = presetQueue.catch(() => undefined).then(async () => {
    const { presets, result } = change(await readPresets(orca));
    if (presets) await writePresets(orca, presets);
    return result;
  });
  presetQueue = next;
  return next;
}

// ----- Presets shipped with the plugin

const SEEDED_KEY = "seededPresets";

/**
 * Adds each preset shipped in `folder` (the plugin's `presets/`) once. A shipped preset the user later deletes is not
 * added again; one whose name a stored preset already has is left out for good, so the user's own preset wins.
 */
export async function seedPresets(orca: OrcaWorker, folder: string): Promise<{ added: string[]; skipped: string[] }> {
  const stored = await orca.storage.get(SEEDED_KEY).catch(() => null);
  const seeded = new Set(Array.isArray(stored) ? stored.filter((entry): entry is string => typeof entry === "string") : []);
  const shipped: Team[] = [];
  for (const name of (await readdir(folder).catch(() => [] as string[])).filter((entry) => entry.endsWith(TEAM_SUFFIX)).sort()) {
    const parsed = parseTeam(await readFile(join(folder, name), "utf8").catch(() => ""));
    if (parsed.ok && !seeded.has(teamTitle(parsed.team))) shipped.push(parsed.team);
  }
  if (!shipped.length) return { added: [], skipped: [] };
  const outcome = await updatePresets(orca, (list) => {
    const taken = new Set(list.map((preset) => teamTitle(preset.team).toLowerCase()));
    const added = shipped.filter((team) => !taken.has(teamTitle(team).toLowerCase()));
    const skipped = shipped.filter((team) => taken.has(teamTitle(team).toLowerCase())).map((team) => teamTitle(team));
    const now = new Date().toISOString();
    return {
      presets: added.length ? [...list, ...added.map((team) => ({ id: newPresetId(), team, updatedAt: now }))] : null,
      result: { added: added.map((team) => teamTitle(team)), skipped },
    };
  });
  await orca.storage.set(SEEDED_KEY, [...seeded, ...outcome.added, ...outcome.skipped]);
  return outcome;
}

/**
 * A lead's team: its file read again (so edits apply) from the folder it was found in at start, else from the
 * session's folder; its preset; else the copy taken when it started.
 */
export async function teamOfLead(orca: OrcaWorker, lead: LeadSession): Promise<{ team: Team; source: string }> {
  const source: TeamSource = lead.source;
  if (source.kind === "file") {
    const parsed = parseTeam(await readFile(join(source.root ?? lead.path, source.file), "utf8").catch(() => ""));
    if (parsed.ok) return { team: parsed.team, source: source.file };
    return { team: lead.team, source: `${source.file} (unreadable now; using the copy taken when the commission started)` };
  }
  if (source.kind === "preset") {
    const preset = (await readPresets(orca)).find((entry) => entry.id === source.presetId);
    if (preset) return { team: { ...preset.team, preset: { id: preset.id, name: teamTitle(preset.team) } }, source: `the preset "${teamTitle(preset.team)}"` };
    return { team: lead.team, source: "a preset that was deleted (using the copy taken when the commission started)" };
  }
  return { team: lead.team, source: "the preset chosen when the commission started" };
}

/** The team a native `@atelier` start names: a team file of the checkout or a preset by title, else the only or default
 *  one. `problem`: the named project preset exists but can't be used, and why. */
export async function resolveNamedTeam(orca: OrcaWorker, root: string, name: string, defaultTeam: string): Promise<{ team: Team; source: TeamSource } | { problem: string } | null> {
  const all = await teamFiles(root);
  const files = all.filter((entry) => entry.team);
  const presets = await readPresets(orca);
  const wanted = (name || defaultTeam).trim().toLowerCase();
  const match = (title: string, file?: string) => title.toLowerCase() === wanted || (file ?? "").toLowerCase().endsWith(`/${wanted}${TEAM_SUFFIX}`);
  if (wanted) {
    // A named project preset that can't be read or checked is reported with why, not passed over for another.
    const named = all.find((entry) => match(entry.title, entry.file));
    if (named && !named.team) return { problem: `The project preset ${named.file} can't be used: ${named.errors.join("; ")}` };
    const file = files.find((entry) => match(entry.title, entry.file));
    if (file) return { team: file.team!, source: { kind: "file", file: file.file } };
    const preset = presets.find((entry) => match(teamTitle(entry.team)) || entry.id === wanted);
    if (preset) return { team: { ...preset.team, preset: { id: preset.id, name: teamTitle(preset.team) } }, source: { kind: "preset", presetId: preset.id } };
    if (name) return null;
  }
  if (files.length === 1) return { team: files[0]!.team!, source: { kind: "file", file: files[0]!.file } };
  if (!files.length && presets.length === 1) return { team: { ...presets[0]!.team, preset: { id: presets[0]!.id, name: teamTitle(presets[0]!.team) } }, source: { kind: "preset", presetId: presets[0]!.id } };
  return null;
}
