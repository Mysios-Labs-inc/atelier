// The shop strip: the hands at work against the cap, what waits on you, the PRs whose CI is red now, the open
// commissions and the merges of the week. Always in view, above every screen.
import type { BoardView } from "../../shared/board";
import { t } from "../i18n";

/** The numbers the strip shows, from one board read. CI red counts open PRs whose latest verdict failed, now. */
export function stripOf(view: BoardView): { working: number; blocked: number; cap: number; waits: number; ciRed: number; commissions: number; mergedWeek: number } {
  let blocked = 0;
  let ciRed = 0;
  let commissions = 0;
  for (const lane of view.lanes) {
    for (const commission of lane.commissions) {
      commissions += 1;
      blocked += commission.hands.filter((hand) => hand.state === "blocked").length;
      ciRed += commission.prs.filter((pr) => pr.state === "open" && pr.verdict === "fail").length;
    }
  }
  const { working, cap } = view.hands;
  return { working, blocked: Math.min(blocked, working), cap, waits: view.waiting.length, ciRed, commissions, mergedWeek: view.metrics.accepted.week };
}

export function Strip({ view }: { view: BoardView }) {
  const strip = stripOf(view);
  // A cap the setting raised past the meter's room still reads right as a number.
  const cells = Math.max(strip.cap, strip.working);
  return (
    <div className="s-strip">
      <span title={t("shop.strip.capHint")}>
        <span className="s-meter" aria-hidden="true">
          {Array.from({ length: cells }, (_, index) => <i key={index} className={index < strip.blocked ? "wait" : index < strip.working ? "on" : ""} />)}
        </span>
        <b>{strip.working}/{strip.cap}</b>{t("shop.strip.hands")}
      </span>
      <span className={strip.waits ? "brass" : ""}><b>{strip.waits}</b>{t("shop.strip.waits")}</span>
      <span className={strip.ciRed ? "fail" : ""}><b>{strip.ciRed}</b>{t("shop.strip.ciRed")}</span>
      <span><b>{strip.commissions}</b>{t("shop.strip.commissions", { count: strip.commissions })}</span>
      <span><b>{strip.mergedWeek}</b>{t("shop.strip.merged")}</span>
    </div>
  );
}
