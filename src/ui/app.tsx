// The shop: one build in three sizes. In Orca's sidebar panel it is the sidebar (shop/sidebar.tsx); in a browser tab
// (an Orca tab from "Atelier: Open full screen", any browser on this machine, the phone) it is the full-screen pages the
// engine serves at `/<token>/counter`, `/floor`, `/dock`, `/ledger`, `/start`, `/presets` and `/<token>/c/<leadId>` (a
// commission's ticket).
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { t } from "./i18n";
import { useNow } from "./kit";
import { inBrowser, orca } from "./orca";
import { agoText } from "./run/common";
import { Counter } from "./shop/counter";
import { Dock } from "./shop/dock";
import { Floor } from "./shop/floor";
import { Ledger } from "./shop/ledger";
import { Mark } from "./shop/mark";
import { SCREENS } from "../shared/pages";
import { Presets } from "./shop/presets";
import { routeOf } from "./shop/route";
import { Sidebar } from "./shop/sidebar";
import { Start } from "./shop/start";
import { Reachable, Sketch, Unreachable } from "./shop/states";
import { Strip } from "./shop/strip";
import { useTabRow } from "./shop/tab-row";
import { Ticket } from "./shop/ticket";
import { useBoard } from "./shop/use-board";

function App() {
  const { route, base } = routeOf(location.pathname);
  const { view, error, load } = useBoard();
  const now = useNow(10_000);
  // Reads fail after one worked: the bar in the head says since when, and the answers wait (states.tsx).
  const unreached = view !== null && error !== null;
  // On a phone the screens scroll sideways, with the one open in view.
  const nav = useTabRow(route.screen);
  // The head stays on top as the page scrolls: what sticks under it (the Messages side column) and where the page
  // scrolls a focused field to keep clear of its height, which grows on a phone.
  const head = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = head.current;
    if (!element) return undefined;
    const measured = new ResizeObserver(() => document.documentElement.style.setProperty("--s-head-h", `${element.offsetHeight}px`));
    measured.observe(element);
    return () => measured.disconnect();
  }, []);
  return (
    <div className="shop full">
      <header ref={head} className="s-head">
        <Mark />
        <h1 className="s-brand">Atelier</h1>
        {/* The Counter, with what waits on you, stays put; on a phone the other screens scroll sideways after it. */}
        <nav className="s-nav" aria-label={t("shop.screens")}>
          <a href={`${base}counter`} aria-current={route.screen === "counter" ? "page" : undefined}>
            {t("shop.screen.counter")}
            {view?.waiting.length ? <span className="s-count">{view.waiting.length}</span> : null}
          </a>
          <div ref={nav} className="s-nav-rest">
            {SCREENS.filter((screen) => screen !== "counter").map((screen) => (
              <a key={screen} href={`${base}${screen}`} aria-current={route.screen === screen ? "page" : undefined}>{t(`shop.screen.${screen}`)}</a>
            ))}
            {route.screen === "ticket" ? <a href="" aria-current="page">{t("app.tabs.ticket")}</a> : null}
          </div>
        </nav>
        {unreached ? null : <span className="s-updated">{view ? t("shop.updated", { ago: agoText(view.at, now) }) : null}</span>}
        {unreached ? <Unreachable at={view.at} error={error} onRetry={load} /> : null}
      </header>
      {view ? <Strip view={view} /> : null}
      <Reachable.Provider value={!unreached}>
      <main className="s-main">
        {error && !view ? (
          <div className="s-error" role="alert">
            <span>{t("shop.loadFailed", { error })}</span>
            <button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button>
          </div>
        ) : null}
        {route.screen === "ticket" ? <Ticket leadId={route.leadId} place="full" now={now} />
          : route.screen === "floor" ? <Floor place="full" />
          : route.screen === "dock" ? <Dock place="full" />
          : route.screen === "ledger" ? <Ledger place="full" />
          : route.screen === "start" ? <Start place="full" />
          : route.screen === "presets" ? <Presets place="full" />
          : (
            <>
              {!view && !error ? <Sketch /> : null}
              {view ? <Counter view={view} place="full" now={now} onDone={load} focus={new URLSearchParams(location.search).get("for")} /> : null}
            </>
          )}
      </main>
      </Reachable.Provider>
    </div>
  );
}

// In Orca's panel the theme comes from Orca; a browser tab follows the system's (the engine's frame stand-in).
if (!inBrowser()) {
  try {
    orca().on("theme", ({ colorScheme }: { colorScheme: string }) => {
      document.documentElement.classList.toggle("light", colorScheme === "light");
      document.documentElement.classList.toggle("dark", colorScheme !== "light");
    });
  } catch {
    // Older frames set the class themselves.
  }
}
createRoot(document.getElementById("root")!).render(inBrowser() ? <App /> : <Sidebar />);
