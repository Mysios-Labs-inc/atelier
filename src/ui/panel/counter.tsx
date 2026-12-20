// The panel's Counter tab: the shop in the sidebar's width, with the way to it full screen, in an Orca tab or the
// default browser.
import { useState } from "react";
import { t } from "../i18n";
import { useNow } from "../kit";
import { call } from "../orca";
import { Counter } from "../shop/counter";
import { Strip } from "../shop/strip";
import { useBoard } from "../shop/use-board";

export function CounterTab() {
  const { view, error, load } = useBoard();
  const now = useNow(10_000);
  const [problem, setProblem] = useState<string | null>(null);
  const open = (name: "openFullScreen" | "openInBrowser") => {
    setProblem(null);
    call(name, {}).then((result) => setProblem(result.ok ? null : result.error ?? t("shop.openFailed")), (reason: unknown) => setProblem(String(reason)));
  };
  return (
    <div className="shop narrow">
      {view ? <Strip view={view} /> : null}
      {error ? (
        <div className="s-error" role="alert">
          <span>{t("shop.loadFailed", { error })}</span>
          <button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button>
        </div>
      ) : null}
      {!view && !error ? <p className="s-empty">{t("shop.loading")}</p> : null}
      {view ? <Counter view={view} place="panel" now={now} onDone={load} /> : null}
      <div className="s-acts s-open">
        <button type="button" className="s-btn" onClick={() => open("openFullScreen")}>{t("shop.fullScreen")}</button>
        <button type="button" className="s-btn" onClick={() => open("openInBrowser")}>{t("shop.inBrowser")}</button>
      </div>
      {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
    </div>
  );
}
