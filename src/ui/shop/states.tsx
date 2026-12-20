// How a page reads before its first read and while the shop can't be reached. Loading draws the outline of what is
// coming, still, as nothing in the shop moves. When reads fail after one worked (the Mac asleep under the phone, a
// worker restarting), a bar says since when, and the answers wait until a read works again: the board on screen may
// have moved on, and an answer to it would go to a prompt or a question that is no longer there.
import { createContext } from "react";
import { t } from "../i18n";
import { isZh } from "../orca";

/** False while the shop's reads fail after one worked: buttons that act on the Mac are off. */
export const Reachable = createContext(true);

/** The page's outline while its first read is on its way; a screen reader hears that the shop is being read. */
export function Sketch() {
  return (
    <div className="s-sketch" role="status" aria-busy="true">
      <span className="s-sr">{t("shop.loading")}</span>
      <i className="s-sketch-line" />
      <i className="s-sketch-card" />
      <i className="s-sketch-card" />
      <i className="s-sketch-card short" />
    </div>
  );
}

/** Reads fail after one worked: since when (the last read), the reason, and a way to try again. */
export function Unreachable({ at, error, onRetry }: { at: string; error: string; onRetry(): void }) {
  const time = new Date(at).toLocaleTimeString(isZh() ? "zh-CN" : "en", { hour: "numeric", minute: "2-digit" });
  return (
    <div className="s-unreached" role="alert">
      <div>
        <b>{t("shop.unreached", { time })}</b>
        <span>{error}</span>
      </div>
      <button type="button" className="s-btn sm" onClick={onRetry}>{t("shop.retry")}</button>
    </div>
  );
}
