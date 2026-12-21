import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DECIDE_NOW, handsAtWork, lanesOf, maxHandsOf, metricsOf, readySinceOf, revertedBy, waitingItems, waitTitle, type BoardLead, type LedgerEntry } from "../src/shared/board";
import type { PrCiView } from "../src/shared/ci";
import type { Question } from "../src/shared/ticket";
import type { LeadView } from "../src/shared/views";
import { appendLedger, ledgerFromRuns, readLedger, seedLedger } from "../src/worker/ledger";
import type { RunEvent } from "../src/shared/flow";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const pr = (number: number, over: Partial<PrCiView> = {}): PrCiView => ({
  number, url: `https://github.com/acme/web/pull/${number}`, repo: "acme/web", headSha: `sha${number}`, state: "open", draft: false, verdict: "pending", checks: [], queue: null, failure: null, humanMerge: null, reran: false, headSince: ago(30), checkedAt: ago(5), ...over,
});

type RunMember = NonNullable<LeadView["run"]>["members"][number];
const runMember = (agentId: string, over: Partial<RunMember> = {}): RunMember => ({ role: "builder", agentId, title: agentId, state: "working", task: "", retired: false, dispatchedAt: ago(30), agent: "omp", model: "@task", pr: null, ciError: null, ...over });

function lead(id: string, over: Partial<LeadView> = {}, members: RunMember[] = []): LeadView {
  return {
    terminalId: id, workspaceId: null, workspaceName: "web", path: "/repos/web", teamTitle: "fix", source: "", team: {} as LeadView["team"], language: "en", configured: "delegation", override: null, locked: null, effective: "delegation",
    state: "done", createdAt: ago(120), ended: false, roles: [],
    members: members.map((member) => ({ terminalId: member.agentId, role: member.role, title: member.title, agent: "omp", model: "@task", state: member.state === "working" ? "working" : "done", worktree: null })),
    pendingBrief: null,
    questionWaits: false,
    run: { id: `R${id}`, mode: "delegation", title: `Commission ${id}`, status: "active", round: 1, rounds: 1, planApproval: false, language: "en", createdAt: ago(120), updatedAt: ago(30), brief: null, members, tasks: [], posts: [], postCount: 0, claims: [], events: [], batches: [] },
    runCount: 1, worktrees: [],
    ...over,
  };
}

const on = (view: LeadView, project = "web", question: Question | null = null): BoardLead => ({ view, project, question });

describe("what waits on the master", () => {
  it("puts an agent stopped for a person first, then a brief, CI it can't fix, and green PRs, oldest first within each", () => {
    const leads = [
      on(lead("L1", {}, [runMember("m1", { pr: pr(3, { verdict: "pass", checkedAt: ago(10) }) })])),
      on(lead("L2", { state: "blocked" })),
      on(lead("L3", { pendingBrief: { brief: { title: "Dark mode", goal: "g", requirements: [], acceptance: [], constraints: [], outOfScope: [] }, roles: [], rounds: 1, planApproval: false, tasks: [], at: ago(60), confirmed: false } })),
      on(lead("L4", {}, [runMember("m4", { pr: pr(5, { verdict: "pass", checkedAt: ago(1) }) }), runMember("m5", { ciError: "gh is not signed in" })])),
    ];
    const items = waitingItems(leads, new Map([["acme/web#5", ago(90)]]));
    expect(items.map((item) => `${item.kind}:${item.leadId}`)).toEqual(["permission:L2", "brief:L3", "ci:L4", "merge:L4", "merge:L1"]);
    expect(items.find((item) => item.pr === 5)!.since).toBe(ago(90));
    expect(waitTitle(items[0]!, "en")).toBe("The orchestrator waits for you");
    expect(waitTitle(items[1]!, "zh")).toBe("确认需求简报：Dark mode");
  });

  it("puts a foreman's open question after permissions and before briefs, dated from when it was asked, and one per lead", () => {
    const asked = (id: string, minutes: number): Question => ({ id, text: "Ship it now?", options: [{ label: "Now", detail: null }, { label: "Later", detail: "After the freeze" }], recommended: 1, at: ago(minutes) });
    const brief = { brief: { title: "Dark mode", goal: "g", requirements: [], acceptance: [], constraints: [], outOfScope: [] }, roles: [], rounds: 1, planApproval: false, tasks: [], at: ago(300), confirmed: false };
    const leads = [
      on(lead("L1", { pendingBrief: brief })),
      on(lead("L2"), "web", asked("q2", 10)),
      on(lead("L3", { state: "blocked" })),
      on(lead("L4"), "web", asked("q4", 50)),
      on(lead("L5", { ended: true }), "web", asked("q5", 90)),
    ];
    const items = waitingItems(leads);
    expect(items.map((item) => `${item.kind}:${item.leadId}`)).toEqual(["permission:L3", "question:L4", "question:L2", "brief:L1"]);
    const second = items.find((item) => item.leadId === "L2")!;
    expect(second).toMatchObject({ terminalId: "L2", since: ago(10), question: { id: "q2", recommended: 1 }, prompt: null });
    expect(items.filter((item) => item.kind !== "question").every((item) => item.question === null)).toBe(true);
    expect(waitTitle(second, "en")).toBe("The orchestrator asks you to decide");
  });

  it("carries the recognized prompt on a permission item only, null when the screen was not recognized", () => {
    const prompt = { lines: ["Allow tool: bash", "Command: git log -1 --oneline", "❯ Approve", "  Deny"], truncated: false, options: 2 };
    const leads = [
      on(lead("L1", { state: "blocked" })),
      on(lead("L2", {}, [runMember("m2", { pr: pr(9, { verdict: "pass" }) })]), "web"),
    ];
    leads[1]!.view.members[0]!.state = "waiting";
    const items = waitingItems(leads, new Map(), new Map([["L1", prompt], ["m2", { lines: ["Allow tool: write"], truncated: false, options: 0 }], ["L2", prompt]]));
    expect(items.map((item) => [item.kind, item.terminalId, item.prompt])).toEqual([
      ["permission", "L1", prompt],
      ["permission", "m2", { lines: ["Allow tool: write"], truncated: false, options: 0 }],
      ["merge", "L2", null],
    ]);
    expect(waitingItems(leads).map((item) => item.prompt)).toEqual([null, null, null]);
  });

  it("dates a permission from when the agent stopped, not from the run's last change", () => {
    const leads = [on(lead("L1", { state: "blocked" }))];
    const stopped = ago(1);
    const [withStop] = waitingItems(leads, new Map(), new Map(), new Map([["L1", stopped]]));
    expect(withStop!.since).toBe(stopped);
    // Without Orca's time for it, the run's last change is the best there is.
    const [without] = waitingItems(leads);
    expect(without!.since).not.toBe(stopped);
  });

  it("leaves out drafts, merged and pending PRs, confirmed briefs, ended sessions, and a red PR the lead still owns", () => {
    const leads = [
      on(lead("L1", {}, [
        runMember("a", { pr: pr(1, { verdict: "pass", draft: true }) }),
        runMember("b", { pr: pr(2, { verdict: "pass", state: "merged" }) }),
        runMember("c", { pr: pr(3, { verdict: "pending" }) }),
        runMember("d", { pr: pr(4, { verdict: "fail" }) }),
        runMember("e", { pr: pr(6, { verdict: "infra", reran: false }) }),
      ])),
      on(lead("L2", { state: "blocked", ended: true })),
    ];
    expect(waitingItems(leads)).toEqual([]);
  });

  it("asks for a look before a merge the gate stopped, and names a failure that a rerun didn't fix", () => {
    const leads = [on(lead("L1", {}, [
      runMember("a", { pr: pr(1, { verdict: "pass", humanMerge: ["touches .github/workflows/ci.yml"] }) }),
      runMember("b", { pr: pr(2, { verdict: "infra", reran: true, failure: { job: "test", step: "Install", link: "x" } }) }),
    ]))];
    const [ci, merge] = waitingItems(leads);
    expect(waitTitle(ci!, "en")).toBe("PR #2: CI failed again after the plugin's rerun");
    expect(ci!.detail).toBe("test · Install");
    expect(waitTitle(merge!, "en")).toBe("Merge PR #1, after a look at: touches .github/workflows/ci.yml");
  });

  it("is shown five at a time", () => {
    expect(DECIDE_NOW).toBe(5);
  });
});

describe("the commissions in lanes", () => {
  it("groups by project in name order, newest commission first, with retired hands left out", () => {
    const leads = [
      on(lead("L1", {}, [runMember("m1"), runMember("m2", { retired: true })]), "web"),
      on(lead("L2", { run: { ...lead("L2").run!, updatedAt: ago(1) } }), "web"),
      on(lead("L3"), "api"),
      on(lead("L4", { ended: true }), "api"),
      on(lead("L5", { run: { ...lead("L5").run!, status: "closed" } }), "api"),
      on(lead("L6", { run: null, state: "unknown" }), "api"),
    ];
    const lanes = lanesOf(leads, []);
    expect(lanes.map((lane) => [lane.project, lane.commissions.map((commission) => commission.leadId)])).toEqual([["api", ["L3"]], ["web", ["L2", "L1"]]]);
    expect(lanes[1]!.commissions[1]!.hands.map((hand) => hand.title)).toEqual(["m1"]);
  });

  it("counts the hands that take a place under the cap, a hand stopped on a permission too, by model", () => {
    const blocked = lead("L3", {}, [runMember("d")]);
    blocked.members[0]!.state = "blocked";
    const asking = lead("L4", {}, [runMember("e")]);
    asking.members[0]!.state = "waiting";
    const leads = [on(lead("L1", {}, [runMember("a"), runMember("b", { state: "done" })])), on(lead("L2", {}, [runMember("c")])), on(blocked), on(asking)];
    expect(handsAtWork(leads, 4)).toEqual({ working: 3, cap: 4, byModel: [{ model: "@task", count: 3 }] });
  });

  it("shows no home path a lead wrote in a run title or that a CI error names", () => {
    const base = lead("L1", {}, [runMember("a", { ciError: "git failed in /home/someone/work/app: no remote" })]);
    const view = { ...base, run: { ...base.run!, title: "Repo: /Users/someone/code/app (local)" } };
    const waiting = waitingItems([on(view)]);
    const sent = JSON.stringify({ waiting, lanes: lanesOf([on(view)], waiting) });
    expect(sent).not.toMatch(/\/Users\/|\/home\//);
    expect(waiting[0]!.commission).toBe("Repo: ~/code/app (local)");
    expect(waiting[0]!.detail).toBe("git failed in ~/work/app: no remote");
  });

  it("reads the cap setting as a whole number of at least one, else four", () => {
    expect([maxHandsOf(2), maxHandsOf(0), maxHandsOf(2.5), maxHandsOf("3"), maxHandsOf(undefined)]).toEqual([2, 4, 4, 4, 4]);
  });
});

describe("the measures", () => {
  const ci = (pr: number, sha: string, verdict: "pass" | "fail" | "infra", minutes: number, step: string | null = null): LedgerEntry => ({ kind: "ci", at: ago(minutes), repo: "acme/web", pr, sha, verdict, job: step ? "test" : null, step, project: "web", runId: null });
  const merged = (pr: number, minutes: number): LedgerEntry => ({ kind: "merged", at: ago(minutes), repo: "acme/web", pr, sha: `s${pr}`, project: "web", runId: null });

  it("counts merges by week and month once each, and the median wait from first green to merge", () => {
    const ledger = [
      ci(1, "a", "pass", 100), merged(1, 40), merged(1, 30),
      ci(2, "b", "pass", 50 * 24 * 60), merged(2, 10 * 24 * 60),
      ci(3, "c", "pass", 400), merged(3, 100),
      merged(4, 40 * 24 * 60),
    ];
    const metrics = metricsOf(ledger, NOW, { cost: 9, tokens: 3000 }, []);
    expect(metrics.accepted).toEqual({ week: 2, month: 3 });
    expect(metrics.readyToMerge.samples).toBe(3);
    expect(metrics.readyToMerge.medianMinutes).toBe(300);
    expect(metrics.costPerAccepted).toBe(3);
    expect(metrics.tokensPerAccepted).toBe(1000);
  });

  it("counts one verdict per PR head, the last, and names the steps that failed most", () => {
    const ledger = [
      ci(1, "a", "fail", 90, "Lint"), ci(1, "a", "pass", 80),
      ci(1, "b", "fail", 70, "Lint"),
      ci(2, "c", "fail", 60, "Tests"),
      ci(3, "d", "infra", 50),
      ci(4, "e", "fail", 40 * 24 * 60, "Old"),
    ];
    expect(metricsOf(ledger, NOW, null, null).ci).toEqual({ finished: 4, failed: 2, infra: 1, topSteps: [{ step: "test · Lint", count: 1 }, { step: "test · Tests", count: 1 }] });
  });

  it("has no cost without usage or merges, and counts only reverts of PRs merged in the window", () => {
    expect(metricsOf([], NOW, { cost: 5, tokens: 10 }, []).costPerAccepted).toBeNull();
    const ledger = [merged(1, 10), merged(2, 20)];
    expect(metricsOf(ledger, NOW, null, ["acme/web#2", "acme/web#9"]).reverts).toEqual({ count: 1, prs: ["acme/web#2"] });
    expect(metricsOf(ledger, NOW, null, null).reverts).toBeNull();
  });

  it("says the measures start at the ledger's first entry when that is inside the 28 days", () => {
    expect(metricsOf([merged(1, 60), merged(2, 30)], NOW, null, []).since).toBe(ago(60));
    expect(metricsOf([merged(1, 40 * 24 * 60), merged(2, 30)], NOW, null, []).since).toBeNull();
  });

  it("finds when each PR first went green", () => {
    expect(readySinceOf([ci(1, "a", "pass", 10), ci(1, "a", "pass", 30), ci(2, "b", "fail", 5)])).toEqual(new Map([["acme/web#1", ago(30)]]));
  });
});

describe("reverts", () => {
  it("reads GitHub's revert PRs for the PRs they revert in the same repository", () => {
    const prs = [
      { title: 'Revert "Fix slug"', body: "Reverts acme/web#12\n\nCloses #15" },
      { title: "Revert the cache", body: "This reverts https://github.com/acme/web/pull/14 and https://github.com/other/repo/pull/3." },
      { title: "Revert the export", body: "Reverts other/repo#3" },
      { title: "Fix revert button", body: "Reverts acme/web#20" },
    ];
    expect(revertedBy("acme/web", prs).sort()).toEqual(["acme/web#12", "acme/web#14"]);
  });
});

describe("the ledger file", () => {
  it("keeps every entry in order and skips a line cut short", async () => {
    const dir = mkdtempSync(join(tmpdir(), "atelier-ledger-"));
    await appendLedger(dir, { kind: "merged", at: ago(2), repo: "acme/web", pr: 1, sha: "a", project: "web", runId: "R1" });
    appendFileSync(join(dir, "ledger.jsonl"), '{"kind":"ci","at":');
    appendFileSync(join(dir, "ledger.jsonl"), "\n");
    await appendLedger(dir, { kind: "ci", at: ago(1), repo: "acme/web", pr: 2, sha: "b", verdict: "pass", job: null, step: null, project: "web", runId: null });
    expect((await readLedger(dir)).map((entry) => entry.pr)).toEqual([1, 2]);
    expect(await readLedger(join(dir, "missing"))).toEqual([]);
  });

  it("starts from the runs' CI events once, and never over an existing ledger", async () => {
    const event = (seq: number, action: string, subject: string, note: string): RunEvent => ({ seq, at: ago(100 - seq), component: "ci", action: action as RunEvent["action"], direction: "in", from: "plugin", to: [], subject, note, count: 1 });
    const runs = [{
      id: "R1", leadAgentId: "L1",
      events: [
        event(1, "start", "#4", "https://github.com/acme/web/pull/4"),
        event(2, "verdict", "#4", "fail 1b15442"),
        event(3, "notify", "#4", "fail"),
        event(4, "verdict", "#4", "pass 7b7a250"),
        event(5, "close", "#4", "merged"),
        event(6, "verdict", "#9", "pass aaaaaaa"),
      ],
    }];
    const entries = ledgerFromRuns(runs, () => "web");
    expect(entries.map((entry) => (entry.kind === "ci" ? `ci:${entry.verdict}:${entry.sha}` : `merged:${entry.sha}`))).toEqual(["ci:fail:1b15442", "ci:pass:7b7a250", "merged:7b7a250"]);
    expect(entries.every((entry) => entry.repo === "acme/web" && entry.pr === 4 && entry.project === "web" && entry.runId === "R1")).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "atelier-ledger-"));
    await seedLedger(dir, entries);
    await seedLedger(dir, entries.slice(0, 1));
    expect(await readLedger(dir)).toEqual(entries);
  });
});
