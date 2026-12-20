// What an agent last said, and what the user typed: from Claude's session transcript when there is one, else from the
// agent's terminal screen.
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ChatMessage } from "../shared/collab";

/** Claude's project folder for a working directory: every non-alphanumeric character becomes "-". */
function claudeProjectDirs(cwd: string): string[] {
  const base = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const variants = new Set([cwd, cwd.replace(/^\/private\//, "/"), cwd.startsWith("/tmp/") ? `/private${cwd}` : cwd]);
  return [...variants].map((dir) => join(base, "projects", dir.replace(/[^A-Za-z0-9]/g, "-")));
}

interface TranscriptMessage {
  role: "user" | "assistant";
  text: string;
  at: number;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && (part as { type?: string }).type === "text" ? String((part as { text?: unknown }).text ?? "") : "")).join("\n").trim();
}

/** The user and assistant text messages of a Claude session, oldest first; null when the transcript is not found. */
export async function claudeTranscript(cwd: string, sessionId: string | null | undefined): Promise<TranscriptMessage[] | null> {
  if (!sessionId) return null;
  for (const dir of claudeProjectDirs(cwd)) {
    let raw: string;
    try {
      raw = await readFile(join(dir, `${sessionId}.jsonl`), "utf8");
    } catch {
      continue;
    }
    const messages: TranscriptMessage[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; message?: { role?: string; content?: unknown }; timestamp?: string; isMeta?: boolean };
        if ((entry.type !== "user" && entry.type !== "assistant") || entry.isMeta) continue;
        const text = textOf(entry.message?.content);
        if (!text) continue;
        messages.push({ role: entry.type, text, at: entry.timestamp ? Date.parse(entry.timestamp) : 0 });
      } catch {
        // A partial last line while Claude writes.
      }
    }
    return messages;
  }
  return null;
}

/** Where a Claude session's turn stands: ended (its last assistant message ended the turn) and what it said last. */
export async function claudeTurn(cwd: string, sessionId: string | null | undefined): Promise<{ found: boolean; ended: boolean; endedAt: number; text: string }> {
  if (!sessionId) return { found: false, ended: false, endedAt: 0, text: "" };
  for (const dir of claudeProjectDirs(cwd)) {
    let raw: string;
    try {
      raw = await readFile(join(dir, `${sessionId}.jsonl`), "utf8");
    } catch {
      continue;
    }
    let last: { at: number; stop: string | null } | null = null;
    let text = "";
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; message?: { content?: unknown; stop_reason?: string | null }; timestamp?: string; isMeta?: boolean };
        if (entry.type === "user" && !entry.isMeta && textOf(entry.message?.content)) text = "";
        if (entry.type !== "assistant") continue;
        last = { at: entry.timestamp ? Date.parse(entry.timestamp) : 0, stop: entry.message?.stop_reason ?? null };
        const said = textOf(entry.message?.content);
        if (said) text = said;
      } catch {
        // A partial last line while Claude writes.
      }
    }
    return { found: true, ended: last?.stop === "end_turn", endedAt: last?.at ?? 0, text };
  }
  return { found: false, ended: false, endedAt: 0, text: "" };
}

/** omp's session folders: `$PI_CODING_AGENT_DIR/sessions`, else `~/.omp/agent/sessions`. */
function ompSessionsRoot(): string {
  return join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".omp", "agent"), "sessions");
}

/**
 * The folders omp most likely keeps a working directory's sessions in: `-<path below home>` for a folder in the home
 * directory, `--<path>--` elsewhere ("/" and ":" become "-"). omp has more cases (temp folders, hashed names), so a
 * session not found there is looked up in every folder.
 */
function ompSessionDirs(root: string, cwd: string): string[] {
  const home = homedir();
  const dash = (path: string) => path.replace(/^[/\\]+/, "").replace(/[/\\:]/g, "-");
  const names = new Set<string>();
  for (const path of new Set([cwd, cwd.replace(/^\/private\//, "/")])) {
    if (path === home) names.add("-");
    else if (path.startsWith(`${home}/`)) names.add(`-${dash(path.slice(home.length))}`);
    names.add(`--${dash(path)}--`);
  }
  return [...names].map((name) => join(root, name));
}

/** Session files found once: a session id always names the same file. */
const ompFiles = new Map<string, string>();
/** When each session id was last looked up in every folder and not found: not looked up there again for a minute. */
const ompMisses = new Map<string, number>();
const OMP_MISS_MS = 60_000;

/** The file of an omp session (`<time>_<session id>.jsonl`), or null when no folder has it. */
async function ompSessionFile(cwd: string, sessionId: string): Promise<string | null> {
  const known = ompFiles.get(sessionId);
  if (known) return known;
  const root = ompSessionsRoot();
  const suffix = `_${sessionId}.jsonl`;
  const findIn = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).find((name) => name.endsWith(suffix));
  const likely = ompSessionDirs(root, cwd);
  const scanAll = Date.now() - (ompMisses.get(sessionId) ?? 0) >= OMP_MISS_MS;
  const others = scanAll ? (await readdir(root).catch(() => [] as string[])).map((name) => join(root, name)).filter((dir) => !likely.includes(dir)) : [];
  for (const dir of [...likely, ...others]) {
    const name = await findIn(dir);
    if (!name) continue;
    const file = join(dir, name);
    ompFiles.set(sessionId, file);
    ompMisses.delete(sessionId);
    return file;
  }
  if (scanAll) ompMisses.set(sessionId, Date.now());
  return null;
}

/**
 * The last turn of an omp session, as claudeTurn reads Claude's: the text of the last assistant message since the
 * user's last message, whether that message ended the turn (any stop reason but a tool call), and when it was written.
 */
export async function ompTurn(cwd: string, sessionId: string | null | undefined): Promise<{ found: boolean; ended: boolean; endedAt: number; text: string }> {
  const missing = { found: false, ended: false, endedAt: 0, text: "" };
  if (!sessionId) return missing;
  const file = await ompSessionFile(cwd, sessionId);
  if (!file) return missing;
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    ompFiles.delete(sessionId);
    return missing;
  }
  let last: { at: number; stop: string | null } | null = null;
  let text = "";
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as { type?: string; timestamp?: string; message?: { role?: string; content?: unknown; stopReason?: string | null } };
      if (entry.type !== "message") continue;
      if (entry.message?.role === "user" && textOf(entry.message.content)) text = "";
      if (entry.message?.role !== "assistant") continue;
      last = { at: entry.timestamp ? Date.parse(entry.timestamp) : 0, stop: entry.message.stopReason ?? null };
      const said = textOf(entry.message.content);
      if (said) text = said;
    } catch {
      // A partial last line while omp writes.
    }
  }
  return { found: true, ended: last !== null && last.stop !== "toolUse", endedAt: last?.at ?? 0, text };
}

/** Each session file's usage entries as last read, kept until the file changes. */
const usageReads = new Map<string, { mtimeMs: number; entries: { at: number; tokens: number; cost: number }[] }>();

/**
 * What an omp session spent since `sinceMs`: its fresh tokens (input, output and cache writes; cache reads, which are
 * most of a long session's total, are left out) and the API list price omp records, which already weighs cache reads,
 * over the agent's replies and its side calls (titles, predictions). Null when the session's file isn't found or can't be
 * read: a failed read is not a session that spent nothing.
 */
export async function ompUsage(cwd: string, sessionId: string | null | undefined, sinceMs: number): Promise<{ tokens: number; cost: number } | null> {
  if (!sessionId) return null;
  const file = await ompSessionFile(cwd, sessionId);
  if (!file) return null;
  const mtimeMs = (await stat(file).catch(() => null))?.mtimeMs;
  if (mtimeMs === undefined) return null;
  let read = usageReads.get(file);
  if (!read || read.mtimeMs !== mtimeMs) {
    const entries: { at: number; tokens: number; cost: number }[] = [];
    const text = await readFile(file, "utf8").catch(() => null);
    if (text === null) return null;
    for (const line of text.split("\n")) {
      if (!line.includes('"usage"')) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; timestamp?: string; usage?: Usage; message?: { role?: string; usage?: Usage } };
        const usage = entry.type === "model_usage" ? entry.usage : entry.type === "message" && entry.message?.role === "assistant" ? entry.message.usage : undefined;
        if (usage) entries.push({ at: entry.timestamp ? Date.parse(entry.timestamp) : 0, tokens: (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheWrite ?? 0), cost: usage.cost?.total ?? 0 });
      } catch {
        // A partial last line while omp writes.
      }
    }
    read = { mtimeMs, entries };
    usageReads.set(file, read);
  }
  let tokens = 0;
  let cost = 0;
  for (const entry of read.entries) {
    if (entry.at < sinceMs) continue;
    tokens += entry.tokens;
    cost += entry.cost;
  }
  return { tokens, cost };
}

interface Usage {
  input?: number;
  output?: number;
  cacheWrite?: number;
  cost?: { total?: number };
}

const CHROME = /^[\s─━│┃╭╮╰╯┌┐└┘├┤┬┴┼═║]*$/;

/** The text of an agent's last reply on its terminal screen: what follows the last ⏺ marker, without the TUI chrome. */
export function lastReplyFromScreen(lines: readonly string[]): string {
  const cleaned = lines.filter((line) => !CHROME.test(line));
  let start = -1;
  for (let index = cleaned.length - 1; index >= 0; index -= 1) {
    if (/^\s*[⏺●•]\s/.test(cleaned[index]!)) {
      start = index;
      // Keep going up while earlier lines belong to the same reply block.
      while (start > 0 && /^\s*[⏺●•]\s/.test(cleaned[start - 1]!)) start -= 1;
      break;
    }
  }
  const tail = start >= 0 ? cleaned.slice(start) : cleaned.slice(-40);
  const end = tail.findIndex((line, index) => index > 0 && /^\s*(❯|›|>)\s/.test(line));
  return (end > 0 ? tail.slice(0, end) : tail)
    .filter((line) => !/^\s*(✻|⏵⏵|\? for shortcuts|esc to interrupt)/.test(line))
    .map((line) => line.replace(/^\s*[⏺●•]\s?/, ""))
    .join("\n")
    .trim();
}

/** What the user typed on the screen below the line `after`: each prompt line (❯ / ›) with its wrapped continuation. */
export function typedAfter(lines: readonly string[], before: readonly string[]): ChatMessage[] {
  // The screen scrolled: find where the snapshot taken at brief time ends, by its last non-empty lines.
  const anchor = before.filter((line) => line.trim() && !CHROME.test(line)).slice(-3);
  let from = 0;
  if (anchor.length) {
    for (let index = lines.length - anchor.length; index >= 0; index -= 1) {
      if (anchor.every((line, offset) => lines[index + offset] === line)) {
        from = index + anchor.length;
        break;
      }
    }
  }
  const messages: ChatMessage[] = [];
  let current: string[] | null = null;
  for (const line of lines.slice(from)) {
    const prompt = line.match(/^\s*(?:❯|›)\s+(.*)$/);
    if (prompt) {
      if (current?.join(" ").trim()) messages.push({ role: "user", text: current.join(" "), seq: messages.length + 1 });
      current = [prompt[1]!];
    } else if (current && /^\s{2,}\S/.test(line) && !/^\s*[⏺●•✻]/.test(line)) {
      current.push(line.trim());
    } else if (current) {
      if (current.join(" ").trim()) messages.push({ role: "user", text: current.join(" "), seq: messages.length + 1 });
      current = null;
    }
  }
  if (current?.join(" ").trim()) messages.push({ role: "user", text: current.join(" "), seq: messages.length + 1 });
  return messages;
}
