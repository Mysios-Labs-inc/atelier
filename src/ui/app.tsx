// The shop, full screen: the page the engine serves at `/<token>/counter`, in an Orca browser tab ("Atelier: Open full
// screen") or any browser on this machine. One build of the same screens the sidebar shows, laid out for the width.
import { createRoot } from "react-dom/client";
import { t } from "./i18n";
import { useNow } from "./kit";
import { agoText } from "./run/common";
import { Counter } from "./shop/counter";
import { Mark } from "./shop/mark";
import { Strip } from "./shop/strip";
import { useBoard } from "./shop/use-board";

function App() {
  const { view, error, load } = useBoard();
  const now = useNow(10_000);
  return (
    <div className="shop full">
      <header className="s-head">
        <Mark />
        <h1 className="s-brand">Atelier</h1>
        <nav className="s-nav" aria-label={t("shop.screens")}>
          <a href="counter" aria-current="page">{t("shop.counter")}{view?.waiting.length ? <span className="s-count">{view.waiting.length}</span> : null}</a>
        </nav>
        <span className="s-updated">{view ? t("shop.updated", { ago: agoText(view.at, now) }) : null}</span>
      </header>
      {view ? <Strip view={view} /> : null}
      <main className="s-main">
        {error ? (
          <div className="s-error" role="alert">
            <span>{t("shop.loadFailed", { error })}</span>
            <button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button>
          </div>
        ) : null}
        {!view && !error ? <p className="s-empty">{t("shop.loading")}</p> : null}
        {view ? <Counter view={view} place="full" now={now} onDone={load} /> : null}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
