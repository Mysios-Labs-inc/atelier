// The floor: every project as a room, every foreman and hand in it as a figure, and the cap on hands at work. Built by
// the worker from the board's leads (api.floor); drawn by src/ui/shop/floor.tsx at /floor and in the sidebar.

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
}

export interface FloorRoom {
  project: string;
  /** Foremen first, then hands, each group by commission. Retired hands are not on the floor. */
  agents: FloorAgent[];
  commissions: number;
}

export interface FloorView {
  /** Rooms with someone in them first, then by project name. */
  rooms: FloorRoom[];
  /** Hands at work (working or blocked, as handsAtWork counts them) against the maxHands setting. */
  cap: { inUse: number; max: number };
  at: string;
}
