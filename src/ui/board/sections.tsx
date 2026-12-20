// The board's sections, for the panel's Board tab (compact) and the browser board (wide): what waits on you, the hands
// at work, the commissions in lanes by project, and the measures.
import type { CSSProperties } from "react";
import { DECIDE_NOW, waitTitle, type BoardMetrics, type BoardView, type LaneCommission, type WaitItem } from "../../shared/board";
import { ExtLink } from "../ci";
import { t } from "../i18n";
import { AgentAvatar, Badge, Button, Empty, Icon, stateTone, TONE } from "../kit";
import { call, isZh } from "../orca";
import { agoText, liveText } from "../run/common";

/** Where the board is shown: the narrow panel opens reports in Orca, the browser board links to its own report pages. */
export type BoardPlace = "panel" | "browser";

const WAIT_TONE: Record<WaitItem["kind"], string> = { permission: TONE.attention, brief: "var(--c-brief)", ci: TONE.attention, merge: TONE.done };
const WAIT_ICON: Record<WaitItem["kind"], string> = { permission: "alert", brief: "clipboard", ci: "alert", merge: "git-pull-request" };

function focus(terminalId: string) {
  call("focus", { terminalId }).catch((error) => console.warn("[atelier] focus failed", error));
}

function openReport(runId: string) {
  call("openReport", { runId }).catch((error) => console.warn("[atelier] report failed", error));
}

function minutesText(minutes: number): string {
  if (minutes < 90) return t("board.minutes", { count: Math.round(minutes) });
  if (minutes < 48 * 60) return t("board.hours", { count: (minutes / 60).toFixed(1) });
  return t("board.days", { count: (minutes / 1440).toFixed(1) });
}

export function Waiting({ items, now }: { items: readonly WaitItem[]; now: number }) {
  const lang = isZh() ? "zh" : "en";
  return (
    <section className="b-section">
      <h2 className="b-heading">{t("board.waiting")}{items.length ? <Badge tone={TONE.attention}>{items.length}</Badge> : null}</h2>
      {items.length ? (
        <ol className="b-waiting">
          {items.slice(0, DECIDE_NOW).map((item) => (
            <li key={`${item.kind}:${item.terminalId}:${item.pr ?? ""}`} className="b-wait" style={{ "--tone": WAIT_TONE[item.kind] } as CSSProperties}>
              <Icon name={WAIT_ICON[item.kind]} size={15} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="b-wait-title">{waitTitle(item, lang)}</div>
                <div className="tiny muted ellipsis">{item.project} · {item.commission} · {t("board.since", { ago: agoText(item.since, now) })}</div>
                {item.detail && item.kind === "ci" ? <div className="tiny muted ellipsis" title={item.detail}>{item.detail}</div> : null}
              </div>
              <div className="b-wait-actions">
                {item.url ? <ExtLink url={item.url} className="r-link">{t("board.openPr")}</ExtLink> : null}
                <Button size="sm" onClick={() => focus(item.terminalId)}>{t("board.show")}</Button>
              </div>
            </li>
          ))}
        </ol>
      ) : <div className="r-empty-line">{t("board.nothingWaits")}</div>}
      {items.length > DECIDE_NOW ? <div className="tiny muted">{t("board.more", { count: items.length - DECIDE_NOW })}</div> : null}
    </section>
  );
}

export function Hands({ hands }: { hands: BoardView["hands"] }) {
  const full = hands.working >= hands.cap;
  return (
    <section className="b-section">
      <h2 className="b-heading" title={t("board.capHint")}>{t("board.hands")}<span className="b-count" style={{ color: full ? TONE.attention : undefined }}>{t("board.handsOf", { working: hands.working, cap: hands.cap })}</span></h2>
      <div className="b-meter" role="meter" aria-valuemin={0} aria-valuemax={hands.cap} aria-valuenow={hands.working}>
        {Array.from({ length: hands.cap }, (_, index) => <span key={index} className={index < hands.working ? "on" : ""} />)}
      </div>
      {hands.byModel.length ? <div className="row wrap tiny muted" style={{ "--gap": "8px" } as CSSProperties}>{hands.byModel.map(({ model, count }) => <span key={model}>{count} × {model}</span>)}</div> : null}
    </section>
  );
}

function Commission({ commission, place, now }: { commission: LaneCommission; place: BoardPlace; now: number }) {
  const total = commission.tasks.todo + commission.tasks.doing + commission.tasks.done;
  const tone = stateTone(commission.state);
  return (
    <div className="b-commission">
      <div className="row between" style={{ "--gap": "8px" } as CSSProperties}>
        <button type="button" className="b-commission-title" title={commission.title} onClick={() => focus(commission.leadId)}>
          <span className={`dot${commission.state === "working" ? " live" : ""}`} style={{ "--tone": tone } as CSSProperties} />
          <span className="ellipsis">{commission.title}</span>
        </button>
        {commission.runId ? (place === "browser"
          ? <a className="r-link tiny" href={`report/${encodeURIComponent(commission.runId)}`}>{t("board.openReport")}</a>
          : <button type="button" className="r-link tiny" onClick={() => openReport(commission.runId!)}>{t("board.openReport")}</button>) : null}
      </div>
      <div className="row wrap tiny muted" style={{ "--gap": "6px" } as CSSProperties}>
        <span>{commission.team} · {liveText(commission.state)}</span>
        {total ? <span>{t("board.tasks", { done: commission.tasks.done, total })}</span> : null}
        {commission.waiting ? <span style={{ color: TONE.attention }}>{t("board.waitingCount", { count: commission.waiting })}</span> : null}
        <span>{t("board.updated", { ago: agoText(commission.updatedAt, now) })}</span>
      </div>
      {total ? (
        <div className="b-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={commission.tasks.done}>
          <span className="b-progress-done" style={{ width: `${(commission.tasks.done / total) * 100}%` }} />
          <span className="b-progress-doing" style={{ width: `${(commission.tasks.doing / total) * 100}%` }} />
        </div>
      ) : null}
      {commission.hands.length || commission.prs.length ? (
        <div className="row wrap" style={{ "--gap": "6px" } as CSSProperties}>
          {commission.hands.map((hand) => (
            <span key={hand.title} className="b-hand" title={hand.model ? `${hand.agent} · ${hand.model}` : hand.agent}>
              <AgentAvatar agent={hand.agent} model={hand.model} size={16} />
              <span className="ellipsis">{hand.title}</span>
              <span className={`dot${hand.state === "working" ? " live" : ""}`} style={{ "--tone": stateTone(hand.state) } as CSSProperties} />
            </span>
          ))}
          {commission.prs.map((pr) => (
            <ExtLink key={pr.url} url={pr.url} className="b-pr" style={{ "--tone": pr.state === "merged" ? TONE.done : pr.verdict === "pass" ? TONE.done : pr.verdict === "pending" ? TONE.working : TONE.attention } as CSSProperties}>
              <Icon name="git-pull-request" size={11} /> #{pr.number} {pr.state === "open" ? pr.verdict : pr.state}
            </ExtLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Lanes({ lanes, place, now }: { lanes: BoardView["lanes"]; place: BoardPlace; now: number }) {
  return (
    <section className="b-section">
      <h2 className="b-heading">{t("board.commissions")}</h2>
      {lanes.length ? (
        <div className="b-lanes">
          {lanes.map((lane) => (
            <div key={lane.project} className="b-lane">
              <div className="b-lane-name">{lane.project}</div>
              {lane.commissions.map((commission) => <Commission key={commission.leadId} commission={commission} place={place} now={now} />)}
            </div>
          ))}
        </div>
      ) : <Empty icon="users">{t("board.none")}</Empty>}
    </section>
  );
}

export function Measures({ metrics }: { metrics: BoardMetrics }) {
  const { accepted, readyToMerge, ci, reverts } = metrics;
  const rows: { label: string; value: string; note?: string }[] = [
    { label: t("board.accepted"), value: t("board.acceptedValue", { week: accepted.week, month: accepted.month }) },
    { label: t("board.perAccepted"), value: metrics.costPerAccepted === null ? t("board.noData") : t("board.perAcceptedValue", { cost: metrics.costPerAccepted.toFixed(2), tokens: (metrics.tokensPerAccepted ?? 0).toLocaleString() }) },
    { label: t("board.readyToMerge"), value: readyToMerge.medianMinutes === null ? t("board.noData") : t("board.readyValue", { time: minutesText(readyToMerge.medianMinutes), count: readyToMerge.samples }) },
    {
      label: t("board.ci"),
      value: ci.finished ? [t("board.ciValue", { failed: ci.failed, finished: ci.finished }), ci.infra ? t("board.ciInfra", { count: ci.infra }) : ""].filter(Boolean).join(" · ") : t("board.noData"),
      note: ci.topSteps.length ? t("board.topSteps", { steps: ci.topSteps.map(({ step, count }) => `${step} (${count})`).join(", ") }) : undefined,
    },
    { label: t("board.reverts"), value: reverts === null ? t("board.revertsUnknown") : reverts.count ? `${reverts.count} · ${reverts.prs.join(", ")}` : "0" },
  ];
  return (
    <section className="b-section">
      <h2 className="b-heading" title={t("board.measuresHint")}>{t("board.measures")}</h2>
      {metrics.since ? <div className="tiny muted">{t("board.countedSince", { date: new Date(metrics.since).toLocaleDateString() })}</div> : null}
      <dl className="b-measures">
        {rows.map((row) => (
          <div key={row.label} className="b-measure">
            <dt className="tiny muted">{row.label}</dt>
            <dd>{row.value}{row.note ? <div className="tiny muted">{row.note}</div> : null}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
