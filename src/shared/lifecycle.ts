// The ticket's eight punches, worked out from what the worker holds: the lead's pending brief, its latest run, its
// hands' PRs and whether the session ended. Pure: no I/O, no clock. api.ticket (worker) feeds it, the tests feed it by hand.
//
// How the strip is read. Each step has its own test (below). Then the strip is laid out from left to right:
// - Every step before the frontier is "passed". The frontier is the first step whose test is not met, and it is "now".
// - A step that went back (CI red, a reviewer sent a piece back) is "failed" and is the frontier, even when an earlier
//   step looks open again because its pieces are being reworked: those earlier steps show "passed" (they were), with the
//   note "rework under way". When the rework is in and the step is checked again it turns "now", then "passed".
// - Every step after the frontier is "ahead", with no note. A step the commission skips (no review in the preset, no PR)
//   shows "passed" with a note saying so, but only once the frontier has got to it.
// - A session that ended (or whose run closed) before the strip was done: Close is "passed" with the note "ended before
//   <step>", the steps it never got to stay "ahead", and nothing is "now". A step that had failed stays "failed".
//
// What each step reads:
// - Intake: now while a brief waits for the master or the foreman has not recorded one; passed once a run exists.
// - Plan: team: the board has pieces, none waits on a plan verdict (pending or sent back), and some piece has been
//   handed out. Delegation: the split exists (a batch).
// - Hands: no hand working (round 1 only in a team run: later rounds are the review) and every live piece done.
// - Prove: the engine records no proof step; this shows only that the hands' reports are in. Delegation: every hand
//   reported and the foreman collected it. Team: every hand reported (the foreman collects once, at the very end, so
//   that is not asked of it). The note says "N reports in" and nothing more.
// - Review: team runs with rounds of 2 or more: the review round (round 2 onward) finished, no piece sent back; a piece
//   sent back during it is "failed". Otherwise passed with a note saying there is no review.
// - CI: from the hands' PRs, closed-unmerged PRs left out: any fail = failed; infra, or a PR that cannot be followed, or a
//   pending check = now; every PR passed = passed; no PR = passed with "no PR".
// - Ready: the run finished (collab.runFinished) and CI is passed: now until then.
// - Close: passed once the session ended or the run closed; now once Ready has passed.
import type { Run } from "./collab";
import { roundComplete, runFinished } from "./collab";
import type { CiVerdict, PrCiView } from "./ci";
import { STEPS, type Punch, type Stamp, type Step } from "./ticket";

/** What a hand's PR contributes to the strip. */
export type LifecyclePr = Pick<PrCiView, "number" | "state" | "verdict" | "humanMerge" | "reran">;

/** A hand with the PR of its worktree branch, and why that PR can't be followed (gh missing, signed out, …). */
export interface LifecycleHand {
  agentId: string;
  pr: LifecyclePr | null;
  ciError: string | null;
}

export interface LifecycleInput {
  /** The brief the foreman recorded and the master has not turned into a run yet. */
  pendingBrief: { confirmed: boolean } | null;
  /** The lead's latest run. */
  run: Run | null;
  hands: readonly LifecycleHand[];
  /** The session ended. */
  ended: boolean;
  /** The foreman has put a question to the master and none is answered. */
  question: boolean;
  /** An agent of the commission stopped on a permission or a question for a person. */
  personWaiting: boolean;
}

interface Raw {
  /** The step's own test is met. */
  done: boolean;
  /** The step went back and is being reworked. */
  failed?: boolean;
  /** The note while it is the frontier. */
  here: string;
  /** The note once passed. */
  passed: string;
}

const busy = (state: string) => state === "working" || state === "attention";
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const liveTasks = (run: Run) => run.tasks.filter((task) => task.state !== "dropped");
/** A hand the foreman released (retired) had finished: the commission's normal ending releases every hand, so a retired
 *  hand counts as one that worked and reported, never as one missing. */
const finished = (member: Run["members"][number]) => member.retired || !busy(member.state);

/** The PRs that count: a PR closed without a merge is no longer part of the work. */
function openPrs(hands: readonly LifecycleHand[]): LifecyclePr[] {
  return hands.flatMap((hand) => (hand.pr && hand.pr.state !== "closed" ? [hand.pr] : []));
}

const numbers = (prs: readonly LifecyclePr[]) => prs.map((pr) => `#${pr.number}`).join(", ");

function intake(input: LifecycleInput): Raw {
  const waits = input.pendingBrief && !input.pendingBrief.confirmed;
  if (waits) return { done: false, here: "the brief waits for you to confirm it", passed: "" };
  if (input.pendingBrief) return { done: false, here: "brief confirmed, the foreman is starting", passed: "" };
  if (!input.run) return { done: false, here: "the foreman has not recorded a brief yet", passed: "" };
  return { done: true, here: "", passed: input.run.brief ? "brief confirmed" : "no brief in delegation" };
}

function plan(run: Run | null): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  if (run.mode === "delegation") {
    const packets = run.batches.reduce((sum, batch) => sum + batch.taskIds.length, 0);
    return run.batches.length ? { done: true, here: "", passed: `split into ${plural(packets, "packet")}` } : { done: false, here: "waiting for the foreman's split", passed: "" };
  }
  const live = liveTasks(run);
  if (!live.length) return { done: false, here: "no pieces on the board yet", passed: "" };
  const pending = live.filter((task) => task.plan?.status === "pending").length;
  if (pending) return { done: false, here: `${plural(pending, "plan")} wait${pending === 1 ? "s" : ""} for a verdict`, passed: "" };
  const sentBack = live.filter((task) => task.plan?.status === "rejected").length;
  if (sentBack) return { done: false, here: `${plural(sentBack, "plan")} sent back`, passed: "" };
  if (!live.some((task) => task.owner !== null || task.state === "done")) return { done: false, here: `${plural(live.length, "piece")}, none handed out yet`, passed: "" };
  return { done: true, here: "", passed: `${plural(live.length, "piece")} on the board` };
}

function hands(run: Run | null): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  const members = run.members;
  const live = liveTasks(run);
  const doneTasks = live.filter((task) => task.state === "done").length;
  // After round 1 of a team run the working hands are reviewing, which is the Review step's business.
  const working = members.some((member) => !finished(member)) && (run.mode === "delegation" || run.round === 1);
  const done = members.length > 0 && !working && doneTasks === live.length && (run.mode === "delegation" || live.length > 0);
  if (run.mode === "delegation") {
    const reported = members.filter(finished).length;
    return { done, here: `${reported} of ${plural(members.length, "hand")} reported`, passed: `${plural(members.length, "hand")} reported` };
  }
  return {
    done,
    here: doneTasks < live.length ? `${doneTasks} of ${plural(live.length, "piece")} done` : "the last hands are finishing",
    passed: `${plural(live.length, "piece")} done`,
  };
}

function prove(run: Run | null): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  const members = run.members;
  const team = run.mode === "team";
  // From round 2 of a team run on, round 1 is over: the plugin starts the review only when every hand reported.
  const reported = members.filter((member) => member.retired || (team && run.round > 1) || (!busy(member.state) && (team || member.collected)));
  return {
    done: members.length > 0 && reported.length === members.length,
    here: `${reported.length} of ${members.length} reports in`,
    passed: `${plural(reported.length, "report")} in`,
  };
}

function review(run: Run | null): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  if (run.mode === "delegation") return { done: true, here: "", passed: "no review in delegation" };
  if (run.rounds < 2) return { done: true, here: "", passed: "no review in this preset" };
  // A piece sent back after round 1 and not done again: a reviewer (or the foreman) asked for changes.
  const sentBack = run.round >= 2 ? liveTasks(run).filter((task) => task.state !== "done" && task.feedback !== "").length : 0;
  if (sentBack) return { done: false, failed: true, here: `changes requested on ${plural(sentBack, "piece")}`, passed: "" };
  const done = run.round >= run.rounds && roundComplete(run);
  return { done, here: run.round < 2 ? "the review round has not started" : `review round ${run.round} of ${run.rounds}`, passed: `review round ${run.round} of ${run.rounds} done` };
}

function ci(input: LifecycleInput): Raw {
  const prs = openPrs(input.hands);
  const verdictOf = (verdict: CiVerdict) => prs.filter((pr) => pr.verdict === verdict && pr.state === "open");
  const failed = verdictOf("fail");
  if (failed.length) return { done: false, failed: true, here: `PR ${numbers(failed)} failed`, passed: "" };
  const infra = verdictOf("infra");
  if (infra.length) return { done: false, here: `PR ${numbers(infra)}: the machine failed, not the code`, passed: "" };
  if (input.hands.some((hand) => hand.ciError)) return { done: false, here: "a PR's checks can't be followed", passed: "" };
  const pending = verdictOf("pending");
  if (pending.length) return { done: false, here: `PR ${numbers(pending)} waits for checks`, passed: "" };
  if (!prs.length) return { done: true, here: "", passed: "no PR" };
  return { done: true, here: "", passed: prs.length === 1 ? `PR #${prs[0]!.number} ${prs[0]!.state === "merged" ? "merged" : "green"}` : `${prs.length} PRs green` };
}

/** Eight punches, in STEPS order. */
export function lifecycleOf(input: LifecycleInput): Punch[] {
  const { run } = input;
  const closed = input.ended || run?.status === "closed";
  const prs = ci(input);
  const finished = run !== null && runFinished(run);
  const raws: Record<Step, Raw> = {
    intake: intake(input),
    plan: plan(run),
    hands: hands(run),
    prove: prove(run),
    review: review(run),
    ci: prs,
    ready: {
      done: finished && prs.done,
      here: "the foreman is wrapping up",
      passed: `run finished, ${prs.passed}`,
    },
    close: { done: closed, here: "waiting to be closed", passed: input.ended ? "session ended" : "run closed" },
  };
  // A brief waiting again after an earlier run restarts the strip at Intake: its test is not met, so it is the frontier.
  const failedAt = STEPS.findIndex((step) => raws[step].failed);
  const first = STEPS.findIndex((step) => !raws[step].done);
  const stop = first === 0 || failedAt < 0 ? first : failedAt;
  return STEPS.map((step, at): Punch => {
    const raw = raws[step];
    if (stop === -1 || at < stop) return { step, state: "passed", note: raw.done ? raw.passed : "rework under way" };
    if (step === "close" && closed) return { step, state: "passed", note: `ended before ${STEPS[stop]}` };
    if (at === stop) {
      if (raw.failed) return { step, state: "failed", note: raw.here };
      return closed ? { step, state: "ahead", note: null } : { step, state: "now", note: raw.here };
    }
    return { step, state: "ahead", note: null };
  });
}

/** Whether a PR waits on a person: it is green but a human must merge it, or an infrastructure failure came back after the rerun. */
function needsLook(hands: readonly LifecycleHand[]): boolean {
  return hands.some((hand) => hand.ciError || (hand.pr && hand.pr.state === "open" && ((hand.pr.verdict === "pass" && (hand.pr.humanMerge?.length ?? 0) > 0) || (hand.pr.verdict === "infra" && hand.pr.reran))));
}

/** One word for where the commission stands. */
export function stampOf(input: LifecycleInput, punches: readonly Punch[]): Stamp {
  const at = (step: Step) => punches.find((punch) => punch.step === step)!;
  if (at("close").state === "passed") return "closed";
  if (input.pendingBrief && !input.pendingBrief.confirmed) return "intake";
  if (input.question || input.personWaiting || needsLook(input.hands)) return "waits";
  if (at("close").state === "now") return "ready";
  if (at("ci").state === "now" || at("ci").state === "failed") return "in-ci";
  return "working";
}
