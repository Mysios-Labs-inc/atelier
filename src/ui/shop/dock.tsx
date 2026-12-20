// The dock: where work comes in and goes out. A lane per git project: its open issues (each on a ticket, or one click
// from a `fix` commission), its open pull requests (the shop's on their tickets, the rest "outside the shop") and the
// latest CI run per branch (a red one can be rerun once per commit). Both actions ask first, naming what they will do:
// the phone can start a commission too, and that spends an agent's time. The lanes and rows that need a look (red, or
// the master's review) come first; with many lanes, the quiet ones fold to one line, and a long list shows five rows
// before "N more" (fold.ts).
import { useContext, useState, type ReactNode } from "react";
import type { DockIssue, DockLane, DockPr, DockRun, DockView } from "../../shared/dock";
import { ExtLink } from "../ci";
import { t } from "../i18n";
import { Icon, useNow } from "../kit";
import { call } from "../orca";
import { agoText } from "../run/common";
import { toggled, type OpenTicket, type Place } from "./counter";
import { DOCK_ROWS, dockInOrder, lookFirst, prNeedsLook, runIsRed } from "./fold";
import { routeOf } from "./route";
import { Reachable, Sketch } from "./states";
import { useRead } from "./use-read";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const CONCLUSIONS: ReadonlySet<string> = new Set(["success", "failure", "cancelled", "timed_out", "startup_failure", "action_required"]);

function TicketChip({ ticket, place, onOpenTicket }: { ticket: { leadId: string; title: string }; place: Place; onOpenTicket?: OpenTicket }) {
  if (place === "panel" && onOpenTicket) return <button type="button" className="s-chip working s-chip-btn" title={ticket.title} onClick={() => onOpenTicket(ticket.leadId)}>{t("dock.onTicket")}</button>;
  return <a className="s-chip working" title={ticket.title} href={`${routeOf(location.pathname).base}c/${encodeURIComponent(ticket.leadId)}`}>{t("dock.onTicket")}</a>;
}

/** A two-step action: the first click asks, naming what will happen; the second does it. */
function Confirmed({ label, ask, go, onDone }: { label: string; ask: string; go(): Promise<{ ok: boolean; error?: string }>; onDone(): void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const reachable = useContext(Reachable);
  const run = () => {
    setBusy(true);
    setFailed(null);
    go()
      .then((result) => {
        if (!result.ok) return setFailed(result.error ?? t("shop.reason.not-sent"));
        setAsking(false);
        onDone();
      })
      .catch((error: unknown) => setFailed(errorText(error)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="s-dock-act">
      {asking ? (
        <div className="s-confirm" role="group" aria-label={ask}>
          <span>{ask}</span>
          {/* Plain, not brass: the dock's actions are the master's choice, nothing waits on them. */}
          <button type="button" className="s-btn sm" disabled={busy || !reachable} onClick={run}>{label}</button>
          <button type="button" className="s-btn sm" disabled={busy} onClick={() => setAsking(false)}>{t("shop.cancel")}</button>
        </div>
      ) : <button type="button" className="s-link" disabled={!reachable} onClick={() => setAsking(true)}>{label}</button>}
      {failed ? <p className="s-failed" role="alert">{failed}</p> : null}
    </div>
  );
}

function Row({ mark, title, url, sub, side, below }: { mark: ReactNode; title: string; url: string; sub: ReactNode; side?: ReactNode; below?: ReactNode }) {
  return (
    <li className="s-dock-row">
      <span className="s-dock-mark" aria-hidden="true">{mark}</span>
      <div className="s-dock-main">
        <ExtLink url={url} className="s-dock-t">{title}</ExtLink>
        <div className="s-dock-sub">{sub}</div>
        {below}
      </div>
      {side ? <div className="s-dock-side">{side}</div> : null}
    </li>
  );
}

const OPEN = <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="var(--s-idle)" strokeWidth="1.6" /></svg>;
const RUNNING = <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="var(--s-working)" strokeWidth="1.6" strokeDasharray="3 2" /></svg>;
const RED = <svg viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="var(--s-fail)" strokeWidth="1.6" /></svg>;
const GREEN = <svg viewBox="0 0 14 14"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="var(--s-done)" strokeWidth="1.6" /></svg>;

// The ticket comes from the worker on every read: a just-commissioned issue is on its ticket at the next one, and back
// to "Commission it" once that commission ends.
function Issue({ lane, issue, now, place, onOpenTicket, onDone }: { lane: DockLane; issue: DockIssue; now: number; place: Place; onOpenTicket?: OpenTicket; onDone(): void }) {
  return (
    <Row
      mark={OPEN}
      title={`#${issue.number} ${issue.title}`}
      url={issue.url}
      sub={[issue.labels.join(", "), t("dock.opened", { ago: agoText(issue.createdAt, now) })].filter(Boolean).join(" · ")}
      side={issue.ticket ? <TicketChip ticket={issue.ticket} place={place} onOpenTicket={onOpenTicket} /> : null}
      below={issue.ticket ? null : (
        <Confirmed
          label={t("dock.commission")}
          ask={t("dock.commissionAsk", { number: issue.number, project: lane.project })}
          go={() => call("commissionIssue", { project: lane.project, number: issue.number })}
          onDone={onDone}
        />
      )}
    />
  );
}

function Pr({ pr, place, onOpenTicket }: { pr: DockPr; place: Place; onOpenTicket?: OpenTicket }) {
  const mark = pr.checks === "fail" ? RED : pr.checks === "pass" ? GREEN : pr.checks === "pending" ? RUNNING : OPEN;
  const sub = [pr.ticket ? null : t("dock.outside"), pr.author, pr.draft ? t("dock.draft") : null, t(`dock.checks.${pr.checks}`)].filter(Boolean).join(" · ");
  return (
    <Row
      mark={mark}
      title={`#${pr.number} ${pr.title}`}
      url={pr.url}
      sub={sub}
      // A review asked of the master waits on them: brass, the shop's one colour for that.
      side={pr.reviewRequested || pr.ticket ? <>{pr.reviewRequested ? <span className="s-chip brass">{t("dock.review")}</span> : null}{pr.ticket ? <TicketChip ticket={pr.ticket} place={place} onOpenTicket={onOpenTicket} /> : null}</> : null}
    />
  );
}

function Run({ lane, run, now, onDone }: { lane: DockLane; run: DockRun; now: number; onDone(): void }) {
  const mark = run.status !== "completed" ? RUNNING : runIsRed(run) ? RED : GREEN;
  // GitHub adds conclusions now and then: a new one shows as GitHub's own word.
  const state = run.status !== "completed" ? t(`dock.status.${run.status}`)
    : run.conclusion && CONCLUSIONS.has(run.conclusion) ? t(`dock.conclusion.${run.conclusion}`) : run.conclusion ?? "";
  return (
    <Row
      mark={mark}
      title={run.branch}
      url={run.url}
      sub={[run.workflow, state, agoText(run.createdAt, now)].join(" · ")}
      below={run.rerun ? (run.rerun.offered ? (
        <Confirmed label={t("dock.rerun")} ask={t("dock.rerunAsk", { branch: run.branch })} go={() => call("rerunOnce", { project: lane.project, runId: run.id })} onDone={() => onDone()} />
      ) : run.rerun.reason ? <p className="s-note s-dock-why">{run.rerun.reason === "already-rerun" ? t("dock.alreadyRerun") : run.rerun.reason}</p> : null) : null}
    />
  );
}

/** One of a lane's lists: its first rows, then "N more" for the rest. */
function Rows({ title, count, children }: { title: string; count: number; children: (shown: number) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <div>
      <h3>{title}</h3>
      {count ? <ul className="s-dock-list">{children(all ? count : DOCK_ROWS)}</ul> : <p className="s-empty">{t("dock.none")}</p>}
      {count > DOCK_ROWS ? <div className="s-show"><button type="button" className="s-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t("dock.fewer") : t("dock.more", { count: count - DOCK_ROWS })}</button></div> : null}
    </div>
  );
}

function Lane({ lane, folded, onFold, now, place, onOpenTicket, onDone }: { lane: DockLane; folded: boolean | null; onFold(): void; now: number; place: Place; onOpenTicket?: OpenTicket; onDone(): void }) {
  const head = [lane.repo ?? t("dock.noRepo"), t("dock.issueCount", { count: lane.issues.length }), t("dock.prCount", { count: lane.prs.length })].join(" · ");
  const prs = lookFirst(lane.prs, prNeedsLook);
  const runs = lookFirst(lane.runs, runIsRed);
  const empty = !lane.issues.length && !lane.prs.length && !lane.runs.length;
  // A lane that folds (folded is null for one that never does) has its head as the button that opens it.
  return (
    <section className="s-dock-lane" aria-label={lane.project}>
      {folded === null ? <div className="s-room-head"><b>{lane.project}</b><span>{head}</span></div> : (
        <button type="button" className="s-room-head s-fold" aria-expanded={!folded} onClick={onFold}>
          <b>{lane.project}</b>
          <span>{head} · {t("dock.quiet")}<Icon name={folded ? "down" : "up"} size={12} /></span>
        </button>
      )}
      {folded ? null : (
        <>
          {/* Why the lane can't be read now, in grey: the rows below are from the last read that worked. */}
          {lane.problem ? <p className="s-note s-dock-problem">{lane.problem}{lane.checkedAt ? ` · ${t("dock.checked", { ago: agoText(lane.checkedAt, now) })}` : ""}</p> : null}
          {empty ? (lane.problem ? null : <p className="s-empty">{t("dock.none")}</p>) : (
            <div className={`s-dock-cols ${place}`}>
              <Rows title={t("dock.issues")} count={lane.issues.length}>{(shown) => lane.issues.slice(0, shown).map((issue) => <Issue key={issue.number} lane={lane} issue={issue} now={now} place={place} onOpenTicket={onOpenTicket} onDone={onDone} />)}</Rows>
              <Rows title={t("dock.prs")} count={prs.length}>{(shown) => prs.slice(0, shown).map((pr) => <Pr key={pr.number} pr={pr} place={place} onOpenTicket={onOpenTicket} />)}</Rows>
              <Rows title={t("dock.ci")} count={runs.length}>{(shown) => runs.slice(0, shown).map((run) => <Run key={run.id} lane={lane} run={run} now={now} onDone={onDone} />)}</Rows>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function Dock({ place, onOpenTicket }: { place: Place; onOpenTicket?: OpenTicket }) {
  const { value: dock, error, load } = useRead<DockView>(() => call("dock", {}), 15_000, { whileVisible: true });
  const now = useNow(10_000);
  // Folding lanes the master opened.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  // When GitHub last answered: the newest lane read that worked. A pass that failed (gh signed out, every lane's calls
  // failing) leaves each lane's time as it was, so it does not show as a fresh read.
  const readAt = dock?.lanes.reduce<string | null>((newest, lane) => (lane.checkedAt && (!newest || lane.checkedAt > newest) ? lane.checkedAt : newest), null) ?? null;
  if (!dock) {
    return error ? (
      <div className="s-error" role="alert"><span>{t("shop.loadFailed", { error })}</span><button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button></div>
    ) : <Sketch />;
  }
  return (
    <section className={`s-dock ${place}`} aria-labelledby="s-dock">
      <div className="s-title"><h2 id="s-dock">{t("dock.title")}</h2><span>{t("dock.hint")}{readAt ? ` · ${t("dock.read", { ago: agoText(readAt, now) })}` : ""}</span></div>
      {error ? <p className="s-failed" role="alert">{t("shop.loadFailed", { error })}</p> : null}
      {dock.lanes.length ? dockInOrder(dock.lanes).map(({ lane, folds }) => (
        <Lane key={lane.project} lane={lane} folded={folds ? !opened.has(lane.project) : null} onFold={() => setOpened(toggled(opened, lane.project))} now={now} place={place} onOpenTicket={onOpenTicket} onDone={load} />
      )) : <p className="s-empty">{t("dock.noProjects")}</p>}
    </section>
  );
}
