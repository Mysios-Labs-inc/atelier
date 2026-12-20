import { describe, expect, it } from "vitest";
import type { WaitItem } from "../src/shared/board";
import { cardKey } from "../src/ui/shop/counter";

const item = (patch: Partial<WaitItem>): WaitItem => ({
  kind: "permission",
  leadId: "lead",
  terminalId: "t1",
  project: "acme-web",
  commission: "Fix the totals",
  who: "builder#1",
  pr: null,
  brief: null,
  ci: null,
  detail: null,
  prompt: null,
  question: null,
  url: null,
  since: "2026-12-01T10:00:00.000Z",
  ...patch,
});

describe("cardKey", () => {
  it("gives a new prompt in the same terminal its own card, so an answer to the old one never shows on it", () => {
    const first = item({ prompt: { lines: ["Allow tool: bash", "Command: git log"], truncated: false } });
    const next = item({ prompt: { lines: ["Allow tool: bash", "Command: rm -rf build"], truncated: false } });
    expect(cardKey(first)).not.toBe(cardKey(next));
  });

  it("keeps two kinds of CI trouble on the same PR, and two hands without a PR, apart", () => {
    const unfollowed = item({ kind: "ci", ci: "unfollowed", pr: 41, terminalId: "lead" });
    const rerunFailed = item({ kind: "ci", ci: "rerun-failed", pr: 41, terminalId: "lead" });
    expect(cardKey(unfollowed)).not.toBe(cardKey(rerunFailed));
    const handA = item({ kind: "ci", ci: "unfollowed", pr: null, terminalId: "lead", who: "a#1" });
    const handB = item({ kind: "ci", ci: "unfollowed", pr: null, terminalId: "lead", who: "b#2" });
    expect(cardKey(handA)).not.toBe(cardKey(handB));
  });

  it("keeps the same card across reads of the same wait", () => {
    expect(cardKey(item({}))).toBe(cardKey(item({})));
  });
});
