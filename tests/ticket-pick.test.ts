import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, LeadView } from "../src/shared/views";
import { choiceLabels, ticketChoices } from "../src/ui/shop/ticket-pick";

const HERE = "/code/sandbox";
const NOW = Date.parse("2026-12-20T16:00:00Z");

function lead(terminalId: string, fields: { path?: string; ended?: boolean; createdAt: string; title?: string }): LeadView {
  const view = { terminalId, path: fields.path ?? HERE, workspaceName: fields.path ? "other-app" : "sandbox", teamTitle: "fix", ended: fields.ended ?? false, createdAt: fields.createdAt, run: fields.title ? { title: fields.title } : null };
  return view as unknown as LeadView;
}

function state(leads: LeadView[]): AppState {
  return { leads, focused: { path: HERE } } as unknown as AppState;
}

beforeEach(() => {
  vi.stubGlobal("window", { orca: { locale: "en" } });
});

describe("the sidebar's commission picker", () => {
  it("lists the open commissions first, this workspace's before the others, and only this workspace's ended ones", () => {
    const choices = ticketChoices(state([
      lead("old-ended", { ended: true, createdAt: "2026-12-19T23:00:00Z" }),
      lead("elsewhere-open", { path: "/code/other", createdAt: "2026-12-20T15:30:00Z" }),
      lead("here-open", { createdAt: "2026-12-20T15:00:00Z", title: "Fix #7" }),
      lead("new-ended", { ended: true, createdAt: "2026-12-20T03:00:00Z" }),
      lead("elsewhere-ended", { path: "/code/other", ended: true, createdAt: "2026-12-20T14:00:00Z" }),
    ]));
    expect(choices.open.map((entry) => entry.terminalId)).toEqual(["here-open", "elsewhere-open"]);
    expect(choices.ended.map((entry) => entry.terminalId)).toEqual(["new-ended", "old-ended"]);
  });

  it("gives an open commission its age, and names the project only when it is another", () => {
    const labels = choiceLabels([
      lead("here", { createdAt: "2026-12-20T15:00:00Z", title: "Fix #7" }),
      lead("there", { path: "/code/other", createdAt: "2026-12-20T15:30:00Z", title: "Add a flag" }),
    ], HERE, NOW);
    expect(labels.get("here")).toBe("Fix #7 · 1 h ago");
    expect(labels.get("there")).toBe("Add a flag · other-app · 30 min ago");
  });

  it("never gives two commissions the same label: ended ones of one preset days old, or two started in the same minute", () => {
    const leads = [
      lead("term_aaaa1111", { ended: true, createdAt: "2026-12-14T09:05:00Z" }),
      lead("term_bbbb2222", { ended: true, createdAt: "2026-12-14T09:25:00Z" }),
      lead("term_cccc3333", { createdAt: "2026-12-20T15:50:05Z" }),
      lead("term_dddd4444", { createdAt: "2026-12-20T15:50:20Z" }),
    ];
    const labels = [...choiceLabels(leads, HERE, NOW).values()];
    expect(new Set(labels).size).toBe(leads.length);
    // Six days on, the two ended ones still differ: they show when they started, not a rounded age.
    expect(new Set(choiceLabels(leads.slice(0, 2), HERE, NOW + 6 * 86_400_000).values()).size).toBe(2);
    // The two open ones started in the same minute read alike but for the end of their id.
    expect(labels.slice(2)).toEqual(["fix · 10 min ago · 3333", "fix · 10 min ago · 4444"]);
  });
});
