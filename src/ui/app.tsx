// The shop, full screen: the pages the engine serves at `/<token>/counter`, `/floor`, `/dock`, `/ledger` and
// `/<token>/c/<leadId>` (a commission's ticket), in an Orca browser tab ("Atelier: Open full screen") or any browser on
// this machine. One build of the same screens the sidebar shows, laid out for the width.
import { createRoot } from "react-dom/client";
import { t } from "./i18n";
import { useNow } from "./kit";
import { agoText } from "./run/common";
import { Counter } from "./shop/counter";
import { Dock } from "./shop/dock";
import { Floor } from "./shop/floor";
import { Ledger } from "./shop/ledger";
import { Mark } from "./shop/mark";
import { SCREENS } from "../shared/pages";
import { routeOf } from "./shop/route";
import { Strip } from "./shop/strip";
import { Ticket } from "./shop/ticket";
import { useBoard } from "./shop/use-board";

function App() {
  const { route, base } = routeOf(location.pathname);
  const { view, error, load } = useBoard();
  const now = useNow(10_000);
  return (
    <div className="shop full">
      <header className="s-head">
        <Mark />
        <h1 className="s-brand">Atelier</h1>
        <nav className="s-nav" aria-label={t("shop.screens")}>
          {SCREENS.map((screen) => (
            <a key={screen} href={`${base}${screen}`} aria-current={route.screen === screen ? "page" : undefined}>
              {t(`shop.screen.${screen}`)}
              {screen === "counter" && view?.waiting.length ? <span className="s-count">{view.waiting.length}</span> : null}
            </a>
          ))}
          {route.screen === "ticket" ? <a href="" aria-current="page">{t("app.tabs.ticket")}</a> : null}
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
        {route.screen === "ticket" ? <Ticket leadId={route.leadId} place="full" now={now} />
          : route.screen === "floor" ? <Floor place="full" />
          : route.screen === "dock" ? <Dock place="full" />
          : route.screen === "ledger" ? <Ledger place="full" />
          : (
            <>
              {!view && !error ? <p className="s-empty">{t("shop.loading")}</p> : null}
              {view ? <Counter view={view} place="full" now={now} onDone={load} /> : null}
            </>
          )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
