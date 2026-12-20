// The Atelier panel in Orca's right sidebar: the counter, one commission's ticket (its lifecycle, what waits on the
// master, the foreman's controls, its pieces, flow, messages and brief), starting a commission, and the project's
// teams and presets.
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppState } from "../shared/views";
import { t } from "./i18n";
import { Button, Spinner } from "./kit";
import { call, onChanged, orca } from "./orca";
import { CounterTab } from "./panel/counter";
import { Mark } from "./shop/mark";
import { StartTab } from "./panel/start";
import { TeamsTab } from "./panel/teams";
import { reloadTeamFiles } from "./panel/team-files";
import { TicketTab } from "./panel/ticket-tab";
import { Dock } from "./shop/dock";
import { Floor } from "./shop/floor";

type Tab = "counter" | "ticket" | "floor" | "dock" | "start" | "teams";

/** The app state from the worker, refreshed on its change posts, on focus moves and every few seconds. */
function useAppState(): { state: AppState | null; error: string | null; refresh(): void } {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const refresh = useCallback(() => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    call("state", {} as never, 30_000)
      .then((next) => {
        setState(next);
        setError(null);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => {
        busy.current = false;
        if (again.current) {
          again.current = false;
          refresh();
        }
      });
  }, []);
  useEffect(() => {
    refresh();
    const off = onChanged(() => refresh());
    const timer = setInterval(refresh, 5000);
    const focus = (() => {
      try {
        return orca().on("workspace.changed", () => refresh());
      } catch {
        return null;
      }
    })();
    return () => {
      off();
      clearInterval(timer);
      focus?.dispose();
    };
  }, [refresh]);
  return { state, error, refresh };
}

function App() {
  const { state, error, refresh } = useAppState();
  const [tab, setTab] = useState<Tab>("ticket");
  const [selected, setSelected] = useState<string | null>(null);
  const focusedPath = state?.focused?.path ?? null;
  const here = useMemo(() => (state?.leads ?? []).filter((lead) => lead.path === focusedPath), [state, focusedPath]);
  // A workspace without a session opens on the counter while other commissions run, and on Start when none do.
  const opened = useRef(false);
  useEffect(() => {
    if (!state || opened.current) return;
    opened.current = true;
    if (!here.length) setTab(state.leads.some((lead) => !lead.ended) ? "counter" : "start");
  }, [state, here]);

  if (!state) {
    return (
      <div className="shop narrow atelier-panel pad row">
        {error ? (
          <div className="stack">
            <span className="bad">{t("app.error", { error })}</span>
            <Button icon="refresh" onClick={refresh}>{t("app.retry")}</Button>
          </div>
        ) : (
          <>
            <Spinner />
            <span className="muted">{t("app.loading")}</span>
          </>
        )}
      </div>
    );
  }

  // A brief to confirm or a question to answer: what the Ticket tab shows waiting on the master.
  const briefWaits = state.leads.some((lead) => !lead.ended && ((lead.pendingBrief && !lead.pendingBrief.confirmed) || lead.questionWaits));
  const openTicket = (leadId: string) => {
    setSelected(leadId);
    setTab("ticket");
  };
  const tabs: { value: Tab; label: string; waits?: boolean }[] = [
    { value: "counter", label: t("app.tabs.counter") },
    { value: "ticket", label: t("app.tabs.ticket"), waits: briefWaits },
    { value: "floor", label: t("app.tabs.floor") },
    { value: "dock", label: t("app.tabs.dock") },
    { value: "start", label: t("app.tabs.start") },
    { value: "teams", label: t("app.tabs.teams") },
  ];
  return (
    <div className="shop narrow atelier-panel stack" style={{ "--gap": "0px", minHeight: "100vh" } as React.CSSProperties}>
      <div className="stick pad stack p-head" style={{ "--gap": "10px" } as React.CSSProperties}>
        <div className="row between">
          <div className="row" style={{ "--gap": "10px" } as React.CSSProperties}>
            <Mark />
            <div className="stack" style={{ "--gap": "1px", minWidth: 0 } as React.CSSProperties}>
              <span className="s-brand">{t("app.title")}</span>
              {state.focused ? <span className="tiny muted ellipsis">{state.focused.projectName ? `${state.focused.projectName} · ` : ""}{state.focused.name}{state.focused.branch ? ` · ${state.focused.branch}` : ""}</span> : null}
            </div>
          </div>
          <Button icon="refresh" variant="ghost" size="sm" title={t("app.retry")} onClick={() => { refresh(); reloadTeamFiles(); }} />
        </div>
        <nav className="p-tabs" aria-label={t("shop.screens")}>
          {tabs.map((item) => (
            <button key={item.value} type="button" aria-current={tab === item.value ? "page" : undefined} onClick={() => setTab(item.value)}>
              {item.label}
              {/* A brief waits on the master: brass, still, the shop's one colour for that. */}
              {item.waits ? <span className="p-wait" aria-label={t("shop.strip.waits")} /> : null}
            </button>
          ))}
        </nav>
        {state.pluginReady.problems.length ? (
          <div className="callout small" style={{ "--tone": "var(--bad)" } as React.CSSProperties}>
            <div className="strong">{t("app.problems")}</div>
            {state.pluginReady.problems.map((problem) => <div key={problem}>{problem}</div>)}
          </div>
        ) : null}
      </div>
      <div className="pad">
        {tab === "counter" ? <CounterTab onOpenTicket={openTicket} /> : null}
        {tab === "ticket" ? <TicketTab state={state} selected={selected} onSelect={setSelected} onStart={() => setTab("start")} /> : null}
        {tab === "floor" ? <div className="shop narrow"><Floor place="panel" onOpenTicket={openTicket} /></div> : null}
        {tab === "dock" ? <div className="shop narrow"><Dock place="panel" onOpenTicket={openTicket} /></div> : null}
        {tab === "start" ? <StartTab state={state} onStarted={(terminalId) => { openTicket(terminalId); refresh(); }} /> : null}
        {tab === "teams" ? <TeamsTab state={state} refresh={refresh} /> : null}
      </div>
    </div>
  );
}

const theme = () => {
  try {
    orca().on("theme", ({ colorScheme }: { colorScheme: string }) => {
      document.documentElement.classList.toggle("light", colorScheme === "light");
      document.documentElement.classList.toggle("dark", colorScheme !== "light");
    });
  } catch {
    // Older frames set the class themselves.
  }
};
theme();
createRoot(document.getElementById("root")!).render(<App />);
