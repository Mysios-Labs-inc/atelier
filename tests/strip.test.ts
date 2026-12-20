import { describe, expect, it } from "vitest";
import type { BoardView, LaneCommission } from "../src/shared/board";
import { stripOf } from "../src/ui/shop/strip";

const commission = (prs: LaneCommission["prs"], hands: LaneCommission["hands"] = []): LaneCommission => ({
  leadId: "lead",
  runId: null,
  title: "A commission",
  team: "fix",
  state: "working",
  tasks: { todo: 0, doing: 0, done: 0 },
  hands,
  prs,
  waiting: 0,
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const pr = (number: number, state: "open" | "merged" | "closed", verdict: string) => ({ number, url: `https://github.com/acme/web/pull/${number}`, state, verdict });
const hand = (state: string) => ({ title: `hand-${state}`, agent: "omp", model: null, state });

const board = (lanes: BoardView["lanes"], working: number): BoardView => ({
  waiting: [],
  hands: { working, cap: 4, byModel: [] },
  lanes,
  metrics: { accepted: { week: 3, month: 9 }, costPerAccepted: null, tokensPerAccepted: null, readyToMerge: { medianMinutes: null, samples: 0 }, ci: { finished: 0, failed: 0, infra: 0, topSteps: [] }, since: null, reverts: null },
  at: "2026-12-01T00:00:00.000Z",
});

describe("stripOf", () => {
  it("counts only open PRs whose latest verdict failed as CI red now", () => {
    const view = board([
      { project: "web", commissions: [commission([pr(1, "open", "fail"), pr(2, "open", "pass"), pr(3, "open", "pending"), pr(4, "closed", "fail"), pr(5, "merged", "fail")])] },
      { project: "api", commissions: [commission([pr(6, "open", "fail"), pr(7, "open", "infra")])] },
    ], 0);
    expect(stripOf(view)).toMatchObject({ ciRed: 2, commissions: 2, mergedWeek: 3 });
  });

  it("never shows more hands waiting on a permission than hands at work", () => {
    // The lanes can lag the live count by a read: three blocked hands against two counted must still draw two.
    const view = board([{ project: "web", commissions: [commission([], [hand("blocked"), hand("blocked"), hand("blocked"), hand("working")])] }], 2);
    expect(stripOf(view)).toMatchObject({ working: 2, blocked: 2, cap: 4 });
  });
});
