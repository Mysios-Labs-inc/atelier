import { describe, expect, it } from "vitest";
import type { Lane, LaneCommission, WaitItem } from "../src/shared/board";
import type { DockLane, DockPr, DockRun } from "../src/shared/dock";
import type { FloorAgent, Pose } from "../src/shared/floor";
import { benchFigures, dockInOrder, endedInView, focusedWait, lanesInOrder, lookFirst, prNeedsLook, restByKind } from "../src/ui/shop/fold";

const wait = (kind: WaitItem["kind"], terminalId: string): WaitItem => ({
  kind, leadId: "lead", terminalId, project: "acme-web", commission: "Fix the totals", who: null, pr: null, brief: null, ci: null, detail: null, prompt: null, question: null, url: null, since: "2026-12-01T10:00:00.000Z",
});

const commission = (leadId: string, waiting: number): LaneCommission => ({
  leadId, runId: null, title: leadId, team: "fix", state: "working", tasks: { todo: 0, doing: 1, done: 0 }, hands: [], prs: [], waiting, updatedAt: "2026-12-01T10:00:00.000Z",
});
const lane = (project: string, ...commissions: LaneCommission[]): Lane => ({ project, commissions });

const figure = (title: string, pose: Pose, role: FloorAgent["role"] = "hand"): FloorAgent => ({ terminalId: title, leadId: "lead", role, title, agent: "omp", model: null, pose, commission: "Fix the totals", piece: null, since: null, onCounter: false });

const pr = (number: number, over: Partial<DockPr> = {}): DockPr => ({ number, title: `PR ${number}`, url: `https://github.com/acme/web/pull/${number}`, author: "ana", draft: false, branch: `b${number}`, ticket: null, checks: "pass", reviewRequested: false, ...over });
const run = (id: number, conclusion: string | null): DockRun => ({ id, branch: "main", sha: "abc", workflow: "CI", status: "completed", conclusion, url: "https://github.com/acme/web/actions/runs/1", createdAt: "2026-12-01T10:00:00.000Z", rerun: null });
const dockLane = (project: string, over: Partial<DockLane> = {}): DockLane => ({ project, repo: `acme/${project}`, problem: null, issues: [], prs: [], runs: [run(1, "success")], checkedAt: null, ...over });

describe("focusedWait", () => {
  const items = [wait("permission", "a"), wait("permission", "b"), wait("question", "lead"), wait("brief", "lead"), wait("ci", "lead"), wait("merge", "lead"), wait("permission", "late")];

  it("finds the most urgent card filed under the terminal, shown among the first five", () => {
    expect(focusedWait(items, "lead")).toEqual({ item: items[2], folded: false });
  });

  it("says a card past the first five is folded, so its kind opens", () => {
    expect(focusedWait(items, "late")).toEqual({ item: items[6], folded: true });
  });

  it("finds nothing for a terminal with no card, or no terminal asked for", () => {
    expect(focusedWait(items, "gone")).toBeNull();
    expect(focusedWait(items, null)).toBeNull();
  });
});

describe("restByKind", () => {
  it("counts only the waits past the first five, one group per kind, in the order the kinds first wait", () => {
    const items = [wait("permission", "a"), wait("permission", "b"), wait("brief", "c"), wait("ci", "d"), wait("merge", "e"), wait("merge", "f"), wait("question", "g"), wait("merge", "h")];
    expect(restByKind(items).map(({ kind, items: group }) => [kind, group.map((item) => item.terminalId)])).toEqual([["merge", ["f", "h"]], ["question", ["g"]]]);
  });
});

describe("lanesInOrder", () => {
  it("folds the projects with nothing for the master once more than five commissions are open, and puts the others first", () => {
    const lanes = [lane("docs", commission("d1", 0), commission("d2", 0)), lane("api", commission("a1", 2)), lane("web", commission("w1", 0), commission("w2", 1), commission("w3", 0))];
    expect(lanesInOrder(lanes).map(({ lane: shown, folds }) => [shown.project, folds])).toEqual([["api", false], ["web", false], ["docs", true]]);
  });

  it("folds nothing in a small shop", () => {
    const lanes = [lane("docs", commission("d1", 0)), lane("api", commission("a1", 1))];
    expect(lanesInOrder(lanes).every(({ folds }) => !folds)).toBe(true);
  });
});

describe("benchFigures", () => {
  it("stands the foreman first, then the hands that wait on the master or failed, and folds two or more idle hands", () => {
    const { shown, idle } = benchFigures([figure("foreman", "working", "foreman"), figure("a", "working"), figure("b", "idle"), figure("c", "failed"), figure("d", "waits"), figure("e", "idle")]);
    expect(shown.map((agent) => agent.title)).toEqual(["foreman", "d", "c", "a"]);
    expect(idle.map((agent) => agent.title)).toEqual(["b", "e"]);
  });

  it("keeps a single idle hand on the bench", () => {
    const { shown, idle } = benchFigures([figure("a", "working"), figure("b", "idle")]);
    expect(shown.map((agent) => agent.title)).toEqual(["a", "b"]);
    expect(idle).toEqual([]);
  });
});

describe("dockInOrder", () => {
  it("with more than three lanes, folds those with nothing red or for the master, and puts the rest first", () => {
    const lanes = [dockLane("docs"), dockLane("web", { runs: [run(2, "failure")] }), dockLane("mobile"), dockLane("billing", { prs: [pr(80, { reviewRequested: true })] })];
    expect(dockInOrder(lanes).map(({ lane: shown, folds }) => [shown.project, folds])).toEqual([["web", false], ["billing", false], ["docs", true], ["mobile", true]]);
  });

  it("keeps a lane that can't be read open, to say why", () => {
    const lanes = [dockLane("docs"), dockLane("mobile"), dockLane("web"), dockLane("sandbox", { repo: null, problem: "No GitHub remote: origin is not set.", runs: [] })];
    expect(dockInOrder(lanes).find(({ lane: shown }) => shown.project === "sandbox")?.folds).toBe(false);
  });

  it("folds nothing with three lanes or fewer", () => {
    expect(dockInOrder([dockLane("docs"), dockLane("mobile"), dockLane("web")]).every(({ folds }) => !folds)).toBe(true);
  });

  it("lists the PRs that are red or ask for the master's review first, each group in its own order", () => {
    const prs = [pr(1), pr(2, { checks: "fail" }), pr(3), pr(4, { reviewRequested: true })];
    expect(lookFirst(prs, prNeedsLook).map((row) => row.number)).toEqual([2, 4, 1, 3]);
  });
});

describe("endedInView", () => {
  const ended = Array.from({ length: 8 }, (_, index) => ({ terminalId: `old-${index}` }));

  it("lists the newest five and the one in view however old, and counts the rest as older", () => {
    const { shown, older } = endedInView(ended, "old-7", false);
    expect(shown.map((lead) => lead.terminalId)).toEqual(["old-0", "old-1", "old-2", "old-3", "old-4", "old-7"]);
    expect(older).toBe(2);
  });

  it("lists every one once the older ones are asked for", () => {
    expect(endedInView(ended, "old-0", true)).toEqual({ shown: ended, older: 0 });
  });
});
