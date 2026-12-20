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

/** A stored entry this version of Atelier can't read. It is written back as it is on every change, so no change loses
 *  it, and the Presets screen lists it with why. */
export interface UnreadablePreset {
  id: string | null;
  name: string | null;
  why: string;
  entry: unknown;
}

const textField = (entry: unknown, key: string): string | null => {
  if (!entry || typeof entry !== "object" || !(key in entry)) return null;
  const value: unknown = Reflect.get(entry, key);
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

/**
 * Everything stored under the presets key. A storage read that fails rejects: taken as "no presets", the screens would
 * show none and the next change (a save, a rename, the shipped presets added at start) would write the list back
 * without them.
 */
export async function readPresetStore(orca: OrcaWorker): Promise<{ presets: Preset[]; unreadable: UnreadablePreset[] }> {
  let value: unknown;
  try {
    value = await orca.storage.get(PRESETS_KEY);
  } catch (error) {
    throw new Error(`Could not read the stored presets: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (value === null || value === undefined) return { presets: [], unreadable: [] };
  if (!Array.isArray(value)) throw new Error("The stored presets are not a list, so Atelier leaves them as they are and changes none.");
  const presets: Preset[] = [];
  const unreadable: UnreadablePreset[] = [];
  for (const entry of value) {
    const parsed = PresetSchema.safeParse(entry);
    if (parsed.success) {
      presets.push(parsed.data);
      continue;
    }
    const issue = parsed.error.issues[0];
    const team: unknown = entry && typeof entry === "object" && "team" in entry ? Reflect.get(entry, "team") : null;
    unreadable.push({
      id: textField(entry, "id"),
      name: textField(team, "name"),
      why: issue ? `${issue.path.join(".") || "the entry"}: ${issue.message}` : "it does not match a preset",
      entry,
    });
  }
  return { presets, unreadable };
}

/** The stored presets this version can read; rejects when storage can't be read (see readPresetStore). */
export async function readPresets(orca: OrcaWorker): Promise<Preset[]> {
  return (await readPresetStore(orca)).presets;
}

/** The stored presets, or why storage could not be read: for the places that go on without them and say why. */
export function readPresetsOrProblem(orca: OrcaWorker): Promise<{ presets: Preset[]; unreadable: UnreadablePreset[]; problem: string | null }> {
  return readPresetStore(orca).then(
    (stored) => ({ ...stored, problem: null }),
    (error: unknown) => ({ presets: [], unreadable: [], problem: error instanceof Error ? error.message : String(error) }),
  );
}

/** Why a stored entry this version can't read was not used. */
export const cannotRead = (entry: UnreadablePreset) => `This version of Atelier can't read the stored preset "${entry.name ?? entry.id ?? "unnamed"}" (${entry.why})`;

export async function writePresets(orca: OrcaWorker, presets: readonly Preset[]): Promise<void> {
  await orca.storage.set(PRESETS_KEY, toJson(presets.map((preset) => PresetSchema.parse(preset))));
}

/** Preset changes waiting their turn: each one reads the list it changes inside the queue, so none overwrites another. */
let presetQueue: Promise<unknown> = Promise.resolve();

/**
 * Changes the presets one change at a time: `change` gets the stored list and returns the list to store (null: no
 * write) and what the caller gets back. Every preset write goes through here (the panel, the CLI, an editor's save).
 * Entries this version can't read are written back unchanged, except the one whose id is `drop`.
 */
export function updatePresets<T>(orca: OrcaWorker, change: (list: Preset[], unreadable: readonly UnreadablePreset[]) => { presets: Preset[] | null; result: T; drop?: string }): Promise<T> {
  const next = presetQueue.catch(() => undefined).then(async () => {
    const stored = await readPresetStore(orca);
    const { presets, result, drop } = change(stored.presets, stored.unreadable);
    if (presets) {
      const kept = stored.unreadable.filter((entry) => drop === undefined || entry.id !== drop).map((entry) => entry.entry);
      await orca.storage.set(PRESETS_KEY, [...toJson(presets.map((preset) => PresetSchema.parse(preset))), ...kept]);
    }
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
  // Read strictly: taken as "none added yet", a failed read would bring back the shipped presets the user deleted.
  let stored: unknown;
  try {
    stored = await orca.storage.get(SEEDED_KEY);
  } catch (error) {
    throw new Error(`Could not read which shipped presets were already added: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (stored !== null && stored !== undefined && !Array.isArray(stored)) throw new Error("The list of shipped presets already added is not a list, so none is added.");
  const seeded = new Set(Array.isArray(stored) ? stored.filter((entry): entry is string => typeof entry === "string") : []);
  const shipped: Team[] = [];
  for (const name of (await readdir(folder).catch(() => [] as string[])).filter((entry) => entry.endsWith(TEAM_SUFFIX)).sort()) {
    const parsed = parseTeam(await readFile(join(folder, name), "utf8").catch(() => ""));
    if (parsed.ok && !seeded.has(teamTitle(parsed.team))) shipped.push(parsed.team);
  }
  if (!shipped.length) return { added: [], skipped: [] };
  const outcome = await updatePresets(orca, (list, unreadable) => {
    // A stored entry this version can't read still holds its name: no second preset of that name is added.
    const taken = new Set([...list.map((preset) => teamTitle(preset.team).toLowerCase()), ...unreadable.flatMap((entry) => (entry.name ? [entry.name.toLowerCase()] : []))]);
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
    const read = await readPresetsOrProblem(orca);
    if (read.problem) return { team: lead.team, source: `the preset as it was when the commission started (${read.problem})` };
    const preset = read.presets.find((entry) => entry.id === source.presetId);
    if (preset) return { team: { ...preset.team, preset: { id: preset.id, name: teamTitle(preset.team) } }, source: `the preset "${teamTitle(preset.team)}"` };
    const stuck = read.unreadable.find((entry) => entry.id === source.presetId);
    if (stuck) return { team: lead.team, source: `the preset as it was when the commission started (${cannotRead(stuck)})` };
    return { team: lead.team, source: "a preset that was deleted (using the copy taken when the commission started)" };
  }
  return { team: lead.team, source: "the preset chosen when the commission started" };
}

/** The team a native `@atelier` start names: a team file of the checkout or a preset by title, else the only or default
 *  one. `problem`: the named project preset exists but can't be used, and why. */
export async function resolveNamedTeam(orca: OrcaWorker, root: string, name: string, defaultTeam: string): Promise<{ team: Team; source: TeamSource } | { problem: string } | null> {
  const all = await teamFiles(root);
  const files = all.filter((entry) => entry.team);
  const read = await readPresetsOrProblem(orca);
  const presets = read.presets;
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
    // The name may be a stored preset that could not be read: say so rather than starting without it.
    const stuck = read.unreadable.find((entry) => (entry.name !== null && match(entry.name)) || entry.id === wanted);
    if (stuck) return { problem: cannotRead(stuck) };
    if (read.problem) return { problem: read.problem };
    if (name) return null;
  }
  if (files.length === 1) return { team: files[0]!.team!, source: { kind: "file", file: files[0]!.file } };
  if (!files.length && read.problem) return { problem: read.problem };
  if (!files.length && presets.length === 1) return { team: { ...presets[0]!.team, preset: { id: presets[0]!.id, name: teamTitle(presets[0]!.team) } }, source: { kind: "preset", presetId: presets[0]!.id } };
  return null;
}
