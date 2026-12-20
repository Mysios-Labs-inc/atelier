// Ensemble's run pages the ticket keeps as its tabs (src/ui/shop/ticket.tsx): the messages, the hands' reports and the
// foreman's summary, the PRs' checks, the brief and the data flow. Laid out for the width they get: the full screen
// (chat timeline with an inbox column, card grids) or the sidebar (stacked lists).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PrCiView } from "../../shared/ci";
import { flowTotals, type RunComponent } from "../../shared/flow";
import type { PendingBriefView, RunDetail } from "../../shared/views";
import { t } from "../i18n";
import { BUCKET_TONE, checkTime, ExtLink, prStatus, STATUS_TONE, StatusChip } from "../ci";
import { AgentAvatar, Badge, Button, Chip, Dot, Empty, Icon, TONE } from "../kit";
import {
  agoText, Bullets, COMPONENT_ICON, componentColor, componentName, componentsOfRun, durationText, Field, History, LongText, memberTone, partyName, PartyTag, SectionTitle, tint, Usage,
} from "./common";

type RunMember = RunDetail["members"][number];
type Batch = RunDetail["batches"][number];
interface PageProps {
  run: RunDetail;
  now: number;
  /** Room for columns: the full screen rather than the sidebar. */
  wide: boolean;
  onFocusAgent?(terminalId: string): void;
}

const memberOf = (run: RunDetail, agentId: string | null) => (agentId ? run.members.find((member) => member.agentId === agentId) : undefined);


/** A member as a clickable name with its state dot. */
function MemberTag({ run, agentId, fallback, onFocusAgent }: { run: RunDetail; agentId: string | null; fallback?: string | null; onFocusAgent?(id: string): void }) {
  const member = memberOf(run, agentId);
  if (!member) return fallback ? <PartyTag name={agentId === "lead" ? t("flow.lead") : fallback} /> : null;
  const { tone, pulse } = memberTone(member, member.live);
  return <PartyTag name={member.title} tone={tone} pulse={pulse} onClick={onFocusAgent ? () => onFocusAgent(member.agentId) : undefined} />;
}

function Callout({ icon, tone, children }: { icon: string; tone: string; children: ReactNode }) {
  return (
    <div className="r-callout" style={{ "--tone": tone } as CSSProperties}>
      <Icon name={icon} size={15} />
      <div className="grow">{children}</div>
    </div>
  );
}

/** A panel sliding in from the right, over the page; Escape or a click outside closes it. */
function Drawer({ title, onClose, children }: { title: ReactNode; onClose(): void; children: ReactNode }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="r-drawer-back" onClick={onClose}>
      <aside className="r-drawer" onClick={(event) => event.stopPropagation()} role="dialog">
        <header className="r-drawer-head">
          <div className="grow">{title}</div>
          <Button icon="x" variant="ghost" title={t("report.close")} onClick={onClose} />
        </header>
        <div className="r-drawer-body">{children}</div>
      </aside>
    </div>
  );
}

/** Small label-and-value pairs in a row. */


function FileList({ files }: { files: readonly string[] }) {
  return (
    <div className="r-files">
      {files.map((file) => <span key={file} className="r-file mono"><Icon name="file" size={11} />{file}</span>)}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Team mode









/** The shared task board: a Kanban board when wide, the same columns stacked in the sidebar. */




const KIND_TONE: Record<string, string> = { brief: "var(--c-brief)", update: "var(--info)", finding: "var(--warn)", question: "var(--c-plans)", answer: "var(--c-board)", done: "var(--ok)", note: "var(--muted-fg)" };
const AUTHOR_TONES = ["#60a5fa", "#f472b6", "#34d399", "#f5a524", "#a78bfa", "#22d3ee", "#e879f9", "#84cc16"];
const kindName = (kind: string) => t(`report.kind.${kind}`) === `report.kind.${kind}` ? kind : t(`report.kind.${kind}`);
const initials = (name: string) => name.replace(/#.*$/, "").slice(0, 2).toUpperCase();

/** The team board as a conversation, oldest first, with each reader's inbox beside it. */
export function BoardPage({ run, now, wide, onFocusAgent }: PageProps) {
  const [kind, setKind] = useState<string | null>(null);
  const [earlier, setEarlier] = useState(false);
  const kinds = [...new Set(run.posts.map((post) => post.kind))];
  const filtered = run.posts.filter((post) => kind === null || post.kind === kind);
  const limit = 40;
  const posts = wide || earlier ? filtered : filtered.slice(-limit);
  const last = run.posts.at(-1)?.seq ?? 0;
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  // Stay at the newest post while the reader hasn't scrolled up.
  useLayoutEffect(() => {
    const node = scroller.current;
    if (node && stuck.current) node.scrollTop = node.scrollHeight;
  }, [posts.length, wide, kind]);

  const readers = [
    { id: "lead", title: t("flow.lead"), readSeq: run.leadReadSeq, inboxSeq: null as number | null, tone: "var(--lead)" },
    ...run.members.filter((member) => !member.retired).map((member) => ({ id: member.agentId, title: member.title, readSeq: member.readSeq, inboxSeq: member.inboxSeq, tone: memberTone(member, member.live).tone })),
  ];
  const authorTone = (agentId: string, author: string) => {
    if (author === "lead") return "var(--lead)";
    const index = run.members.findIndex((member) => member.agentId === agentId);
    return AUTHOR_TONES[(index < 0 ? 0 : index) % AUTHOR_TONES.length]!;
  };

  const filters = (
    <div className="r-chips">
      <Chip on={kind === null} onClick={() => setKind(null)}>{t("flow.filterAll")} {run.posts.length}</Chip>
      {kinds.map((entry) => (
        <Chip key={entry} on={kind === entry} color={KIND_TONE[entry]} onClick={() => setKind(kind === entry ? null : entry)}>
          {kindName(entry)} {run.posts.filter((post) => post.kind === entry).length}
        </Chip>
      ))}
    </div>
  );
  const inbox = (
    <section className="r-panel">
      <SectionTitle icon="inbox">{t("flow.board.inbox")}</SectionTitle>
      <div className="r-inbox">
        {readers.map((reader) => {
          const read = last ? Math.min(reader.readSeq, last) / last : 0;
          const delivered = last && reader.inboxSeq !== null ? Math.min(Math.max(reader.inboxSeq, reader.readSeq), last) / last : read;
          const unread = Math.max(0, last - reader.readSeq);
          return (
            <div key={reader.id} className="r-inbox-row">
              <div className="row between">
                {reader.id === "lead" ? <PartyTag name={reader.title} tone={reader.tone} /> : <MemberTag run={run} agentId={reader.id} onFocusAgent={onFocusAgent} />}
                <span className={`tiny ${unread ? "warn" : "muted"}`}>{unread ? t("flow.board.unread", { count: unread }) : <Icon name="check" size={11} />}</span>
              </div>
              <div className="r-inbox-bar" title={reader.inboxSeq !== null ? t("report.deliveredUpTo", { seq: reader.inboxSeq }) : undefined}>
                <span className="delivered" style={{ width: `${Math.round(delivered * 100)}%` }} />
                <span className="read" style={{ width: `${Math.round(read * 100)}%` }} />
              </div>
              <div className="tiny muted">{t("flow.board.readUpTo", { seq: reader.readSeq })}{reader.inboxSeq !== null ? ` · ${t("report.deliveredUpTo", { seq: reader.inboxSeq })}` : ""}</div>
            </div>
          );
        })}
      </div>
    </section>
  );

  const timeline = (
    <div
      ref={scroller}
      className={`r-timeline${wide ? " scroll" : ""}`}
      onScroll={(event) => {
        const node = event.currentTarget;
        stuck.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
      }}
    >
      {!wide && !earlier && filtered.length > limit ? <button type="button" className="r-link center" onClick={() => setEarlier(true)}>{t("report.showEarlier", { count: filtered.length - limit })}</button> : null}
      {!posts.length ? <Empty icon="messages">{t("flow.board.none")}</Empty> : null}
      {posts.map((post, index) => {
        const lead = post.author === "lead";
        const poster = run.members.find((member) => member.agentId === post.agentId);
        const author = lead ? t("flow.lead") : poster?.title ?? post.author;
        const newRound = index === 0 || posts[index - 1]!.round !== post.round;
        const tone = authorTone(post.agentId, post.author);
        return (
          <div key={post.seq} className="r-post-wrap">
            {newRound ? <div className="r-round-divider"><span>{run.mode === "team" ? t("session.round", { round: post.round, rounds: run.rounds }) : t("session.batch", { round: post.round })}</span></div> : null}
            <div className={`r-post${lead ? " lead" : ""}${post.kind === "brief" ? " brief" : ""}`} style={tint(KIND_TONE[post.kind] ?? "var(--muted-fg)")}>
              <span className="r-avatar" style={{ "--tone": tone } as CSSProperties} title={author}>
                {lead ? <Icon name="crown" size={13} /> : poster?.agent ? <AgentAvatar agent={poster.agent} model={poster.model} size={28} /> : initials(author)}
              </span>
              <div className="r-bubble">
                <div className="r-post-head">
                  <b className="ellipsis">{author}</b>
                  <span className="r-kind">{kindName(post.kind)}</span>
                  {post.to.length ? <span className="r-post-to ellipsis"><Icon name="send" size={10} /> {post.to.map((to) => partyName(to, run.members)).join(", ")}</span> : null}
                  <span className="grow" />
                  <span className="r-post-seq" title={new Date(post.at).toLocaleString()}>#{post.seq} · {agoText(post.at, now)}</span>
                </div>
                <LongText text={post.text} lines={post.kind === "brief" ? 6 : 12} />
                {post.files.length ? <FileList files={post.files} /> : null}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  if (wide) {
    return (
      <div className="r-board">
        <div className="r-board-main">{timeline}</div>
        <aside className="r-board-aside">
          <section className="r-panel">
            <SectionTitle icon="filter">{t("report.kinds")}</SectionTitle>
            {filters}
          </section>
          {inbox}
        </aside>
      </div>
    );
  }
  return (
    <div className="stack" style={{ "--gap": "12px" } as CSSProperties}>
      {filters}
      {timeline}
      {inbox}
    </div>
  );
}



export function BriefPage({ run }: PageProps) {
  const brief = run.brief;
  if (!brief) return <Empty icon="file-text">{t("flow.brief.none")}</Empty>;
  const sentTo = [...new Set(run.events.filter((event) => event.component === "brief" && event.action === "deliver").flatMap((event) => event.to))];
  return (
    <article className="r-brief">
      <h2 className="r-brief-title">{brief.title}</h2>
      <div className="r-brief-goal">
        <div className="r-field-label">{t("flow.brief.goal")}</div>
        <div className="r-text">{brief.goal}</div>
      </div>
      <BriefLists brief={brief} />
      {brief.userConfirmation ? (
        <div className="r-quote">
          <div className="r-field-label">{t("flow.brief.confirmation")}</div>
          <div className="r-text">“{brief.userConfirmation}”</div>
        </div>
      ) : null}
      {sentTo.length ? (
        <div className="r-brief-sent">
          <span className="r-field-label">{t("report.briefSentTo")}</span>
          {sentTo.map((party) => <MemberTag key={party} run={run} agentId={party} fallback={partyName(party, run.members)} />)}
        </div>
      ) : null}
    </article>
  );
}

function BriefLists({ brief }: { brief: { requirements: string[]; acceptance: string[]; constraints: string[]; outOfScope: string[] } }) {
  const sections = [
    ["flow.brief.requirements", brief.requirements, "check"],
    ["flow.brief.acceptance", brief.acceptance, "check-circle"],
    ["flow.brief.constraints", brief.constraints, "lock"],
    ["flow.brief.outOfScope", brief.outOfScope, "x"],
  ] as const;
  return (
    <div className="r-brief-grid">
      {sections.filter(([, items]) => items.length).map(([key, items, icon]) => (
        <section key={key} className="r-brief-list">
          <div className="r-field-label"><Icon name={icon} size={12} /> {t(key)} <span className="muted">{items.length}</span></div>
          <Bullets items={items} />
        </section>
      ))}
    </div>
  );
}

/** The brief and task plan the lead showed the user, waiting for the user's confirmation. */
export function PendingBrief({ pending, now }: { pending: PendingBriefView; now: number }) {
  return (
    <div className="r-pending-body">
      <div className="tiny muted">{t("flow.brief.pendingHint")} · {agoText(pending.at, now)}</div>
      <div className="r-brief-title small">{pending.brief.title}</div>
      <Field label={t("flow.brief.goal")}>{pending.brief.goal}</Field>
      <BriefLists brief={pending.brief} />
      {pending.tasks.length ? (
        <Field label={t("flow.brief.plannedTasks")}>
          <ol className="r-plan-list">
            {pending.tasks.map((task, index) => (
              <li key={index}>
                {task.title} <span className="muted">({task.role ?? t("session.anyone")}){task.after.length ? ` · ${t("session.waitsFor", { ids: task.after.join(", ") })}` : ""}</span>
              </li>
            ))}
          </ol>
        </Field>
      ) : null}
      <div className="tiny muted">
        {t("flow.brief.roles")}: {pending.roles.join(", ")} · {t("flow.brief.rounds")}: {pending.rounds}{pending.planApproval ? ` · ${t("flow.brief.planApproval")}` : ""}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Delegation mode

const batchLabel = (batch: Batch) => (batch.followUp ? `${t("flow.split.batch", { round: batch.round })} · ${t("flow.split.followUp")}` : t("flow.split.batch", { round: batch.round }));
/** When a member's latest report came in, from the data flow. */
const reportAt = (run: RunDetail, agentId: string, after?: string) => [...run.events].reverse().find((event) => event.component === "reports" && event.action === "report" && event.from === agentId && (!after || event.at >= after))?.at;
/** The member's runtime: its agent and model, or what the plugin noted when it started the member's context. */
const runtimeOf = (run: RunDetail, member: RunMember) => {
  if (member.agent) return member.model ? `${member.agent}/${member.model}` : member.agent;
  return run.events.find((event) => event.component === "contexts" && event.action === "start" && event.to.includes(member.agentId))?.note || null;
};



/** Delegation, step 1: each split of a request into packets, with why delegation and the overlap check. */


/** Delegation, step 2: each sub-agent's own context, holding only the packets it was given. */


/** Delegation, step 3: what each sub-agent reported back, and how long its packet took. */
export function ReportsPage({ run, now, wide, onFocusAgent }: PageProps) {
  if (!run.members.length) return <Empty icon="inbox">{t("flow.contexts.none")}</Empty>;
  return (
    <div className="stack" style={{ "--gap": "12px" } as CSSProperties}>
      {run.members.map((member) => {
        const at = reportAt(run, member.agentId, member.dispatchedAt);
        const busy = member.state === "working" || member.state === "attention";
        const { tone, pulse } = memberTone(member, member.live);
        const status = busy ? { text: t("flow.reports.working"), tone: TONE.working } : member.collected ? { text: t("flow.reports.collected"), tone: TONE.done } : { text: t("flow.reports.waiting"), tone: "var(--c-reports)" };
        return (
          <article key={member.agentId} className={`r-rcard${member.retired ? " retired" : ""}`} style={tint(tone)}>
            <header className="r-rcard-head">
              <PartyTag name={member.title} tone={tone} pulse={pulse} onClick={onFocusAgent ? () => onFocusAgent(member.agentId) : undefined} />
              <span className="tiny muted">{member.role}</span>
              <span className="grow" />
              {at ? <span className="tiny muted"><Icon name="timer" size={11} /> {t("flow.took", { time: durationText(Date.parse(at) - Date.parse(member.dispatchedAt)) })}</span> : busy ? <span className="tiny muted"><Icon name="timer" size={11} /> {durationText(now - Date.parse(member.dispatchedAt))}</span> : null}
              <Badge tone={status.tone}>{status.text}</Badge>
            </header>
            <div className={wide ? "r-two" : "stack"}>
              {member.task ? <Field label={t("flow.reports.task")}><LongText text={member.task} lines={wide ? 9 : 5} /></Field> : null}
              <Field label={t("flow.reports.result")}>
                {member.result ? <LongText text={member.result} lines={wide ? 9 : 6} /> : <div className="r-empty-line">{busy ? t("flow.reports.working") : t("report.noResult")}</div>}
              </Field>
            </div>
          </article>
        );
      })}
    </div>
  );
}

/** Delegation, step 4: the lead's summary of each batch, how long the batch took, and its slowest packet. */
export function SummaryPage({ run, now }: PageProps) {
  return (
    <div className="stack" style={{ "--gap": "12px" } as CSSProperties}>
      <Callout icon="alert" tone={TONE.working}>{t("flow.summaryPage.noCheck")}</Callout>
      {!run.batches.length ? <Empty icon="merge">{t("flow.summaryPage.none")}</Empty> : null}
      {[...run.batches].reverse().map((batch) => {
        const owners = new Set(batch.taskIds.map((id) => run.tasks.find((task) => task.id === id)?.owner).filter((owner): owner is string => !!owner));
        const members = run.members.filter((member) => owners.has(member.agentId));
        const reported = members.filter((member) => member.state === "done" || member.state === "failed").length;
        const collected = members.filter((member) => member.collected).length;
        const timings = members.map((member) => ({ member, at: reportAt(run, member.agentId, batch.at) })).filter((entry): entry is { member: RunMember; at: string } => !!entry.at);
        const slowest = timings.sort((a, b) => b.at.localeCompare(a.at))[0];
        return (
          <article key={`${batch.round}-${batch.at}`} className="r-batch" style={tint("var(--c-summary)")}>
            <header className="r-batch-head">
              <span className="r-batch-no">{batchLabel(batch)}</span>
              <span className="r-batch-title grow">{batch.title}</span>
              {batch.summaryAt ? <Badge tone={TONE.done}><Icon name="check" size={11} />{t("flow.summaryPage.done", { ago: agoText(batch.summaryAt, now) })}</Badge> : <Badge tone="var(--c-summary)"><Icon name="hourglass" size={11} />{t("flow.summary.summaryWaiting")}</Badge>}
            </header>
            <div className="r-stats">
              <div className="r-stat">
                <span className="r-stat-num">{batch.summaryAt ? durationText(Date.parse(batch.summaryAt) - Date.parse(batch.at)) : "–"}</span>
                <span className="r-stat-label">{t("report.metricLatency")}</span>
              </div>
              <div className="r-stat">
                <span className="r-stat-num">{slowest ? durationText(Date.parse(slowest.at) - Date.parse(batch.at)) : "–"}</span>
                <span className="r-stat-label">{slowest ? t("report.metricSlowest", { member: slowest.member.title }) : t("report.metricSlowestNone")}</span>
              </div>
              <div className="r-stat">
                <span className="r-stat-num">{reported}/{members.length}</span>
                <span className="r-stat-label">{t("report.metricReported")}</span>
              </div>
              <div className="r-stat">
                <span className="r-stat-num">{collected}/{members.length}</span>
                <span className="r-stat-label">{t("report.metricCollected")}</span>
              </div>
            </div>
            {batch.summary ? (
              <Field label={t("flow.component.summary")}><LongText text={batch.summary} lines={16} /></Field>
            ) : (
              <div className="r-empty-line">{t("flow.summaryPage.waiting", { reported, total: members.length, collected })}</div>
            )}
          </article>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// CI

/** One required check as a chip: its state, a link to its run, and how long it ran or has been running. */
function CheckChip({ check, now }: { check: PrCiView["checks"][number]; now: number }) {
  const tone = BUCKET_TONE[check.bucket];
  const time = checkTime(check, now);
  const body = (
    <>
      {check.bucket === "pending" ? <Dot tone={tone} live /> : check.bucket === "pass" ? <Icon name="check" size={11} /> : check.bucket === "fail" || check.bucket === "cancel" ? <Icon name="x" size={11} /> : <Dot tone={tone} />}
      <span className="ellipsis">{check.name}</span>
      {time !== null ? <span className="r-check-time">{durationText(time)}</span> : null}
    </>
  );
  const title = `${check.name}: ${t(`ci.bucket.${check.bucket}`)}`;
  return check.link ? <ExtLink url={check.link} className="r-check" title={title} style={{ "--tone": tone } as CSSProperties}>{body}</ExtLink> : <span className="r-check" title={title} style={{ "--tone": tone } as CSSProperties}>{body}</span>;
}

/** CI: one card per member PR, with the required checks of its head commit, what waits or failed, and who must merge. */
export function CiPage({ run, now, onFocusAgent }: PageProps) {
  const rows = run.members.flatMap((member) => (member.pr || member.ciError ? [{ member, pr: member.pr }] : []));
  if (!rows.length) return <Empty icon="git-pull-request">{t("ci.none")}</Empty>;
  return (
    <div className="stack" style={{ "--gap": "12px" } as CSSProperties}>
      {rows.map(({ member, pr }) => {
        const { tone, pulse } = memberTone(member, member.live);
        // A member whose PR can't be followed and has none yet gets a card with the reason alone.
        if (!pr) {
          return (
            <article key={member.agentId} className={`r-rcard${member.retired ? " retired" : ""}`} style={tint(TONE.working)}>
              <header className="r-rcard-head"><PartyTag name={member.title} tone={tone} pulse={pulse} onClick={onFocusAgent ? () => onFocusAgent(member.agentId) : undefined} /></header>
              <Callout icon="alert" tone={TONE.working}>{t("ci.error", { error: member.ciError ?? "" })}</Callout>
            </article>
          );
        }
        const failure = pr.failure;
        const open = pr.state === "open";
        return (
          <article key={member.agentId} className={`r-rcard${member.retired ? " retired" : ""}`} style={tint(STATUS_TONE[prStatus(pr)])}>
            <header className="r-rcard-head">
              <PartyTag name={member.title} tone={tone} pulse={pulse} onClick={onFocusAgent ? () => onFocusAgent(member.agentId) : undefined} />
              <ExtLink url={pr.url} className="r-pr-no" title={`${pr.repo} · ${t("ci.open")}`}><Icon name="git-pull-request" size={12} />#{pr.number}<Icon name="external" size={11} /></ExtLink>
              <span className="tiny mono muted" title={pr.headSha}>{t("ci.head", { sha: pr.headSha.slice(0, 7) })}</span>
              <span className="grow" />
              {pr.reran ? <Badge tone="var(--info)"><Icon name="refresh" size={11} />{t("ci.reran")}</Badge> : null}
              <Badge tone={open && !pr.draft ? TONE.idle : STATUS_TONE[prStatus(pr)]}>{t(`ci.state.${open && pr.draft ? "draft" : pr.state}`)}</Badge>
              {open ? <StatusChip pr={pr} /> : null}
            </header>
            {pr.checks.length ? <div className="r-checks">{pr.checks.map((check) => <CheckChip key={check.name} check={check} now={now} />)}</div> : <div className="r-empty-line">{t("ci.noChecks")}</div>}
            {open && pr.verdict === "pending" && pr.queue ? <Callout icon="hourglass" tone={TONE.working}>{t("ci.queue", { reason: pr.queue })}</Callout> : null}
            {open && failure ? (
              <Callout icon="alert" tone={pr.verdict === "infra" ? "var(--info)" : TONE.attention}>
                <ExtLink url={failure.link}>{failure.step ? t("ci.failedStep", { job: failure.job, step: failure.step }) : t("ci.failedIn", { job: failure.job })}</ExtLink>
                {pr.reran ? <div className="tiny muted">{t("ci.rerunHint")}</div> : null}
              </Callout>
            ) : null}
            {member.ciError ? <Callout icon="alert" tone={TONE.working}>{t("ci.error", { error: member.ciError })}</Callout> : null}
            {open && pr.humanMerge ? (
              <Callout icon="user" tone={TONE.working}>
                <b>{t("ci.humanMerge")}</b>
                <Bullets items={pr.humanMerge} />
              </Callout>
            ) : null}
            <div className="tiny muted">{t("ci.checked", { ago: agoText(pr.checkedAt, now) })}</div>
          </article>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// All flows

const PARTY_ORDER = (party: string) => (party === "user" ? 0 : party === "lead" ? 1 : party === "plugin" ? 3 : 2);

/** Who wrote into and received from each component, as a table. */
function FlowMatrix({ run, components, focus, onFocus }: { run: RunDetail; components: RunComponent[]; focus: RunComponent | null; onFocus(component: RunComponent | null): void }) {
  const totals = flowTotals(run.events);
  const parties = [...totals.keys()].sort((a, b) => PARTY_ORDER(a) - PARTY_ORDER(b) || run.members.findIndex((member) => member.agentId === a) - run.members.findIndex((member) => member.agentId === b));
  const max = Math.max(1, ...[...totals.values()].flatMap((row) => [...row.values()].map((cell) => cell.in + cell.out)));
  if (!parties.length) return null;
  return (
    <section className="r-panel">
      <SectionTitle icon="users" right={<span className="tiny muted">{t("report.matrixHint")}</span>}>{t("flow.usage")}</SectionTitle>
      <div className="r-matrix-wrap">
        <table className="r-matrix">
          <thead>
            <tr>
              <th />
              {components.map((component) => (
                <th key={component} className={focus === component ? "on" : ""} style={tint(componentColor(component))}>
                  <button type="button" onClick={() => onFocus(focus === component ? null : component)}>
                    <span className="r-ctile tiny"><Icon name={COMPONENT_ICON[component]} size={11} /></span>
                    <span>{componentName(component, run.mode)}</span>
                  </button>
                </th>
              ))}
              <th className="total">{t("report.total")}</th>
            </tr>
          </thead>
          <tbody>
            {parties.map((party) => {
              const row = totals.get(party)!;
              const sum = [...row.values()].reduce((acc, cell) => ({ in: acc.in + cell.in, out: acc.out + cell.out }), { in: 0, out: 0 });
              const member = memberOf(run, party);
              return (
                <tr key={party}>
                  <th className="party">{member ? <PartyTag name={member.title} tone={memberTone(member, member.live).tone} /> : <PartyTag name={partyName(party, run.members)} />}</th>
                  {components.map((component) => {
                    const cell = row.get(component);
                    const weight = cell ? (cell.in + cell.out) / max : 0;
                    return (
                      <td key={component} className={focus && focus !== component ? "dim" : ""} style={{ ...tint(componentColor(component)), "--w": `${Math.round(10 + weight * 45)}%` } as CSSProperties}>
                        {cell ? (
                          <span className="r-cell">
                            {cell.in ? <span title={t("flow.wrote", { count: cell.in })}>→{cell.in}</span> : null}
                            {cell.out ? <span title={t("flow.got", { count: cell.out })}>←{cell.out}</span> : null}
                          </span>
                        ) : <span className="r-cell none">·</span>}
                      </td>
                    );
                  })}
                  <td className="total"><span className="r-cell plain">→{sum.in} ←{sum.out}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function FlowPage({ run, now, wide }: PageProps) {
  const [component, setComponent] = useState<RunComponent | null>(null);
  const components = componentsOfRun(run);
  const events = run.events.filter((event) => component === null || event.component === component);
  return (
    <div className="stack" style={{ "--gap": "12px" } as CSSProperties}>
      <div className="r-chips">
        <Chip on={component === null} onClick={() => setComponent(null)}>{t("flow.filterAll")} {run.events.length}</Chip>
        {components.map((entry) => (
          <Chip key={entry} on={component === entry} color={componentColor(entry)} onClick={() => setComponent(component === entry ? null : entry)}>
            {componentName(entry, run.mode)} {run.events.filter((event) => event.component === entry).length}
          </Chip>
        ))}
      </div>
      {wide ? <FlowMatrix run={run} components={components} focus={component} onFocus={setComponent} /> : <Usage events={events} members={run.members} />}
      <History events={events} members={run.members} mode={run.mode} now={now} title={t("flow.allTitle")} limit={wide ? 60 : 30} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

/** A component's page: what it is, its content, who uses it and its history. */

