// Recognizing an agent's permission prompt on its screen, and the keys that answer it. Pure: the worker reads the screen
// (adapter.readScreen) and sends the keys (adapter.sendKeys). A wrong key in an agent's terminal is worse than no
// button, so a screen is recognized only when every part of the prompt is there and nothing came after it; anything
// else returns null and the counter offers "Open terminal".
//
// Only omp is known, from a live screen (tests/fixtures/omp-allow-tool-*.json, omp 19.8.4 with `--approval-mode=always-ask`):
//
//   ╭─ Allow tool: bash ───────────────╮     header; "Origin:" and "Reason:" rows may follow the tool name
//   │ Command: git log -1 --oneline    │     the tool's own details
//   │ ❯ Approve                        │     options: "❯" marks the highlighted one, the others sit under a 2-space gap
//   │   Approve bash for this session  │
//   │   Deny                           │
//   ├──────────────────────────────────┤
//   │ ↑/↓ choose · ⏎ select · ⌃⏎/⌃Q approve · ⎋ deny · ...  │
//   ╰──────────────────────────────────╯
//   π > model > folder ...                   the agent's status line, and a stub of its input box
//
// Enter takes the highlighted option and Esc denies. The first option is "Approve" (or "Approve Once" when the prompt
// also offers to remember a folder or target), and Enter on anything else would grant more than this one call.
import { redactPaths, type PromptLines } from "../shared/board";
import type { Question } from "../shared/ticket";

/** How many rows from the bottom of the screen are looked at: the prompt is always at the bottom. */
const SCREEN_TAIL = 40;
/** The block returned: the header, the tool's details and the options, no more than this many rows. */
const MAX_BLOCK = 8;
/** Rows allowed under the prompt's frame: omp's status line and the stub of its input box. */
const MAX_BELOW = 3;

const HEADER = /^\s*╭─+ (Allow tool: .*?) ?─*╮\s*$/;
const DIVIDER = /^\s*├─*┤\s*$/;
const BOTTOM = /^\s*╰─*╯\s*$/;
/** An option row: a marker column ("❯" or a blank) and the label. */
const OPTION = /^│ (❯| ) (\S.*?)\s*│\s*$/;
/** A detail or hint row. */
const ROW = /^│ ?(.*?)\s*│\s*$/;

interface Prompt {
  header: string;
  details: string[];
  options: { marker: boolean; label: string }[];
}

/** The pending prompt at the bottom of an omp screen, or null. */
function ompPrompt(screen: readonly string[]): Prompt | null {
  const rows = screen.slice(-SCREEN_TAIL).map((line) => line.trimEnd());
  let top = -1;
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    if (HEADER.test(rows[at]!)) {
      top = at;
      break;
    }
  }
  if (top < 0) return null;
  const header = HEADER.exec(rows[top]!)![1]!;
  const divider = rows.findIndex((line, at) => at > top && DIVIDER.test(line));
  if (divider < 0) return null;
  const hint = rows[divider + 1];
  const bottom = divider + 2;
  // The hint row must name Esc's job: Esc is the key this module sends for Deny.
  if (hint === undefined || !/⎋ deny/.test(hint) || !BOTTOM.test(rows[bottom] ?? "")) return null;
  // Under the frame: only the status line. Output, another box or a question the agent asked would mean it moved on.
  const below = rows.slice(bottom + 1).filter((line) => line.trim() !== "");
  if (below.length > MAX_BELOW || below.some((line) => /[╭├│]/.test(line))) return null;

  // The options are the rows above the divider that end at "Deny"; the details come before them.
  const body = rows.slice(top + 1, divider);
  if (!/^│ {3}Deny\s*│$|^│ ❯ Deny\s*│$/.test(body[body.length - 1] ?? "")) return null;
  let first = body.length - 1;
  while (first > 0 && OPTION.test(body[first - 1]!)) first -= 1;
  const options = body.slice(first).map((line) => {
    const found = OPTION.exec(line)!;
    return { marker: found[1] === "❯", label: found[2]! };
  });
  const details = body.slice(0, first).map((line) => ROW.exec(line)?.[1] ?? line);
  return { header, details, options };
}

/** Secrets a command on screen can carry, masked before the prompt leaves the worker: the counter shows it in a browser. */
const SECRETS: [RegExp, string][] = [
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, "‹secret›"],
  [/\b(authorization:\s*(?:bearer|basic|token)\s+)[^\s'"]+/gi, "$1‹secret›"],
  [/\b((?:[A-Za-z0-9_]*(?:token|secret|password|passwd|api[_-]?key))\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, "$1‹secret›"],
];

export function maskSecrets(text: string): string {
  return SECRETS.reduce((masked, [pattern, replacement]) => masked.replace(pattern, replacement), text);
}

/** A foreman's question for the browser counter: agent-written text, so secrets in it are masked like a prompt's. */
export function maskQuestion(question: Question): Question {
  return {
    ...question,
    text: maskSecrets(question.text),
    options: question.options.map((option) => ({ label: maskSecrets(option.label), detail: option.detail === null ? null : maskSecrets(option.detail) })),
  };
}

/** The label a one-call approval has: "Approve", or "Approve Once" beside the options that remember more. */
const APPROVE_ONCE = /^Approve( Once)?$/;

/**
 * The permission prompt pending on `agent`'s screen: the header, the tool's details and the options (the frame left
 * out, at most 8 rows, paths redacted), or null. Pending means the whole frame is on the last rows of the screen with
 * nothing after it but the status line, and the highlighted option is the one-call approval, so Enter allows once.
 * A block too long for 8 rows keeps its first rows and ends the details with one "… N more rows" row; `truncated` is
 * then true, because the master has not seen all of what Enter would allow. An agent other than omp gives null.
 */
export function recognizePrompt(agent: string, lines: string[]): PromptLines | null {
  if (agent.trim().toLowerCase() !== "omp") return null;
  const prompt = ompPrompt(lines);
  if (!prompt) return null;
  const highlighted = prompt.options.filter((option) => option.marker);
  if (highlighted.length !== 1 || !APPROVE_ONCE.test(highlighted[0]!.label)) return null;
  if (!prompt.options.some((option) => option.label === "Deny")) return null;
  const options = prompt.options.map((option) => `${option.marker ? "❯" : " "} ${option.label}`);
  // The header and the options always stay. A details block that does not fit keeps its first rows and says how many
  // it left out, so a cut is never mistaken for the whole command.
  const room = Math.max(0, MAX_BLOCK - 1 - options.length);
  const truncated = prompt.details.length > room;
  const kept = truncated ? prompt.details.slice(0, Math.max(0, room - 1)) : prompt.details;
  const details = truncated ? [...kept, `… ${prompt.details.length - kept.length} more rows`] : kept;
  return { lines: [prompt.header, ...details, ...options].map((line) => maskSecrets(redactPaths(line.trimEnd()))), truncated, options: options.length };
}

/**
 * The bytes to send, raw and without Enter, for `agent`: Enter (carriage return) takes the highlighted "Approve", Esc
 * denies. Null for an agent whose keys are not known.
 */
export function answerKeys(agent: string, choice: "allow" | "deny"): string | null {
  if (agent.trim().toLowerCase() !== "omp") return null;
  return choice === "allow" ? "\r" : "\x1b";
}
