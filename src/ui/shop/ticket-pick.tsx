// The sidebar's Ticket tab: one commission's ticket in the sidebar's width. It shows the commission opened from the
// counter, else the focused workspace's newest one, else the newest that still runs; a picker switches between them.
import { useState } from "react";
import type { AppState, LeadView } from "../../shared/views";
import { t } from "../i18n";
import { useNow } from "../kit";
import { call, isZh } from "../orca";
import { agoText } from "../run/common";
import { Ticket } from "./ticket";

const newestFirst = (a: LeadView, b: LeadView) => b.createdAt.localeCompare(a.createdAt);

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
 * The picker's label for each commission, by terminal id: its title, its project when that is not the focused
 * workspace, and its age (open) or start time (ended, which does not change as it ages). Two labels that still read the
 * same (one preset started twice in a minute) end with the last characters of their id, so no two rows read alike.
 */
export function choiceLabels(leads: readonly LeadView[], focusedPath: string | null, now: number): Map<string, string> {
  const base = leads.map((lead) => [lead.run?.title ?? lead.teamTitle, lead.path === focusedPath ? null : lead.workspaceName, lead.ended ? startedAt(lead.createdAt) : agoText(lead.createdAt, now)].filter(Boolean).join(" · "));
  const seen = new Map<string, number>();
  for (const label of base) seen.set(label, (seen.get(label) ?? 0) + 1);
  return new Map(leads.map((lead, index) => [lead.terminalId, seen.get(base[index]!)! > 1 ? `${base[index]} · ${lead.terminalId.slice(-4)}` : base[index]!]));
}

export function TicketPick({ state, selected, onSelect, onStart }: { state: AppState; selected: string | null; onSelect(leadId: string): void; onStart(): void }) {
  const now = useNow(10_000);
  const [problem, setProblem] = useState<string | null>(null);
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
  const labels = choiceLabels([...openOnes, ...endedOnes], state.focused?.path ?? null, now);
  const option = (lead: LeadView) => <option key={lead.terminalId} value={lead.terminalId}>{labels.get(lead.terminalId)}</option>;
  const open = () => {
    setProblem(null);
    call("openTicket", { leadId: chosen.terminalId }).then((result) => setProblem(result.ok ? null : result.error ?? t("shop.openFailed")), (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
  };
  return (
    <div className="s-controls">
      <div className="s-acts">
        {openOnes.length + endedOnes.length > 1 ? (
          <label className="s-mode s-pick">
            <span>{t("ticket.pick")}</span>
            <select value={chosen.terminalId} onChange={(event) => onSelect(event.target.value)}>
              {openOnes.length ? <optgroup label={t("ticket.openGroup")}>{openOnes.map(option)}</optgroup> : null}
              {endedOnes.length ? <optgroup label={t("ticket.endedGroup")}>{endedOnes.map(option)}</optgroup> : null}
            </select>
          </label>
        ) : null}
        <button type="button" className="s-btn sm" onClick={open}>{t("shop.fullScreen")}</button>
      </div>
      {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      <Ticket key={chosen.terminalId} leadId={chosen.terminalId} place="panel" now={now} />
    </div>
  );
}
