import { describe, expect, it } from "vitest";
import { ledgerViewOf, metricsOf, type LedgerEntry } from "../src/shared/board";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();

const ci = (at: string, pr: number, sha: string, verdict: "pass" | "fail" | "infra", step: string | null = null, job: string | null = null): LedgerEntry => ({ kind: "ci", at, repo: "acme/web", pr, sha, verdict, job, step, project: "web", runId: null });
const merged = (at: string, pr: number): LedgerEntry => ({ kind: "merged", at, repo: "acme/web", pr, sha: `m${pr}`, project: "web", runId: null });

describe("the ledger view", () => {
  const entries: LedgerEntry[] = [
    // Week 1 (oldest): PR 1 fails, is fixed, merges.
    ci(daysAgo(26), 1, "a1", "fail", "Lint", "Checks"),
    ci(daysAgo(25), 1, "a2", "pass"),
    merged(daysAgo(24), 1),
    // Week 2: PR 2 ready for two hours, merged; an infra failure.
    ci(daysAgo(18), 2, "b1", "pass"),
    merged(new Date(NOW - 18 * DAY + 2 * 3_600_000).toISOString(), 2),
    ci(daysAgo(17), 3, "c1", "infra"),
    // Week 3: nothing.
    // Week 4 (this one so far): two failures on the same step, a merge recorded twice, a pass.
    ci(daysAgo(3), 4, "d1", "fail", "Lint", "Checks"),
    ci(daysAgo(2), 5, "e1", "fail", "Lint", "Checks"),
    ci(daysAgo(2), 6, "f1", "fail", "Test", "Shard 1"),
    ci(daysAgo(1), 7, "g1", "pass"),
    merged(daysAgo(1), 7),
    merged(daysAgo(0.5), 7),
    // Too old for the 28 days.
    ci(daysAgo(40), 8, "h1", "fail", "Build", "Build"),
    merged(daysAgo(40), 8),
  ];

  it("counts four weeks of seven days, oldest first, each PR once and each head by its last verdict", () => {
    const view = ledgerViewOf(entries, NOW, null, null);
    expect(view.weeks.map((week) => week.start)).toEqual(["2026-11-22", "2026-11-29", "2026-12-06", "2026-12-13"]);
    expect(view.weeks.map((week) => week.accepted)).toEqual([1, 1, 0, 1]);
    expect(view.weeks.map((week) => week.ciFinished)).toEqual([2, 2, 0, 4]);
    expect(view.weeks.map((week) => week.ciFailed)).toEqual([1, 0, 0, 3]);
  });

  it("names the failing steps most frequent first, up to five, and counts infra failures", () => {
    const many = [...entries, ...["Deploy", "Docs", "Types", "E2E"].map((step, index) => ci(daysAgo(1), 20 + index, `z${index}`, "fail", step, "Job"))];
    const view = ledgerViewOf(many, NOW, null, null);
    expect(view.topSteps).toEqual([
      { step: "Checks · Lint", count: 3 },
      { step: "Job · Deploy", count: 1 },
      { step: "Job · Docs", count: 1 },
      { step: "Job · E2E", count: 1 },
      { step: "Job · Types", count: 1 },
    ]);
    expect(ledgerViewOf(entries, NOW, null, null).totals.ci.infra).toBe(1);
  });

  it("matches the board's measures for the same entries", () => {
    const usage = { cost: 9, tokens: 3000 };
    const reverted = ["acme/web#1", "acme/web#8"];
    const view = ledgerViewOf(entries, NOW, usage, reverted);
    const metrics = metricsOf(entries, NOW, usage, reverted);
    expect(view.totals).toEqual({
      accepted: metrics.accepted.month,
      readyMedianMinutes: metrics.readyToMerge.medianMinutes,
      ci: { finished: metrics.ci.finished, failed: metrics.ci.failed, infra: metrics.ci.infra },
      reverts: metrics.reverts?.count ?? null,
      tokensPerAccepted: metrics.tokensPerAccepted,
      costPerAccepted: metrics.costPerAccepted,
    });
    // PR 8 merged outside the 28 days, so its revert is not counted.
    expect(view.totals.reverts).toBe(1);
    expect(view.totals.accepted).toBe(3);
    expect(view.topSteps.slice(0, 3)).toEqual(metrics.ci.topSteps);
    expect(view.weeks.reduce((sum, week) => sum + week.accepted, 0)).toBe(view.totals.accepted);
    expect(view.weeks.reduce((sum, week) => sum + week.ciFinished, 0)).toBe(view.totals.ci.finished);
  });

  it("says when the spend or the reverts could not be counted, and when the ledger is younger than four weeks", () => {
    const view = ledgerViewOf([ci(daysAgo(5), 1, "a", "pass"), merged(daysAgo(4), 1)], NOW, null, null);
    expect(view.totals.costPerAccepted).toBeNull();
    expect(view.totals.tokensPerAccepted).toBeNull();
    expect(view.totals.reverts).toBeNull();
    expect(view.since).toBe(daysAgo(5));
    expect(ledgerViewOf(entries, NOW, null, null).since).toBeNull();
  });

  it("counts a head once, in the week of its last verdict, and a record stamped after now in the current week", () => {
    const rerun: LedgerEntry[] = [ci(daysAgo(20), 1, "a", "fail", "Lint", "Checks"), ci(daysAgo(2), 1, "a", "pass"), merged(new Date(NOW + 60_000).toISOString(), 1)];
    const view = ledgerViewOf(rerun, NOW, null, null);
    expect(view.weeks.map((week) => week.ciFinished)).toEqual([0, 0, 0, 1]);
    expect(view.weeks.map((week) => week.ciFailed)).toEqual([0, 0, 0, 0]);
    expect(view.weeks.map((week) => week.accepted)).toEqual([0, 0, 0, 1]);
    expect(view.totals.accepted).toBe(metricsOf(rerun, NOW, null, null).accepted.month);
    expect(view.totals.ci).toEqual({ finished: 1, failed: 0, infra: 0 });
  });

  it("is empty with no entries", () => {
    const view = ledgerViewOf([], NOW, null, []);
    expect(view.weeks.every((week) => week.accepted === 0 && week.ciFinished === 0)).toBe(true);
    expect(view.totals.readyMedianMinutes).toBeNull();
    expect(view.topSteps).toEqual([]);
  });
});
