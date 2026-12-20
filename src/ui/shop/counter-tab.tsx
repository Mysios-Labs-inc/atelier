// The sidebar's Counter tab: the shop in the sidebar's width, with the way to it full screen, in an Orca tab or the
// default browser.
import { useEffect, useState } from "react";
import { t } from "../i18n";
import { useNow } from "../kit";
import { call, orca } from "../orca";
import { Counter, type OpenTicket } from "./counter";
import { Reachable, Sketch, Unreachable } from "./states";
import { Strip } from "./strip";
import { useBoard } from "./use-board";

/** Where the phone opens the counter: the tailnet address when the setting is on, else why there is none. */
function PhoneLink() {
  const [phone, setPhone] = useState<{ url: string | null; reason?: string; error?: string } | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  useEffect(() => {
    const read = () => call("phoneUrl", {}).then(setPhone, (reason: unknown) => setPhone({ url: null, reason: "failed", error: String(reason) }));
    read();
    // The worker posts "tailnet" only when the setting, the Tailscale address or the server's state moves.
    const subscription = orca().plugin.on("tailnet", () => read());
    return () => subscription.dispose();
  }, []);
  if (!phone) return null;
  // Copied on the Mac, the link reaches the iPhone through Universal Clipboard. A frame without clipboard access says
  // so; the link is still selectable as a whole.
  const copy = (url: string) => {
    navigator.clipboard.writeText(url).then(() => setCopied("yes"), () => setCopied("no"));
  };
  return (
    <div className="s-phone">
      <span className="s-phone-l">{t("shop.phone.title")}</span>
      {phone.url ? (
        <>
          <code className="s-phone-url">{phone.url}</code>
          <div className="s-acts">
            <button type="button" className="s-btn sm" onClick={() => copy(phone.url!)}>{t("shop.phone.copy")}</button>
            {copied ? <span className="s-note">{copied === "yes" ? t("shop.phone.copied") : t("shop.phone.copyFailed")}</span> : null}
          </div>
          <span className="s-note">{t("shop.phone.bookmark")}</span>
        </>
      ) : <span className="s-note">{phone.reason === "no-tailnet" ? t("shop.phone.noTailnet") : phone.reason === "failed" ? t("shop.phone.failed", { error: phone.error ?? "" }) : t("shop.phone.off")}</span>}
    </div>
  );
}

export function CounterTab({ onOpenTicket, onStart, focus = null }: { onOpenTicket: OpenTicket; onStart(): void; focus?: string | null }) {
  const { view, error, load } = useBoard();
  // Reads fail after one worked: a bar says since when, and the answers wait (states.tsx).
  const unreached = view !== null && error !== null;
  const now = useNow(10_000);
  const [problem, setProblem] = useState<string | null>(null);
  const open = (request: Promise<{ ok: boolean; error?: string }>) => {
    setProblem(null);
    request.then((result) => setProblem(result.ok ? null : result.error ?? t("shop.openFailed")), (reason: unknown) => setProblem(String(reason)));
  };
  return (
    <div className="shop narrow">
      {unreached ? <Unreachable at={view.at} error={error} onRetry={load} /> : null}
      {view ? <Strip view={view} /> : null}
      {error && !view ? (
        <div className="s-error" role="alert">
          <span>{t("shop.loadFailed", { error })}</span>
          <button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button>
        </div>
      ) : null}
      {!view && !error ? <Sketch /> : null}
      {view ? (
        <Reachable.Provider value={!unreached}>
          <Counter view={view} place="panel" now={now} onDone={load} onOpenTicket={onOpenTicket} onStart={onStart} focus={focus} />
        </Reachable.Provider>
      ) : null}
      <div className="s-acts s-open">
        <button type="button" className="s-btn" onClick={() => open(call("openFullScreen", {}))}>{t("shop.fullScreen")}</button>
        <button type="button" className="s-btn" onClick={() => open(call("openInBrowser", {}))}>{t("shop.inBrowser")}</button>
        <button type="button" className="s-btn" onClick={() => open(call("openFullScreen", { screen: "ledger" }))}>{t("shop.screen.ledger")}</button>
      </div>
      {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      <PhoneLink />
    </div>
  );
}
