// The counter: what waits on you, answered where it shows (allow or deny a permission the worker recognized on the
// agent's screen, confirm a brief, write to a foreman), then the open commissions by project and the week's measures.
// The same component fills the Orca sidebar (narrow) and the full screen, in an Orca tab or a browser.
import { useState, type CSSProperties, type ReactNode } from "react";
import { DECIDE_NOW, waitTitle, type BoardView, type LaneCommission, type WaitItem } from "../../shared/board";
import { ExtLink } from "../ci";
import { t } from "../i18n";
import { Icon } from "../kit";
import { call, isZh } from "../orca";
import { agoText } from "../run/common";
import { QuestionAnswer } from "./question";
import { routeOf } from "./route";

/** Where the counter is shown: the sidebar opens a ticket in its Ticket tab; the full screen links to its ticket page. */
export type Place = "panel" | "full";

const KIND_ICON: Record<WaitItem["kind"], string> = { permission: "lock", question: "messages", brief: "clipboard", ci: "alert", merge: "merge" };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What an answer did, shown on its card until the board drops the item. */
type Outcome = { sent: string } | { failed: string } | null;
type Result = { ok: boolean; reason?: string; error?: string };

/** Why an action failed, in the master's words: the worker's reason, with the cause it gave. */
function failureText(result: Result): string {
  if (!result.reason) return result.error ?? t("shop.reason.not-sent");
  const reason = t(`shop.reason.${result.reason}`);
  return result.error ? `${reason} (${result.error})` : reason;
}

function useAction(onDone: () => void): { busy: boolean; outcome: Outcome; run(label: string, action: () => Promise<Result>): Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const run = (label: string, action: () => Promise<Result>) => {
    setBusy(true);
    return action()
      .then((result) => {
        if (result.ok) {
          setOutcome({ sent: label });
          onDone();
        } else setOutcome({ failed: failureText(result) });
        return result.ok;
      }, (error: unknown) => {
        setOutcome({ failed: errorText(error) });
        return false;
      })
      .finally(() => setBusy(false));
  };
  return { busy, outcome, run };
}

/** Shows an agent's terminal in Orca. Not an answer: it never marks a card done, and only a failure is shown. */
export function useFocus(): { problem: string | null; open(terminalId: string): void } {
  const [problem, setProblem] = useState<string | null>(null);
  const open = (terminalId: string) => {
    setProblem(null);
    call("focus", { terminalId }).then((result) => setProblem(result.ok ? null : failureText(result)), (error: unknown) => setProblem(errorText(error)));
  };
  return { problem, open };
}

function Composer({ placeholder, onSend, onCancel, busy }: { placeholder: string; onSend(text: string): Promise<boolean>; onCancel(): void; busy: boolean }) {
  const [text, setText] = useState("");
  return (
    <div className="s-composer">
      <textarea rows={3} value={text} placeholder={placeholder} maxLength={4000} autoFocus onChange={(event) => setText(event.target.value)} />
      <div className="s-acts">
        {/* The text stays until the foreman has it: a failed send keeps what the master wrote. */}
        <button type="button" className="s-btn go" disabled={busy || !text.trim()} onClick={() => void onSend(text.trim()).then((sent) => { if (sent) setText(""); })}>{t("shop.send")}</button>
        <button type="button" className="s-btn" disabled={busy} onClick={onCancel}>{t("shop.cancel")}</button>
      </div>
    </div>
  );
}

function WaitCard({ item, now, onDone }: { item: WaitItem; now: number; onDone(): void }) {
  const { busy, outcome, run } = useAction(onDone);
  const focus = useFocus();
  const [writing, setWriting] = useState(false);
  const lang = isZh() ? "zh" : "en";
  const done = outcome !== null && "sent" in outcome;
  const tone = item.kind === "ci" ? "var(--s-fail)" : "var(--s-brass)";
  const say = (text: string) => run(t("shop.sentMessage"), () => call("say", { terminalId: item.leadId, text })).then((sent) => {
    if (sent) setWriting(false);
    return sent;
  });
  const openTerminal = <button type="button" className="s-btn" onClick={() => focus.open(item.terminalId)}>{t("shop.openTerminal")}</button>;
  const tellForeman = <button type="button" className="s-btn" disabled={busy || done} onClick={() => setWriting(true)}>{t("shop.tellForeman")}</button>;

  let body: ReactNode = null;
  let actions: ReactNode;
  switch (item.kind) {
    case "permission":
      if (item.prompt) {
        // The worker answers only the prompt these lines show: a prompt that changed on screen is refused.
        const expect = item.prompt.lines;
        body = (
          <>
            <pre className="s-prompt">{expect.join("\n")}</pre>
            {item.prompt.truncated ? <p className="s-note s-cut">{t("shop.promptCut")}</p> : null}
          </>
        );
        actions = (
          <>
            {item.prompt.truncated ? null : <button type="button" className="s-btn go" disabled={busy || done} onClick={() => void run(t("shop.allowOnce"), () => call("answer", { terminalId: item.terminalId, choice: "allow", expect }))}>{t("shop.allowOnce")}</button>}
            <button type="button" className="s-btn" disabled={busy || done} onClick={() => void run(t("shop.deny"), () => call("answer", { terminalId: item.terminalId, choice: "deny", expect }))}>{t("shop.deny")}</button>
            {openTerminal}
          </>
        );
      } else {
        body = <p className="s-note">{t("shop.answerInTerminal")}</p>;
        actions = <button type="button" className="s-btn go" onClick={() => focus.open(item.terminalId)}>{t("shop.openTerminal")}</button>;
      }
      break;
    case "question":
      // The options are the answers: no "tell the foreman" here, a free-text reply would leave the question open.
      body = item.question ? <QuestionAnswer question={item.question} leadId={item.leadId} onDone={onDone} /> : null;
      actions = openTerminal;
      break;
    case "brief":
      actions = (
        <>
          <button type="button" className="s-btn go" disabled={busy || done} onClick={() => void run(t("shop.confirmed"), () => call("confirmBrief", { terminalId: item.leadId }))}>{t("shop.confirm")}</button>
          <button type="button" className="s-btn" disabled={busy || done} onClick={() => setWriting(true)}>{t("shop.correct")}</button>
          {openTerminal}
        </>
      );
      break;
    case "ci":
      if (item.detail) body = <p className="s-note">{item.detail}</p>;
      actions = (
        <>
          {item.url ? <ExtLink url={item.ci === "rerun-failed" ? `${item.url}/checks` : item.url} className="s-btn">{item.ci === "rerun-failed" ? t("shop.openRun") : t("shop.openPr")}</ExtLink> : null}
          {tellForeman}
        </>
      );
      break;
    case "merge":
      // The title already says what to look at before merging (waitTitle).
      actions = (
        <>
          {item.url ? <ExtLink url={item.url} className="s-btn go">{t("shop.openPrToMerge")}</ExtLink> : null}
          {tellForeman}
        </>
      );
      break;
  }

  return (
    <li className={`s-ask${done ? " done" : ""}`} style={{ "--k": tone } as CSSProperties}>
      <div className="s-ask-top">
        <span className="s-ask-kind" aria-hidden="true"><Icon name={KIND_ICON[item.kind]} size={17} /></span>
        <div className="s-ask-text">
          <div className="s-ask-q">{waitTitle(item, lang)}</div>
          <div className="s-ask-where">{[item.project, item.commission].join(" · ")}</div>
        </div>
        <span className="s-ask-age">{outcome && "sent" in outcome ? t("shop.sent", { what: outcome.sent }) : agoText(item.since, now)}</span>
      </div>
      {body ? <div className="s-ask-body">{body}</div> : null}
      {writing && !done ? (
        <div className="s-ask-body">
          <Composer
            busy={busy}
            placeholder={item.kind === "brief" ? t("shop.correctPlaceholder") : t("shop.messagePlaceholder")}
            onCancel={() => setWriting(false)}
            onSend={say}
          />
        </div>
      ) : <div className="s-acts s-ask-acts">{actions}</div>}
      {outcome && "failed" in outcome ? <p className="s-failed" role="alert">{outcome.failed}</p> : null}
      {focus.problem ? <p className="s-failed" role="alert">{focus.problem}</p> : null}
    </li>
  );
}

/** One card per waiting thing: a new prompt, a revised brief or a new failure on the same PR is a new card, with no
 *  answer from the old one carried over. */
export function cardKey(item: WaitItem): string {
  return [item.kind, item.terminalId, item.pr ?? "", item.ci ?? "", item.who ?? "", item.since, item.prompt?.lines.join("\n") ?? "", item.question?.id ?? ""].join("\u0000");
}

export function Waiting({ items, now, onDone }: { items: readonly WaitItem[]; now: number; onDone(): void }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, DECIDE_NOW);
  return (
    <section className="s-section" aria-labelledby="s-waiting">
      <div className="s-title"><h2 id="s-waiting">{t("shop.waiting")}</h2><span>{items.length ? t("shop.waitingHint") : null}</span></div>
      {items.length ? (
        <ol className="s-asks">{shown.map((item) => <WaitCard key={cardKey(item)} item={item} now={now} onDone={onDone} />)}</ol>
      ) : <p className="s-empty">{t("shop.nothingWaits")}</p>}
      {items.length > DECIDE_NOW ? (
        <button type="button" className="s-more" onClick={() => setAll(!all)}>{all ? t("shop.fewer") : t("shop.more", { count: items.length - DECIDE_NOW })}</button>
      ) : null}
    </section>
  );
}

const STATE_TONE: Record<string, string> = { working: "var(--s-working)", blocked: "var(--s-brass)", waiting: "var(--s-brass)", done: "var(--s-done)", failed: "var(--s-fail)" };

function prTone(pr: LaneCommission["prs"][number]): string {
  if (pr.state === "merged" || pr.verdict === "pass") return "done";
  if (pr.verdict === "fail") return "fail";
  return "working";
}

/** Opens a commission's ticket: the full screen links to its page, the sidebar shows it in the Ticket tab. */
export type OpenTicket = (leadId: string) => void;

function CommissionRow({ commission, place, onDone, onOpenTicket }: { commission: LaneCommission; place: Place; onDone(): void; onOpenTicket?: OpenTicket }) {
  const [ending, setEnding] = useState(false);
  const { busy, outcome, run } = useAction(onDone);
  const focus = useFocus();
  const total = commission.tasks.todo + commission.tasks.doing + commission.tasks.done;
  const parts = [commission.team, total ? t("shop.pieces", { done: commission.tasks.done, total }) : null, commission.hands.length ? t("shop.handsCount", { count: commission.hands.length }) : null].filter(Boolean);
  // The ticket's page sits next to the counter in the token's folder; built from it, so `/counter/` with a slash works too.
  const title = place === "full" || !onOpenTicket
    ? <a className="s-row-t" title={commission.title} href={`${routeOf(location.pathname).base}c/${encodeURIComponent(commission.leadId)}`}>{commission.title}</a>
    : <button type="button" className="s-row-t" title={commission.title} onClick={() => onOpenTicket(commission.leadId)}>{commission.title}</button>;
  return (
    <li className="s-row">
      <span className="s-dot" style={{ "--c": commission.waiting ? "var(--s-brass)" : STATE_TONE[commission.state] ?? "var(--s-idle)" } as CSSProperties} />
      <div className="s-row-main">
        {title}
        <div className="s-row-s">{parts.join(" · ")}{commission.waiting ? <span className="brass"> · {t("shop.forYou", { count: commission.waiting })}</span> : null}</div>
        {commission.prs.length ? (
          <div className="s-chips">{commission.prs.map((pr) => <ExtLink key={pr.url} url={pr.url} className={`s-chip ${prTone(pr)}`}>#{pr.number} {pr.state === "open" ? t(`shop.verdict.${pr.verdict}`) : t(`shop.prState.${pr.state}`)}</ExtLink>)}</div>
        ) : null}
        {ending ? (
          <div className="s-confirm" role="group" aria-label={t("shop.endAsk")}>
            <span>{t("shop.endAsk")}</span>
            <button type="button" className="s-btn danger" disabled={busy} onClick={() => void run(t("shop.ended"), () => call("endSession", { terminalId: commission.leadId }))}>{t("shop.endIt")}</button>
            <button type="button" className="s-btn" disabled={busy} onClick={() => setEnding(false)}>{t("shop.keep")}</button>
          </div>
        ) : null}
        {outcome && "failed" in outcome ? <p className="s-failed" role="alert">{outcome.failed}</p> : null}
        {focus.problem ? <p className="s-failed" role="alert">{focus.problem}</p> : null}
      </div>
      <div className="s-row-side">
        <button type="button" className="s-link" onClick={() => focus.open(commission.leadId)}>{t("shop.terminal")}</button>
        {!ending ? <button type="button" className="s-link quiet" onClick={() => setEnding(true)}>{t("shop.end")}</button> : null}
      </div>
    </li>
  );
}

export function Commissions({ lanes, place, onDone, onOpenTicket }: { lanes: BoardView["lanes"]; place: Place; onDone(): void; onOpenTicket?: OpenTicket }) {
  return (
    <section className="s-section" aria-labelledby="s-commissions">
      <div className="s-title"><h2 id="s-commissions">{t("shop.commissions")}</h2><span>{lanes.length ? t("shop.byProject") : null}</span></div>
      {lanes.length ? lanes.map((lane) => (
        <div key={lane.project} className="s-lane">
          <div className="s-lane-name"><span>{lane.project}</span><span>{lane.commissions.length}</span></div>
          <ul className="s-rows">{lane.commissions.map((commission) => <CommissionRow key={commission.leadId} commission={commission} place={place} onDone={onDone} onOpenTicket={onOpenTicket} />)}</ul>
        </div>
      )) : <p className="s-empty">{t("shop.noCommissions")}</p>}
    </section>
  );
}

function minutesText(minutes: number): string {
  if (minutes < 90) return t("shop.minutes", { count: Math.round(minutes) });
  if (minutes < 48 * 60) return t("shop.hours", { count: (minutes / 60).toFixed(1) });
  return t("shop.days", { count: (minutes / 1440).toFixed(1) });
}

export function Week({ metrics }: { metrics: BoardView["metrics"] }) {
  const { accepted, readyToMerge, ci } = metrics;
  const rows: [string, string][] = [
    [t("shop.week.accepted"), t("shop.week.acceptedValue", { week: accepted.week, month: accepted.month })],
    [t("shop.week.ready"), readyToMerge.medianMinutes === null ? t("shop.noData") : minutesText(readyToMerge.medianMinutes)],
    [t("shop.week.ci"), ci.finished ? t("shop.week.ciValue", { failed: ci.failed, finished: ci.finished }) : t("shop.noData")],
    [t("shop.week.cost"), metrics.costPerAccepted === null ? t("shop.noData") : `$${metrics.costPerAccepted.toFixed(2)}`],
  ];
  return (
    <section className="s-section" aria-labelledby="s-week">
      <div className="s-title"><h2 id="s-week">{t("shop.week.title")}</h2><span>{t("shop.week.hint")}</span></div>
      <dl className="s-measures">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {ci.topSteps[0] ? <p className="s-note">{t("shop.week.topStep", { step: ci.topSteps[0].step, count: ci.topSteps[0].count })}</p> : null}
    </section>
  );
}

/** The whole counter for one board read: waits, then commissions and the week, in one column or two. */
export function Counter({ view, place, now, onDone, onOpenTicket }: { view: BoardView; place: Place; now: number; onDone(): void; onOpenTicket?: OpenTicket }) {
  return (
    <div className={`s-counter ${place}`}>
      <div className="s-col"><Waiting items={view.waiting} now={now} onDone={onDone} /></div>
      <div className="s-col">
        <Commissions lanes={view.lanes} place={place} onDone={onDone} onOpenTicket={onOpenTicket} />
        <Week metrics={view.metrics} />
      </div>
    </div>
  );
}
