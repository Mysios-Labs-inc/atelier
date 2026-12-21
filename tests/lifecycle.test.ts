import { describe, expect, it } from "vitest";
import {
  addBatch, addTasks, attachPacket, claimTask, completeTask, createRun, finishMember, markCollected, rejectTask, reviewPlan, startBatch, startRound, submitPlan, upsertMember,
  type BoardTask, type Brief, type Run, type RunMember,
} from "../src/shared/collab";
import { lifecycleOf, stampOf, type LifecycleHand, type LifecycleInput, type LifecyclePr } from "../src/shared/lifecycle";
import { STEPS, type Punch } from "../src/shared/ticket";

const NOW = "2026-12-01T10:00:00.000Z";

const BRIEF: Brief = { title: "Dark mode", goal: "A theme switch.", requirements: [], acceptance: [], constraints: [], outOfScope: [], userConfirmation: "go" };

const newRun = (over: Partial<Run> = {}): Run => ({ ...createRun({ id: "R1", leadAgentId: "lead", workspaceId: "w", mode: "team", title: "Dark mode", rounds: 1, brief: BRIEF, language: "en", now: NOW }), ...over });

const member = (agentId: string, over: Partial<RunMember> = {}): RunMember => ({
  role: agentId, agentId, title: agentId, task: "", state: "working", result: null, collected: false, doneRound: 0, readSeq: 0, nudges: 0, dispatchedAt: NOW, dispatches: 0, inboxSeq: 0, retired: false, attentionTold: "", reminders: 0, roundOwed: 0, ...over,
});

const task = (id: string, over: Partial<BoardTask> = {}): BoardTask => ({
  id, title: `piece ${id}`, detail: "", role: null, deps: [], files: [], state: "todo", owner: null, ownerTitle: null, result: "", plan: null, feedback: "", returnedBy: null, createdBy: "lead", updatedAt: NOW, ...over,
});

const pr = (number: number, over: Partial<LifecyclePr> = {}): LifecyclePr => ({ number, state: "open", verdict: "pending", humanMerge: null, reran: false, ...over });

const input = (over: Partial<LifecycleInput> = {}): LifecycleInput => ({ pendingBrief: null, run: newRun(), hands: [], ended: false, question: false, personWaiting: false, ...over });

/** The strip as one word: P passed, N now, F failed, A ahead. */
const strip = (punches: readonly Punch[]) => punches.map((punch) => ({ passed: "P", now: "N", failed: "F", ahead: "A" })[punch.state]).join("");
const stripOf = (over: Partial<LifecycleInput>) => strip(lifecycleOf(input(over)));
const noteOf = (punches: readonly Punch[], step: (typeof STEPS)[number]) => punches.find((punch) => punch.step === step)!.note;
const stampFor = (over: Partial<LifecycleInput>) => {
  const given = input(over);
  return stampOf(given, lifecycleOf(given));
};
const hand = (agentId: string, pull?: LifecyclePr, ciError: string | null = null, owesPr = false): LifecycleHand => ({ agentId, pr: pull ?? null, ciError, owesPr });

/** A team run with every piece done and every hand idle: past Hands. */
const worked = (over: Partial<Run> = {}): Run =>
  newRun({
    members: [member("api", { state: "done", result: "done" }), member("ui", { state: "done", result: "done" })],
    tasks: [task("T1", { state: "done", owner: "api" }), task("T2", { state: "done", owner: "ui" })],
    ...over,
  });

describe("the eight punches", () => {
  it("always has eight, in the order of the steps", () => {
    for (const given of [input({ run: null }), input({ pendingBrief: { confirmed: false }, run: null }), input({ run: worked() }), input({ ended: true })]) {
      expect(lifecycleOf(given).map((punch) => punch.step)).toEqual([...STEPS]);
    }
  });

  it("gives a note only to steps that have been reached", () => {
    const punches = lifecycleOf(input({ run: worked({ tasks: [task("T1", { state: "doing", owner: "api" })] }) }));
    for (const punch of punches) expect(punch.note === null).toBe(punch.state === "ahead");
  });
});

describe("Intake", () => {
  it("is now while a brief waits for the master, and the stamp says intake", () => {
    const over = { pendingBrief: { confirmed: false }, run: null };
    expect(stripOf(over)).toBe("NAAAAAAA");
    expect(noteOf(lifecycleOf(input(over)), "intake")).toBe("the spec waits for you to confirm it");
    expect(stampFor(over)).toBe("intake");
  });

  it("stays now after the master confirmed, until the run exists, and the stamp no longer says intake", () => {
    const over = { pendingBrief: { confirmed: true }, run: null };
    expect(stripOf(over)).toBe("NAAAAAAA");
    expect(stampFor(over)).toBe("working");
  });

  it("is now before the foreman has recorded any brief", () => {
    expect(stripOf({ run: null })).toBe("NAAAAAAA");
    expect(noteOf(lifecycleOf(input({ run: null })), "intake")).toBe("the orchestrator has not recorded a spec yet");
  });

  it("is passed once a run exists, with the note for the mode", () => {
    expect(noteOf(lifecycleOf(input()), "intake")).toBe("spec confirmed");
    expect(noteOf(lifecycleOf(input({ run: newRun({ mode: "delegation", brief: null }) })), "intake")).toBe("no spec when solo");
  });

  it("starts the strip again when a new brief waits after an earlier run, even if that run's CI had failed", () => {
    const over = { pendingBrief: { confirmed: false }, run: worked(), hands: [hand("api", pr(4, { verdict: "fail" }))] };
    expect(stripOf(over)).toBe("NAAAAAAA");
  });

  it("starts again after a run the foreman closed: the session goes on, so a new brief waits at Intake, not behind a Closed stamp", () => {
    const over = { pendingBrief: { confirmed: false }, run: worked({ status: "closed" }) };
    expect(stripOf(over)).toBe("NAAAAAAA");
    expect(stampFor(over)).toBe("intake");
  });
});

describe("Plan", () => {
  it("is now while the board has no pieces", () => {
    expect(stripOf({})).toBe("PNAAAAAA");
    expect(noteOf(lifecycleOf(input()), "plan")).toBe("no subtasks on the board yet");
  });

  it("is now while subtasks wait to be handed out", () => {
    const run = newRun({ tasks: [task("T1"), task("T2")], members: [member("api")] });
    expect(stripOf({ run })).toBe("PNAAAAAA");
    expect(noteOf(lifecycleOf(input({ run })), "plan")).toBe("2 subtasks, none handed out yet");
  });

  it("is now while a plan waits for a verdict, and again when one was sent back", () => {
    const plan = (status: "pending" | "rejected") => ({ text: "p", status, feedback: "", notified: true, delivered: true });
    const waiting = newRun({ planApproval: true, tasks: [task("T1", { state: "doing", owner: "api", plan: plan("pending") }), task("T2")], members: [member("api")] });
    expect(stripOf({ run: waiting })).toBe("PNAAAAAA");
    expect(noteOf(lifecycleOf(input({ run: waiting })), "plan")).toBe("1 plan waits for a verdict");
    const sentBack = newRun({ planApproval: true, tasks: [task("T1", { state: "doing", owner: "api", plan: plan("rejected") })], members: [member("api")] });
    expect(noteOf(lifecycleOf(input({ run: sentBack })), "plan")).toBe("1 plan sent back");
  });

  it("is passed once a piece has an owner and no plan waits", () => {
    const run = newRun({ tasks: [task("T1", { state: "doing", owner: "api" }), task("T2", { deps: ["T1"] })], members: [member("api")] });
    const punches = lifecycleOf(input({ run }));
    expect(strip(punches)).toBe("PPNAAAAA");
    expect(noteOf(punches, "plan")).toBe("2 subtasks on the board");
  });

  it("does not count dropped pieces", () => {
    const run = newRun({ tasks: [task("T1", { state: "dropped" })], members: [member("api")] });
    expect(noteOf(lifecycleOf(input({ run })), "plan")).toBe("no subtasks on the board yet");
  });

  it("in delegation is passed once the split exists", () => {
    const delegation = newRun({ mode: "delegation", brief: null, members: [member("a")] });
    expect(stripOf({ run: delegation })).toBe("PNAAAAAA");
    expect(noteOf(lifecycleOf(input({ run: delegation })), "plan")).toBe("waiting for the orchestrator's split");
    const split = addBatch(delegation, { title: "Split", reason: "", warnings: [], followUp: false }, NOW);
    expect(strip(lifecycleOf(input({ run: { ...split, batches: [{ ...split.batches[0]!, taskIds: ["T1", "T2", "T3"] }] } })))).toBe("PPNAAAAA");
  });
});

describe("Hands", () => {
  it("is now with a note counting the pieces done", () => {
    const run = newRun({ members: [member("api"), member("ui")], tasks: [task("T1", { state: "done", owner: "api" }), task("T2", { state: "doing", owner: "ui" }), task("T3", { state: "doing", owner: "ui" })] });
    const punches = lifecycleOf(input({ run }));
    expect(strip(punches)).toBe("PPNAAAAA");
    expect(noteOf(punches, "hands")).toBe("1 of 3 subtasks done");
  });

  it("is now while the last hand is still finishing after every piece is done", () => {
    const run = worked({ members: [member("api", { state: "done" }), member("ui", { state: "working" })] });
    expect(stripOf({ run })).toBe("PPNAAAAA");
    expect(noteOf(lifecycleOf(input({ run })), "hands")).toBe("the last workers are finishing");
  });

  it("is now while a hand waits on a permission", () => {
    expect(stripOf({ run: worked({ members: [member("api", { state: "done" }), member("ui", { state: "attention" })] }) })).toBe("PPNAAAAA");
  });

  it("is passed when every piece is done and every hand reported", () => {
    expect(noteOf(lifecycleOf(input({ run: worked() })), "hands")).toBe("2 subtasks done");
  });

  it("does not wait for a hand that was replaced", () => {
    // The plugin may still see the replaced hand busy for a moment: Hands, Prove and the steps after them don't wait for it.
    const run = worked({ members: [member("old", { state: "attention", retired: true }), member("api", { state: "done" }), member("ui", { state: "done" })] });
    expect(strip(lifecycleOf(input({ run }))).slice(0, 6)).toBe("PPPPPP");
  });

  it("passes every hand the foreman released after its work: the normal ending, not a missing crew", () => {
    // Seen on the sandbox's real fix commissions: each hand reported, was collected and released, and the strip used to
    // stop at Hands with "ended before hands".
    const released = { state: "done" as const, result: "done", collected: true, retired: true };
    const team = worked({ status: "closed", members: [member("api", released), member("ui", released)] });
    expect(stripOf({ run: team, ended: true })).toBe("PPPPPPPP");
    const delegation = newRun({ mode: "delegation", status: "closed", batches: [{ round: 1, title: "fix", reason: "", at: NOW, taskIds: ["T1"], warnings: [], followUp: false, summary: "", summaryAt: null }], members: [member("fix", released)], tasks: [task("T1", { state: "done", owner: "fix" })] });
    expect(stripOf({ run: delegation, ended: true })).toBe("PPPPPPPP");
  });

  it("writes its notes in the session's language", () => {
    const run = worked({ tasks: [task("T1", { state: "done", owner: "api" }), task("T2", { state: "doing", owner: "ui" })], members: [member("api", { state: "done" }), member("ui")] });
    expect(noteOf(lifecycleOf(input({ run, language: "zh" })), "hands")).toBe("2 个子任务完成了 1 个");
    expect(noteOf(lifecycleOf(input({ run })), "hands")).toBe("1 of 2 subtasks done");
  });

  it("goes back when a hand failed: the engine drops its pieces, which must not read as done", () => {
    const run = worked({ members: [member("api", { state: "failed" }), member("ui", { state: "done", result: "done" })] });
    const punches = lifecycleOf(input({ run }));
    expect(strip(punches).slice(0, 3)).toBe("PPF");
    expect(noteOf(punches, "hands")).toBe("1 worker failed");
  });

  it("moves on once a new hand of the failed one's role took over: the engine starts another and never retires the old", () => {
    const run = worked({ members: [member("api", { state: "failed" }), member("api2", { role: "api", state: "done", result: "done" }), member("ui", { state: "done", result: "done" })] });
    expect(strip(lifecycleOf(input({ run }))).slice(0, 3)).toBe("PPP");
  });

  it("in delegation moves on once a later hand took over the failed one's work, whatever its role", () => {
    const later = "2026-12-01T11:00:00.000Z";
    const run = newRun({ mode: "delegation", brief: null, rounds: 1, batches: [{ round: 1, title: "fix", reason: "", at: NOW, taskIds: ["T1"], warnings: [], followUp: false, summary: "", summaryAt: null }], members: [member("a", { state: "failed" }), member("b", { state: "done", collected: true, dispatchedAt: later })], tasks: [task("T1", { state: "done", owner: "b" })] });
    expect(strip(lifecycleOf(input({ run }))).slice(0, 3)).toBe("PPP");
    const stuck = newRun({ ...run, members: [member("a", { state: "failed", dispatchedAt: later }), member("b", { state: "done", collected: true })] });
    expect(strip(lifecycleOf(input({ run: stuck }))).slice(0, 3)).toBe("PPF");
  });

  it("in delegation counts the hands that reported", () => {
    const run = newRun({ mode: "delegation", brief: null, rounds: 1, members: [member("a", { state: "done", collected: true }), member("b", { state: "working" })] });
    const split = { ...run, batches: [{ round: 1, title: "s", reason: "", at: NOW, taskIds: ["T1", "T2"], warnings: [], followUp: false, summary: "", summaryAt: null }] };
    const punches = lifecycleOf(input({ run: split }));
    expect(strip(punches)).toBe("PPNAAAAA");
    expect(noteOf(punches, "hands")).toBe("1 of 2 workers reported");
  });
});

describe("Prove", () => {
  const split = (members: RunMember[]): Run => ({
    ...newRun({ mode: "delegation", brief: null, members }),
    batches: [{ round: 1, title: "s", reason: "", at: NOW, taskIds: ["T1", "T2"], warnings: [], followUp: false, summary: "", summaryAt: null }],
  });

  it("is now while some reports are not collected, once the hands reported, and claims only the reports it counts", () => {
    const punches = lifecycleOf(input({ run: split([member("a", { state: "done", result: "x", collected: true }), member("b", { state: "done", result: "y", collected: false })]) }));
    expect(strip(punches)).toBe("PPPNAAAA");
    expect(noteOf(punches, "prove")).toBe("1 of 2 reports in");
  });

  it("is passed once every report was collected, and the note says nothing about proof", () => {
    const punches = lifecycleOf(input({ run: split([member("a", { state: "done", result: "x", collected: true }), member("b", { state: "done", result: "y", collected: true })]) }));
    expect(noteOf(punches, "prove")).toBe("2 reports in");
  });

  it("counts a hand that finished without a final reply once the foreman collected it", () => {
    expect(noteOf(lifecycleOf(input({ run: split([member("a", { state: "done", result: null, collected: true })]) })), "prove")).toBe("1 report in");
  });

  it("in a team run asks only that every hand reported, not that the foreman collected", () => {
    expect(noteOf(lifecycleOf(input({ run: worked() })), "prove")).toBe("2 reports in");
  });

  it("does not go back to now while the hands review in round 2", () => {
    const run = worked({ round: 2, rounds: 2, members: [member("api", { state: "working" }), member("ui", { state: "working" })] });
    expect(strip(lifecycleOf(input({ run })))).toBe("PPPPNAAA");
  });
});

describe("Review", () => {
  it("is passed with a note when the preset has no review round", () => {
    expect(noteOf(lifecycleOf(input({ run: worked() })), "review")).toBe("no review in this preset");
  });

  it("is passed with a note in delegation", () => {
    const run: Run = { ...newRun({ mode: "delegation", brief: null, members: [member("a", { state: "done", collected: true })] }), batches: [{ round: 1, title: "s", reason: "", at: NOW, taskIds: ["T1"], warnings: [], followUp: false, summary: "", summaryAt: null }] };
    expect(noteOf(lifecycleOf(input({ run })), "review")).toBe("no review when solo");
  });

  it("is now between the work round and the review round", () => {
    const run = worked({ rounds: 2 });
    const punches = lifecycleOf(input({ run }));
    expect(strip(punches)).toBe("PPPPNAAA");
    expect(noteOf(punches, "review")).toBe("the review round has not started");
  });

  it("is now while the review round runs, and passed when it is done", () => {
    const reviewing = worked({ rounds: 2, round: 2, members: [member("api", { state: "working" }), member("ui", { state: "done", result: "ok" })] });
    const punches = lifecycleOf(input({ run: reviewing }));
    expect(strip(punches)).toBe("PPPPNAAA");
    expect(noteOf(punches, "review")).toBe("review round 2 of 2");
    const done = lifecycleOf(input({ run: worked({ rounds: 2, round: 2 }) }));
    expect(strip(done)).toBe("PPPPPPPN");
    expect(noteOf(done, "review")).toBe("review round 2 of 2 done");
  });

  it("fails when a piece is sent back during the review round, and the steps before it stay passed", () => {
    const run = worked({ rounds: 2, round: 2, tasks: [task("T1", { state: "done", owner: "api" }), task("T2", { state: "todo", feedback: "Handle the empty list." })], members: [member("api", { state: "done" }), member("ui", { state: "working" })] });
    const punches = lifecycleOf(input({ run }));
    expect(strip(punches)).toBe("PPPPFAAA");
    expect(noteOf(punches, "review")).toBe("changes requested on 1 subtask");
    expect(noteOf(punches, "hands")).toBe("rework under way");
  });

  it("is now again once the sent back piece is done again", () => {
    const run = worked({ rounds: 2, round: 2, tasks: [task("T1", { state: "done", owner: "api" }), task("T2", { state: "done", owner: "ui", feedback: "Handle the empty list." })], members: [member("api", { state: "working" }), member("ui", { state: "working" })] });
    expect(stripOf({ run })).toBe("PPPPNAAA");
  });

  it("does not take a piece sent back in round 1 for a review", () => {
    const run = newRun({ rounds: 2, members: [member("api", { state: "working" })], tasks: [task("T1", { state: "doing", owner: "api", feedback: "Again." })] });
    expect(stripOf({ run })).toBe("PPNAAAAA");
  });
});

describe("CI", () => {
  const withPrs = (...prs: LifecycleHand[]) => ({ run: worked(), hands: prs });

  it("waits while a hand that reported still owes its branch's PR, and the stamp is not ready", () => {
    const over = { run: worked(), hands: [hand("api", undefined, null, true), hand("ui")] };
    const punches = lifecycleOf(input(over));
    expect(strip(punches).slice(4, 7)).toBe("PNA");
    expect(noteOf(punches, "ci")).toBe("1 worker reported with no PR yet");
    expect(stampFor(over)).not.toBe("ready");
  });

  it("is passed with the note \"no PR\" when no hand opened a PR", () => {
    const punches = lifecycleOf(input(withPrs()));
    expect(strip(punches)).toBe("PPPPPPPN");
    expect(noteOf(punches, "ci")).toBe("no PR");
  });

  it("is now while checks are pending", () => {
    const over = withPrs(hand("api", pr(142, { verdict: "pass" })), hand("ui", pr(143)));
    const punches = lifecycleOf(input(over));
    expect(strip(punches)).toBe("PPPPPNAA");
    expect(noteOf(punches, "ci")).toBe("PR #143 waits for checks");
    expect(stampFor(over)).toBe("in-ci");
  });

  it("is failed when any PR failed, even if another passed", () => {
    const over = withPrs(hand("api", pr(142, { verdict: "pass" })), hand("ui", pr(143, { verdict: "fail" })));
    const punches = lifecycleOf(input(over));
    expect(strip(punches)).toBe("PPPPPFAA");
    expect(noteOf(punches, "ci")).toBe("PR #143 failed");
    expect(stampFor(over)).toBe("in-ci");
  });

  it("is now with a note when the machine failed, not the code", () => {
    const punches = lifecycleOf(input(withPrs(hand("api", pr(142, { verdict: "infra" })))));
    expect(strip(punches)).toBe("PPPPPNAA");
    expect(noteOf(punches, "ci")).toBe("PR #142: the machine failed, not the code");
  });

  it("is now when a PR's checks can't be followed", () => {
    const punches = lifecycleOf(input(withPrs(hand("api", undefined, "gh is signed out"))));
    expect(strip(punches)).toBe("PPPPPNAA");
    expect(noteOf(punches, "ci")).toBe("a PR's checks can't be followed");
  });

  it("is passed when every PR passed, and says so", () => {
    expect(noteOf(lifecycleOf(input(withPrs(hand("api", pr(142, { verdict: "pass" }))))), "ci")).toBe("PR #142 green");
    expect(noteOf(lifecycleOf(input(withPrs(hand("api", pr(142, { verdict: "pass" })), hand("ui", pr(143, { verdict: "pass" }))))), "ci")).toBe("2 PRs green");
    expect(noteOf(lifecycleOf(input(withPrs(hand("api", pr(142, { state: "merged", verdict: "pass" }))))), "ci")).toBe("PR #142 merged");
  });

  it("leaves out a PR closed without a merge", () => {
    const punches = lifecycleOf(input(withPrs(hand("api", pr(141, { state: "closed", verdict: "fail" })), hand("ui", pr(142, { verdict: "pass" })))));
    expect(strip(punches)).toBe("PPPPPPPN");
    expect(noteOf(punches, "ci")).toBe("PR #142 green");
  });

  it("is ahead, not now, while the hands still work, even with a pending PR", () => {
    const run = newRun({ members: [member("api")], tasks: [task("T1", { state: "doing", owner: "api" })] });
    expect(stripOf({ run, hands: [hand("api", pr(142))] })).toBe("PPNAAAAA");
  });
});

describe("Ready and Close", () => {
  it("Ready is now while the foreman has not wrapped up, though CI passed", () => {
    // A member that holds a task and is idle is still owed a reminder: the run is not finished.
    const run = worked({ members: [member("api", { state: "done", result: "x", roundOwed: 1 }), member("ui", { state: "done", result: "x" })] });
    const punches = lifecycleOf(input({ run }));
    expect(strip(punches)).toBe("PPPPPPNA");
    expect(noteOf(punches, "ready")).toBe("the orchestrator is wrapping up");
  });

  it("Ready is passed when the run finished and CI passed, and Close is now: the stamp says ready", () => {
    const over = { run: worked(), hands: [hand("api", pr(142, { verdict: "pass" }))] };
    const punches = lifecycleOf(input(over));
    expect(strip(punches)).toBe("PPPPPPPN");
    expect(noteOf(punches, "ready")).toBe("work finished, PR #142 green");
    expect(stampFor(over)).toBe("ready");
  });

  it("Ready says there is no PR when there is none", () => {
    expect(noteOf(lifecycleOf(input({ run: worked() })), "ready")).toBe("work finished, no PR");
  });

  it("Close is passed when the session ended, and the stamp says closed", () => {
    const over = { run: worked(), ended: true };
    const punches = lifecycleOf(input(over));
    expect(strip(punches)).toBe("PPPPPPPP");
    expect(noteOf(punches, "close")).toBe("task ended");
    expect(stampFor(over)).toBe("closed");
  });

  it("Close is passed when the run is closed, though the session lives", () => {
    const punches = lifecycleOf(input({ run: worked({ status: "closed" }) }));
    expect(strip(punches)).toBe("PPPPPPPP");
    expect(noteOf(punches, "close")).toBe("task closed");
  });

  it("a session ended early leaves the steps it never reached ahead and nothing now", () => {
    const run = newRun({ members: [member("api")], tasks: [task("T1", { state: "doing", owner: "api" })] });
    const punches = lifecycleOf(input({ run, ended: true }));
    expect(strip(punches)).toBe("PPAAAAAP");
    expect(noteOf(punches, "close")).toBe("ended before hands");
    expect(stampOf(input({ run, ended: true }), punches)).toBe("closed");
  });

  it("a session ended with CI red keeps CI failed", () => {
    expect(stripOf({ run: worked(), ended: true, hands: [hand("api", pr(1, { verdict: "fail" }))] })).toBe("PPPPPFAP");
  });

  it("a session ended before its brief was confirmed ends at Intake", () => {
    const punches = lifecycleOf(input({ pendingBrief: { confirmed: false }, run: null, ended: true }));
    expect(strip(punches)).toBe("AAAAAAAP");
    expect(noteOf(punches, "close")).toBe("ended before intake");
  });
});

describe("the stamp", () => {
  const working = { run: newRun({ members: [member("api")], tasks: [task("T1", { state: "doing", owner: "api" })] }) };

  it("is working while the hands work", () => {
    expect(stampFor(working)).toBe("working");
  });

  it("waits while a question is open, and a person's permission waits", () => {
    expect(stampFor({ ...working, question: true })).toBe("waits");
    expect(stampFor({ ...working, personWaiting: true })).toBe("waits");
  });

  it("waits on a green PR a human must merge, and on an infrastructure failure that came back after the rerun", () => {
    const over = { run: worked() };
    expect(stampFor({ ...over, hands: [hand("api", pr(1, { verdict: "pass", humanMerge: ["touches .github/workflows/ci.yml"] }))] })).toBe("waits");
    expect(stampFor({ ...over, hands: [hand("api", pr(1, { verdict: "infra", reran: true }))] })).toBe("waits");
    expect(stampFor({ ...over, hands: [hand("api", pr(1, { verdict: "infra", reran: false }))] })).toBe("in-ci");
    expect(stampFor({ ...over, hands: [hand("api", undefined, "gh is signed out")] })).toBe("waits");
  });

  it("says intake before ready or waits when the brief is unconfirmed, and closed before everything", () => {
    expect(stampFor({ pendingBrief: { confirmed: false }, run: null, question: true })).toBe("intake");
    expect(stampFor({ ...working, ended: true, question: true, personWaiting: true })).toBe("closed");
  });

  it("is in-ci while CI is failed or pending, and ready once all is green", () => {
    expect(stampFor({ run: worked(), hands: [hand("api", pr(1, { verdict: "fail" }))] })).toBe("in-ci");
    expect(stampFor({ run: worked(), hands: [hand("api", pr(1, { verdict: "pass" }))] })).toBe("ready");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The fixture runs of dev/make-fixtures.ts, played through the same shared functions, with the strip read at each stage.

const ok = <T extends { run: Run; error?: string; errors?: string[] }>(result: T): Run => {
  if (result.error || result.errors?.length) throw new Error(result.error ?? result.errors!.join("; "));
  return result.run;
};

/** A hand does a piece the way a plan-approval run asks: claim it, have its plan approved, finish it. */
function finishPiece(run: Run, agentId: string, id: string): Run {
  let next = run;
  if (next.tasks.find((entry) => entry.id === id)!.owner === null) next = ok(claimTask(next, agentId, id, NOW));
  if (next.tasks.find((entry) => entry.id === id)!.plan?.status !== "approved") {
    next = ok(submitPlan(next, agentId, id, "The plan.", NOW));
    next = ok(reviewPlan(next, id, true, "", NOW));
  }
  return ok(completeTask(next, agentId, id, "done", NOW));
}

describe("replay of the team fixture run", () => {
  it("reads sensibly from the first plan to the review that sends a piece back and on to Close", () => {
    let run = createRun({ id: "RTEAMDEMO1", leadAgentId: "term_lead", workspaceId: "w", mode: "team", title: BRIEF.title, rounds: 2, brief: BRIEF, planApproval: true, language: "en", now: NOW });
    for (const [role, id] of [["api", "term_api"], ["ui", "term_ui"], ["tester", "term_test"]] as const) run = upsertMember(run, { role, agentId: id, title: role, task: "" }, NOW);
    const hands = (): LifecycleInput => input({ run });
    expect(strip(lifecycleOf(hands()))).toBe("PNAAAAAA");

    run = ok(addTasks(run, [{ title: "Preferences API", role: "api" }, { title: "Toggle", role: "ui", after: ["1"] }, { title: "E2E test", role: "tester", after: ["2"] }], "lead", NOW));
    expect(noteOf(lifecycleOf(hands()), "plan")).toBe("3 subtasks, none handed out yet");

    run = ok(claimTask(run, "term_api", "T1", NOW));
    run = ok(submitPlan(run, "term_api", "T1", "Add theme to the schema.", NOW));
    expect(strip(lifecycleOf(hands()))).toBe("PNAAAAAA");
    expect(noteOf(lifecycleOf(hands()), "plan")).toBe("1 plan waits for a verdict");

    run = ok(reviewPlan(run, "T1", false, "Use the existing tokens.", NOW));
    expect(noteOf(lifecycleOf(hands()), "plan")).toBe("1 plan sent back");
    run = ok(submitPlan(run, "term_api", "T1", "Use the existing tokens.", NOW));
    run = ok(reviewPlan(run, "T1", true, "", NOW));
    expect(strip(lifecycleOf(hands()))).toBe("PPNAAAAA");
    expect(noteOf(lifecycleOf(hands()), "hands")).toBe("0 of 3 subtasks done");

    // Round 1: every piece done, every hand idle. The strip waits at Review, as the plugin starts round 2.
    for (const [id, agent] of [["T1", "term_api"], ["T2", "term_ui"], ["T3", "term_test"]] as const) {
      run = finishPiece(run, agent, id);
    }
    run = { ...run, members: run.members.map((entry) => ({ ...entry, state: "done" as const, result: "done" })) };
    expect(strip(lifecycleOf(hands()))).toBe("PPPPNAAA");
    expect(noteOf(lifecycleOf(hands()), "review")).toBe("the review round has not started");

    // Round 2: the tester sends a piece back.
    run = startRound(run, NOW);
    expect(noteOf(lifecycleOf(hands()), "review")).toBe("review round 2 of 2");
    run = ok(rejectTask(run, "T2", "The toggle does not save.", NOW));
    expect(strip(lifecycleOf(hands()))).toBe("PPPPFAAA");
    expect(stampOf(hands(), lifecycleOf(hands()))).toBe("working");

    // The piece is done again, the hands finish: review passes, and with no PR the run is ready to close.
    run = finishPiece(run, "term_ui", "T2");
    expect(strip(lifecycleOf(hands()))).toBe("PPPPNAAA");
    run = { ...run, members: run.members.map((entry) => ({ ...entry, state: "done" as const })) };
    expect(strip(lifecycleOf(hands()))).toBe("PPPPPPPN");
    expect(stampOf(hands(), lifecycleOf(hands()))).toBe("ready");
  });
});

describe("replay of the delegation fixture run", () => {
  it("reads from the split to the lead's collection, then goes back to Hands for a follow-up", () => {
    let run = createRun({ id: "RDELEGDEMO", leadAgentId: "term_lead2", workspaceId: "w", mode: "delegation", title: "Audit timeouts", language: "en", now: NOW });
    expect(strip(lifecycleOf(input({ run })))).toBe("PNAAAAAA");
    run = addBatch(run, { title: "Audit", reason: "", warnings: ["billing and notify overlap"], followUp: false }, NOW);
    const packets = [["billing", "term_bill"], ["search", "term_search"], ["notify", "term_notify"]] as const;
    for (const [index, [role, agentId]] of packets.entries()) {
      const added = ok(addTasks(run, [{ title: `Audit ${role}`, role }], "lead", NOW));
      let next = upsertMember(added, { role, agentId, title: role, task: `Audit ${role}` }, NOW);
      next = { ...next, tasks: next.tasks.map((entry) => (entry.id === `T${index + 1}` ? { ...entry, state: "doing" as const, owner: agentId, ownerTitle: role } : entry)) };
      run = attachPacket(next, `T${index + 1}`);
    }
    expect(strip(lifecycleOf(input({ run })))).toBe("PPNAAAAA");
    expect(noteOf(lifecycleOf(input({ run })), "plan")).toBe("split into 3 subtasks");

    for (const [, agentId] of packets) run = finishMember(run, agentId, "completed", "Added the timeouts.", NOW);
    const reported = lifecycleOf(input({ run }));
    expect(strip(reported)).toBe("PPPNAAAA");
    expect(noteOf(reported, "prove")).toBe("0 of 3 reports in");

    run = markCollected(run, NOW);
    const collected = lifecycleOf(input({ run }));
    expect(strip(collected)).toBe("PPPPPPPN");
    expect(noteOf(collected, "review")).toBe("no review when solo");
    expect(stampOf(input({ run }), collected)).toBe("ready");

    // A follow-up to one hand: a new batch, and Hands is now again.
    run = startBatch(run, NOW);
    run = addBatch(run, { title: "Default timeout", reason: "", warnings: [], followUp: true }, NOW);
    const added = ok(addTasks(run, [{ title: "Default timeout", role: "notify" }], "lead", NOW));
    run = attachPacket({ ...added, members: added.members.map((entry) => (entry.agentId === "term_notify" ? { ...entry, state: "working" as const, collected: false } : entry)), tasks: added.tasks.map((entry) => (entry.id === "T4" ? { ...entry, state: "doing" as const, owner: "term_notify" } : entry)) }, "T4");
    expect(strip(lifecycleOf(input({ run })))).toBe("PPNAAAAA");
  });
});

describe("replay of the CI fixture run", () => {
  const roles = ["billing", "search", "notify", "web", "api", "docs"];
  const numbers: Record<string, number> = { billing: 412, search: 413, notify: 414, web: 415, api: 416, docs: 417 };

  const finished = (): Run => {
    let run = createRun({ id: "RCIDEMO001", leadAgentId: "term_lead3", workspaceId: "w", mode: "delegation", title: "Timeouts, one PR each", language: "en", now: NOW });
    run = addBatch(run, { title: "Timeouts", reason: "", warnings: [], followUp: false }, NOW);
    for (const [index, role] of roles.entries()) {
      const agentId = `term_ci_${role}`;
      const added = ok(addTasks(run, [{ title: `Timeouts in ${role}`, role }], "lead", NOW));
      let next = upsertMember(added, { role, agentId, title: role, task: "" }, NOW);
      next = { ...next, tasks: next.tasks.map((entry) => (entry.id === `T${index + 1}` ? { ...entry, state: "doing" as const, owner: agentId, ownerTitle: role } : entry)) };
      run = attachPacket(next, `T${index + 1}`);
      run = finishMember(run, agentId, "completed", `PR #${numbers[role]} opened.`, NOW);
    }
    return markCollected(run, NOW);
  };

  const prs = (states: Record<string, Partial<LifecyclePr>>): LifecycleHand[] => roles.map((role) => hand(`term_ci_${role}`, pr(numbers[role]!, states[role])));

  it("is at CI, failed, when one PR is red, and the master is asked to look at the PR that needs a human", () => {
    const given = input({
      run: finished(),
      hands: prs({ billing: { verdict: "pending" }, search: { verdict: "pass" }, notify: { verdict: "pass", humanMerge: ["touches .github/workflows/ci.yml"] }, web: { verdict: "fail" }, api: { verdict: "infra", reran: true }, docs: { state: "merged", verdict: "pass" } }),
    });
    const punches = lifecycleOf(given);
    expect(strip(punches)).toBe("PPPPPFAA");
    expect(noteOf(punches, "ci")).toBe("PR #415 failed");
    expect(stampOf(given, punches)).toBe("waits");
  });

  it("is at CI, now, once the red PR is fixed and only a pending check and the rerun are left", () => {
    const given = input({ run: finished(), hands: prs({ billing: { verdict: "pending" }, search: { verdict: "pass" }, notify: { verdict: "pass" }, web: { verdict: "pass" }, api: { verdict: "infra", reran: false }, docs: { state: "merged", verdict: "pass" } }) });
    const punches = lifecycleOf(given);
    expect(strip(punches)).toBe("PPPPPNAA");
    expect(noteOf(punches, "ci")).toBe("PR #416: the machine failed, not the code");
    expect(stampOf(given, punches)).toBe("in-ci");
  });

  it("is ready once every PR is green", () => {
    const given = input({ run: finished(), hands: prs({ search: { verdict: "pass" }, billing: { verdict: "pass" }, notify: { verdict: "pass" }, web: { verdict: "pass" }, api: { verdict: "pass" }, docs: { state: "merged", verdict: "pass" } }) });
    const punches = lifecycleOf(given);
    expect(strip(punches)).toBe("PPPPPPPN");
    expect(noteOf(punches, "ci")).toBe("6 PRs green");
    expect(stampOf(given, punches)).toBe("ready");
  });
});
