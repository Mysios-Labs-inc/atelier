// The panel's Board tab: the board in a narrow column, with a button for the full board in the browser.
import type { CSSProperties } from "react";
import { Hands, Lanes, Measures, Waiting } from "../board/sections";
import { useBoard } from "../board/use-board";
import { t } from "../i18n";
import { Button, Spinner, useNow } from "../kit";
import { call } from "../orca";

function openFullBoard(): void {
  const report = (error: unknown) => console.warn("[atelier] browser board:", error);
  call("openInBrowser", {}).then((result) => { if (!result.ok) report(result.error); }, report);
}

export function BoardTab() {
  const { view, error, load } = useBoard();
  const now = useNow(10_000);
  if (!view) {
    return error ? (
      <div className="stack">
        <span className="bad">{t("board.error", { error })}</span>
        <Button icon="refresh" onClick={load}>{t("app.retry")}</Button>
      </div>
    ) : <div className="row"><Spinner /><span className="muted">{t("board.loading")}</span></div>;
  }
  return (
    <div className="b-stack">
      <Waiting items={view.waiting} now={now} />
      <Hands hands={view.hands} />
      <Lanes lanes={view.lanes} place="panel" now={now} />
      <Measures metrics={view.metrics} />
      <div style={{ "--gap": "6px" } as CSSProperties}>
        <Button icon="layers" size="sm" onClick={openFullBoard}>{t("board.openFull")}</Button>
      </div>
    </div>
  );
}
