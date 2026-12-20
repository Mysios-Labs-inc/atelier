// The ledger: what the shop delivered over the last four weeks. The totals first, then each week drawn (changes
// accepted, CI heads that failed out of those finished), then the CI steps that failed most, which is where the shop
// loses time.
import { useEffect, useRef, useState } from "react";
import type { LedgerView, LedgerWeek } from "../../shared/ledger-view";
import { t } from "../i18n";
import { call } from "../orca";
import { minutesText, type Place } from "./counter";
import { useRead } from "./use-read";

const H = 220;
const PAD = { left: 32, right: 8, top: 14, bottom: 30 };

/** The width the chart is shown at, so it is drawn one unit to a pixel and its text stays at body size on a phone too. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(240, Math.round(node.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/** Two bars a week, side by side: changes accepted (green) and CI heads failed (red) over those finished (outline). */
export function WeeksChart({ weeks }: { weeks: readonly LedgerWeek[] }) {
  const { ref, width: W } = useWidth(560);
  const top = Math.max(1, ...weeks.flatMap((week) => [week.accepted, week.ciFinished]));
  const y = (value: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - value / top);
  const slot = (W - PAD.left - PAD.right) / Math.max(1, weeks.length);
  const bar = Math.min(44, slot / 4);
  const base = H - PAD.bottom;
  return (
    <div ref={ref}>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("ledger.chartLabel")}>
      <line x1={PAD.left} x2={W - PAD.right} y1={base} y2={base} stroke="var(--s-line-strong)" />
      <text x={PAD.left - 6} y={y(top) + 4} textAnchor="end">{top}</text>
      <text x={PAD.left - 6} y={base + 4} textAnchor="end">0</text>
      {weeks.map((week, index) => {
        const middle = PAD.left + slot * index + slot / 2;
        return (
          <g key={week.start}>
            <rect x={middle - bar - 2} y={y(week.accepted)} width={bar} height={base - y(week.accepted)} rx="2" fill="var(--s-done)"><title>{t("ledger.weekAccepted", { count: week.accepted })}</title></rect>
            <rect x={middle + 2} y={y(week.ciFinished)} width={bar} height={base - y(week.ciFinished)} rx="2" fill="none" stroke="var(--s-line-strong)" />
            <rect x={middle + 2} y={y(week.ciFailed)} width={bar} height={base - y(week.ciFailed)} rx="2" fill="var(--s-fail)"><title>{t("ledger.weekCi", { failed: week.ciFailed, finished: week.ciFinished })}</title></rect>
            <text x={middle} y={H - 8} textAnchor="middle">{index === weeks.length - 1 ? t("ledger.thisWeek") : week.start.slice(5)}</text>
          </g>
        );
      })}
    </svg>
    </div>
  );
}

export function Ledger({ place }: { place: Place }) {
  const { value: ledger, error, load } = useRead<LedgerView>(() => call("ledger", {}), 60_000);
  if (!ledger) {
    return error ? (
      <div className="s-error" role="alert"><span>{t("shop.loadFailed", { error })}</span><button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button></div>
    ) : <p className="s-empty">{t("shop.loading")}</p>;
  }
  const { totals } = ledger;
  const measures: { label: string; value: string; note: string }[] = [
    { label: t("ledger.accepted"), value: String(totals.accepted), note: totals.reverts === null ? t("ledger.revertsUnknown") : t("ledger.reverts", { count: totals.reverts }) },
    { label: t("ledger.ready"), value: totals.readyMedianMinutes === null ? "–" : minutesText(totals.readyMedianMinutes), note: t("ledger.readyNote") },
    { label: t("ledger.ci"), value: totals.ci.finished ? `${totals.ci.failed} / ${totals.ci.finished}` : "–", note: t("ledger.ciNote", { infra: totals.ci.infra }) },
    {
      label: t("ledger.cost"),
      value: totals.costPerAccepted === null ? "–" : `$${totals.costPerAccepted.toFixed(2)}`,
      note: totals.tokensPerAccepted === null ? t("ledger.costUnknown") : t("ledger.tokens", { tokens: Math.round(totals.tokensPerAccepted).toLocaleString() }),
    },
  ];
  return (
    <section className={`s-ledger ${place}`} aria-labelledby="s-ledger">
      <div className="s-title"><h2 id="s-ledger">{t("ledger.title")}</h2><span>{ledger.since ? t("ledger.since", { date: ledger.since.slice(0, 10) }) : t("ledger.hint")}</span></div>
      {error ? <p className="s-failed" role="alert">{t("shop.loadFailed", { error })}</p> : null}
      <dl className="s-ledger-measures">
        {measures.map((measure) => (
          <div key={measure.label} className="s-measure"><dt>{measure.label}</dt><dd>{measure.value}</dd><span className="s-note">{measure.note}</span></div>
        ))}
      </dl>
      <figure className="s-chart">
        <WeeksChart weeks={ledger.weeks} />
        <figcaption className="s-legend">
          <span><i className="s-key done" />{t("ledger.keyAccepted")}</span>
          <span><i className="s-key fail" />{t("ledger.keyFailed")}</span>
          <span><i className="s-key line" />{t("ledger.keyFinished")}</span>
        </figcaption>
      </figure>
      <h3 className="s-sub">{t("ledger.steps")}</h3>
      {ledger.topSteps.length ? (
        <ol className="s-steps-failed">
          {ledger.topSteps.map((step) => <li key={step.step}><span>{step.step}</span><b>{t("ledger.fails", { count: step.count })}</b></li>)}
        </ol>
      ) : <p className="s-empty">{t("ledger.noSteps")}</p>}
    </section>
  );
}
