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
// - Hands: no hand working (round 1 only in a team run: later rounds are the review) and every live piece done. A hand
//   that failed sends Hands back until another hand takes over (the engine never retires a failed hand, it starts
//   another): in a team run a live hand of the same role, in delegation any live hand dispatched after it. The engine
//   drops a failed hand's pieces, so without this they would look done.
// - Prove: the engine records no proof step; this shows only that the hands' reports are in. Delegation: every hand
//   reported and the foreman collected it. Team: every hand reported (the foreman collects once, at the very end, so
//   that is not asked of it). The note says "N reports in" and nothing more.
// - Review: team runs with rounds of 2 or more: the review round (round 2 onward) finished, no piece sent back; a piece
//   sent back during it is "failed". Otherwise passed with a note saying there is no review.
// - CI: from the hands' PRs, closed-unmerged PRs left out: any fail = failed; infra, or a PR that cannot be followed, or a
//   pending check, or a hand that reported and still owes its branch's PR (the engine's `noPr`) = now; every PR passed
//   = passed; no PR and none owed = passed with "no PR".
// - Ready: the run finished (collab.runFinished) and CI is passed: now until then.
// - Close: passed once the session ended or the run closed; now once Ready has passed.
import type { Run } from "./collab";
import { roundComplete, runFinished } from "./collab";
import type { CiVerdict, PrCiView } from "./ci";
import type { PromptLanguage } from "./modes";
import { STEPS, type Punch, type Stamp, type Step } from "./ticket";

/** What a hand's PR contributes to the strip. */
export type LifecyclePr = Pick<PrCiView, "number" | "state" | "verdict" | "humanMerge" | "reran">;

/** A hand with the PR of its worktree branch, and why that PR can't be followed (gh missing, signed out, …). */
export interface LifecycleHand {
  agentId: string;
  pr: LifecyclePr | null;
  ciError: string | null;
  /** It reported and its worktree branch has no open PR (none found, or the one it had was closed unmerged), and it
   *  still works on that worktree: CI waits for that PR. The worker decides it from the engine's `noPr`. */
  owesPr: boolean;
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
  /** The language of the notes: the session's. English when not given. */
  language?: PromptLanguage;
}

/** Every note the strip can show, in English, then in Chinese. */
const EN = {
  briefWaits: "the spec waits for you to confirm it",
  briefStarting: "spec confirmed, the orchestrator is starting",
  noBriefYet: "the orchestrator has not recorded a spec yet",
  briefConfirmed: "spec confirmed",
  noBriefDelegation: "no spec when solo",
  splitInto: (n: number) => `split into ${plural(n, "subtask")}`,
  waitingSplit: "waiting for the orchestrator's split",
  noPieces: "no subtasks on the board yet",
  plansWait: (n: number) => `${plural(n, "plan")} wait${n === 1 ? "s" : ""} for a verdict`,
  plansSentBack: (n: number) => `${plural(n, "plan")} sent back`,
  noneHandedOut: (n: number) => `${plural(n, "subtask")}, none handed out yet`,
  onBoard: (n: number) => `${plural(n, "subtask")} on the board`,
  handsFailed: (n: number) => `${plural(n, "worker")} failed`,
  handsReportedOf: (done: number, n: number) => `${done} of ${plural(n, "worker")} reported`,
  handsReported: (n: number) => `${plural(n, "worker")} reported`,
  piecesDoneOf: (done: number, n: number) => `${done} of ${plural(n, "subtask")} done`,
  lastHands: "the last workers are finishing",
  piecesDone: (n: number) => `${plural(n, "subtask")} done`,
  reportsOf: (done: number, n: number) => `${done} of ${n} reports in`,
  reports: (n: number) => `${plural(n, "report")} in`,
  noReviewDelegation: "no review when solo",
  noReviewPreset: "no review in this preset",
  changesOn: (n: number) => `changes requested on ${plural(n, "subtask")}`,
  reviewNotStarted: "the review round has not started",
  reviewRound: (round: number, rounds: number) => `review round ${round} of ${rounds}`,
  reviewDone: (round: number, rounds: number) => `review round ${round} of ${rounds} done`,
  prFailed: (prs: string) => `PR ${prs} failed`,
  prInfra: (prs: string) => `PR ${prs}: the machine failed, not the code`,
  unfollowed: "a PR's checks can't be followed",
  prPending: (prs: string) => `PR ${prs} waits for checks`,
  owed: (n: number) => `${plural(n, "worker")} reported with no PR yet`,
  noPr: "no PR",
  onePr: (pr: number, merged: boolean) => `PR #${pr} ${merged ? "merged" : "green"}`,
  prsGreen: (n: number) => `${n} PRs green`,
  wrappingUp: "the orchestrator is wrapping up",
  runFinished: (ci: string) => `work finished, ${ci}`,
  toClose: "waiting to be closed",
  sessionEnded: "task ended",
  runClosed: "task closed",
  rework: "rework under way",
  endedBefore: (step: Step) => `ended before ${step}`,
};
type Words = typeof EN;
const ZH: Words = {
  briefWaits: "规格等你确认",
  briefStarting: "规格已确认，协调器正在开工",
  noBriefYet: "协调器还没有记录规格",
  briefConfirmed: "规格已确认",
  noBriefDelegation: "独立模式没有规格",
  splitInto: (n: number) => `拆成 ${n} 个子任务`,
  waitingSplit: "等协调器拆分子任务",
  noPieces: "子任务板上还没有子任务",
  plansWait: (n: number) => `${n} 份计划等待审批`,
  plansSentBack: (n: number) => `${n} 份计划被退回`,
  noneHandedOut: (n: number) => `${n} 个子任务，还没有分派`,
  onBoard: (n: number) => `子任务板上有 ${n} 个子任务`,
  handsFailed: (n: number) => `${n} 名工作者失败`,
  handsReportedOf: (done: number, n: number) => `${n} 名工作者中 ${done} 名已汇报`,
  handsReported: (n: number) => `${n} 名工作者已汇报`,
  piecesDoneOf: (done: number, n: number) => `${n} 个子任务完成了 ${done} 个`,
  lastHands: "最后几名工作者正在收尾",
  piecesDone: (n: number) => `${n} 个子任务已完成`,
  reportsOf: (done: number, n: number) => `${n} 份汇报已到 ${done} 份`,
  reports: (n: number) => `${n} 份汇报已到`,
  noReviewDelegation: "独立模式没有评审",
  noReviewPreset: "这个预设没有评审",
  changesOn: (n: number) => `${n} 个子任务被要求修改`,
  reviewNotStarted: "评审轮还没开始",
  reviewRound: (round: number, rounds: number) => `评审第 ${round} / ${rounds} 轮`,
  reviewDone: (round: number, rounds: number) => `评审第 ${round} / ${rounds} 轮已完成`,
  prFailed: (prs: string) => `PR ${prs} 失败`,
  prInfra: (prs: string) => `PR ${prs}：是机器出错，不是代码`,
  unfollowed: "无法跟踪某个 PR 的检查",
  prPending: (prs: string) => `PR ${prs} 等待检查`,
  owed: (n: number) => `${n} 名工作者已汇报但还没有 PR`,
  noPr: "没有 PR",
  onePr: (pr: number, merged: boolean) => `PR #${pr} ${merged ? "已合并" : "已通过"}`,
  prsGreen: (n: number) => `${n} 个 PR 已通过`,
  wrappingUp: "协调器正在收尾",
  runFinished: (ci: string) => `工作完成，${ci}`,
  toClose: "等待收尾",
  sessionEnded: "任务已结束",
  runClosed: "任务已关闭",
  rework: "正在返工",
  endedBefore: (step: Step) => `在「${STEP_ZH[step]}」之前结束`,
};
const WORDS: Record<PromptLanguage, Words> = { en: EN, zh: ZH };
const STEP_ZH: Record<Step, string> = { intake: "澄清", plan: "规划", hands: "执行", prove: "验证", review: "评审", ci: "CI", ready: "就绪", close: "收尾" };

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

function intake(input: LifecycleInput, w: Words): Raw {
  const waits = input.pendingBrief && !input.pendingBrief.confirmed;
  if (waits) return { done: false, here: w.briefWaits, passed: "" };
  if (input.pendingBrief) return { done: false, here: w.briefStarting, passed: "" };
  if (!input.run) return { done: false, here: w.noBriefYet, passed: "" };
  return { done: true, here: "", passed: input.run.brief ? w.briefConfirmed : w.noBriefDelegation };
}

function plan(run: Run | null, w: Words): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  if (run.mode === "delegation") {
    const packets = run.batches.reduce((sum, batch) => sum + batch.taskIds.length, 0);
    return run.batches.length ? { done: true, here: "", passed: w.splitInto(packets) } : { done: false, here: w.waitingSplit, passed: "" };
  }
  const live = liveTasks(run);
  if (!live.length) return { done: false, here: w.noPieces, passed: "" };
  const pending = live.filter((task) => task.plan?.status === "pending").length;
  if (pending) return { done: false, here: w.plansWait(pending), passed: "" };
  const sentBack = live.filter((task) => task.plan?.status === "rejected").length;
  if (sentBack) return { done: false, here: w.plansSentBack(sentBack), passed: "" };
  if (!live.some((task) => task.owner !== null || task.state === "done")) return { done: false, here: w.noneHandedOut(live.length), passed: "" };
  return { done: true, here: "", passed: w.onBoard(live.length) };
}

function hands(run: Run | null, w: Words): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  const members = run.members;
  const live = liveTasks(run);
  const doneTasks = live.filter((task) => task.state === "done").length;
  const alive = (member: Run["members"][number]) => !member.retired && member.state !== "failed";
  const replaced = (member: Run["members"][number]) => members.some((other) => alive(other) && (run.mode === "delegation" ? other.dispatchedAt > member.dispatchedAt : other.role === member.role));
  const failed = members.filter((member) => !member.retired && member.state === "failed" && !replaced(member)).length;
  if (failed) return { done: false, failed: true, here: w.handsFailed(failed), passed: "" };
  // After round 1 of a team run the working hands are reviewing, which is the Review step's business.
  const working = members.some((member) => !finished(member)) && (run.mode === "delegation" || run.round === 1);
  const done = members.length > 0 && !working && doneTasks === live.length && (run.mode === "delegation" || live.length > 0);
  if (run.mode === "delegation") {
    const reported = members.filter(finished).length;
    return { done, here: w.handsReportedOf(reported, members.length), passed: w.handsReported(members.length) };
  }
  return {
    done,
    here: doneTasks < live.length ? w.piecesDoneOf(doneTasks, live.length) : w.lastHands,
    passed: w.piecesDone(live.length),
  };
}

function prove(run: Run | null, w: Words): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  const members = run.members;
  const team = run.mode === "team";
  // From round 2 of a team run on, round 1 is over: the plugin starts the review only when every hand reported.
  const reported = members.filter((member) => member.retired || (team && run.round > 1) || (!busy(member.state) && (team || member.collected)));
  return {
    done: members.length > 0 && reported.length === members.length,
    here: w.reportsOf(reported.length, members.length),
    passed: w.reports(reported.length),
  };
}

function review(run: Run | null, w: Words): Raw {
  if (!run) return { done: false, here: "", passed: "" };
  if (run.mode === "delegation") return { done: true, here: "", passed: w.noReviewDelegation };
  if (run.rounds < 2) return { done: true, here: "", passed: w.noReviewPreset };
  // A piece sent back after round 1 and not done again: a reviewer (or the foreman) asked for changes.
  const sentBack = run.round >= 2 ? liveTasks(run).filter((task) => task.state !== "done" && task.feedback !== "").length : 0;
  if (sentBack) return { done: false, failed: true, here: w.changesOn(sentBack), passed: "" };
  const done = run.round >= run.rounds && roundComplete(run);
  return { done, here: run.round < 2 ? w.reviewNotStarted : w.reviewRound(run.round, run.rounds), passed: w.reviewDone(run.round, run.rounds) };
}

function ci(input: LifecycleInput, w: Words): Raw {
  const prs = openPrs(input.hands);
  const verdictOf = (verdict: CiVerdict) => prs.filter((pr) => pr.verdict === verdict && pr.state === "open");
  const failed = verdictOf("fail");
  if (failed.length) return { done: false, failed: true, here: w.prFailed(numbers(failed)), passed: "" };
  const infra = verdictOf("infra");
  if (infra.length) return { done: false, here: w.prInfra(numbers(infra)), passed: "" };
  if (input.hands.some((hand) => hand.ciError)) return { done: false, here: w.unfollowed, passed: "" };
  const pending = verdictOf("pending");
  if (pending.length) return { done: false, here: w.prPending(numbers(pending)), passed: "" };
  const owed = input.hands.filter((hand) => hand.owesPr).length;
  if (owed) return { done: false, here: w.owed(owed), passed: "" };
  if (!prs.length) return { done: true, here: "", passed: w.noPr };
  return { done: true, here: "", passed: prs.length === 1 ? w.onePr(prs[0]!.number, prs[0]!.state === "merged") : w.prsGreen(prs.length) };
}

/** Eight punches, in STEPS order. */
export function lifecycleOf(input: LifecycleInput): Punch[] {
  const { run } = input;
  const w: Words = WORDS[input.language ?? "en"];
  // A run the foreman closed is over, but the session goes on: a new brief waiting after it reopens the strip.
  const closed = input.ended || (run?.status === "closed" && !input.pendingBrief);
  const prs = ci(input, w);
  const finished = run !== null && runFinished(run);
  const raws: Record<Step, Raw> = {
    intake: intake(input, w),
    plan: plan(run, w),
    hands: hands(run, w),
    prove: prove(run, w),
    review: review(run, w),
    ci: prs,
    ready: {
      done: finished && prs.done,
      here: w.wrappingUp,
      passed: w.runFinished(prs.passed),
    },
    close: { done: closed, here: w.toClose, passed: input.ended ? w.sessionEnded : w.runClosed },
  };
  // A brief waiting again after an earlier run restarts the strip at Intake: its test is not met, so it is the frontier.
  const failedAt = STEPS.findIndex((step) => raws[step].failed);
  const first = STEPS.findIndex((step) => !raws[step].done);
  const stop = first === 0 || failedAt < 0 ? first : failedAt;
  return STEPS.map((step, at): Punch => {
    const raw = raws[step];
    if (stop === -1 || at < stop) return { step, state: "passed", note: raw.done ? raw.passed : w.rework };
    if (step === "close" && closed) return { step, state: "passed", note: w.endedBefore(STEPS[stop]!) };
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
