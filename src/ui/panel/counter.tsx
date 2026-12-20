// The panel's Counter tab: the shop in the sidebar's width, with the way to it full screen, in an Orca tab or the
// default browser.
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { useNow } from "../kit";
import { call, onChanged } from "../orca";
import { Counter } from "../shop/counter";
import { Strip } from "../shop/strip";
import { useBoard } from "../shop/use-board";

/** Where the phone opens the counter: the tailnet address when the setting is on, else why there is none. */
function PhoneLink() {
  const [phone, setPhone] = useState<{ url: string | null; reason?: string; error?: string } | null>(null);
  useEffect(() => {
    const read = () => call("phoneUrl", {}).then(setPhone, (reason: unknown) => setPhone({ url: null, reason: "failed", error: String(reason) }));
    read();
    // The worker reports a change when the setting, the Tailscale address or the server's state moves.
    return onChanged(() => read());
  }, []);
  if (!phone) return null;
  return (
    <div className="s-phone">
      <span className="s-phone-l">{t("shop.phone.title")}</span>
      {phone.url ? (
        <>
          <code className="s-phone-url">{phone.url}</code>
          <span className="s-note">{t("shop.phone.bookmark")}</span>
        </>
      ) : <span className="s-note">{phone.reason === "no-tailnet" ? t("shop.phone.noTailnet") : phone.reason === "failed" ? t("shop.phone.failed", { error: phone.error ?? "" }) : t("shop.phone.off")}</span>}
    </div>
  );
}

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
      <PhoneLink />
    </div>
  );
}
