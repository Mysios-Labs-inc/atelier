// The floor: one room per project, a bench per commission, a figure per foreman and hand. A figure's pose says where it
// is (at the bench working; a hand raised: it waits on the master, in brass; stopped: failed; off the bench: idle) and
// it carries its agent's mark with its model's on the corner. Picking a figure says who it is, the piece a hand is doing
// and when it was given work, and opens its terminal, its commission's ticket or its card on the Counter, under that
// bench. On a bench, the hands that wait on the master or failed stand first, and two or more idle ones fold to a count
// (fold.ts). Nothing moves: the poses change when the agents do.
import { useContext, useState, type CSSProperties, type ReactNode } from "react";
import type { FloorAgent, FloorView, Pose } from "../../shared/floor";
import { t } from "../i18n";
import { ProviderMark, useNow } from "../kit";
import { call } from "../orca";
import { agoText } from "../run/common";
import { toggled, useFocus, type OpenTicket, type Place } from "./counter";
import { benchFigures } from "./fold";
import { routeOf } from "./route";
import { Reachable, Sketch } from "./states";
import { useRead } from "./use-read";

const POSE_TONE: Record<Pose, string> = { working: "var(--s-working)", waits: "var(--s-brass)", failed: "var(--s-fail)", idle: "var(--s-idle)" };

/** A standing figure; a foreman wears a cap. Idle figures are drawn hollow and off the bench. */
function Figure({ pose, foreman }: { pose: Pose; foreman: boolean }) {
  const color = POSE_TONE[pose];
  const fill = pose === "idle" ? "none" : color;
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      {foreman ? <path d="M13 9h14l-2-4H15z" fill="var(--s-fg)" /> : null}
      <circle cx="20" cy="13" r="5.5" fill={fill} stroke={color} strokeWidth="1.6" />
      {pose === "waits" ? <path d="M27 20L33 9" stroke={color} strokeWidth="2.4" strokeLinecap="round" /> : null}
      <path d="M10 33Q20 17 30 33" fill={fill} stroke={color} strokeWidth="1.6" />
      {pose === "idle" ? null : <rect x="6" y="33" width="28" height="3" rx="1" fill="var(--s-line-strong)" />}
    </svg>
  );
}

type Bench = { leadId: string; commission: string; agents: FloorAgent[] };

/** A room's figures by commission, in the order the worker gave them (foremen first). */
export function benchesOf(agents: readonly FloorAgent[]): Bench[] {
  const benches = new Map<string, Bench>();
  for (const agent of agents) {
    const bench = benches.get(agent.leadId) ?? { leadId: agent.leadId, commission: agent.commission, agents: [] };
    bench.agents.push(agent);
    benches.set(agent.leadId, bench);
  }
  return [...benches.values()];
}

function TicketLink({ leadId, place, onOpenTicket, children }: { leadId: string; place: Place; onOpenTicket?: OpenTicket; children: ReactNode }) {
  if (place === "panel" && onOpenTicket) return <button type="button" className="s-link" onClick={() => onOpenTicket(leadId)}>{children}</button>;
  return <a className="s-link" href={`${routeOf(location.pathname).base}c/${encodeURIComponent(leadId)}`}>{children}</a>;
}

/** The figure's card on the Counter: the sidebar switches tabs; a page goes to the counter, which shows the card. */
function CounterLink({ terminalId, place, onOpenCounter }: { terminalId: string; place: Place; onOpenCounter?: OpenCounter }) {
  if (place === "panel" && onOpenCounter) return <button type="button" className="s-link" onClick={() => onOpenCounter(terminalId)}>{t("floor.toCounter")}</button>;
  return <a className="s-link" href={`${routeOf(location.pathname).base}counter?for=${encodeURIComponent(terminalId)}`}>{t("floor.toCounter")}</a>;
}

function FigureButton({ agent, picked, onPick }: { agent: FloorAgent; picked: boolean; onPick(): void }) {
  return (
    <button
      type="button"
      className={`s-fig${agent.role === "foreman" ? " foreman" : ""}${picked ? " picked" : ""}`}
      aria-pressed={picked}
      aria-label={`${agent.role === "foreman" ? t("floor.foreman") : agent.title}: ${t(`floor.pose.${agent.pose}`)}`}
      title={`${[agent.agent, agent.model].filter(Boolean).join(" · ")}: ${t(`floor.pose.${agent.pose}`)}`}
      onClick={onPick}
    >
      <span className="s-fig-body" style={{ "--k": POSE_TONE[agent.pose] } as CSSProperties}>
        <Figure pose={agent.pose} foreman={agent.role === "foreman"} />
        <ProviderMark agent={agent.agent} model={agent.model} className="s-fig-mark" />
      </span>
      <span className="s-fig-who">{agent.role === "foreman" ? t("floor.foreman") : agent.title}</span>
    </button>
  );
}

/** Who the picked figure is, under its bench: a hand's piece and when it was given work, then its terminal, its
 *  commission's ticket and its card on the Counter when one waits. */
function Picked({ agent, place, onOpenTicket, onOpenCounter }: { agent: FloorAgent; place: Place; onOpenTicket?: OpenTicket; onOpenCounter?: OpenCounter }) {
  const focus = useFocus();
  const reachable = useContext(Reachable);
  const now = useNow(30_000);
  const work = [agent.piece ? t("floor.piece", { id: agent.piece.id, title: agent.piece.title }) : null, agent.since ? t("floor.since", { ago: agoText(agent.since, now) }) : null].filter(Boolean);
  return (
    <div className="s-floor-pick">
      <span><b>{agent.role === "foreman" ? t("floor.foreman") : agent.title}</b> · {[agent.agent, agent.model].filter(Boolean).join(" ")} · {t(`floor.pose.${agent.pose}`)}</span>
      {work.length ? <span className="s-floor-work">{work.join(" · ")}</span> : null}
      <span className="s-acts">
        <button type="button" className="s-btn sm" disabled={!reachable} onClick={() => focus.open(agent.terminalId)}>{t("shop.terminal")}</button>
        <TicketLink leadId={agent.leadId} place={place} onOpenTicket={onOpenTicket}>{t("floor.ticket")}</TicketLink>
        {agent.onCounter ? <CounterLink terminalId={agent.terminalId} place={place} onOpenCounter={onOpenCounter} /> : null}
      </span>
      {focus.problem ? <p className="s-failed" role="alert">{focus.problem}</p> : null}
    </div>
  );
}

/** Shows the Counter with the card filed under a terminal: the sidebar's tab switch. */
export type OpenCounter = (terminalId: string) => void;

export function Floor({ place, onOpenTicket, onOpenCounter }: { place: Place; onOpenTicket?: OpenTicket; onOpenCounter?: OpenCounter }) {
  const { value: floor, error, load } = useRead<FloorView>(() => call("floor", {}), 5_000);
  const [picked, setPicked] = useState<FloorAgent | null>(null);
  // Benches whose idle hands the master opened.
  const [idleShown, setIdleShown] = useState<ReadonlySet<string>>(new Set());
  if (!floor) {
    return error ? (
      <div className="s-error" role="alert"><span>{t("shop.loadFailed", { error })}</span><button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button></div>
    ) : <Sketch />;
  }
  // The pick follows the figure as the floor refreshes; it goes when the figure leaves.
  const current = picked ? floor.rooms.flatMap((room) => room.agents).find((agent) => agent.terminalId === picked.terminalId) ?? null : null;
  return (
    <section className={`s-floor-page ${place}`} aria-labelledby="s-floor">
      <div className="s-title">
        <h2 id="s-floor">{t("floor.title")}</h2>
        <span className={floor.cap.inUse >= floor.cap.max ? "s-cap full" : "s-cap"}>{t("floor.cap", { inUse: floor.cap.inUse, max: floor.cap.max })}</span>
      </div>
      {error ? <p className="s-failed" role="alert">{t("shop.loadFailed", { error })}</p> : null}
      {floor.rooms.length ? (
        <div className={`s-rooms ${place}`}>
          {floor.rooms.map((room) => (
            <div key={room.project} className="s-room">
              <div className="s-room-head"><b>{room.project}</b><span>{t("floor.commissions", { count: room.commissions })}</span></div>
              {room.agents.length ? benchesOf(room.agents).map((bench) => {
                const { shown, idle } = benchFigures(bench.agents);
                const idleOpen = idleShown.has(bench.leadId);
                const figure = (agent: FloorAgent) => (
                  <FigureButton key={agent.terminalId} agent={agent} picked={current?.terminalId === agent.terminalId} onPick={() => setPicked(current?.terminalId === agent.terminalId ? null : agent)} />
                );
                return (
                  <div key={bench.leadId} className="s-bench">
                    <div className="s-bench-t"><TicketLink leadId={bench.leadId} place={place} onOpenTicket={onOpenTicket}>{bench.commission}</TicketLink></div>
                    <div className="s-figures">
                      {shown.map(figure)}
                      {idle.length ? (
                        <>
                          {idleOpen ? idle.map(figure) : null}
                          <button type="button" className="s-fig s-fig-idle" aria-expanded={idleOpen} onClick={() => setIdleShown(toggled(idleShown, bench.leadId))}>
                            <span className="s-fig-count">{idleOpen ? "−" : `+${idle.length}`}</span>
                            <span className="s-fig-who">{t("floor.idle", { count: idle.length })}</span>
                          </button>
                        </>
                      ) : null}
                    </div>
                    {current?.leadId === bench.leadId ? <Picked key={current.terminalId} agent={current} place={place} onOpenTicket={onOpenTicket} onOpenCounter={onOpenCounter} /> : null}
                  </div>
                );
              }) : <p className="s-empty">{t("floor.emptyRoom")}</p>}
            </div>
          ))}
        </div>
      ) : <p className="s-empty">{t("floor.empty")}</p>}
      {current || !floor.rooms.length ? null : <p className="s-note s-floor-hint">{t("floor.pickHint")}</p>}
      <ul className="s-legend">
        {(["working", "waits", "failed", "idle"] as const).map((pose) => (
          <li key={pose}><svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill={pose === "idle" ? "none" : POSE_TONE[pose]} stroke={POSE_TONE[pose]} strokeWidth="1.5" /></svg>{t(`floor.pose.${pose}`)}</li>
        ))}
      </ul>
    </section>
  );
}
