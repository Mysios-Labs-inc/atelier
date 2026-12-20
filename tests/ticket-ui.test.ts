import { describe, expect, it } from "vitest";
import type { RunDetail } from "../src/shared/views";
import { routeOf } from "../src/ui/shop/route";
import { piecesOf } from "../src/ui/shop/ticket";

describe("the full screen's routes", () => {
  it("opens the counter and resolves links against the token's folder", () => {
    expect(routeOf("/tok123/counter", null)).toEqual({ route: { screen: "counter" }, base: "/tok123/" });
  });

  it("opens a commission's ticket, with or without a trailing slash, its id decoded", () => {
    expect(routeOf("/tok123/c/term_ab%3Acd", null)).toEqual({ route: { screen: "ticket", leadId: "term_ab:cd" }, base: "/tok123/" });
    expect(routeOf("/tok123/c/term_1/", null).route).toEqual({ screen: "ticket", leadId: "term_1" });
  });

  it("keeps a malformed escape raw instead of failing the page", () => {
    expect(routeOf("/tok123/c/term_%E0%A4%A", null).route).toEqual({ screen: "ticket", leadId: "term_%E0%A4%A" });
  });

  it("takes the dev harness's route over the file's path", () => {
    expect(routeOf("/Users/me/dev/app-harness.html", "c/lead-team-1")).toEqual({ route: { screen: "ticket", leadId: "lead-team-1" }, base: "" });
    expect(routeOf("/Users/me/dev/app-harness.html", null).route).toEqual({ screen: "counter" });
  });

  it("names the floor, the dock and the ledger, and sends any other page to the counter", () => {
    expect(routeOf("/tok123/floor", null)).toEqual({ route: { screen: "floor" }, base: "/tok123/" });
    expect(routeOf("/tok123/dock/", null)).toEqual({ route: { screen: "dock" }, base: "/tok123/" });
    expect(routeOf("/Users/me/dev/app-harness.html", "ledger")).toEqual({ route: { screen: "ledger" }, base: "" });
    expect(routeOf("/tok123/settings", null).route).toEqual({ screen: "counter" });
  });
});

type Task = RunDetail["tasks"][number];
type Member = RunDetail["members"][number];
const pr = (state: "open" | "merged" | "closed", verdict: "pass" | "fail" | "pending" | "infra" = "pending") => ({ number: 7, url: "https://github.com/acme/web/pull/7", repo: "acme/web", headSha: "abc", state, draft: false, verdict, checks: [], queue: null, failure: null, humanMerge: null, reran: false, headSince: "2026-05-01T08:00:00Z", checkedAt: "2026-05-01T09:00:00Z" });
const member = (agentId: string, patch: Partial<Member> = {}): Member => ({ role: "builder", agentId, title: `builder#${agentId}`, state: "working", task: "Build it", result: null, collected: false, readSeq: 0, inboxSeq: 0, retired: false, dispatchedAt: "2026-05-01T09:00:00Z", agent: "omp", model: null, live: null, pr: null, ciError: null, ...patch });
const task = (id: string, state: Task["state"], owner: string | null): Task => ({ id, title: `Task ${id}`, detail: "", role: null, deps: [], waitingOn: [], files: [], state, owner, ownerTitle: owner ? `builder#${owner}` : null, result: "", plan: null, feedback: "", createdBy: "lead", updatedAt: "2026-05-01T09:00:00Z" });
const run = (tasks: Task[], members: Member[], claims: RunDetail["claims"] = []) => ({ tasks, members, claims }) as unknown as RunDetail;

describe("the ticket's pieces", () => {
  it("puts each task in its lifecycle column, a piece with an open PR in CI whatever its task says", () => {
    const pieces = piecesOf(run(
      [task("T1", "todo", null), task("T2", "doing", "a"), task("T3", "done", "b"), task("T4", "done", "c"), task("T5", "done", "d"), task("T6", "dropped", "a")],
      [member("a"), member("b", { pr: pr("open", "fail") }), member("c", { pr: pr("merged", "pass") }), member("d")],
    ));
    expect(pieces.map((piece) => [piece.id, piece.column])).toEqual([["T1", "waiting"], ["T2", "building"], ["T3", "inCi"], ["T4", "done"], ["T5", "done"]]);
  });

  it("carries a piece's plan verdict and the files its owner holds while it works on it", () => {
    const working = { ...task("T2", "doing", "a"), plan: { text: "", status: "pending" as const, feedback: "", delivered: true } };
    const pieces = piecesOf(run([working, task("T3", "done", "a")], [member("a")], [{ role: "builder", agentId: "a", path: "src/api.ts", at: "2026-05-01T09:00:00Z" }]));
    expect(pieces[0]).toMatchObject({ plan: "pending", claims: ["src/api.ts"] });
    // A finished piece no longer holds anything, even if the owner still does for another one.
    expect(pieces[1]).toMatchObject({ plan: null, claims: [] });
  });

  it("falls back to the hands' assignments when a run has no tasks", () => {
    const pieces = piecesOf(run([], [member("a"), member("b", { state: "done" }), member("c", { state: "done", pr: pr("open") })]));
    expect(pieces.map((piece) => piece.column)).toEqual(["building", "done", "inCi"]);
  });
});
