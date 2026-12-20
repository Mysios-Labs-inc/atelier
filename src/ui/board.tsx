// The board in the browser (`/<token>/`): what waits on you across every commission, the hands at work, the
// commissions in lanes by project, each linking to its run's report, and the measures. It refreshes when the worker
// reports a change and every few seconds for the agents' live states.
import { type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { useBoard } from "./board/use-board";
import { Hands, Lanes, Measures, Waiting } from "./board/sections";
import { t } from "./i18n";
import { Button, Icon, Spinner, useNow } from "./kit";

function App() {
  const { view, error, load } = useBoard();
  const now = useNow(10_000);
  return (
    <div className="r-root">
      <header className="r-head">
        <div className="r-head-main">
          <span className="r-head-icon" style={{ "--c": "var(--c-tasks)" } as CSSProperties}><Icon name="layers" size={20} /></span>
          <div className="grow" style={{ minWidth: 0 }}>
            <h1 className="r-title">{t("board.title")}</h1>
            <div className="small muted">{t("board.hint")}</div>
          </div>
        </div>
      </header>
      {error ? (
        <div className="r-callout" style={{ "--tone": "var(--bad)" } as CSSProperties}>
          <Icon name="alert" size={15} />
          <div className="grow">{t("board.error", { error })}</div>
          <Button size="sm" icon="refresh" onClick={load}>{t("app.retry")}</Button>
        </div>
      ) : null}
      {!view && !error ? <div className="r-center full"><Spinner /> <span className="muted">{t("board.loading")}</span></div> : null}
      {view ? (
        <div className="b-wide">
          <div className="b-column">
            <Waiting items={view.waiting} now={now} />
            <Lanes lanes={view.lanes} place="browser" now={now} />
          </div>
          <div className="b-column">
            <Hands hands={view.hands} />
            <Measures metrics={view.metrics} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
