// Presets and Start (1.0): the commission kinds as cards, and the one way a browser or the phone starts a commission.
// Built by the worker (api.presetCards, api.commission); drawn by src/ui/shop/presets.tsx and start.tsx. Stored data
// keeps its names: a preset is still a `Team` in storage, a project preset a `.team.json` file, the modes `team` and
// `delegation`.
import type { PromptLanguage, TeamMode } from "./modes";

/** The modes in the shop's words: hands share a bench (team mode) or work solo and report (delegation). */
export type ModeWord = "auto" | "shared" | "solo" | "none";
const TO_WORD: Record<TeamMode, ModeWord> = { auto: "auto", team: "shared", delegation: "solo", none: "none" };
const TO_MODE: Record<ModeWord, TeamMode> = { auto: "auto", shared: "team", solo: "delegation", none: "none" };
export const modeWord = (mode: TeamMode): ModeWord => TO_WORD[mode];
/** The stored mode a word names, or null for anything else. */
export const modeOfWord = (word: unknown): TeamMode | null => (typeof word === "string" && Object.hasOwn(TO_MODE, word) ? TO_MODE[word as ModeWord] : null);

export interface PresetHand {
  /** The role's or candidate's name. */
  name: string;
  agent: string;
  model: string | null;
  effort: string | null;
  /** A role with a set job and folders; else a candidate the foreman picks from. */
  fixed: boolean;
}

export interface PresetCard {
  /** What `commission` takes as `preset`: `preset:<id>` for a stored preset, `file:<project>:<file>` for a project's. */
  key: string;
  /** A stored preset (shipped or made by the master), or a `.team.json` in a project's checkout. */
  kind: "preset" | "project";
  /** The project a project preset lives in; null for a stored preset. */
  project: string | null;
  /** The file, for a project preset (`.agents/teams/fix.team.json`); null for a stored one. */
  file: string | null;
  /** The stored preset's id, for edit, rename and delete; null for a project preset. */
  id: string | null;
  name: string;
  goal: string;
  mode: ModeWord;
  language: PromptLanguage | null;
  foreman: { agent: string; model: string | null; effort: string | null };
  hands: PresetHand[];
  /** Nothing to show but its name and why: a stored entry this version of Atelier can't read (it can only be deleted),
   *  or a project file that didn't parse (it can be opened). Its mode, foreman and hands are placeholders. */
  unreadable: boolean;
  /** Why it can't start as it is (checkTeam's errors, or why the file could not be read); empty when it can. */
  problems: string[];
}

export interface StartProject {
  name: string;
  /** A git checkout can start in a new worktree. */
  git: boolean;
}

export interface PresetsView {
  /** Stored presets first (by name), then each project's. */
  presets: PresetCard[];
  /** The projects a commission can start in: local, not hidden, named once. */
  projects: StartProject[];
  at: string;
}

/** The browser's and the phone's way to start a commission: a project Orca knows by name, a preset card's key, the
 *  request as the master wrote it. No paths and no inline team: what runs is a preset the master already has. */
export interface CommissionInput {
  project: string;
  preset: string;
  request: string;
  /** A new worktree of the project, by this name; absent or null: the project's own checkout. */
  worktree?: string | null;
  mode?: ModeWord;
  language?: PromptLanguage;
}

export interface CommissionResult {
  ok: boolean;
  /** The new commission's foreman: its ticket is `c/<leadId>`. */
  leadId?: string;
  error?: string;
}
