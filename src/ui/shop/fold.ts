// What folds away as the shop fills up, so what waits on the master stays in view: the waits past the first five,
// counted by kind; projects and dock lanes with nothing for the master; idle hands; long dock lists; a ticket's
// finished pieces; old ended commissions in the sidebar's picker. Each rule holds back until there is enough to fold,
// so a small shop reads as it always did. Pure, so the rules are tested apart from the screens.
import { DECIDE_NOW, type Lane, type WaitItem, type WaitKind } from "../../shared/board";
import type { DockLane, DockPr, DockRun } from "../../shared/dock";
import type { FloorAgent, Pose } from "../../shared/floor";

/** The waits past the first five, one group per kind, in the order of each kind's most urgent item. */
export function restByKind(items: readonly WaitItem[]): { kind: WaitKind; items: WaitItem[] }[] {
  const groups = new Map<WaitKind, WaitItem[]>();
  for (const item of items.slice(DECIDE_NOW)) {
    const group = groups.get(item.kind);
    if (group) group.push(item);
    else groups.set(item.kind, [item]);
  }
  return [...groups].map(([kind, grouped]) => ({ kind, items: grouped }));
}

/** The card a link from the floor shows: the most urgent one filed under that terminal, and whether it sits folded under
 *  "Also waiting" (then its kind opens). Null when no card is filed under it any more. */
export function focusedWait(items: readonly WaitItem[], terminalId: string | null): { item: WaitItem; folded: boolean } | null {
  if (!terminalId) return null;
  const index = items.findIndex((item) => item.terminalId === terminalId);
  return index < 0 ? null : { item: items[index]!, folded: index >= DECIDE_NOW };
}

/** Past this many open commissions, a project with nothing for the master folds to one line. */
export const LANES_FOLD_PAST = 5;

const laneWaits = (lane: Lane) => lane.commissions.some((commission) => commission.waiting > 0);

/** The counter's projects, those with something for the master first; the rest fold once the shop is crowded. */
export function lanesInOrder(lanes: readonly Lane[]): { lane: Lane; folds: boolean }[] {
  const crowded = lanes.reduce((sum, lane) => sum + lane.commissions.length, 0) > LANES_FOLD_PAST;
  return [...lanes.filter(laneWaits), ...lanes.filter((lane) => !laneWaits(lane))].map((lane) => ({ lane, folds: crowded && !laneWaits(lane) }));
}

/** From this many idle hands on one bench, they fold to a count. */
export const IDLE_FOLD_FROM = 2;

const POSE_RANK: Record<Pose, number> = { waits: 0, failed: 1, working: 2, idle: 3 };

/** A bench's figures: its foreman, then the hands that wait on the master, the failed ones, those at work and the idle
 *  ones; two or more idle hands go into `idle`, shown as a count. */
export function benchFigures(agents: readonly FloorAgent[]): { shown: FloorAgent[]; idle: FloorAgent[] } {
  const foremen = agents.filter((agent) => agent.role === "foreman");
  const hands = agents.filter((agent) => agent.role !== "foreman").sort((a, b) => POSE_RANK[a.pose] - POSE_RANK[b.pose]);
  const idle = hands.filter((agent) => agent.pose === "idle");
  if (idle.length < IDLE_FOLD_FROM) return { shown: [...foremen, ...hands], idle: [] };
  return { shown: [...foremen, ...hands.filter((agent) => agent.pose !== "idle")], idle };
}

/** A PR that asks something of the master: its checks failed, or their review was requested. */
export const prNeedsLook = (pr: DockPr): boolean => pr.checks === "fail" || pr.reviewRequested;

/** A finished run that did not pass. */
export const runIsRed = (run: DockRun): boolean => run.status === "completed" && run.conclusion !== null && run.conclusion !== "success" && run.conclusion !== "skipped" && run.conclusion !== "neutral";

const laneNeedsLook = (lane: DockLane) => lane.prs.some(prNeedsLook) || lane.runs.some(runIsRed);

/** Past this many dock lanes, a lane with nothing red and nothing for the master folds to one line. */
export const DOCK_LANES_FOLD_PAST = 3;

/** The dock's lanes, those with something red or for the master first; the rest fold once there are many. A lane that
 *  can't be read (no remote, GitHub not answering) is not quiet: it stays open to say why. */
export function dockInOrder(lanes: readonly DockLane[]): { lane: DockLane; folds: boolean }[] {
  const crowded = lanes.length > DOCK_LANES_FOLD_PAST;
  return [...lanes.filter(laneNeedsLook), ...lanes.filter((lane) => !laneNeedsLook(lane))].map((lane) => ({ lane, folds: crowded && !laneNeedsLook(lane) && lane.problem === null }));
}

/** Rows a dock list shows before "N more". */
export const DOCK_ROWS = 5;

/** The rows that need a look first, each group in its own order. */
export function lookFirst<T>(rows: readonly T[], needsLook: (row: T) => boolean): T[] {
  return [...rows.filter(needsLook), ...rows.filter((row) => !needsLook(row))];
}

/** Past this many finished pieces, a ticket's Done column folds to a count. */
export const DONE_FOLD_PAST = 3;

/** Ended commissions the sidebar's picker lists before "older". */
export const ENDED_SHOWN = 5;

/** The ended commissions the picker lists: the newest five, and the one in view however old (the picker's button names
 *  it), or all of them once asked; `older` counts the rest. */
export function endedInView<T extends { terminalId: string }>(ended: readonly T[], keep: string, all: boolean): { shown: T[]; older: number } {
  if (all || ended.length <= ENDED_SHOWN) return { shown: [...ended], older: 0 };
  const shown = ended.filter((lead, index) => index < ENDED_SHOWN || lead.terminalId === keep);
  return { shown, older: ended.length - shown.length };
}
