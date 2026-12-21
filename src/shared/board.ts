// The board: what waits on the master across every open commission, the commissions in lanes by project, the hands at
// work against the cap, and the measures of docs/ATELIER.md. The worker builds it (api.ts board()); the counter (in the
// sidebar and full screen) and `atelier counter` show it. Everything here is pure, so it is tested on its own.
import type { PromptLanguage } from "./modes";
import type { LedgerView, LedgerWeek } from "./ledger-view";
import type { Question } from "./ticket";
import type { LeadView } from "./views";

/** What the board shows first: at most this many items wait on the master at once. */
export const DECIDE_NOW = 5;

/** Hands working at once across every open commission when the setting is unset (Settings → Plugins → Atelier). */
export const DEFAULT_MAX_HANDS = 4;

/** The `maxHands` setting as stored: a whole number of at least 1, else the default. */
export function maxHandsOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : DEFAULT_MAX_HANDS;
}

/** Whether a hand in this state takes a place under the cap: working, or stopped on a permission (Orca's "blocked").
 *  "done" and "waiting" are idle, as the cap's own check reads them (collab.ts ensureRoomForHand). */
export function countsAsHand(state: string): boolean {
  return state === "working" || state === "blocked";
}

/** Absolute home paths in text the board shows, as `~`: run titles are the lead's own words and may name a checkout. */
export function redactPaths(text: string): string {
  return text.replace(/(?:\/Users|\/home)\/[^/\s"'`)]+/g, "~").replace(/[A-Za-z]:\\Users\\[^\\\s"'`)]+/g, "~");
}

/** One durable record of what happened to a commission's PR, appended by the worker (ledger.ts) and read for the measures. */
export type LedgerEntry =
  | { kind: "ci"; at: string; repo: string; pr: number; sha: string; verdict: "pass" | "fail" | "infra"; job: string | null; step: string | null; project: string; runId: string | null }
  | { kind: "merged"; at: string; repo: string; pr: number; sha: string; project: string; runId: string | null };

/** Why something waits on the master, most urgent first. */
export type WaitKind = "permission" | "question" | "brief" | "ci" | "merge";
const WAIT_ORDER: Record<WaitKind, number> = { permission: 0, question: 1, brief: 2, ci: 3, merge: 4 };

/**
 * A permission prompt as the worker read it: the header, the call's details and the agent's own menu, `options` being
 * how many of the last lines are that menu ("❯ Approve" … "Deny"). The card leaves the menu out, since its buttons are
 * the answers; an answer still names every line, so the worker answers only the prompt it showed.
 */
export type PromptLines = { lines: string[]; truncated: boolean; options: number };

export interface WaitItem {
  kind: WaitKind;
  /** The lead of the commission it belongs to. */
  leadId: string;
  /** The terminal to open for it: the agent that waits for a permission, else the lead. */
  terminalId: string;
  project: string;
  /** The commission: its run's title, else its team's. */
  commission: string;
  /** The agent that waits for a permission (null: the foreman), or whose CI can't be followed. */
  who: string | null;
  /** The PR it is about. */
  pr: number | null;
  /** The brief's title, for a brief to confirm. */
  brief: string | null;
  /** For "ci": the plugin can't follow the PR's CI, or CI failed again after the plugin's rerun. */
  ci: "unfollowed" | "rerun-failed" | null;
  /** More, when there is more: the reasons a human must look at a PR, the CI problem. No brief or task text: the browser
   *  counter shows this, and it carries no paths, prompts or task text (`prompt` below is the one exception). */
  detail: string | null;
  /** For "permission": the permission prompt on the agent's screen, when the worker recognized it (permission-prompt.ts),
   *  else null: the counter then offers "Open terminal" and no answer button. It is the one place the board carries text
   *  an agent wrote (the tool and its command or path), so it is shown only where the master can act on it, redacted of
   *  home paths. That is acceptable because the browser counter is this user's own: token-guarded and on 127.0.0.1 only.
   *  `truncated`: the lines end the details with "… N more rows", so the master has not seen the whole call and Allow is
   *  refused. */
  prompt: PromptLines | null;
  /** For "question": what the foreman asked with `atelier-team ask`. Agent-written text like `prompt`, masked of secrets
   *  by the worker before it gets here. Null for every other kind. */
  question: Question | null;
  url: string | null;
  /** Since when it waits: the oldest first within a kind. */
  since: string;
}

export interface LaneCommission {
  leadId: string;
  /** Its run, for the report; null before the lead starts one. */
  runId: string | null;
  title: string;
  team: string;
  state: LeadView["state"];
  tasks: { todo: number; doing: number; done: number };
  /** Its hands that are still on the run. */
  hands: { title: string; agent: string; model: string | null; state: string }[];
  prs: { number: number; url: string; state: "open" | "merged" | "closed"; verdict: string }[];
  waiting: number;
  updatedAt: string;
}

export interface Lane {
  project: string;
  commissions: LaneCommission[];
}

export interface HandsAtWork {
  working: number;
  cap: number;
  /** Working hands by model (or agent when the model is unknown), most first. */
  byModel: { model: string; count: number }[];
}

export interface BoardMetrics {
  /** PRs of commissions merged in the last 7 and 28 days. */
  accepted: { week: number; month: number };
  /** The API list price of the omp sessions of the last 28 days' commissions, per merged PR; null without a merge or without usage. */
  costPerAccepted: number | null;
  /** The same sessions' fresh tokens (input, output and cache writes; cache reads left out) per merged PR. */
  tokensPerAccepted: number | null;
  /** Minutes from a PR first going green (ready for the master) to its merge, over the last 28 days. */
  readyToMerge: { medianMinutes: number | null; samples: number };
  /** Finished CI verdicts of the last 28 days, one per PR head, and the steps that failed most. */
  ci: { finished: number; failed: number; infra: number; topSteps: { step: string; count: number }[] };
  /** The ledger's first entry, when it is inside the 28 days: the measures count from then, not from 28 days ago. */
  since: string | null;
  /** Merged PRs of the last 28 days a later merged PR reverted; null when GitHub could not be asked. */
  reverts: { count: number; prs: string[] } | null;
}

export interface BoardView {
  /** Every waiting item, most urgent first; the board shows the first DECIDE_NOW. */
  waiting: WaitItem[];
  hands: HandsAtWork;
  lanes: Lane[];
  metrics: BoardMetrics;
  at: string;
}

/** A lead with the project it works in, as the board needs it. */
export interface BoardLead {
  view: LeadView;
  project: string;
  /** The lead's open question, already masked; null when none is open. */
  question: Question | null;
}

/** Agent states in which it waits for a person: a permission prompt or a question. */
const NEEDS_PERSON: Record<string, true> = { blocked: true, waiting: true };

export const commissionOf = (view: LeadView) => redactPaths(view.run?.title ?? view.teamTitle);

/** A commission still open on the board: not ended, and its run active (or, with no run, a known state). */
export function isOpenLead(view: LeadView): boolean {
  if (view.ended) return false;
  return view.run ? view.run.status === "active" : view.state !== "unknown";
}

/**
 * What waits on the master across every open commission, most urgent first: an agent stopped on a permission or a
 * question, a brief to confirm, CI the plugin can't follow or can't fix by itself, a green PR to merge. `readySince`
 * gives when each PR first went green (`repo#number`), from the ledger. `prompts` holds the recognized permission prompts by
 * terminal; a permission item without one has `prompt: null`.
 */
export function waitingItems(leads: readonly BoardLead[], readySince: ReadonlyMap<string, string> = new Map(), prompts: ReadonlyMap<string, PromptLines> = new Map(), stoppedSince: ReadonlyMap<string, string> = new Map()): WaitItem[] {
  const items: WaitItem[] = [];
  for (const { view, project, question } of leads) {
    if (view.ended) continue;
    const base = { leadId: view.terminalId, project, commission: commissionOf(view), who: null, pr: null, brief: null, ci: null, detail: null, url: null, prompt: null, question: null };
    const updated = view.run?.updatedAt ?? view.createdAt;
    // An agent waits from when it stopped (`stoppedSince`, from Orca's status), not from the run's last change.
    if (NEEDS_PERSON[view.state]) items.push({ ...base, kind: "permission", terminalId: view.terminalId, prompt: prompts.get(view.terminalId) ?? null, since: stoppedSince.get(view.terminalId) ?? updated });
    for (const member of view.members) {
      if (NEEDS_PERSON[member.state]) items.push({ ...base, kind: "permission", terminalId: member.terminalId, who: member.title, prompt: prompts.get(member.terminalId) ?? null, since: stoppedSince.get(member.terminalId) ?? updated });
    }
    if (question) items.push({ ...base, kind: "question", terminalId: view.terminalId, question, since: question.at });
    if (view.pendingBrief && !view.pendingBrief.confirmed) items.push({ ...base, kind: "brief", terminalId: view.terminalId, brief: view.pendingBrief.brief.title, since: view.pendingBrief.at });
    for (const member of view.run?.members ?? []) {
      const pr = member.pr;
      if (member.ciError) items.push({ ...base, kind: "ci", ci: "unfollowed", terminalId: view.terminalId, who: member.title, pr: pr?.number ?? null, detail: redactPaths(member.ciError), url: pr?.url ?? null, since: updated });
      if (!pr || pr.state !== "open" || pr.draft) continue;
      // A PR waits from when CI finished on its head (else from when the head was first seen), both of which change only
      // with a new push; `checkedAt` moves on every poll, and a moving date would make a new card (and a new
      // notification) for the same wait.
      const finished = pr.checks.reduce((latest, check) => (check.completedAt && check.completedAt > latest ? check.completedAt : latest), "") || pr.headSince;
      if (pr.verdict === "infra" && pr.reran) items.push({ ...base, kind: "ci", ci: "rerun-failed", terminalId: view.terminalId, who: member.title, pr: pr.number, detail: pr.failure ? [pr.failure.job, pr.failure.step].filter(Boolean).join(" · ") : null, url: pr.url, since: finished });
      if (pr.verdict === "pass") {
        const since = readySince.get(`${pr.repo}#${pr.number}`) ?? finished;
        items.push({ ...base, kind: "merge", terminalId: view.terminalId, who: member.title, pr: pr.number, detail: pr.humanMerge?.length ? pr.humanMerge.join("; ") : null, url: pr.url, since });
      }
    }
  }
  return items.sort((a, b) => WAIT_ORDER[a.kind] - WAIT_ORDER[b.kind] || a.since.localeCompare(b.since));
}

/** One card per waiting thing: a new prompt, a revised brief or a new failure on the same PR is a new card, with no
 *  answer from the old one carried over. Desktop notifications use a steadier key (signals.ts waitKey). */
export function cardKey(item: WaitItem): string {
  return [item.kind, item.terminalId, item.pr ?? "", item.ci ?? "", item.who ?? "", item.since, item.prompt?.lines.join("\n") ?? "", item.question?.id ?? ""].join("\u0000");
}

/** The one line that says what an item asks of the master. */
export function waitTitle(item: WaitItem, lang: PromptLanguage): string {
  const zh = lang === "zh";
  switch (item.kind) {
    case "permission":
      return item.who ? (zh ? `${item.who} 在等你` : `${item.who} waits for you`) : zh ? "协调器在等你" : "The orchestrator waits for you";
    case "question":
      return zh ? "协调器有问题要你决定" : "The orchestrator asks you to decide";
    case "brief":
      return zh ? `确认需求简报：${item.brief}` : `Confirm the spec: ${item.brief}`;
    case "ci":
      return item.ci === "rerun-failed"
        ? zh ? `PR #${item.pr}：插件重跑后 CI 仍然失败` : `PR #${item.pr}: CI failed again after the plugin's rerun`
        : zh ? `无法跟踪 ${item.who} 的 CI` : `${item.who}'s CI can't be followed`;
    case "merge":
      return item.detail
        ? zh ? `合并 PR #${item.pr} 前先看：${item.detail}` : `Merge PR #${item.pr}, after a look at: ${item.detail}`
        : zh ? `合并 PR #${item.pr}` : `Merge PR #${item.pr}`;
  }
}

/**
 * The open commissions in lanes by project: projects alphabetically, the most recently changed commission first. A
 * commission is open while its run is active, or, before its first run, while its lead's terminal is there.
 */
export function lanesOf(leads: readonly BoardLead[], waiting: readonly WaitItem[]): Lane[] {
  const byProject = new Map<string, LaneCommission[]>();
  for (const { view, project } of leads) {
    if (!isOpenLead(view)) continue;
    const tasks = { todo: 0, doing: 0, done: 0 };
    for (const task of view.run?.tasks ?? []) if (task.state !== "dropped") tasks[task.state] += 1;
    const retired = new Set((view.run?.members ?? []).filter((member) => member.retired).map((member) => member.agentId));
    const commission: LaneCommission = {
      leadId: view.terminalId,
      runId: view.run?.id ?? null,
      title: commissionOf(view),
      team: view.teamTitle,
      state: view.state,
      tasks,
      hands: view.members.filter((member) => !retired.has(member.terminalId)).map((member) => ({ title: member.title, agent: member.agent, model: member.model ?? null, state: member.state })),
      prs: (view.run?.members ?? []).flatMap((member) => (member.pr ? [{ number: member.pr.number, url: member.pr.url, state: member.pr.state, verdict: member.pr.verdict }] : [])),
      waiting: waiting.filter((item) => item.leadId === view.terminalId).length,
      updatedAt: view.run?.updatedAt ?? view.createdAt,
    };
    byProject.set(project, [...(byProject.get(project) ?? []), commission]);
  }
  return [...byProject.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([project, commissions]) => ({ project, commissions: commissions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }));
}

/** The hands that take a place under the cap now in every open commission (countsAsHand), against the cap, by model. */
export function handsAtWork(leads: readonly BoardLead[], cap: number): HandsAtWork {
  const counts = new Map<string, number>();
  let working = 0;
  for (const { view } of leads) {
    if (view.ended) continue;
    for (const member of view.members) {
      if (!countsAsHand(member.state)) continue;
      working += 1;
      const model = member.model || member.agent;
      counts.set(model, (counts.get(model) ?? 0) + 1);
    }
  }
  return { working, cap, byModel: [...counts.entries()].map(([model, count]) => ({ model, count })).sort((a, b) => b.count - a.count || a.model.localeCompare(b.model)) };
}

const DAY_MS = 86_400_000;

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** When each PR first went green, by `repo#number`: the time it was first ready for the master. */
export function readySinceOf(ledger: readonly LedgerEntry[]): Map<string, string> {
  const ready = new Map<string, string>();
  for (const entry of ledger) {
    if (entry.kind !== "ci" || entry.verdict !== "pass") continue;
    const key = `${entry.repo}#${entry.pr}`;
    const known = ready.get(key);
    if (!known || entry.at < known) ready.set(key, entry.at);
  }
  return ready;
}

/** The merged PRs, each once (a ledger read twice or a repeated record counts a PR once), keyed `repo#number`. */
export function mergedOnce(ledger: readonly LedgerEntry[]): Map<string, LedgerEntry & { kind: "merged" }> {
  const merged = new Map<string, LedgerEntry & { kind: "merged" }>();
  for (const entry of ledger) if (entry.kind === "merged" && !merged.has(`${entry.repo}#${entry.pr}`)) merged.set(`${entry.repo}#${entry.pr}`, entry);
  return merged;
}

/** One verdict per PR head recorded since `sinceMs`: the last one recorded for it. */
export function headVerdicts(ledger: readonly LedgerEntry[], sinceMs: number): (LedgerEntry & { kind: "ci" })[] {
  const heads = new Map<string, LedgerEntry & { kind: "ci" }>();
  for (const entry of ledger) if (entry.kind === "ci" && Date.parse(entry.at) >= sinceMs) heads.set(`${entry.repo}#${entry.pr}@${entry.sha}`, entry);
  return [...heads.values()];
}

/** The failing steps (`job · step`) of failed verdicts, most frequent first; the caller cuts the list. */
export function failedSteps(verdicts: readonly (LedgerEntry & { kind: "ci" })[]): { step: string; count: number }[] {
  const steps = new Map<string, number>();
  for (const entry of verdicts) {
    if (entry.verdict !== "fail") continue;
    const step = [entry.job, entry.step].filter(Boolean).join(" · ") || "unknown step";
    steps.set(step, (steps.get(step) ?? 0) + 1);
  }
  return [...steps.entries()].map(([step, count]) => ({ step, count })).sort((a, b) => b.count - a.count || a.step.localeCompare(b.step));
}

/** Minutes from each merged PR's first green to its merge, for the PRs that have one before the merge. */
export function readyMinutesOf(merged: readonly (LedgerEntry & { kind: "merged" })[], ready: ReadonlyMap<string, string>): number[] {
  return merged.flatMap((entry) => {
    const from = ready.get(`${entry.repo}#${entry.pr}`);
    return from && from <= entry.at ? [(Date.parse(entry.at) - Date.parse(from)) / 60_000] : [];
  });
}

/**
 * The measures of docs/ATELIER.md from the ledger. `usage` is the omp usage of the last 28 days' commissions; `reverted`
 * the merged PRs (`repo#number`) a later PR reverted, or null when GitHub could not be asked.
 */
export function metricsOf(ledger: readonly LedgerEntry[], nowMs: number, usage: { cost: number; tokens: number } | null, reverted: readonly string[] | null): BoardMetrics {
  const since = (days: number) => nowMs - days * DAY_MS;
  const inWindow = (entry: LedgerEntry, days: number) => Date.parse(entry.at) >= since(days);
  const mergedMonth = [...mergedOnce(ledger).values()].filter((entry) => inWindow(entry, 28));
  const week = mergedMonth.filter((entry) => inWindow(entry, 7)).length;
  const waits = readyMinutesOf(mergedMonth, readySinceOf(ledger));
  const verdicts = headVerdicts(ledger, since(28));
  const accepted = mergedMonth.length;
  const mergedKeys = new Set(mergedMonth.map((entry) => `${entry.repo}#${entry.pr}`));
  const first = ledger.reduce<string | null>((oldest, entry) => (oldest === null || entry.at < oldest ? entry.at : oldest), null);
  const reverts = reverted === null ? null : reverted.filter((key) => mergedKeys.has(key));
  return {
    accepted: { week, month: accepted },
    costPerAccepted: usage && accepted ? usage.cost / accepted : null,
    tokensPerAccepted: usage && accepted ? Math.round(usage.tokens / accepted) : null,
    readyToMerge: { medianMinutes: median(waits), samples: waits.length },
    ci: {
      finished: verdicts.length,
      failed: verdicts.filter((entry) => entry.verdict === "fail").length,
      infra: verdicts.filter((entry) => entry.verdict === "infra").length,
      topSteps: failedSteps(verdicts).slice(0, 3),
    },
    reverts: reverts === null ? null : { count: reverts.length, prs: reverts },
    since: first && Date.parse(first) > since(28) ? first : null,
  };
}

/**
 * The ledger screen's numbers: four 7-day windows ending now (the last one is the current week so far), and the totals
 * over the 28 days, counted by the same rules as metricsOf: the totals equal the board's own.
 */
export function ledgerViewOf(ledger: readonly LedgerEntry[], nowMs: number, usage: { cost: number; tokens: number } | null, reverted: readonly string[] | null): LedgerView {
  const metrics = metricsOf(ledger, nowMs, usage, reverted);
  const from = nowMs - 28 * DAY_MS;
  const mergedMonth = [...mergedOnce(ledger).values()].filter((entry) => Date.parse(entry.at) >= from);
  const verdicts = headVerdicts(ledger, from);
  const weeks: LedgerWeek[] = [0, 1, 2, 3].map((index) => {
    const start = from + index * 7 * DAY_MS;
    // The last window has no end: a record stamped after now still counts, as metricsOf counts it.
    const inWeek = (entry: LedgerEntry) => Date.parse(entry.at) >= start && (index === 3 || Date.parse(entry.at) < start + 7 * DAY_MS);
    const finished = verdicts.filter(inWeek);
    return { start: new Date(start).toISOString().slice(0, 10), accepted: mergedMonth.filter(inWeek).length, ciFinished: finished.length, ciFailed: finished.filter((entry) => entry.verdict === "fail").length };
  });
  return {
    weeks,
    totals: {
      accepted: metrics.accepted.month,
      readyMedianMinutes: metrics.readyToMerge.medianMinutes,
      ci: { finished: metrics.ci.finished, failed: metrics.ci.failed, infra: metrics.ci.infra },
      reverts: metrics.reverts?.count ?? null,
      tokensPerAccepted: metrics.tokensPerAccepted,
      costPerAccepted: metrics.costPerAccepted,
    },
    topSteps: failedSteps(verdicts).slice(0, 5),
    since: metrics.since,
    at: new Date(nowMs).toISOString(),
  };
}

/**
 * The PRs merged revert PRs revert, in the same repository, by GitHub's own wording: a revert PR's title starts with
 * "Revert" and its body says "Reverts owner/repo#12" (or links …/pull/12). Other numbers in the text don't count.
 */
export function revertedBy(repo: string, prs: readonly { title: string; body: string }[]): string[] {
  const found = new Set<string>();
  const same = (named: string | undefined) => !named || named.toLowerCase() === repo.toLowerCase();
  for (const { title, body } of prs) {
    if (!/^revert\b/i.test(title.trim())) continue;
    for (const match of body.matchAll(/\bReverts\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi)) if (same(match[1])) found.add(`${repo}#${match[2]}`);
    for (const match of body.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\b/g)) if (same(match[1])) found.add(`${repo}#${match[2]}`);
  }
  return [...found];
}
