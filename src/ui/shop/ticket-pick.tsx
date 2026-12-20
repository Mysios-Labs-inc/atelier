// The sidebar's Ticket tab: one commission's ticket in the sidebar's width. It shows the commission opened from the
// counter, else the focused workspace's newest one, else the newest that still runs; a picker switches between them.
import { useId, useState } from "react";
import type { AppState, LeadView } from "../../shared/views";
import { t } from "../i18n";
import { useNow } from "../kit";
import { call, isZh } from "../orca";
import { agoText } from "../run/common";
import { ChoiceList, type Choice } from "./choice-list";
import { endedInView } from "./fold";
import { Ticket } from "./ticket";

/** The picker's "older" row: no commission has this id. */
const OLDER = "\u0000older";

const newestFirst = (a: LeadView, b: LeadView) => b.createdAt.localeCompare(a.createdAt);

/** A commission waits on the master: a brief to confirm, or a question to answer. */
export const leadWaits = (lead: LeadView): boolean => !lead.ended && ((lead.pendingBrief !== null && !lead.pendingBrief.confirmed) || lead.questionWaits);

/** The commissions the picker offers, newest first: the open ones (this workspace's, then the others), and this workspace's ended ones. */
export function ticketChoices(state: AppState): { open: LeadView[]; ended: LeadView[] } {
  const path = state.focused?.path ?? null;
  const here = state.leads.filter((lead) => lead.path === path).sort(newestFirst);
  const elsewhere = state.leads.filter((lead) => lead.path !== path && !lead.ended).sort(newestFirst);
  return { open: [...here.filter((lead) => !lead.ended), ...elsewhere], ended: here.filter((lead) => lead.ended) };
}

/** When an ended commission started, in the viewer's time zone; null for a date that cannot be read. */
function startedAt(at: string): string | null {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : new Date(ms).toLocaleString(isZh() ? "zh-CN" : "en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * The picker's row for each commission, in order: its title as the name; as the note, its project when that is not the
 * focused workspace and its age (open) or start time (ended, which does not change as it ages). Two rows that still
 * read the same (one preset started twice in a minute) end their note with the last characters of their id.
 */
export function choiceRows(leads: readonly LeadView[], focusedPath: string | null, now: number): Choice[] {
  const rows = leads.map((lead): Choice => ({
    id: lead.terminalId,
    name: lead.run?.title ?? lead.teamTitle,
    note: [lead.path === focusedPath ? null : lead.workspaceName, lead.ended ? startedAt(lead.createdAt) : agoText(lead.createdAt, now)].filter(Boolean).join(" · "),
    waits: leadWaits(lead),
  }));
  const reads = (row: Choice) => `${row.name}\n${row.note}`;
  const seen = new Map<string, number>();
  for (const row of rows) seen.set(reads(row), (seen.get(reads(row)) ?? 0) + 1);
  return rows.map((row) => (seen.get(reads(row))! > 1 ? { ...row, note: [row.note, row.id.slice(-4)].filter(Boolean).join(" · ") } : row));
}

export function TicketPick({ state, selected, onSelect, onStart }: { state: AppState; selected: string | null; onSelect(leadId: string): void; onStart(): void }) {
  const now = useNow(10_000);
  const labelId = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const [allEnded, setAllEnded] = useState(false);
  const choices = ticketChoices(state);
  const chosen = state.leads.find((lead) => lead.terminalId === selected) ?? choices.open[0] ?? choices.ended[0] ?? null;
  if (!chosen) {
    return (
      <div className="s-controls">
        <p className="s-empty">{t("ticket.none")}</p>
        <div className="s-acts"><button type="button" className="s-btn" onClick={onStart}>{t("app.tabs.start")}</button></div>
      </div>
    );
  }
  // A commission opened from the counter may be another workspace's ended one: list it too, in its group.
  const listed = [...choices.open, ...choices.ended].some((lead) => lead.terminalId === chosen.terminalId);
  const openOnes = listed || chosen.ended ? choices.open : [chosen, ...choices.open];
  const endedOnes = listed || !chosen.ended ? choices.ended : [chosen, ...choices.ended];
  // The newest ended ones, and an "older" row for the rest; the one in view stays listed however old.
  const ended = endedInView(endedOnes, chosen.terminalId, allEnded);
  const rows = choiceRows([...openOnes, ...ended.shown], state.focused?.path ?? null, now);
  const older: Choice[] = ended.older ? [{ id: OLDER, name: t("ticket.older", { count: ended.older }), note: "", waits: false, reveal: true }] : [];
  const groups = [
    { label: t("ticket.openGroup"), choices: rows.slice(0, openOnes.length) },
    { label: t("ticket.endedGroup"), choices: [...rows.slice(openOnes.length), ...older] },
  ];
  const open = () => {
    setProblem(null);
    call("openTicket", { leadId: chosen.terminalId }).then((result) => setProblem(result.ok ? null : result.error ?? t("shop.openFailed")), (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
  };
  return (
    <div className="s-controls">
      <div className="s-acts s-pick-row">
        {/* Shown even for one commission: a refresh that leaves one must not remove the picker while it has focus. */}
        <div className="s-mode s-pick">
          <span id={labelId}>{t("ticket.pick")}</span>
          <ChoiceList labelId={labelId} groups={groups} value={chosen.terminalId} waitsText={t("ticket.waitsOnYou")} onChange={onSelect} onReveal={() => setAllEnded(true)} />
        </div>
        <button type="button" className="s-btn sm" onClick={open}>{t("shop.fullScreen")}</button>
      </div>
      {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      <Ticket key={chosen.terminalId} leadId={chosen.terminalId} place="panel" now={now} />
    </div>
  );
}
