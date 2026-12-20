// The counter: what waits on you, answered where it shows (allow or deny a permission the worker recognized on the
// agent's screen, confirm a brief, write to a foreman), then the open commissions by project and the week's measures.
// The same component fills the Orca sidebar (narrow) and the full screen, in an Orca tab or a browser. Past the first
// five waits, the rest are counted by kind, each kind opening in place; in a crowded shop, projects with nothing for
// the master fold to one line (fold.ts).
import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DECIDE_NOW, cardKey, waitTitle, type BoardView, type LaneCommission, type WaitItem, type WaitKind } from "../../shared/board";
import { ExtLink } from "../ci";
import { t } from "../i18n";
import { Icon } from "../kit";
import { call, isZh } from "../orca";
import { agoText } from "../run/common";
import { focusedWait, lanesInOrder, restByKind } from "./fold";
import { QuestionAnswer } from "./question";
import { routeOf } from "./route";
import { Reachable } from "./states";

/** Where the counter is shown: the sidebar opens a ticket in its Ticket tab; the full screen links to its ticket page. */
export type Place = "panel" | "full";

const KIND_ICON: Record<WaitKind, string> = { permission: "lock", question: "messages", brief: "clipboard", ci: "alert", merge: "merge" };
/** CI trouble is red; every other wait is the master's to answer: brass. */
const kindTone = (kind: WaitKind) => (kind === "ci" ? "var(--s-fail)" : "var(--s-brass)");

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

function WaitCard({ item, now, onDone, focused = false }: { item: WaitItem; now: number; onDone(): void; focused?: boolean }) {
  const { busy, outcome, run } = useAction(onDone);
  const focus = useFocus();
  const reachable = useContext(Reachable);
  const [writing, setWriting] = useState(false);
  const lang = isZh() ? "zh" : "en";
  const done = outcome !== null && "sent" in outcome;
  // Answers wait while the shop can't be reached: the card may be one the Mac has already moved past.
  const off = busy || done || !reachable;
  const say = (text: string) => run(t("shop.sentMessage"), () => call("say", { terminalId: item.leadId, text })).then((sent) => {
    if (sent) setWriting(false);
    return sent;
  });
  const openTerminal = <button type="button" className="s-btn" disabled={!reachable} onClick={() => focus.open(item.terminalId)}>{t("shop.openTerminal")}</button>;
  const tellForeman = <button type="button" className="s-btn" disabled={off} onClick={() => setWriting(true)}>{t("shop.tellForeman")}</button>;

  let body: ReactNode = null;
  let actions: ReactNode;
  switch (item.kind) {
    case "permission":
      if (item.prompt) {
        // The worker answers only the prompt these lines show: a prompt that changed on screen is refused. The agent's
        // menu (the last `options` lines) is left out: the buttons below are its answers.
        const expect = item.prompt.lines;
        // A count that isn't a menu inside the prompt shows every line: never less than Allow would approve.
        const { options } = item.prompt;
        const menu = Number.isInteger(options) && options > 0 && options < expect.length ? options : 0;
        body = (
          <>
            <pre className="s-prompt">{expect.slice(0, expect.length - menu).join("\n")}</pre>
            {item.prompt.truncated ? <p className="s-note s-cut">{t("shop.promptCut")}</p> : null}
          </>
        );
        actions = (
          <>
            {item.prompt.truncated ? null : <button type="button" className="s-btn go" disabled={off} onClick={() => void run(t("shop.allowOnce"), () => call("answer", { terminalId: item.terminalId, choice: "allow", expect }))}>{t("shop.allowOnce")}</button>}
            <button type="button" className="s-btn" disabled={off} onClick={() => void run(t("shop.deny"), () => call("answer", { terminalId: item.terminalId, choice: "deny", expect }))}>{t("shop.deny")}</button>
            {openTerminal}
          </>
        );
      } else {
        body = <p className="s-note">{t("shop.answerInTerminal")}</p>;
        actions = <button type="button" className="s-btn go" disabled={!reachable} onClick={() => focus.open(item.terminalId)}>{t("shop.openTerminal")}</button>;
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
          <button type="button" className="s-btn go" disabled={off} onClick={() => void run(t("shop.confirmed"), () => call("confirmBrief", { terminalId: item.leadId }))}>{t("shop.confirm")}</button>
          <button type="button" className="s-btn" disabled={off} onClick={() => setWriting(true)}>{t("shop.correct")}</button>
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
    <li id={focused ? "s-focus" : undefined} className={`s-ask${done ? " done" : ""}${focused ? " focused" : ""}`} style={{ "--k": kindTone(item.kind) } as CSSProperties}>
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

/** Adds or removes one key of a set held in state: what the master opened of what folds. */
export function toggled<T>(set: ReadonlySet<T>, key: T): Set<T> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/** `focus`: a terminal whose card a link from the floor asked for; it is outlined, its kind opened when it folds, and
 *  scrolled to once. */
export function Waiting({ items, now, onDone, focus = null }: { items: readonly WaitItem[]; now: number; onDone(): void; focus?: string | null }) {
  const target = focusedWait(items, focus);
  const [opened, setOpened] = useState<ReadonlySet<WaitKind>>(() => new Set(target?.folded ? [target.item.kind] : []));
  const focusKey = target ? cardKey(target.item) : null;
  const scrolled = useRef(false);
  useEffect(() => {
    if (!focusKey || scrolled.current) return;
    scrolled.current = true;
    document.getElementById("s-focus")?.scrollIntoView({ block: "center" });
  }, [focusKey]);
  const rest = restByKind(items);
  const card = (item: WaitItem) => {
    const key = cardKey(item);
    return <WaitCard key={key} item={item} now={now} onDone={onDone} focused={key === focusKey} />;
  };
  return (
    <section className="s-section" aria-labelledby="s-waiting">
      <div className="s-title"><h2 id="s-waiting">{t("shop.waiting")}</h2><span>{items.length ? t("shop.waitingHint") : null}</span></div>
      {items.length ? <ol className="s-asks">{items.slice(0, DECIDE_NOW).map(card)}</ol> : <p className="s-empty">{t("shop.nothingWaits")}</p>}
      {rest.length ? (
        <div className="s-rest">
          <h3>{t("shop.alsoWaiting")}</h3>
          <ul>
            {rest.map(({ kind, items: group }) => (
              <li key={kind}>
                <button type="button" className="s-rest-row" aria-expanded={opened.has(kind)} style={{ "--k": kindTone(kind) } as CSSProperties} onClick={() => setOpened(toggled(opened, kind))}>
                  <span className="s-ask-kind" aria-hidden="true"><Icon name={KIND_ICON[kind]} size={15} /></span>
                  <b>{group.length}</b>
                  <span className="s-rest-l">{t(`shop.rest.${kind}`, { count: group.length })}</span>
                  <Icon name={opened.has(kind) ? "up" : "down"} size={14} />
                </button>
                {opened.has(kind) ? <ol className="s-asks">{group.map(card)}</ol> : null}
              </li>
            ))}
          </ul>
        </div>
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
  const reachable = useContext(Reachable);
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
            <button type="button" className="s-btn danger" disabled={busy || !reachable} onClick={() => void run(t("shop.ended"), () => call("endSession", { terminalId: commission.leadId }))}>{t("shop.endIt")}</button>
            <button type="button" className="s-btn" disabled={busy} onClick={() => setEnding(false)}>{t("shop.keep")}</button>
          </div>
        ) : null}
        {outcome && "failed" in outcome ? <p className="s-failed" role="alert">{outcome.failed}</p> : null}
        {focus.problem ? <p className="s-failed" role="alert">{focus.problem}</p> : null}
      </div>
      {/* Terminal and End stacked, End a button of its own: a thumb aiming at one does not land on the other. */}
      <div className="s-row-side">
        <button type="button" className="s-link" disabled={!reachable} onClick={() => focus.open(commission.leadId)}>{t("shop.terminal")}</button>
        {!ending ? <button type="button" className="s-btn sm s-end" disabled={!reachable} onClick={() => setEnding(true)}>{t("shop.end")}</button> : null}
      </div>
    </li>
  );
}

/** Opens the Start page: the sidebar switches to its Start tab, the full screen links to /start. */
function StartLink({ place, onStart }: { place: Place; onStart?: () => void }) {
  if (place === "panel" && onStart) return <button type="button" className="s-btn" onClick={onStart}>{t("shop.startOne")}</button>;
  return <a className="s-btn" href={`${routeOf(location.pathname).base}start`}>{t("shop.startOne")}</a>;
}

export function Commissions({ lanes, place, onDone, onOpenTicket, onStart }: { lanes: BoardView["lanes"]; place: Place; onDone(): void; onOpenTicket?: OpenTicket; onStart?: () => void }) {
  // Projects the master opened in a crowded shop; a folded one shows as one line until then.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  return (
    <section className="s-section" aria-labelledby="s-commissions">
      <div className="s-title"><h2 id="s-commissions">{t("shop.commissions")}</h2><span>{lanes.length ? t("shop.byProject") : null}</span></div>
      {lanes.length ? lanesInOrder(lanes).map(({ lane, folds }) => {
        const open = !folds || opened.has(lane.project);
        return (
          <div key={lane.project} className="s-lane">
            {folds ? (
              <button type="button" className="s-lane-name s-fold" aria-expanded={open} onClick={() => setOpened(toggled(opened, lane.project))}>
                <span>{lane.project}</span>
                <span>{t("shop.laneQuiet", { count: lane.commissions.length })}<Icon name={open ? "up" : "down"} size={12} /></span>
              </button>
            ) : <div className="s-lane-name"><span>{lane.project}</span><span>{lane.commissions.length}</span></div>}
            {open ? <ul className="s-rows">{lane.commissions.map((commission) => <CommissionRow key={commission.leadId} commission={commission} place={place} onDone={onDone} onOpenTicket={onOpenTicket} />)}</ul> : null}
          </div>
        );
      }) : (
        <div className="s-empty-start">
          <p className="s-empty">{t("shop.noCommissions")}</p>
          <StartLink place={place} onStart={onStart} />
        </div>
      )}
    </section>
  );
}

export function minutesText(minutes: number): string {
  if (minutes < 90) return t("shop.minutes", { count: Math.round(minutes) });
  if (minutes < 48 * 60) return t("shop.hours", { count: (minutes / 60).toFixed(1) });
  return t("shop.days", { count: (minutes / 1440).toFixed(1) });
}

export function Week({ metrics }: { metrics: BoardView["metrics"] }) {
  const { accepted, readyToMerge, ci } = metrics;
  const rows: [string, string][] = [
    [t("shop.week.accepted"), accepted.month ? t("shop.week.acceptedValue", { week: accepted.week, month: accepted.month }) : t("shop.week.acceptedNone")],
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
export function Counter({ view, place, now, onDone, onOpenTicket, onStart, focus = null }: { view: BoardView; place: Place; now: number; onDone(): void; onOpenTicket?: OpenTicket; onStart?: () => void; focus?: string | null }) {
  return (
    <div className={`s-counter ${place}`}>
      <div className="s-col"><Waiting items={view.waiting} now={now} onDone={onDone} focus={focus} /></div>
      <div className="s-col">
        <Commissions lanes={view.lanes} place={place} onDone={onDone} onOpenTicket={onOpenTicket} onStart={onStart} />
        <Week metrics={view.metrics} />
      </div>
    </div>
  );
}
