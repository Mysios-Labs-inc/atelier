import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, LeadView } from "../src/shared/views";
import { choiceRows, ticketChoices } from "../src/ui/shop/ticket-pick";

const HERE = "/code/sandbox";
const NOW = Date.parse("2026-12-20T16:00:00Z");

function lead(terminalId: string, fields: { path?: string; ended?: boolean; createdAt: string; title?: string; question?: boolean; brief?: "waits" | "confirmed" }): LeadView {
  const pendingBrief = fields.brief ? { confirmed: fields.brief === "confirmed" } : null;
  const view = { terminalId, path: fields.path ?? HERE, workspaceName: fields.path ? "other-app" : "sandbox", teamTitle: "fix", ended: fields.ended ?? false, createdAt: fields.createdAt, run: fields.title ? { title: fields.title } : null, pendingBrief, questionWaits: fields.question ?? false };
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
    const rows = choiceRows([
      lead("here", { createdAt: "2026-12-20T15:00:00Z", title: "Fix #7" }),
      lead("there", { path: "/code/other", createdAt: "2026-12-20T15:30:00Z", title: "Add a flag" }),
    ], HERE, NOW);
    expect(rows.map((row) => [row.name, row.note])).toEqual([["Fix #7", "1 h ago"], ["Add a flag", "other-app · 30 min ago"]]);
  });

  it("marks a commission that waits on you: a brief to confirm or a question to answer, while it is open", () => {
    const rows = choiceRows([
      lead("brief", { createdAt: "2026-12-20T15:00:00Z", brief: "waits" }),
      lead("confirmed", { createdAt: "2026-12-20T15:00:00Z", brief: "confirmed" }),
      lead("question", { createdAt: "2026-12-20T15:00:00Z", question: true }),
      lead("ended", { ended: true, createdAt: "2026-12-20T15:00:00Z", question: true }),
    ], HERE, NOW);
    expect(rows.map((row) => [row.id, row.waits])).toEqual([["brief", true], ["confirmed", false], ["question", true], ["ended", false]]);
  });

  it("never gives two commissions the same label: ended ones of one preset days old, or two started in the same minute", () => {
    const leads = [
      lead("term_aaaa1111", { ended: true, createdAt: "2026-12-14T09:05:00Z" }),
      lead("term_bbbb2222", { ended: true, createdAt: "2026-12-14T09:25:00Z" }),
      lead("term_cccc3333", { createdAt: "2026-12-20T15:50:05Z" }),
      lead("term_dddd4444", { createdAt: "2026-12-20T15:50:20Z" }),
    ];
    const reads = (now: number, some = leads) => choiceRows(some, HERE, now).map((row) => `${row.name} · ${row.note}`);
    expect(new Set(reads(NOW)).size).toBe(leads.length);
    // Six days on, the two ended ones still differ: they show when they started, not a rounded age.
    expect(new Set(reads(NOW + 6 * 86_400_000, leads.slice(0, 2))).size).toBe(2);
    // The two open ones started in the same minute read alike but for the end of their id.
    expect(reads(NOW).slice(2)).toEqual(["fix · 10 min ago · 3333", "fix · 10 min ago · 4444"]);
  });
});
