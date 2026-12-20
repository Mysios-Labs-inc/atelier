// The floor: every project as a room, every foreman and hand in it as a figure, and the cap on hands at work. Built by
// the worker from the board's leads (api.floor); drawn by src/ui/shop/floor.tsx at /floor and in the sidebar.

import { commissionOf, handsAtWork, isOpenLead, redactPaths, waitingItems, type BoardLead } from "./board";
import type { LeadView } from "./views";

/** How a figure stands: at the bench working, a hand raised (waits on the master: brass), stopped (failed), or off the
 *  bench (idle, done). */
export type Pose = "working" | "waits" | "failed" | "idle";

export interface FloorAgent {
  terminalId: string;
  /** The commission's foreman; the foreman's own figure has its own terminal here. */
  leadId: string;
  role: "foreman" | "hand";
  /** The hand's title (`api#2`), or the team's name for a foreman. */
  title: string;
  /** The agent CLI (`omp`, `claude`, …) and its model: the UI draws the provider's mark from them (agent-marks.ts). */
  agent: string;
  model: string | null;
  pose: Pose;
  /** The commission's title, for the figure's label and its ticket link. */
  commission: string;
  /** For a hand: the piece it is doing on the task board (its id and title, home paths as `~`), else null. */
  piece: { id: string; title: string } | null;
  /** For a hand at the bench or with a hand raised: when it was last given work. Null for a foreman or an idle hand. */
  since: string | null;
  /** A card on the Counter is filed under this figure's terminal (its permission, a foreman's question or brief). */
  onCounter: boolean;
}

export interface FloorRoom {
  project: string;
  /** Foremen first, then hands, each group by commission. Retired hands are not on the floor. */
  agents: FloorAgent[];
  commissions: number;
}

export interface FloorView {
  /** One room per project, by project name. */
  rooms: FloorRoom[];
  /** Hands at work (working or blocked, as handsAtWork counts them) against the maxHands setting. */
  cap: { inUse: number; max: number };
  at: string;
}

/** The pose of a figure from its agent's state. Blocked and waiting agents raise a hand; failed stops the figure. */
export function poseOf(state: string): Pose {
  if (state === "working") return "working";
  if (state === "blocked" || state === "waiting" || state === "attention") return "waits";
  if (state === "failed") return "failed";
  return "idle";
}

/** The floor from the board's leads: open commissions only, retired hands left off, one room per project. */
export function floorOf(leads: readonly BoardLead[], maxHands: number, now: string): FloorView {
  const rooms = new Map<string, { agents: FloorAgent[]; commissions: number }>();
  const onCounter = new Set(waitingItems(leads).map((item) => item.terminalId));
  for (const { view, project } of leads) {
    if (!isOpenLead(view)) continue;
    const room = rooms.get(project) ?? { agents: [], commissions: 0 };
    room.commissions += 1;
    room.agents.push(foremanOf(view, onCounter), ...handsOf(view, onCounter));
    rooms.set(project, room);
  }
  const floor = [...rooms].map(([project, room]) => ({
    project,
    commissions: room.commissions,
    agents: room.agents.sort((a, b) => rankOf(a) - rankOf(b) || a.commission.localeCompare(b.commission)),
  }));
  return {
    rooms: floor.sort((a, b) => a.project.localeCompare(b.project)),
    cap: { inUse: handsAtWork(leads, maxHands).working, max: maxHands },
    at: now,
  };
}

function rankOf(agent: FloorAgent): number {
  return agent.role === "foreman" ? 0 : 1;
}

function foremanOf(view: LeadView, onCounter: ReadonlySet<string>): FloorAgent {
  return {
    terminalId: view.terminalId,
    leadId: view.terminalId,
    role: "foreman",
    title: view.teamTitle,
    agent: view.team.lead.agent,
    model: view.team.lead.model ?? null,
    pose: view.questionWaits ? "waits" : poseOf(view.state),
    commission: commissionOf(view),
    piece: null,
    since: null,
    onCounter: onCounter.has(view.terminalId),
  };
}

/** A hand's figure. The run's own record of the hand (failed, or waiting on the master) outranks the live terminal state.
 *  Its piece is the task it is doing on the run's board, matched by the hand's title (the board's `ownerTitle`). */
function handsOf(view: LeadView, onCounter: ReadonlySet<string>): FloorAgent[] {
  const runMembers = new Map((view.run?.members ?? []).map((member) => [member.agentId, member] as const));
  const commission = commissionOf(view);
  return view.members.flatMap((member) => {
    const run = runMembers.get(member.terminalId);
    if (run?.retired) return [];
    const pose = run?.state === "failed" ? "failed" : run?.state === "attention" ? "waits" : poseOf(member.state);
    const doing = view.run?.tasks.find((task) => task.state === "doing" && task.ownerTitle === member.title);
    return [{
      terminalId: member.terminalId,
      leadId: view.terminalId,
      role: "hand" as const,
      title: member.title,
      agent: member.agent,
      model: member.model ?? null,
      pose,
      commission,
      piece: doing ? { id: doing.id, title: redactPaths(doing.title) } : null,
      since: run && (pose === "working" || pose === "waits") ? run.dispatchedAt : null,
      onCounter: onCounter.has(member.terminalId),
    }];
  });
}
