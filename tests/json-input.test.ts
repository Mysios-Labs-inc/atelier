import { describe, expect, it } from "vitest";
import { jsonInputProblem } from "../src/shared/json";

const problem = (text: string) => {
  try {
    JSON.parse(text);
  } catch (error) {
    return jsonInputProblem(text, error);
  }
  throw new Error("parsed");
};

describe("broken JSON input", () => {
  it("says it is not valid JSON, where, and shows the spot", () => {
    // A shell collapsed the doubled backslash of a Windows path.
    const text = '{"title": "Paths",\n "goal": "Read C:\\Users\\me"}';
    const lines = problem(text).split("\n");
    expect(lines[0]).toMatch(/^The input is not valid JSON: .*line 2 column \d+.*\.$/);
    expect(lines[1]).toBe(' "goal": "Read C:\\Users\\me"}'.padStart(' "goal": "Read C:\\Users\\me"}'.length + 2));
    expect(lines[2]).toMatch(/^ +\^$/);
    expect(lines[2]!.indexOf("^")).toBe(lines[1]!.indexOf("\\U") + 1);
    expect(lines.at(-1)).toContain("written twice (\\\\)");
  });

  it("works out the line and column when the parser only gives a position", () => {
    const text = '[1,\n 2,\n x]';
    const message = jsonInputProblem(text, new SyntaxError("Unexpected token x in JSON at position 9"));
    expect(message.split("\n")[0]).toBe("The input is not valid JSON: Unexpected token x in JSON at position 9 (line 3 column 2).");
    expect(message.split("\n").slice(1, 3)).toEqual(["   x]", "   ^"]);
  });

  it("keeps a long line to the part around the spot", () => {
    const text = `{"a": "${"y".repeat(200)}" "b": 1}`;
    const [, shown, caret] = problem(text).split("\n");
    expect(shown!.length).toBeLessThanOrEqual(82);
    expect(shown![caret!.indexOf("^")]).toBe('"');
  });
});
