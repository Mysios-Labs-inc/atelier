// The shop in Orca's right sidebar: the same screens as full screen, in tabs, with what only Orca can do (the
// workspace in focus, its agents, the ticket picker, the phone link, setup problems). Rendered by app.tsx when it runs
// in Orca's panel rather than in a browser tab.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { AppState } from "../../shared/views";
import { t } from "../i18n";
import { Button } from "../kit";
import { call, onChanged, orca } from "../orca";
import { CounterTab } from "./counter-tab";
import { Dock } from "./dock";
import { Floor } from "./floor";
import { Mark } from "./mark";
import { Presets } from "./presets";
import { Start } from "./start";
import { Sketch } from "./states";
import { useTabRow } from "./tab-row";
import { leadWaits, TicketPick } from "./ticket-pick";

type Tab = "counter" | "ticket" | "floor" | "dock" | "start" | "presets";
type TabItem = { value: Tab; label: string; waits?: boolean };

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

export function Sidebar() {
  const { state, error, refresh } = useAppState();
  const [tab, setTab] = useState<Tab>("ticket");
  // A narrow sidebar scrolls its tabs sideways, with the one open in view, also when another tab opens it.
  const tabsRef = useTabRow(tab);
  const [selected, setSelected] = useState<string | null>(null);
  const [startWith, setStartWith] = useState<string | null>(null);
  // A terminal whose card the floor's link asked the Counter to show; a tab picked by hand shows the Counter plain.
  const [counterFocus, setCounterFocus] = useState<string | null>(null);
  const focusedPath = state?.focused?.path ?? null;
  const here = useMemo(() => (state?.leads ?? []).filter((lead) => lead.path === focusedPath), [state, focusedPath]);
  // A workspace without a commission opens on the counter while others run, and on Start when none do.
  const opened = useRef(false);
  useEffect(() => {
    if (!state || opened.current) return;
    opened.current = true;
    if (!here.length) setTab(state.leads.some((lead) => !lead.ended) ? "counter" : "start");
  }, [state, here]);

  if (!state) {
    return (
      <div className="shop narrow atelier-panel pad">
        {error ? (
          <div className="stack">
            <span className="bad">{t("app.error", { error })}</span>
            <Button icon="refresh" onClick={refresh}>{t("app.retry")}</Button>
          </div>
        ) : <Sketch />}
      </div>
    );
  }

  // A brief to confirm or a question to answer: what the Ticket tab shows waiting on the master.
  const briefWaits = state.leads.some(leadWaits);
  const openTicket = (leadId: string) => {
    setSelected(leadId);
    setTab("ticket");
    refresh();
  };
  const openCounter = (terminalId: string) => {
    setCounterFocus(terminalId);
    setTab("counter");
  };
  const startWithPreset = (key: string) => {
    setStartWith(key);
    setTab("start");
  };
  const tabButton = (item: TabItem) => (
    <button key={item.value} type="button" aria-current={tab === item.value ? "page" : undefined} onClick={() => { setCounterFocus(null); setTab(item.value); }}>
      {item.label}
      {/* A brief waits on the master: brass, still, the shop's one colour for that. */}
      {item.waits ? <span className="p-wait" aria-label={t("shop.strip.waits")} /> : null}
    </button>
  );
  const tabs: TabItem[] = [
    { value: "counter", label: t("shop.screen.counter") },
    { value: "ticket", label: t("app.tabs.ticket"), waits: briefWaits },
    { value: "floor", label: t("shop.screen.floor") },
    { value: "dock", label: t("shop.screen.dock") },
    { value: "start", label: t("shop.screen.start") },
    { value: "presets", label: t("shop.screen.presets") },
  ];
  return (
    <div className="shop narrow atelier-panel stack" style={{ "--gap": "0px", minHeight: "100vh" } as CSSProperties}>
      <div className="stick pad stack p-head" style={{ "--gap": "10px" } as CSSProperties}>
        <div className="row between">
          <div className="row" style={{ "--gap": "10px" } as CSSProperties}>
            <Mark />
            <div className="stack" style={{ "--gap": "1px", minWidth: 0 } as CSSProperties}>
              <span className="s-brand">{t("app.title")}</span>
              {state.focused ? <span className="tiny muted ellipsis">{state.focused.projectName ? `${state.focused.projectName} · ` : ""}{state.focused.name}{state.focused.branch ? ` · ${state.focused.branch}` : ""}</span> : null}
            </div>
          </div>
          <Button icon="refresh" variant="ghost" size="sm" title={t("app.retry")} onClick={refresh} />
        </div>
        {/* The Counter stays put; the other tabs scroll sideways after it when the sidebar is narrow. */}
        <nav className="p-tabs" aria-label={t("shop.screens")}>
          {tabButton(tabs[0]!)}
          <div ref={tabsRef} className="p-tabs-rest">{tabs.slice(1).map(tabButton)}</div>
        </nav>
        {state.pluginReady.problems.length ? (
          <div className="callout small" style={{ "--tone": "var(--bad)" } as CSSProperties}>
            <div className="strong">{t("app.problems")}</div>
            {state.pluginReady.problems.map((problem) => <div key={problem}>{problem}</div>)}
          </div>
        ) : null}
      </div>
      <div className="pad">
        {tab === "counter" ? <CounterTab key={counterFocus ?? ""} onOpenTicket={openTicket} onStart={() => setTab("start")} focus={counterFocus} /> : null}
        {tab === "ticket" ? <TicketPick state={state} selected={selected} onSelect={setSelected} onStart={() => setTab("start")} /> : null}
        {tab === "floor" ? <div className="shop narrow"><Floor place="panel" onOpenTicket={openTicket} onOpenCounter={openCounter} /></div> : null}
        {tab === "dock" ? <div className="shop narrow"><Dock place="panel" onOpenTicket={openTicket} /></div> : null}
        {tab === "start" ? <div className="shop narrow"><Start place="panel" preset={startWith} sidebar={{ state, onStarted: openTicket }} /></div> : null}
        {tab === "presets" ? <div className="shop narrow"><Presets place="panel" sidebar={{ state, refresh }} onStart={startWithPreset} /></div> : null}
      </div>
    </div>
  );
}
