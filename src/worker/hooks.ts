// Orca's hooks: every agent Orca starts gets the `atelier-team` command on its PATH; a launch the plugin started gets its
// real prompt and, for Claude, its standing instructions as an appended system prompt; and a new agent whose first
// prompt starts with `@atelier` becomes a commission's foreman, which is how a native "new session" turns into a commission.
import { posix, win32 } from "node:path";
import { cliModelArgs } from "../shared/agents";
import { modeOfWord } from "../shared/presets-view";
import { languageFromLocale, PLUGIN_MESSAGE_PREFIX, RENAMED_MODE_WORDS, renamedName, type TeamMode } from "../shared/modes";
import { baseName, ENV, isWslPath } from "../shared/paths";
import { promptsFor } from "../shared/prompts";
import { blankTeam, teamTitle, type Team } from "../shared/team";
import type { OrcaWorker } from "./adapter";
import type { LeadSession, Store, TeamSource } from "./store";
import { resolveNamedTeam } from "./teams";

/** A word of a shell command: its value, and the text it was written as when it comes from the command as given. */
export interface ShellWord {
  value: string;
  source?: string;
}

/**
 * Splits a POSIX shell command into words (quotes and backslashes as a shell reads them), keeping each word's source
 * text: a launch command can be a compound one (Orca starts omp as `printenv … && test -f "$ORCA_OMP_FRESH_CONFIG" && omp
 * --config "$ORCA_OMP_FRESH_CONFIG" …`), whose operators, redirections and expansions must reach the shell as written.
 */
export function shellTokens(command: string): ShellWord[] {
  const words: ShellWord[] = [];
  let current = "";
  let start = -1;
  let quote: "'" | '"' | null = null;
  const end = (at: number) => {
    if (start >= 0) words.push({ value: current, source: command.slice(start, at) });
    current = "";
    start = -1;
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "\\" && index + 1 < command.length && '"\\$`\n'.includes(command[index + 1]!)) current += command[++index];
      else current += char;
    } else if (/\s/.test(char)) {
      end(index);
    } else {
      if (start < 0) start = index;
      if (char === "'" || char === '"') quote = char;
      else if (char === "\\" && index + 1 < command.length) current += command[++index];
      else current += char;
    }
  }
  end(command.length);
  return words;
}

/** Splits a POSIX shell command into words (quotes and backslashes as a shell reads them). */
export function shellWords(command: string): string[] {
  return shellTokens(command).map((word) => word.value);
}

/** Quotes a word for a POSIX shell, as Orca does. */
export function shellQuote(word: string): string {
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

export const LAUNCH_MARKER = /^\[atelier:(L[0-9A-F]{8})\]\n?/;
/** `@atelier [preset] [mode]` on the first line of a new agent's first prompt; the mode is auto, shared, solo or none. */
export const TEAM_DIRECTIVE = /^@atelier(?:[ \t]+([^\n]*))?(?:\n|$)/i;

export function parseDirective(prompt: string): { name: string; mode: TeamMode | null; request: string } | null {
  const match = prompt.match(TEAM_DIRECTIVE);
  if (!match) return null;
  const words = (match[1] ?? "").trim().split(/\s+/).filter(Boolean);
  const last = words.at(-1)?.toLowerCase();
  const mode = last === undefined ? null : modeOfWord(last);
  if (mode) words.pop();
  return { name: words.join(" "), mode, request: prompt.slice(match[0].length).trim() };
}

export interface HookDeps {
  orca: OrcaWorker;
  store: Store;
  pluginRoot: string;
  socket: string;
  nodeBin: string;
  /** The folder whose `atelier-team` agents get on their PATH: the launcher's, which outlives updates (see
   *  team-launcher.ts); this version's own `bin` when unset. */
  teamBinDir?: string;
  settings(): Promise<{ directive: boolean; defaultTeam: string; language: string }>;
  locale(): string;
  /** The platform the worker and its agents run on; the worker's own unless a test sets it. */
  platform?: NodeJS.Platform;
}

/** A workspace id from a hook (`<projectId>::<path>`) as its parts. */
function workspaceParts(workspaceId: string | null): { projectId: string | null; path: string | null } {
  if (!workspaceId) return { projectId: null, path: null };
  const at = workspaceId.indexOf("::");
  return at < 0 ? { projectId: null, path: null } : { projectId: workspaceId.slice(0, at), path: workspaceId.slice(at + 2) };
}

/** The lead session a native `@atelier` start makes, or why it can't. */
export async function nativeLead(deps: HookDeps, input: { terminalId: string; workspaceId: string | null; path: string; agent: string; directive: { name: string; mode: TeamMode | null } }): Promise<{ session: LeadSession; note: string } | null> {
  const settings = await deps.settings();
  const found = await resolveNamedTeam(deps.orca, input.path, input.directive.name, settings.defaultTeam);
  let team: Team;
  let source: TeamSource;
  let note = "";
  if (found && "team" in found) {
    team = found.team;
    source = found.source;
  } else {
    // No project preset or stored preset fits, or the named one can't be used: a preset of one candidate, the agent the
    // user started, and the foreman is told why.
    team = { ...blankTeam(input.directive.name || "ad hoc"), lead: { agent: input.agent, model: undefined, effort: undefined }, candidates: [{ name: input.agent, agent: input.agent, model: undefined, effort: undefined, notes: "" }] };
    source = { kind: "inline" };
    // The 0.x mode words are no longer modes, so `@atelier web delegation` looks for a preset "web delegation". It is
    // not cut off here, since a preset may really be called "web team": the note names the new word instead.
    const lastWord = input.directive.name.split(/\s+/).at(-1)?.toLowerCase() ?? "";
    const now = renamedName(RENAMED_MODE_WORDS, lastWord);
    const renamed = now ? ` "${lastWord}" was renamed to "${now}" in 1.0: end the line with "${now}" to choose the mode.` : "";
    note = found ? `${found.problem.replace(/\.$/, "")}.${renamed} The orchestrator works with one candidate worker, ${input.agent}.` : input.directive.name ? `No preset named "${input.directive.name}" was found;${renamed ? `${renamed} For now` : ""} the orchestrator works with one candidate worker, ${input.agent}.` : "No preset was chosen (this project has no single project preset and no default preset); the orchestrator works with one candidate worker.";
    // The foreman reads the note; when the master named a preset that was not used, they hear why too.
    if (found || input.directive.name) {
      void Promise.resolve()
        .then(() => deps.orca.host.call("notifications.show", { title: "Atelier", body: note.slice(0, 1000) }))
        .catch((error: unknown) => deps.orca.log(`@atelier: could not show why the preset was not used: ${String(error)}`));
    }
  }
  const override = input.directive.mode && input.directive.mode !== team.mode ? input.directive.mode : null;
  const language = team.language ?? (settings.language === "zh" || settings.language === "en" ? settings.language : languageFromLocale(deps.locale()));
  const parts = workspaceParts(input.workspaceId);
  const session: LeadSession = {
    terminalId: input.terminalId,
    workspaceId: input.workspaceId,
    path: input.path,
    projectId: parts.projectId,
    projectName: baseName(input.path),
    source,
    team,
    language,
    mode: override,
    locked: null,
    roles: [],
    brief: null,
    agentSessionId: null,
    createdAt: new Date().toISOString(),
    endedAt: null,
  };
  return { session, note };
}

/**
 * A launch environment with `bin` first on its PATH, under one path key: Orca keeps a hook's only path key over the
 * agent's own. On Windows `Path` and `PATH` are one variable, so the first spelling an earlier hook set is extended and
 * any other dropped.
 */
function withBinOnPath(env: Record<string, string>, bin: string, os: NodeJS.Platform): Record<string, string> {
  if (os !== "win32") return { ...env, PATH: `${bin}:${env.PATH ?? process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}` };
  const keys = Object.keys(env).filter((key) => key.toUpperCase() === "PATH");
  const key = keys[0] ?? "PATH";
  const rest = Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== "PATH"));
  return { ...rest, [key]: `${bin};${env[key] ?? process.env.PATH ?? ""}` };
}

const sourceText = (session: LeadSession) => (session.source.kind === "file" ? session.source.file : session.source.kind === "preset" ? `the preset "${teamTitle(session.team)}"` : "the preset chosen at start");

/** Rewrites an agent launch; returns the changed event, or null to leave it as it is. */
export async function onAgentLaunch(deps: HookDeps, event: { agent: string; workspaceId: string | null; terminalId?: string; command: string; env: Record<string, string> }): Promise<typeof event> {
  const os = deps.platform ?? process.platform;
  // A launch in WSL stays exactly as it is, as Orca's plugin guide asks: the desktop's paths and pipe mean nothing there.
  if (os === "win32" && isWslPath(workspaceParts(event.workspaceId).path)) return event;
  const bin = deps.teamBinDir ?? (os === "win32" ? win32 : posix).join(deps.pluginRoot, "bin");
  const env = { ...withBinOnPath(event.env, bin, os), [ENV.socket]: deps.socket, [ENV.bin]: bin, [ENV.node]: deps.nodeBin };
  let tokens: ShellWord[];
  try {
    tokens = shellTokens(event.command);
  } catch {
    return { ...event, env };
  }
  const words = tokens.map((token) => token.value);
  const promptIndex = words.findIndex((word, index) => index > 0 && (LAUNCH_MARKER.test(word) || TEAM_DIRECTIVE.test(word)));
  if (promptIndex < 0 || !event.terminalId) return { ...event, env };
  const word = words[promptIndex]!;
  let prompt = word;
  let systemPrompt = "";
  const marker = word.match(LAUNCH_MARKER);
  let cliArgs: string[] = [];
  if (marker) {
    const launch = deps.store.takeLaunch(marker[1]!);
    prompt = word.replace(LAUNCH_MARKER, "");
    // Orca passes most agents their model; for one whose CLI flags are known (pi), the model goes on its command line
    // here when a launch couldn't take it there.
    cliArgs = cliModelArgs(event.agent, launch?.model, launch?.effort) ?? [];
    if (launch) {
      systemPrompt = launch.systemPrompt;
      if (launch.kind === "member" && launch.member) await deps.store.setMember({ terminalId: event.terminalId, ...launch.member, createdAt: new Date().toISOString() });
      if (launch.kind === "lead" && launch.lead) await deps.store.setLead({ terminalId: event.terminalId, ...launch.lead, agentSessionId: null, createdAt: new Date().toISOString(), endedAt: null });
      if (launch.kind === "planner" && launch.planner) await deps.store.setPlanner({ terminalId: event.terminalId, ...launch.planner, status: "planning", errors: [], startedAt: new Date().toISOString(), endedAt: null });
    }
  } else {
    const settings = await deps.settings();
    const directive = settings.directive ? parseDirective(word) : null;
    const parts = workspaceParts(event.workspaceId);
    if (directive && parts.path) {
      const made = await nativeLead(deps, { terminalId: event.terminalId, workspaceId: event.workspaceId, path: parts.path, agent: event.agent, directive });
      if (made) {
        await deps.store.setLead(made.session);
        const P = promptsFor(made.session.language);
        prompt = P.leadStartPrompt(made.session.team, sourceText(made.session), directive.request) + (made.note ? `\n\n${PLUGIN_MESSAGE_PREFIX} ${made.note}` : "");
        systemPrompt = P.orchestratorPrompt(made.session.team, sourceText(made.session));
      }
    }
  }
  // Orca can end the options with `--` before the prompt (Claude's agent view: `claude --plugin-dir <dir> -- <prompt>`).
  // Every flag goes before it: after it, Claude reads the flags as its prompt and starts without them.
  const dashes = words.indexOf("--", 1);
  const optionsEnd = dashes > 0 && dashes < promptIndex ? dashes : promptIndex;
  // Words the plugin adds or changes are quoted; every other word keeps the text it was written as.
  const added = (...values: string[]): ShellWord[] => values.map((value) => ({ value }));
  let next = [...tokens];
  next[promptIndex] = { value: prompt };
  next.splice(optionsEnd, 0, ...added(...cliArgs));
  if (systemPrompt && event.agent === "claude" && !next.some((token) => token.value === "--append-system-prompt")) {
    next.splice(optionsEnd, 0, ...added("--append-system-prompt", systemPrompt));
  }
  // Members keep the permission mode Orca launched them with (Settings → Agents): the atelier never skips permissions.
  return { ...event, env, command: next.map((token, index) => token.source ?? (index === 0 && /^[A-Za-z0-9._/-]+$/.test(token.value) ? token.value : shellQuote(token.value))).join(" ") };
}

/** A prompt to an agent that starts with `@atelier` (a native launch whose prompt came after start). */
export async function onAgentPrompt(deps: HookDeps, event: { agent: string | null; terminalId: string; prompt: string; inputKind: string }, lookup: (terminalId: string) => Promise<{ workspaceId: string | null; path: string } | null>): Promise<typeof event | null> {
  if (deps.store.lead(event.terminalId) || deps.store.member(event.terminalId)) return null;
  const settings = await deps.settings();
  const directive = settings.directive ? parseDirective(event.prompt) : null;
  if (!directive) return null;
  const place = await lookup(event.terminalId);
  // An agent in WSL has no `atelier-team` (its launch was left alone), so it can't lead a team.
  if (!place || ((deps.platform ?? process.platform) === "win32" && isWslPath(place.path))) return null;
  const made = await nativeLead(deps, { terminalId: event.terminalId, workspaceId: place.workspaceId, path: place.path, agent: event.agent ?? "claude", directive });
  if (!made) return null;
  await deps.store.setLead(made.session);
  const P = promptsFor(made.session.language);
  // No system prompt here: the lead reads its standing instructions from `atelier-team status`.
  return { ...event, prompt: P.leadStartPrompt(made.session.team, sourceText(made.session), directive.request) + (made.note ? `\n\n${PLUGIN_MESSAGE_PREFIX} ${made.note}` : "") };
}
