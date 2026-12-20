import { describe, expect, it } from "vitest";
import type { BoardLead } from "../src/shared/board";
import { floorOf, type FloorView } from "../src/shared/floor";
import type { LeadView } from "../src/shared/views";

const NOW = "2026-12-20T12:00:00.000Z";

type RunMember = NonNullable<LeadView["run"]>["members"][number];
type ViewMember = LeadView["members"][number];

interface Hand {
  view: ViewMember;
  run: RunMember;
}

/** A hand as the board sees it: its live state on the lead, and the run's own record of it. */
function hand(id: string, viewState: ViewMember["state"], run: Partial<RunMember> = {}): Hand {
  const role = "builder";
  return {
    view: { terminalId: id, role, title: `api#${id}`, agent: "omp", model: "anthropic/claude-haiku-5-5", state: viewState, worktree: null },
    run: { role, agentId: id, title: `api#${id}`, state: "working", task: "", retired: false, agent: "omp", model: "anthropic/claude-haiku-5-5", pr: null, ciError: null, ...run },
  };
}

/** An open commission on a project: its foreman's state and question, and its hands. */
function commission(id: string, project: string, hands: Hand[], over: Partial<LeadView> = {}): BoardLead {
  const view = {
    terminalId: id, workspaceId: null, workspaceName: project, path: `/repos/${project}`, teamTitle: "fix", source: "",
    team: { lead: { agent: "omp", model: "anthropic/claude-sonnet-5-5", effort: "medium" } } as unknown as LeadView["team"],
    language: "en", configured: "delegation", override: null, locked: null, effective: "delegation",
    state: "working", createdAt: NOW, ended: false, roles: [],
    members: hands.map((h) => h.view), pendingBrief: null, questionWaits: false,
    run: {
      id: `R${id}`, mode: "delegation", title: `Commission ${id}`, status: "active", round: 1, rounds: 1, planApproval: false,
      language: "en", createdAt: NOW, updatedAt: NOW, brief: null, members: hands.map((h) => h.run), tasks: [], posts: [], postCount: 0,
      claims: [], events: [], batches: [],
    },
    runCount: 1, worktrees: [],
    ...over,
  } as LeadView;
  return { view, project, question: null };
}

const agentsOf = (floor: FloorView) => floor.rooms.flatMap((room) => room.agents);
const poseById = (floor: FloorView) => Object.fromEntries(agentsOf(floor).map((agent) => [agent.terminalId, agent.pose]));

describe("the floor", () => {
  it("gives each figure the pose its agent is in, and raises a hand for a blocked or attention agent", () => {
    const floor = floorOf([commission("L1", "api", [
      hand("m-working", "working"),
      hand("m-blocked", "blocked"),
      hand("m-attention", "working", { state: "attention" }),
      hand("m-failed", "working", { state: "failed" }),
      hand("m-done", "done", { state: "done" }),
      hand("m-waiting", "waiting"),
    ])], 4, NOW);

    expect(poseById(floor)).toEqual({
      L1: "working",
      "m-working": "working",
      "m-blocked": "waits",
      "m-attention": "waits",
      "m-failed": "failed",
      "m-done": "idle",
      "m-waiting": "waits",
    });
  });

  it("raises the foreman's hand while it has an open question, and shows a waiting foreman as waiting", () => {
    const floor = floorOf([
      commission("L2", "api", [], { state: "working", questionWaits: true }),
      commission("L3", "web", [], { state: "waiting", questionWaits: false }),
    ], 4, NOW);

    expect(poseById(floor)).toEqual({ L2: "waits", L3: "waits" });
  });

  it("leaves retired hands off the floor", () => {
    const floor = floorOf([commission("L1", "api", [
      hand("m-kept", "working"),
      hand("m-old", "done", { state: "done", retired: true }),
    ])], 4, NOW);

    expect(agentsOf(floor).map((agent) => agent.terminalId)).toEqual(["L1", "m-kept"]);
  });

  it("leaves ended commissions and commissions whose run is no longer active off the floor", () => {
    const ended = commission("L4", "api", [hand("m4", "working")], { ended: true });
    const finished = commission("L5", "web", [hand("m5", "working")]);
    finished.view.run!.status = "closed";

    const floor = floorOf([ended, finished], 4, NOW);

    expect(floor.rooms).toEqual([]);
  });

  it("counts hands at work against the cap across open commissions only", () => {
    const floor = floorOf([
      commission("L1", "api", [hand("m1", "working"), hand("m2", "blocked"), hand("m3", "done", { state: "done" })]),
      commission("L6", "api", [hand("m6", "working")], { ended: true }),
    ], 3, NOW);

    expect(floor.cap).toEqual({ inUse: 2, max: 3 });
  });

  it("gives one room per project by name, with foremen first and then hands by commission", () => {
    const floor = floorOf([
      commission("L1", "web", [hand("m-web-1", "working")]),
      commission("L2", "web", [hand("m-web-2", "working")]),
      commission("L3", "api", [hand("m-api", "done", { state: "done" })]),
    ], 4, NOW);

    expect(floor.rooms.map((room) => room.project)).toEqual(["api", "web"]);
    expect(floor.rooms[1]!.commissions).toBe(2);
    expect(floor.rooms[1]!.agents.map((agent) => agent.terminalId)).toEqual(["L1", "L2", "m-web-1", "m-web-2"]);
    expect(floor.at).toBe(NOW);
  });
});
