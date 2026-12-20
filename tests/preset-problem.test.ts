import { describe, expect, it } from "vitest";
import { checkTeam, parseTeam } from "../src/shared/team";
import { plainProblem } from "../src/ui/shop/preset-problem";

// The problems come from the real schema, so a change in its wording shows here rather than as raw text on a card.
const base = { version: 1, lead: { agent: "omp" }, roles: [{ name: "web", agent: "claude" }] };
const problemsOf = (value: unknown): string[] => {
  const result = checkTeam(value);
  if (result.ok) throw new Error("expected the preset to have a problem");
  return result.errors;
};
const plainOf = (value: unknown) => problemsOf(value).map(plainProblem);

describe("plainProblem", () => {
  it("names what is missing, and whose it is", () => {
    expect(plainOf({ ...base, lead: {} })).toEqual([{ kind: "missing", who: { kind: "foreman" }, field: "agent" }]);
    expect(plainOf({ ...base, lead: undefined })).toEqual([{ kind: "missing", who: { kind: "preset" }, field: "lead" }]);
    expect(plainOf({ ...base, roles: [base.roles[0], { name: "api" }] })).toEqual([{ kind: "missing", who: { kind: "role", n: 2 }, field: "agent" }]);
    expect(plainOf({ ...base, candidates: [{ name: "c" }] })).toEqual([{ kind: "missing", who: { kind: "candidate", n: 1 }, field: "agent" }]);
  });

  it("tells an empty value, an empty folder and a value of the wrong kind apart", () => {
    expect(plainOf({ ...base, lead: { agent: " " } })).toEqual([{ kind: "empty", who: { kind: "foreman" }, field: "agent" }]);
    expect(plainOf({ ...base, roles: [{ ...base.roles[0], folders: ["web/", ""] }] })).toEqual([{ kind: "empty", who: { kind: "role", n: 1 }, field: "folder" }]);
    expect(plainOf({ ...base, roles: [{ ...base.roles[0], folders: "web/" }] })).toEqual([{ kind: "type", who: { kind: "role", n: 1 }, field: "folders", shape: "array" }]);
    expect(plainOf({ ...base, roles: ["web"] })).toEqual([{ kind: "type", who: { kind: "role", n: 1 }, field: null, shape: "object" }]);
    expect(plainOf(5)).toEqual([{ kind: "type", who: { kind: "preset" }, field: null, shape: "object" }]);
  });

  it("lists the allowed options as the file must spell them", () => {
    expect(plainOf({ ...base, mode: "fast" })).toEqual([{ kind: "option", who: { kind: "preset" }, field: "mode", options: "auto, team, delegation, none" }]);
    expect(plainOf({ ...base, lead: { agent: "omp", surface: "tab" } })).toEqual([{ kind: "option", who: { kind: "foreman" }, field: "surface", options: "chat, terminal" }]);
  });

  it("words the version and the rules across roles and candidate hands", () => {
    expect(plainOf({ ...base, version: 2 })).toEqual([{ kind: "version" }]);
    expect(plainOf({ ...base, roles: [] })).toEqual([{ kind: "noHands" }]);
    expect(plainOf({ ...base, roles: [{ name: "web", agent: "a" }, { name: "Web", agent: "b" }] })).toEqual([{ kind: "dupRole", name: "Web" }]);
    expect(plainOf({ ...base, candidates: [{ name: "web", agent: "x" }] })).toEqual([{ kind: "candidateIsRole", name: "web" }]);
    expect(plainOf({ ...base, roles: [], candidates: [{ name: "a", agent: "x" }, { name: "a", agent: "y" }] })).toEqual([{ kind: "dupCandidate", name: "a" }]);
  });

  it("keeps the details of a file that isn't JSON or can't be read", () => {
    const parsed = parseTeam("{ bad");
    if (parsed.ok) throw new Error("expected a JSON error");
    expect(plainProblem(parsed.errors[0]!)).toMatchObject({ kind: "json" });
    expect(plainProblem("could not read .orca/teams/fix.json: EACCES: permission denied")).toEqual({ kind: "unreadable", file: ".orca/teams/fix.json", reason: "EACCES: permission denied" });
  });

  it("leaves a problem it doesn't know as it was written", () => {
    expect(plainProblem("This version of Atelier can't read this stored preset (unknown fields). It is kept as it is.")).toBeNull();
    expect(plainProblem("roles.0.agent: something new the schema says")).toBeNull();
    expect(plainProblem("lead.agent.deep: Invalid input: expected string, received undefined")).toBeNull();
  });
});
