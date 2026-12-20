// The panel's Ticket tab: one commission's ticket in the sidebar's width. It shows the commission opened from the
// counter, else the focused workspace's newest one, else the newest that still runs; a picker switches between them.
import { useState } from "react";
import type { AppState, LeadView } from "../../shared/views";
import { t } from "../i18n";
import { useNow } from "../kit";
import { call } from "../orca";
import { Ticket } from "../shop/ticket";

const newestFirst = (a: LeadView, b: LeadView) => b.createdAt.localeCompare(a.createdAt);

/** The commissions the picker offers, newest first: this workspace's, then the others still running. */
export function ticketChoices(state: AppState): LeadView[] {
  const path = state.focused?.path ?? null;
  const here = state.leads.filter((lead) => lead.path === path).sort(newestFirst);
  const elsewhere = state.leads.filter((lead) => lead.path !== path && !lead.ended).sort(newestFirst);
  return [...here, ...elsewhere];
}

export function TicketTab({ state, selected, onSelect, onStart }: { state: AppState; selected: string | null; onSelect(leadId: string): void; onStart(): void }) {
  const now = useNow(10_000);
  const [problem, setProblem] = useState<string | null>(null);
  const choices = ticketChoices(state);
  const chosen = state.leads.find((lead) => lead.terminalId === selected) ?? choices.find((lead) => !lead.ended) ?? choices[0] ?? null;
  if (!chosen) {
    return (
      <div className="s-controls">
        <p className="s-empty">{t("ticket.none")}</p>
        <div className="s-acts"><button type="button" className="s-btn" onClick={onStart}>{t("app.tabs.start")}</button></div>
      </div>
    );
  }
  const options = choices.some((lead) => lead.terminalId === chosen.terminalId) ? choices : [chosen, ...choices];
  const open = () => {
    setProblem(null);
    call("openTicket", { leadId: chosen.terminalId }).then((result) => setProblem(result.ok ? null : result.error ?? t("shop.openFailed")), (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
  };
  return (
    <div className="s-controls">
      <div className="s-acts">
        {options.length > 1 ? (
          <label className="s-mode s-pick">
            <span>{t("ticket.pick")}</span>
            <select value={chosen.terminalId} onChange={(event) => onSelect(event.target.value)}>
              {options.map((lead) => (
                <option key={lead.terminalId} value={lead.terminalId}>
                  {[lead.run?.title ?? lead.teamTitle, lead.workspaceName, lead.ended ? t("app.state.ended") : null].filter(Boolean).join(" · ")}
                </option>
              ))}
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
