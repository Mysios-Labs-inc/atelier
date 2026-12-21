// A preset file's problem in plain words. The worker keeps the schema's own text ("roles.0.agent: Invalid input: …")
// because agents editing the JSON need the path; the master reads "Role 1 has no agent." A problem this doesn't know
// stays as it was written, so nothing is ever hidden.

/** Who a problem is about: the preset as a whole, its foreman, or a role or candidate hand by its place in the file. */
export type ProblemWho = { kind: "preset" } | { kind: "foreman" } | { kind: "role" | "candidate"; n: number };

export const PROBLEM_FIELDS = ["agent", "model", "effort", "surface", "name", "folders", "folder", "instructions", "notes", "goal", "mode", "language", "roles", "candidates", "lead"] as const;
export type ProblemField = (typeof PROBLEM_FIELDS)[number];

export const PROBLEM_SHAPES = ["string", "array", "object", "number", "boolean"] as const;
export type ProblemShape = (typeof PROBLEM_SHAPES)[number];

export type PlainProblem =
  | { kind: "missing" | "empty"; who: ProblemWho; field: ProblemField }
  | { kind: "type"; who: ProblemWho; field: ProblemField | null; shape: ProblemShape }
  | { kind: "option"; who: ProblemWho; field: ProblemField; options: string }
  | { kind: "version" | "noHands" }
  | { kind: "dupRole" | "dupCandidate" | "candidateIsRole"; name: string }
  | { kind: "json"; detail: string }
  | { kind: "unreadable"; file: string; reason: string };

const isField = (value: string | undefined): value is ProblemField => (PROBLEM_FIELDS as readonly string[]).includes(value ?? "");
const isShape = (value: string | undefined): value is ProblemShape => (PROBLEM_SHAPES as readonly string[]).includes(value ?? "");

/** The subject and field a schema path names, or null for a path this doesn't know. */
function placeOf(path: string[]): { who: ProblemWho; field: ProblemField | null } | null {
  const [top, second, third, fourth] = path;
  if (top === "preset" && path.length === 1) return { who: { kind: "preset" }, field: null };
  if (top === "lead") {
    if (path.length === 1) return { who: { kind: "preset" }, field: "lead" };
    return path.length === 2 && isField(second) ? { who: { kind: "foreman" }, field: second } : null;
  }
  if ((top === "roles" || top === "candidates") && path.length > 1) {
    const index = Number(second);
    if (!Number.isInteger(index) || index < 0) return null;
    const who: ProblemWho = { kind: top === "roles" ? "role" : "candidate", n: index + 1 };
    if (path.length === 2) return { who, field: null };
    if (third === "folders" && path.length === 4 && Number.isInteger(Number(fourth))) return { who, field: "folder" };
    return path.length === 3 && isField(third) ? { who, field: third } : null;
  }
  return path.length === 1 && isField(top) ? { who: { kind: "preset" }, field: top } : null;
}

/** What a problem says, in parts the screen words; null when it isn't one of the schema's known shapes. */
export function plainProblem(raw: string): PlainProblem | null {
  const json = /^project preset file is not valid JSON: ([\s\S]*)$/.exec(raw);
  if (json) return { kind: "json", detail: json[1]! };
  const unreadable = /^could not read (\S+): ([\s\S]*)$/.exec(raw);
  if (unreadable) return { kind: "unreadable", file: unreadable[1]!, reason: unreadable[2]! };

  const split = /^([\w.]+): ([\s\S]*)$/.exec(raw);
  if (!split) return null;
  const path = split[1]!.split(".");
  const message = split[2]!;
  if (path.length === 1 && path[0] === "version") return { kind: "version" };

  const duplicate = /^duplicate (role|candidate) name "([\s\S]*)"$/.exec(message);
  if (duplicate) return { kind: duplicate[1] === "role" ? "dupRole" : "dupCandidate", name: duplicate[2]! };
  const clash = /^candidate "([\s\S]*)" has the name of a role$/.exec(message);
  if (clash) return { kind: "candidateIsRole", name: clash[1]! };
  if (message === "a preset needs at least one role or one candidate worker") return { kind: "noHands" };

  const place = placeOf(path);
  if (!place) return null;
  const { who, field } = place;
  const typed = /^Invalid input: expected (\w+), received (\w+)$/.exec(message);
  if (typed && isShape(typed[1])) {
    if (typed[2] === "undefined") return field ? { kind: "missing", who, field } : null;
    return { kind: "type", who, field, shape: typed[1] };
  }
  if (/^Too small: expected string to have >=1 characters?$/.test(message)) return field ? { kind: "empty", who, field } : null;
  const option = /^Invalid option: expected one of (.+)$/.exec(message);
  if (option && field) return { kind: "option", who, field, options: [...option[1]!.matchAll(/"([^"]*)"/g)].map((match) => match[1]).join(", ") };
  return null;
}
