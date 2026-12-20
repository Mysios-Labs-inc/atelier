import { describe, expect, it } from "vitest";
import type { PresetCard, PresetsView } from "../src/shared/presets-view";
import { chooseStart } from "../src/ui/shop/start-choice";

const card = (key: string, over: Partial<PresetCard> = {}): PresetCard => ({
  key, kind: "preset", project: null, file: null, id: key, name: key, goal: "", mode: "solo", language: null, foreman: { agent: "omp", model: "@plan", effort: null }, hands: [], problems: [], unreadable: false, ...over,
});
const view: PresetsView = {
  presets: [
    card("preset:broken", { problems: ["no lead"] }),
    card("preset:fix"),
    card("preset:review"),
    card("file:web:.agents/teams/web.team.json", { kind: "project", project: "web", file: ".agents/teams/web.team.json", id: null }),
  ],
  projects: [{ name: "api", git: true }, { name: "web", git: true }, { name: "notes", git: false }],
  at: "2026-12-20T00:00:00.000Z",
};

describe("what Start would start", () => {
  it("takes the first preset that can start, and the project in focus", () => {
    const choice = chooseStart(view, { projectName: "web", path: "/work/web" }, null, null);
    expect(choice).toMatchObject({ card: { key: "preset:fix" }, project: "web", git: true, inFocus: true, presetGone: false });
  });

  it("starts a project preset in its own project, whatever is picked or in focus", () => {
    const choice = chooseStart(view, { projectName: "api", path: "/work/api" }, "file:web:.agents/teams/web.team.json", "notes");
    expect(choice).toMatchObject({ project: "web", inFocus: false });
  });

  it("says when the preset asked for can't start, instead of quietly starting another as if it were it", () => {
    expect(chooseStart(view, null, "preset:broken", null)).toMatchObject({ card: { key: "preset:fix" }, presetGone: true });
    expect(chooseStart(view, null, "preset:deleted", null).presetGone).toBe(true);
    expect(chooseStart(view, null, "preset:review", null)).toMatchObject({ card: { key: "preset:review" }, presetGone: false });
  });

  it("ignores a picked or focused project Orca no longer lists, and has no place in focus in a browser", () => {
    expect(chooseStart(view, { projectName: "gone", path: "/work/gone" }, null, "also-gone")).toMatchObject({ project: "api", inFocus: false });
    expect(chooseStart(view, null, null, "notes")).toMatchObject({ project: "notes", git: false, inFocus: false });
  });

  it("has nothing to start with no startable preset or no project", () => {
    expect(chooseStart({ ...view, presets: [card("preset:broken", { problems: ["x"] })] }, null, null, null).card).toBeNull();
    expect(chooseStart({ ...view, projects: [] }, null, null, null).project).toBeNull();
  });
});
