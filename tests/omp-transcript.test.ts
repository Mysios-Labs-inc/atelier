import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ompTurn, ompUsage } from "../src/worker/transcripts";

const line = (entry: object) => JSON.stringify(entry);
const user = (text: string, at: string) => line({ type: "message", timestamp: at, message: { role: "user", content: [{ type: "text", text }] } });
const assistant = (text: string, stopReason: string, at: string) =>
  line({ type: "message", timestamp: at, message: { role: "assistant", stopReason, content: [{ type: "thinking", thinking: "hidden" }, ...(text ? [{ type: "text", text }] : []), ...(stopReason === "toolUse" ? [{ type: "toolCall", name: "bash" }] : [])] } });

/** Writes an omp session file the way omp names it, in the given folder under the sessions root. */
function session(root: string, folder: string, id: string, lines: string[]): void {
  mkdirSync(join(root, "sessions", folder), { recursive: true });
  const header = line({ type: "session", version: 3, id, timestamp: "2026-12-19T23:38:28.856Z", cwd: "/work/app" });
  writeFileSync(join(root, "sessions", folder, `2026-12-19T23-38-28-856Z_${id}.jsonl`), [line({ type: "title", title: "t" }), header, ...lines, ""].join("\n"));
}

let previous: string | undefined;
let root: string;

beforeAll(() => {
  previous = process.env.PI_CODING_AGENT_DIR;
  root = mkdtempSync(join(tmpdir(), "omp-agent-"));
  process.env.PI_CODING_AGENT_DIR = root;
});

afterAll(() => {
  if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previous;
});

describe("an omp session's last turn", () => {
  it("is the last assistant text since the user's last message, ended by a final stop", async () => {
    session(root, "--work-app--", "s-ended", [
      user("Fix the slug", "2026-12-19T23:38:30.000Z"),
      assistant("Earlier answer", "stop", "2026-12-19T23:38:40.000Z"),
      user("Now review it", "2026-12-19T23:39:00.000Z"),
      assistant("Reviewing the branch.", "toolUse", "2026-12-19T23:39:05.000Z"),
      assistant("", "toolUse", "2026-12-19T23:39:10.000Z"),
      assistant("I fixed slug().", "stop", "2026-12-19T23:39:25.000Z"),
      '{"type":"message","message":{"role":"assis', // omp still writing
    ]);
    const turn = await ompTurn("/work/app", "s-ended");
    expect(turn).toEqual({ found: true, ended: true, endedAt: Date.parse("2026-12-19T23:39:25.000Z"), text: "I fixed slug()." });
  });

  it("has not ended while its last message calls a tool, and has no text from before the user's last message", async () => {
    session(root, "--work-app--", "s-working", [
      assistant("Old reply", "stop", "2026-12-19T23:38:40.000Z"),
      user("Next task", "2026-12-19T23:39:00.000Z"),
      assistant("", "toolUse", "2026-12-19T23:39:05.000Z"),
    ]);
    const turn = await ompTurn("/work/app", "s-working");
    expect(turn.found).toBe(true);
    expect(turn.ended).toBe(false);
    expect(turn.text).toBe("");
  });

  it("is found by its session id in a folder omp named another way", async () => {
    session(root, "-hashed-abc123", "s-elsewhere", [assistant("Found it", "stop", "2026-12-19T23:39:25.000Z")]);
    expect((await ompTurn("/work/app", "s-elsewhere")).text).toBe("Found it");
  });

  it("sums the fresh tokens and list price of replies and side calls since a time, without cache reads", async () => {
    const usage = (tokens: number, cost: number) => ({ input: tokens / 2, output: tokens / 4, cacheWrite: tokens / 4, cacheRead: 100_000, totalTokens: tokens + 100_000, cost: { total: cost } });
    session(root, "--work-app--", "s-usage", [
      line({ type: "message", timestamp: "2026-12-19T10:00:00.000Z", message: { role: "assistant", stopReason: "stop", content: [], usage: usage(1000, 1) } }),
      line({ type: "message", timestamp: "2026-12-19T12:00:00.000Z", message: { role: "assistant", stopReason: "stop", content: [], usage: usage(200, 0.25) } }),
      line({ type: "model_usage", timestamp: "2026-12-19T12:01:00.000Z", purpose: "title-fork", usage: usage(50, 0.05) }),
      line({ type: "message", timestamp: "2026-12-19T12:02:00.000Z", message: { role: "user", content: "hi" } }),
    ]);
    expect(await ompUsage("/work/app", "s-usage", Date.parse("2026-12-19T11:00:00.000Z"))).toEqual({ tokens: 250, cost: 0.3 });
    expect(await ompUsage("/work/app", "s-none", 0)).toBeNull();
  });

  it("is not found without a session id or a file for it", async () => {
    expect((await ompTurn("/work/app", null)).found).toBe(false);
    expect((await ompTurn("/work/app", "s-none")).found).toBe(false);
  });
});
