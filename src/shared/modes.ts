// Collaboration modes. A preset fixes one in advance or sets "auto", which lets the foreman pick one per request (and then
// keeps it for the whole commission). Each mode is a pattern from the multi-agent catalogue (MA-xx). Stored data and
// code keep the names `team` (a shared bench) and `delegation` (solo); the shop's words are in presets-view.ts.

/** The modes a collaboration run can use. */
export const COLLAB_MODES = ["team", "delegation"] as const;
export type CollabMode = (typeof COLLAB_MODES)[number];

/** What a preset or a commission can be set to: one mode, "auto" to pick one, or "none" for no collaboration. */
export const TEAM_MODES = ["auto", ...COLLAB_MODES, "none"] as const;
export type TeamMode = (typeof TEAM_MODES)[number];

export interface ModeSpec {
  id: CollabMode;
  /** The pattern in the multi-agent catalogue. */
  pattern: string;
  /** The foreman agrees a brief with the user before any hand sees the request. */
  intake: boolean;
  /** Hands read each other's work on a shared board, or only report to the foreman. */
  visibility: "shared" | "isolated";
  /** For the foreman in auto mode: when this mode fits. */
  fit: string;
  /** When it does not fit. */
  unfit: string;
}

export const MODE_SPECS: Record<CollabMode, ModeSpec> = {
  team: {
    id: "team",
    pattern: "MA-08",
    intake: true,
    visibility: "shared",
    fit: "the parts depend on each other and need to be agreed as one subtask (an interface several roles build against, a cross-cutting change, a design several roles review), the requirements are still unclear, or several hypotheses need checking with workers correcting each other",
    unfit: "small or clearly separable work, where every worker reading every post only costs time",
  },
  delegation: {
    id: "delegation",
    pattern: "MA-04",
    intake: false,
    visibility: "isolated",
    fit: "the request splits into subtasks with clear owners that can be done without talking to each other (independent features, research per area, read-only exploration)",
    unfit: "subtasks that must agree on shared details while they are built, or many subtasks writing the same files",
  },
};

/** The mode a commission runs in: the mode auto settled on (locked), else the commission's override, else the preset's mode. */
export function effectiveMode(teamMode: TeamMode, override: TeamMode | null | undefined, locked?: CollabMode | null): TeamMode {
  return locked ?? override ?? teamMode;
}

/** Whether work in `mode` may start when the commission is set to `effective`; "none" starts none. */
export function allowsMode(effective: TeamMode, mode: CollabMode): boolean {
  return effective === "auto" || effective === mode;
}

export function isCollabMode(value: unknown): value is CollabMode {
  return typeof value === "string" && (COLLAB_MODES as readonly string[]).includes(value);
}

export function isTeamMode(value: unknown): value is TeamMode {
  return typeof value === "string" && (TEAM_MODES as readonly string[]).includes(value);
}

/** The command agents run; the plugin puts it on their PATH. */
export const TEAM_BIN = "atelier-team";

/** Foreman commands, as agents type them. */
export const LEAD_TOOLS = {
  status: `${TEAM_BIN} status`,
  role: `${TEAM_BIN} role`,
  hand: `${TEAM_BIN} hand`,
  brief: `${TEAM_BIN} brief`,
  kickoff: `${TEAM_BIN} kickoff`,
  pieces: `${TEAM_BIN} pieces`,
  broadcast: `${TEAM_BIN} broadcast`,
  send: `${TEAM_BIN} send`,
  wait: `${TEAM_BIN} wait`,
  board: `${TEAM_BIN} board`,
  close: `${TEAM_BIN} close`,
  release: `${TEAM_BIN} release`,
  ask: `${TEAM_BIN} ask`,
} as const;

/** Hand commands, as agents type them. */
export const MEMBER_TOOLS = {
  read: `${TEAM_BIN} read`,
  post: `${TEAM_BIN} post`,
  claim: `${TEAM_BIN} claim`,
  piece: `${TEAM_BIN} piece`,
  report: `${TEAM_BIN} report`,
} as const;

/** The atelier-team commands renamed in 1.0, by their old name: an old name fails with a message naming the new one. */
export const RENAMED_COMMANDS: Readonly<Record<string, string>> = { delegate: "hand", tasks: "pieces", task: "piece" };
/** The mode words renamed in 1.0 (still the stored names of the modes), by their old name. */
export const RENAMED_MODE_WORDS: Readonly<Record<string, string>> = { team: "shared", delegation: "solo" };
/** The new name of an old one in `table`, else null. Own keys only, so a word like "constructor" is no old name. */
export const renamedName = (table: Readonly<Record<string, string>>, old: string): string | null => (Object.hasOwn(table, old) ? table[old]! : null);

/** Prefix of every message the plugin types into an agent, so they can be told from the user's own. */
export const PLUGIN_MESSAGE_PREFIX = "[atelier]";
/** Plugin messages from before the rename to Atelier start with this. */
export const LEGACY_MESSAGE_PREFIX = "[atelier-team]";

/** Languages the plugin writes agent instructions in; the agents reply in it too. */
export const PROMPT_LANGUAGES = ["zh", "en"] as const;
export type PromptLanguage = (typeof PROMPT_LANGUAGES)[number];

/** The prompt language for an app locale such as `zh-CN`: Chinese for Chinese, else English. */
export function languageFromLocale(locale: string | null | undefined): PromptLanguage {
  return (locale ?? "").toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function isPromptLanguage(value: unknown): value is PromptLanguage {
  return typeof value === "string" && (PROMPT_LANGUAGES as readonly string[]).includes(value);
}
