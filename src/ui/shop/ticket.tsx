// The ticket: one commission from the brief to the close. The stub carries the eight lifecycle punches and a stamp for
// where it stands; under it, what waits on the master (the brief, a question), the foreman's controls, and tabs for the
// pieces, the flow, the messages and the brief. The sidebar shows it narrow; the browser at /c/<leadId>, with a side
// column for the hands, the pull requests and the commission's measures.
import { useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { TEAM_MODES, type TeamMode } from "../../shared/modes";
import { STEPS, type Punch, type Stamp, type TicketView } from "../../shared/ticket";
import type { RunDetail } from "../../shared/views";
import { ExtLink } from "../ci";
import { t } from "../i18n";
import { call, onChanged } from "../orca";
import { agoText, hasCi, overviewOf, type ComponentPage } from "../run/common";
import { FlowDiagram } from "../run/diagram";
import { BoardPage, BriefPage, CiPage, FlowPage, PendingBrief, ReportsPage, SummaryPage } from "../run/pages";
import { useFocus, type Place } from "./counter";
import { DONE_FOLD_PAST } from "./fold";
import { QuestionAnswer } from "./question";
import { Reachable, Sketch } from "./states";
import { useMedia, useTabRow } from "./tab-row";

/** How often the ticket is read again when the worker reports no change: the hands' live states move on their own. */
const POLL_MS = 5_000;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The ticket from the worker: undefined until the first read, null when the commission is not known. Only the newest
 *  read is shown, so a slow answer can't replace a newer one. */
export function useTicket(leadId: string): { ticket: TicketView | null | undefined; error: string | null; load(): void } {
  const [ticket, setTicket] = useState<TicketView | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    call("ticket", { leadId }).then((next) => {
      if (request !== latest.current) return;
      setTicket(next);
      setError(null);
    }, (reason: unknown) => {
      if (request === latest.current) setError(errorText(reason));
    });
  }, [leadId]);
  useEffect(() => {
    setTicket(undefined);
    load();
    const stop = onChanged(() => load());
    const timer = setInterval(load, POLL_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [load]);
  return { ticket, error, load };
}

/** Brass only where the master is the one to move: a brief to confirm, something waiting, a PR ready to merge. */
const STAMP_TONE: Record<Stamp, string> = { intake: "var(--s-brass)", waits: "var(--s-brass)", ready: "var(--s-brass)", working: "var(--s-working)", "in-ci": "var(--s-working)", closed: "var(--s-done)" };
const waitsOnMaster = (stamp: Stamp) => stamp === "intake" || stamp === "waits" || stamp === "ready";

function Stub({ ticket, now }: { ticket: TicketView; now: number }) {
  const current = ticket.punches.find((punch) => punch.state === "now" || punch.state === "failed") ?? null;
  const hands = ticket.hands.filter((hand) => !hand.retired).length;
  const where = [ticket.project, ticket.team, ticket.rounds && ticket.rounds > 1 && ticket.round ? t("ticket.round", { round: ticket.round, rounds: ticket.rounds }) : null].filter(Boolean).join(" · ");
  const crew = [t("ticket.foremanOn", { agent: ticket.foreman.model ? `${ticket.foreman.agent} ${ticket.foreman.model}` : ticket.foreman.agent }), hands ? t("ticket.hands", { count: hands }) : null, t("ticket.started", { ago: agoText(ticket.createdAt, now) })].filter(Boolean).join(" · ");
  return (
    <div className={`s-ticket${waitsOnMaster(ticket.stamp) ? " waits" : ""}`}>
      <div className="s-ticket-top">
        <div className="s-ticket-head">
          <div className="s-ticket-no">{where}</div>
          <h1 className="s-ticket-title">{ticket.title}</h1>
          <div className="s-ticket-crew">{crew}</div>
        </div>
        <span className="s-stamp" style={{ "--k": STAMP_TONE[ticket.stamp] } as CSSProperties}>{t(`ticket.stamp.${ticket.stamp}`)}</span>
      </div>
      <hr className="s-perf" />
      <ol className="s-punches" aria-label={t("ticket.lifecycle")}>
        {STEPS.map((step) => {
          const punch = ticket.punches.find((entry) => entry.step === step) ?? ({ step, state: "ahead", note: null } satisfies Punch);
          const label = t(`ticket.step.${step}`);
          return (
            <li key={step} className={`s-punch ${punch.state}`} title={punch.note ? `${label}: ${punch.note}` : label} aria-current={punch === current ? "step" : undefined}>
              <b aria-hidden="true" />
              <span>{label}</span>
              <span className="s-sr">{t(`ticket.punch.${punch.state}`)}</span>
            </li>
          );
        })}
      </ol>
      {/* The step in words, with where it falls: in a narrow stub the punches go unnamed, and this line names the one that matters. */}
      {current ? (
        <p className={`s-punch-note ${current.state}`}>
          {[t("ticket.stepOf", { step: t(`ticket.step.${current.step}`), n: STEPS.indexOf(current.step) + 1, total: STEPS.length }), current.note].filter(Boolean).join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

/** One action's progress and failure, for the ticket's buttons. */
function useRun(onDone: () => void): { busy: boolean; failed: string | null; run(action: () => Promise<{ ok: boolean; error?: string }>): Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const run = (action: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    setFailed(null);
    return action()
      .then((result) => {
        if (!result.ok) setFailed(result.error ?? t("shop.reason.not-sent"));
        else onDone();
        return result.ok;
      }, (error: unknown) => {
        setFailed(errorText(error));
        return false;
      })
      .finally(() => setBusy(false));
  };
  return { busy, failed, run };
}

function BriefWaits({ ticket, now, onDone }: { ticket: TicketView; now: number; onDone(): void }) {
  const pending = ticket.pendingBrief!;
  const { busy, failed, run } = useRun(onDone);
  const reachable = useContext(Reachable);
  const off = busy || !reachable;
  const [correcting, setCorrecting] = useState(false);
  const [text, setText] = useState("");
  return (
    <section className="s-wait-box" aria-labelledby="s-brief-waits">
      <h2 id="s-brief-waits">{t("ticket.briefWaits")}</h2>
      <div className="atelier-panel s-legacy"><PendingBrief pending={pending} now={now} /></div>
      {correcting ? (
        <div className="s-composer">
          <textarea rows={3} value={text} placeholder={t("shop.correctPlaceholder")} maxLength={4000} autoFocus onChange={(event) => setText(event.target.value)} />
          <div className="s-acts">
            <button type="button" className="s-btn go" disabled={off || !text.trim()} onClick={() => void run(() => call("say", { terminalId: ticket.leadId, text: text.trim() })).then((sent) => { if (sent) { setText(""); setCorrecting(false); } })}>{t("shop.send")}</button>
            <button type="button" className="s-btn" disabled={busy} onClick={() => setCorrecting(false)}>{t("shop.cancel")}</button>
          </div>
        </div>
      ) : (
        <div className="s-acts">
          <button type="button" className="s-btn go" disabled={off} onClick={() => void run(() => call("confirmBrief", { terminalId: ticket.leadId }))}>{t("shop.confirm")}</button>
          <button type="button" className="s-btn" disabled={off} onClick={() => setCorrecting(true)}>{t("shop.correct")}</button>
        </div>
      )}
      {failed ? <p className="s-failed" role="alert">{failed}</p> : null}
    </section>
  );
}

/** The foreman's controls: its terminal, a message, the mode, ending the commission behind a second click. */
function Controls({ ticket, onDone }: { ticket: TicketView; onDone(): void }) {
  const action = useRun(onDone);
  const reachable = useContext(Reachable);
  const off = action.busy || !reachable;
  const [writing, setWriting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  if (ticket.ended) {
    return (
      <div className="s-controls">
        <p className="s-note">{t("ticket.ended")}</p>
        {ticket.worktreesLeft.length ? (
          <div className="s-left">
            <p className="s-note">{t("app.worktreesLeft", { count: ticket.worktreesLeft.length })}</p>
            <ul>{ticket.worktreesLeft.map((worktree) => <li key={`${worktree.name}\u0000${worktree.branch}`}>{t("app.worktreeItem", { name: worktree.name, branch: worktree.branch })}</li>)}</ul>
          </div>
        ) : null}
      </div>
    );
  }
  const setMode = (mode: TeamMode) => void action.run(() => call("setMode", { terminalId: ticket.leadId, mode }));
  return (
    <div className="s-controls">
      {writing ? (
        <div className="s-composer">
          <textarea rows={3} value={text} placeholder={t("shop.messagePlaceholder")} maxLength={4000} autoFocus onChange={(event) => setText(event.target.value)} />
          <div className="s-acts">
            <button type="button" className="s-btn go" disabled={off || !text.trim()} onClick={() => void action.run(() => call("say", { terminalId: ticket.leadId, text: text.trim() })).then((ok) => { if (ok) { setText(""); setWriting(false); setSent(true); } })}>{t("shop.send")}</button>
            <button type="button" className="s-btn" disabled={action.busy} onClick={() => setWriting(false)}>{t("shop.cancel")}</button>
          </div>
        </div>
      ) : (
        <div className="s-acts">
          <button type="button" className="s-btn" disabled={off} onClick={() => void action.run(() => call("focus", { terminalId: ticket.leadId }))}>{t("ticket.openForeman")}</button>
          <button type="button" className="s-btn" disabled={off} onClick={() => { setSent(false); setWriting(true); }}>{t("shop.tellForeman")}</button>
          <label className="s-mode">
            <span>{t("mode.label")}</span>
            <select value={ticket.mode} disabled={off || ticket.locked !== null} title={ticket.locked ? t("app.modeLocked", { mode: t(`mode.${ticket.locked}`) }) : t(`mode.${ticket.mode}Hint`)} onChange={(event) => setMode(event.target.value as TeamMode)}>
              {TEAM_MODES.map((mode) => <option key={mode} value={mode}>{t(`mode.${mode}`)}</option>)}
            </select>
            {/* Whether the mode is the team file's or one set for this session, as the Session tab said. */}
            {ticket.modeFromFile && !ticket.locked ? <span>{t("mode.fromFile")}</span> : null}
          </label>
        </div>
      )}
      {/* Ending closes the commission: on its own row, away from the terminal and the mode, and asked again first. */}
      {!ending && !writing ? <div className="s-end-row"><button type="button" className="s-btn sm s-end" disabled={off} onClick={() => setEnding(true)}>{t("shop.endCommission")}</button></div> : null}
      {ending ? (
        <div className="s-confirm" role="group" aria-label={t("shop.endAsk")}>
          <span>{t("shop.endAsk")}</span>
          <button type="button" className="s-btn danger" disabled={off} onClick={() => void action.run(() => call("endSession", { terminalId: ticket.leadId })).then((ok) => { if (ok) setEnding(false); })}>{t("shop.endIt")}</button>
          <button type="button" className="s-btn" disabled={action.busy} onClick={() => setEnding(false)}>{t("shop.keep")}</button>
        </div>
      ) : null}
      {sent ? <p className="s-note">{t("shop.sent", { what: t("shop.sentMessage") })}</p> : null}
      {action.failed ? <p className="s-failed" role="alert">{action.failed}</p> : null}
    </div>
  );
}

type Column = "waiting" | "building" | "inCi" | "done";
const COLUMNS: readonly Column[] = ["waiting", "building", "inCi", "done"];
type Piece = { key: string; id: string; title: string; who: string | null; column: Column; pr: RunDetail["members"][number]["pr"]; when: string | null; plan: "pending" | "approved" | "rejected" | null; claims: string[] };

/** The run's pieces in the lifecycle's columns: a task, else (a run with no tasks) a hand's assignment. A piece with an
 *  open PR is in CI whatever its task says; a merged PR, or a finished piece with no PR, is done. */
export function piecesOf(run: RunDetail): Piece[] {
  const prOf = (agentId: string | null) => (agentId ? run.members.find((member) => member.agentId === agentId)?.pr ?? null : null);
  const columnOf = (state: "todo" | "doing" | "done", pr: Piece["pr"]): Column => {
    if (pr?.state === "open") return "inCi";
    if (state === "done") return "done";
    return state === "doing" ? "building" : "waiting";
  };
  if (run.tasks.length) {
    return run.tasks.filter((task) => task.state !== "dropped").map((task) => {
      const pr = prOf(task.owner);
      // Plan approval and the files the owner holds, which the task board and claims pages showed, ride on the piece.
      const claims = task.state === "doing" && task.owner ? run.claims.filter((claim) => claim.agentId === task.owner).map((claim) => claim.path) : [];
      return { key: task.id, id: task.id, title: task.title, who: task.ownerTitle, column: columnOf(task.state as "todo" | "doing" | "done", pr), pr, when: task.updatedAt, plan: task.plan?.status ?? null, claims };
    });
  }
  return run.members.map((member) => ({
    key: member.agentId,
    id: member.role,
    title: member.task,
    who: member.title,
    column: columnOf(member.state === "working" ? "doing" : member.state === "done" ? "done" : "doing", member.pr),
    pr: member.pr,
    when: member.dispatchedAt,
    plan: null,
    claims: [],
  }));
}

function PrChip({ pr }: { pr: NonNullable<Piece["pr"]> }) {
  const tone = pr.state === "merged" || pr.verdict === "pass" ? "done" : pr.verdict === "fail" ? "fail" : "working";
  const text = pr.state !== "open" ? t(`shop.prState.${pr.state}`) : pr.verdict === "fail" && pr.failure ? t("ticket.redAt", { step: pr.failure.step ?? pr.failure.job }) : t(`shop.verdict.${pr.verdict}`);
  return <ExtLink url={pr.url} className={`s-chip ${tone}`}>#{pr.number} {text}</ExtLink>;
}

function PieceCard({ piece, now }: { piece: Piece; now: number }) {
  return (
    <article className="s-piece">
      <div className="s-piece-id">{[piece.id, piece.who].filter(Boolean).join(" · ")}</div>
      <div className="s-piece-t">{piece.title}</div>
      {piece.plan ? <div className={`s-piece-plan ${piece.plan}`}>{t(`ticket.plan.${piece.plan}`)}</div> : null}
      {piece.claims.length ? <div className="s-piece-claims" title={piece.claims.join("\n")}>{t("ticket.claims", { paths: piece.claims.join(", ") })}</div> : null}
      <div className="s-piece-m">{piece.pr ? <PrChip pr={piece.pr} /> : <span />}{piece.when ? <span>{agoText(piece.when, now)}</span> : null}</div>
    </article>
  );
}

function Pieces({ run, now, place }: { run: RunDetail; now: number; place: Place }) {
  const pieces = piecesOf(run);
  // Many finished pieces fold to a count, so the ones still moving stay in view.
  const [doneOpen, setDoneOpen] = useState(false);
  if (!pieces.length) return <p className="s-empty">{t("ticket.noPieces")}</p>;
  return (
    <div className={`s-pieces ${place}`}>
      {COLUMNS.map((column) => {
        const here = pieces.filter((piece) => piece.column === column);
        // In the sidebar an empty column is only noise.
        if (place === "panel" && !here.length) return null;
        const folds = column === "done" && here.length > DONE_FOLD_PAST;
        return (
          <section key={column} className="s-pcol" aria-label={t(`ticket.column.${column}`)}>
            <h3>{t(`ticket.column.${column}`)}<span>{here.length}</span></h3>
            {folds && !doneOpen ? null : here.map((piece) => <PieceCard key={piece.key} piece={piece} now={now} />)}
            {folds ? <div className="s-show"><button type="button" className="s-link" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>{doneOpen ? t("ticket.hideDone") : t("ticket.showDone", { count: here.length })}</button></div> : null}
          </section>
        );
      })}
    </div>
  );
}

type Tab = "pieces" | "flow" | "messages" | "reports" | "ci" | "brief";

/** The tab that shows a part of the run the flow diagram names. */
const TAB_OF: Record<ComponentPage, Tab> = { brief: "brief", tasks: "pieces", plans: "pieces", split: "pieces", claims: "flow", contexts: "flow", board: "messages", reports: "reports", summary: "reports", ci: "ci", flow: "flow" };

function Tabs({ run, now, place }: { run: RunDetail; now: number; place: Place }) {
  const [tab, setTab] = useState<Tab>("pieces");
  const focus = useFocus();
  // Ensemble's pages put a side column next to their main one when wide: full screen, with room for both (a phone
  // gets the one column, as the sidebar does). 861 px is where the ticket's own side column goes too (ticket.css).
  const roomy = useMedia("(min-width: 861px)");
  const wide = place === "full" && roomy;
  // The flow diagram can open a tab past the edge of a narrow row: it scrolls into view.
  const row = useTabRow(tab);
  const pieces = run.tasks.filter((task) => task.state !== "dropped").length || run.members.length;
  const reports = run.members.filter((member) => member.result).length;
  // A delegation foreman sums up each batch of reports: shown with them.
  const summaries = run.mode === "delegation" && run.batches.some((batch) => batch.summary);
  const tabs: { value: Tab; label: string }[] = [
    { value: "pieces", label: pieces ? `${t("ticket.tab.pieces")} ${pieces}` : t("ticket.tab.pieces") },
    { value: "flow", label: t("ticket.tab.flow") },
    { value: "messages", label: run.posts.length ? `${t("ticket.tab.messages")} ${run.posts.length}` : t("ticket.tab.messages") },
    // The hands' reports (what each did and how it checked it) and the PRs' checks, once there are any.
    ...(reports || summaries ? [{ value: "reports" as const, label: reports ? `${t("ticket.tab.reports")} ${reports}` : t("ticket.tab.reports") }] : []),
    ...(hasCi(run) ? [{ value: "ci" as const, label: t("ticket.tab.ci") }] : []),
    { value: "brief", label: t("ticket.tab.brief") },
  ];
  let body: ReactNode;
  if (tab === "pieces") body = <Pieces run={run} now={now} place={place} />;
  // Ensemble's pages, kept: drawn in the shop's colours by the panel skin.
  // Who handed what to whom, the newest handoff moving (Ensemble's diagram), then who used each part and the history.
  else if (tab === "flow") {
    body = (
      <div className="atelier-panel s-legacy s-flow">
        <FlowDiagram run={overviewOf(run)} pending={null} now={now} leadId={run.leadAgentId} onOpen={(page) => setTab(TAB_OF[page])} onFocusAgent={focus.open} hint={false} />
        <FlowPage run={run} now={now} wide={wide} />
      </div>
    );
  }
  else if (tab === "messages") body = <div className="atelier-panel s-legacy"><BoardPage run={run} now={now} wide={wide} onFocusAgent={focus.open} /></div>;
  else if (tab === "reports") {
    body = (
      <div className="atelier-panel s-legacy">
        {summaries ? <SummaryPage run={run} now={now} wide={wide} /> : null}
        {reports ? <ReportsPage run={run} now={now} wide={wide} onFocusAgent={focus.open} /> : null}
      </div>
    );
  }
  else if (tab === "ci") body = <div className="atelier-panel s-legacy"><CiPage run={run} now={now} wide={wide} onFocusAgent={focus.open} /></div>;
  else body = <div className="atelier-panel s-legacy"><BriefPage run={run} now={now} wide={wide} /></div>;
  return (
    <div className="s-ticket-tabs">
      <div ref={row} className="s-tabs" role="tablist" aria-label={t("ticket.tabs")}>
        {tabs.map((item) => <button key={item.value} type="button" role="tab" aria-selected={tab === item.value} onClick={() => setTab(item.value)}>{item.label}</button>)}
      </div>
      {focus.problem ? <p className="s-failed" role="alert">{focus.problem}</p> : null}
      <div role="tabpanel">{body}</div>
    </div>
  );
}

const HAND_TONE: Record<string, string> = { working: "var(--s-working)", done: "var(--s-done)", failed: "var(--s-fail)", attention: "var(--s-brass)", blocked: "var(--s-brass)", waiting: "var(--s-brass)" };

function minutesText(minutes: number): string {
  if (minutes < 90) return t("shop.minutes", { count: Math.round(minutes) });
  if (minutes < 48 * 60) return t("shop.hours", { count: (minutes / 60).toFixed(1) });
  return t("shop.days", { count: (minutes / 1440).toFixed(1) });
}

function tokensText(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)} M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)} k`;
  return String(tokens);
}

function Side({ ticket }: { ticket: TicketView }) {
  const { measures } = ticket;
  const focus = useFocus();
  const rows: [string, string][] = [
    // Null spend is not "none yet": only omp transcripts can be read, so a crew with other agents is not counted.
    [t("ticket.measure.tokens"), measures.tokens === null ? t("ticket.notCounted") : tokensText(measures.tokens)],
    [t("ticket.measure.cost"), measures.cost === null ? t("ticket.notCounted") : `$${measures.cost.toFixed(2)}`],
    [t("ticket.measure.ci"), measures.ciRounds.finished ? t("shop.week.ciValue", { failed: measures.ciRounds.failed, finished: measures.ciRounds.finished }) : t("shop.noData")],
    [t("ticket.measure.ready"), measures.readyMinutes === null ? t("shop.noData") : minutesText(measures.readyMinutes)],
  ];
  return (
    <aside className="s-side">
      {ticket.hands.length ? (
        <section className="s-side-card" aria-labelledby="s-hands">
          <h2 id="s-hands">{t("ticket.handsTitle")}</h2>
          <ul className="s-hands">
            {ticket.hands.map((hand) => (
              <li key={hand.terminalId} className={hand.retired ? "retired" : undefined}>
                <span className="s-dot" style={{ "--c": hand.retired ? "var(--s-idle)" : HAND_TONE[hand.state] ?? "var(--s-idle)" } as CSSProperties} />
                <button type="button" className="s-hand" title={t("ticket.openHand")} onClick={() => focus.open(hand.terminalId)}>
                  <span>{hand.title}</span>
                  <small>{[hand.model ? `${hand.agent} ${hand.model}` : hand.agent, hand.worktree?.branch].filter(Boolean).join(" · ")}</small>
                </button>
                {hand.pr ? <ExtLink url={hand.pr.url} className={`s-chip ${hand.pr.state === "merged" || hand.pr.verdict === "pass" ? "done" : hand.pr.verdict === "fail" ? "fail" : "working"}`}>#{hand.pr.number}</ExtLink> : null}
              </li>
            ))}
          </ul>
          {focus.problem ? <p className="s-failed" role="alert">{focus.problem}</p> : null}
        </section>
      ) : null}
      <section className="s-side-card" aria-labelledby="s-this">
        <h2 id="s-this">{t("ticket.measuresTitle")}</h2>
        <dl className="s-measures">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd title={value === t("ticket.notCounted") ? t("ticket.notCountedHint") : undefined}>{value}</dd></div>)}</dl>
      </section>
    </aside>
  );
}

/** One commission's ticket. */
export function Ticket({ leadId, place, now }: { leadId: string; place: Place; now: number }) {
  const { ticket, error, load } = useTicket(leadId);
  if (ticket === undefined) {
    return error ? (
      <div className="s-error" role="alert"><span>{t("shop.loadFailed", { error })}</span><button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button></div>
    ) : <Sketch />;
  }
  if (ticket === null) return <p className="s-empty">{t("ticket.unknown")}</p>;
  const brief = ticket.pendingBrief && !ticket.pendingBrief.confirmed && !ticket.ended;
  return (
    <div className={`s-ticket-page ${place}`}>
      <div className="s-ticket-main">
        <Stub ticket={ticket} now={now} />
        {error ? <p className="s-failed" role="alert">{t("shop.loadFailed", { error })}</p> : null}
        {ticket.question && !ticket.ended ? (
          <section className="s-wait-box" aria-labelledby="s-question">
            <h2 id="s-question">{t("ticket.questionTitle")}</h2>
            <QuestionAnswer key={ticket.question.id} question={ticket.question} leadId={ticket.leadId} onDone={load} />
          </section>
        ) : null}
        {/* A revised brief is a new one: keyed by when it was written, so no correction in progress carries over. */}
        {brief ? <BriefWaits key={ticket.pendingBrief!.at} ticket={ticket} now={now} onDone={load} /> : null}
        <Controls ticket={ticket} onDone={load} />
        {ticket.run ? <Tabs run={ticket.run} now={now} place={place} /> : brief ? null : <p className="s-empty">{t("ticket.noRun")}</p>}
      </div>
      <Side ticket={ticket} />
    </div>
  );
}
