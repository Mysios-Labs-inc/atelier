import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { WaitItem } from "../src/shared/board";
import { createWaitNotifier } from "../src/worker/signals";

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

  it("announces a wait that is new again: the same PR with a new failure", async () => {
    const notifier = start();
    await notifier.read([item(1, { kind: "ci", ci: "unfollowed", who: "builder", since: "2026-12-20T09:00:00.000Z" })]);
    await notifier.read([item(1, { kind: "ci", ci: "unfollowed", who: "builder", since: "2026-12-20T11:00:00.000Z" })]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.title).toBe("builder's CI can't be followed");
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

  it("forgets a wait a week after it left the board", async () => {
    const notifier = start();
    await notifier.read([item(1)]);
    now += 8 * 86_400_000;
    await notifier.read([item(2)]);
    expect(Object.keys(JSON.parse(readFileSync(join(dir, "seen-waits.json"), "utf8")))).toHaveLength(1);
  });
});
