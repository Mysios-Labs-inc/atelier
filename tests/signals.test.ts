import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { WaitItem } from "../src/shared/board";
import { createWaitNotifier, GRACE_MS } from "../src/worker/signals";

const item = (pr: number, patch: Partial<WaitItem> = {}): WaitItem => ({
  kind: "merge", leadId: "L1", terminalId: "L1", project: "web", commission: "Fix the totals", who: "builder", pr, brief: null, ci: null, detail: null, prompt: null, question: null, url: null, since: "2026-12-20T10:00:00.000Z", ...patch,
});

let dir: string;
let sent: { title: string; body?: string }[];
let enabled: boolean;
let now: number;
let logs: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "signals-"));
  sent = [];
  enabled = true;
  now = Date.parse("2026-12-20T12:00:00.000Z");
  logs = [];
});

// A fresh notifier on the same folder is what a worker restart is.
const start = (language: "en" | "zh" = "en") =>
  createWaitNotifier({ dir, enabled: async () => enabled, language: () => language, notify: async (title, body) => void sent.push({ title, body }), now: () => now, log: (message) => logs.push(message) });

describe("the desktop notification for a new wait", () => {
  it("says nothing on the first start, even with things already waiting", async () => {
    await start().read([item(1), item(2)]);
    expect(sent).toEqual([]);
  });

  it("announces each new wait once, naming it, its project and its commission", async () => {
    const notifier = start();
    await notifier.read([item(1)]);
    await notifier.read([item(1), item(2)]);
    expect(sent).toEqual([{ title: "Merge PR #2", body: "web · Fix the totals" }]);
    await notifier.read([item(1), item(2)]);
    expect(sent).toHaveLength(1);
  });

  it("does not repeat after a restart, but announces what came while it was down", async () => {
    await start().read([item(1)]);
    await start().read([item(1), item(2)]);
    expect(sent.map((one) => one.title)).toEqual(["Merge PR #2"]);
    await start().read([item(1), item(2)]);
    expect(sent).toHaveLength(1);
  });

  it("announces a wait that is new again: the same PR green again after a new push", async () => {
    const notifier = start();
    await notifier.read([item(1, { since: "2026-12-20T09:00:00.000Z" })]);
    await notifier.read([item(1, { since: "2026-12-20T11:00:00.000Z" })]);
    expect(sent.map((one) => one.title)).toEqual(["Merge PR #1"]);
  });

  it("announces a permission once while its prompt and date move, and again when the agent stops again later", async () => {
    const permission = (patch: Partial<WaitItem>) => item(0, { kind: "permission", terminalId: "m1", who: "builder", pr: null, ...patch });
    const notifier = start();
    await notifier.read([]);
    // The prompt becomes readable and the date settles once Orca's status is known: still one wait.
    await notifier.read([permission({ since: "2026-12-20T11:59:00.000Z" })]);
    await notifier.read([permission({ since: "2026-12-20T11:58:30.000Z", prompt: { lines: ["Allow tool: bash"], truncated: false, options: 0 } })]);
    expect(sent.map((one) => one.title)).toEqual(["builder waits for you"]);
    // One read missing it (a flicker) is the same wait, even when reads are two minutes apart.
    now += 120_000;
    await notifier.read([]);
    now += 120_000;
    await notifier.read([permission({ since: "2026-12-20T12:01:00.000Z" })]);
    expect(sent).toHaveLength(1);
    // Answered: two reads without it, half a minute apart, and the agent's next prompt is a new wait.
    await notifier.read([]);
    now += GRACE_MS;
    await notifier.read([]);
    await notifier.read([permission({ since: "2026-12-20T12:05:00.000Z" })]);
    expect(sent).toHaveLength(2);
  });

  it("logs a notification Orca did not show, and goes on with the next", async () => {
    const failing = createWaitNotifier({ dir, enabled: async () => true, language: () => "en", notify: async (title) => { if (title === "Merge PR #1") throw new Error("denied"); sent.push({ title }); }, now: () => now, log: (message) => logs.push(message) });
    await failing.read([]);
    await failing.read([item(1), item(2)]);
    expect(sent.map((one) => one.title)).toEqual(["Merge PR #2"]);
    expect(logs.join("\n")).toContain('the notification "Merge PR #1" was not shown: denied');
  });

  it("sends none with the setting off, and does not announce those waits when it is turned on", async () => {
    const notifier = start();
    await notifier.read([]);
    enabled = false;
    await notifier.read([item(1)]);
    enabled = true;
    await notifier.read([item(1)]);
    expect(sent).toEqual([]);
    await notifier.read([item(1), item(2)]);
    expect(sent.map((one) => one.title)).toEqual(["Merge PR #2"]);
  });

  it("announces three, then one line for the rest, in the master's language", async () => {
    const notifier = start();
    await notifier.read([]);
    await notifier.read([1, 2, 3, 4, 5, 6].map((pr) => item(pr)));
    expect(sent.map((one) => one.title)).toEqual(["Merge PR #1", "Merge PR #2", "Merge PR #3", "Atelier"]);
    expect(sent[3]!.body).toBe("3 more things wait on you");
    // The summarized ones are seen: they are not announced again.
    await notifier.read([1, 2, 3, 4, 5, 6].map((pr) => item(pr)));
    expect(sent).toHaveLength(4);
    sent = [];
    await notifier.read([...[1, 2, 3, 4, 5, 6].map((pr) => item(pr)), ...[7, 8, 9, 10].map((pr) => item(pr))]);
    expect(sent.at(-1)!.body).toBe("1 more thing waits on you");
    sent = [];
    const zh = start("zh");
    await zh.read([...Array.from({ length: 10 }, (_, index) => item(index + 1)), ...[20, 21, 22, 23, 24].map((pr) => item(pr))]);
    expect(sent.at(-1)!.body).toBe("还有 2 件事在等你");
  });

  it("keeps quiet and says why when the seen file is unreadable, rather than announcing everything", async () => {
    writeFileSync(join(dir, "seen-waits.json"), "{not json");
    await start().read([item(1)]);
    expect(sent).toEqual([]);
    expect(logs.join("\n")).toMatch(/not valid JSON/);
    expect(JSON.parse(readFileSync(join(dir, "seen-waits.json"), "utf8"))).toBeTypeOf("object");
  });

  it("forgets a wait that left the board, but not across a long restart while it still waits", async () => {
    const notifier = start();
    await notifier.read([item(1)]);
    now += GRACE_MS;
    await notifier.read([item(2)]);
    await notifier.read([item(2)]);
    expect(Object.keys(JSON.parse(readFileSync(join(dir, "seen-waits.json"), "utf8")))).toHaveLength(1);
    expect(sent.map((one) => one.title)).toEqual(["Merge PR #2"]);
    sent = [];
    // Down an hour; the first read after misses #2 for a moment, the next has it: not announced again.
    now += 3_600_000;
    const restarted = start();
    await restarted.read([]);
    await restarted.read([item(2)]);
    expect(sent).toEqual([]);
  });
});
