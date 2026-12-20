// Presets: the commission kinds, as cards (the foreman, the hands and their models, the mode, and what keeps one from
// starting), the stored ones first, then each project's. Start… takes a card to Start. In Orca's sidebar a preset is
// also edited (as JSON in Orca's editor, checked when saved), copied into the project in focus, renamed or deleted, and
// an agent can draft a new one; those need Orca, so a browser shows where to find them.
import { useState } from "react";
import type { PresetCard, PresetsView } from "../../shared/presets-view";
import type { AppState } from "../../shared/views";
import { t } from "../i18n";
import { ProviderMark } from "../kit";
import { call } from "../orca";
import type { Place } from "./counter";
import { plainProblem, type ProblemField, type ProblemShape, type ProblemWho } from "./preset-problem";
import { routeOf } from "./route";
import { Sketch } from "./states";
import { useRead } from "./use-read";

const FIELD: Record<ProblemField, () => string> = {
  agent: () => t("presets.field.agent"),
  model: () => t("presets.field.model"),
  effort: () => t("presets.field.effort"),
  surface: () => t("presets.field.surface"),
  name: () => t("presets.field.name"),
  folders: () => t("presets.field.folders"),
  folder: () => t("presets.field.folder"),
  instructions: () => t("presets.field.instructions"),
  notes: () => t("presets.field.notes"),
  goal: () => t("presets.field.goal"),
  mode: () => t("presets.field.mode"),
  language: () => t("presets.field.language"),
  roles: () => t("presets.field.roles"),
  candidates: () => t("presets.field.candidates"),
  lead: () => t("presets.field.lead"),
};
const SHAPE: Record<ProblemShape, () => string> = {
  string: () => t("presets.shape.string"),
  array: () => t("presets.shape.array"),
  object: () => t("presets.shape.object"),
  number: () => t("presets.shape.number"),
  boolean: () => t("presets.shape.boolean"),
};
const whoOf = (who: ProblemWho) =>
  who.kind === "preset" ? t("presets.who.preset") : who.kind === "foreman" ? t("presets.who.foreman") : who.kind === "role" ? t("presets.who.role", { n: who.n }) : t("presets.who.candidate", { n: who.n });

/** A preset file's problem as a sentence; one this can't word stays as the schema wrote it. */
export function problemText(raw: string): string {
  const plain = plainProblem(raw);
  if (!plain) return raw;
  switch (plain.kind) {
    case "missing": return t("presets.problem.missing", { who: whoOf(plain.who), field: FIELD[plain.field]() });
    case "empty": return t("presets.problem.empty", { who: whoOf(plain.who), field: FIELD[plain.field]() });
    case "type": return plain.field
      ? t("presets.problem.type", { who: whoOf(plain.who), field: FIELD[plain.field](), shape: SHAPE[plain.shape]() })
      : t("presets.problem.typeWhole", { who: whoOf(plain.who), shape: SHAPE[plain.shape]() });
    case "option": return t("presets.problem.option", { who: whoOf(plain.who), field: FIELD[plain.field](), options: plain.options });
    case "version": return t("presets.problem.version");
    case "noHands": return t("presets.problem.noHands");
    case "dupRole": return t("presets.problem.dupRole", { name: plain.name });
    case "dupCandidate": return t("presets.problem.dupCandidate", { name: plain.name });
    case "candidateIsRole": return t("presets.problem.candidateIsRole", { name: plain.name });
    case "json": return t("presets.problem.json", { detail: plain.detail });
    case "unreadable": return t("presets.problem.unreadable", { file: plain.file, reason: plain.reason });
  }
}

/** One problem: the sentence, with the schema's own text kept as a tooltip for whoever edits the file. */
export function Problem({ raw, as: Tag = "li" }: { raw: string; as?: "li" | "span" }) {
  const text = problemText(raw);
  return <Tag className="s-failed" title={text === raw ? undefined : raw}>{text}</Tag>;
}

export type SidebarPresets = { state: AppState; refresh(): void };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The checkout a project preset is read from and written to: the project's own, also when a worktree of it is in
 *  focus (the cards are read from the project's checkout, so a copy written into a worktree would not show). */
export const projectRootOf = (focused: AppState["focused"]): string | null => focused?.projectPath ?? focused?.path ?? null;

/** What a preset card offers in Orca's sidebar: edit, copy into the project in focus, rename, delete; open for a
 *  project's own file. Each says why when Orca refuses. */
function CardActions({ card, sidebar, onChanged }: { card: PresetCard; sidebar: SidebarPresets; onChanged(): void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const focused = sidebar.state.focused;
  const root = projectRootOf(focused);
  const report = (promise: Promise<{ ok?: boolean; opened?: boolean; error?: string } | void>, after?: () => void) => {
    setProblem(null);
    promise.then((result) => {
      if (result && (result.ok === false || result.opened === false)) setProblem(result.error ?? t("shop.openFailed"));
      else after?.();
    }, (error: unknown) => setProblem(errorText(error)));
  };
  if (card.kind === "project") {
    const path = card.project === focused?.projectName ? root : sidebar.state.projects.find((entry) => entry.name === card.project)?.path;
    return (
      <div className="s-acts">
        {path && card.file ? <button type="button" className="s-link" onClick={() => report(call("openTeamFile", { root: path, file: card.file! }))}>{t("presets.open")}</button> : null}
        {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      </div>
    );
  }
  // An entry this version can't read has no team to edit, copy or rename: it can only go, and only when it has an id.
  const id = card.id;
  if (!id) return problem ? <p className="s-failed" role="alert">{problem}</p> : null;
  if (renaming !== null) {
    const save = () => report(
      call("renamePreset", { id, name: renaming }).then((result) => {
        if (result.ok) return { ok: true };
        // Deleted meanwhile (from the CLI or another window): say so, and let the card go.
        if (result.error === "missing") onChanged();
        return { ok: false, error: result.error === "taken" ? t("presets.renameTaken", { name: renaming.trim() }) : result.error === "missing" ? t("presets.gone") : t("presets.renameEmpty") };
      }),
      () => { setRenaming(null); onChanged(); },
    );
    return (
      <div className="s-confirm">
        <input className="s-input" autoFocus value={renaming} aria-label={t("presets.rename")} onChange={(event) => setRenaming(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") save(); if (event.key === "Escape") setRenaming(null); }} />
        <button type="button" className="s-btn sm" disabled={!renaming.trim()} onClick={save}>{t("presets.renameSave")}</button>
        <button type="button" className="s-btn sm" onClick={() => setRenaming(null)}>{t("shop.cancel")}</button>
        {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      </div>
    );
  }
  if (deleting) {
    return (
      <div className="s-confirm">
        <span>{t("presets.deleteAsk", { name: card.name })}</span>
        {/* Deleted meanwhile (from the CLI or another window) is deleted all the same. */}
        <button type="button" className="s-btn danger sm" onClick={() => report(call("deletePreset", { id }).then((result) => (result.ok || result.error === "missing" ? { ok: true } : result)), () => { setDeleting(false); onChanged(); })}>{t("presets.delete")}</button>
        <button type="button" className="s-btn sm" onClick={() => setDeleting(false)}>{t("shop.cancel")}</button>
        {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      </div>
    );
  }
  if (card.unreadable) {
    return (
      <div className="s-acts">
        <button type="button" className="s-link quiet" onClick={() => setDeleting(true)}>{t("presets.delete")}</button>
        {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      </div>
    );
  }
  return (
    <div className="s-acts">
      {focused?.path ? <button type="button" className="s-link" title={t("presets.editHint")} onClick={() => report(call("editPreset", { id, root: focused.path! }))}>{t("presets.edit")}</button> : null}
      {root ? (
        <button
          type="button"
          className="s-link"
          onClick={() => {
            setProblem(null);
            // The file is written even when Orca can't open it: still a copy, so the cards refresh either way.
            call("createTeam", { root, name: card.name, presetId: id }).then((result) => {
              if (result.error === "missing") setProblem(t("presets.gone"));
              else if (!result.opened) setProblem(t("presets.copiedClosed", { error: result.error ?? "" }));
              onChanged();
            }, (error: unknown) => setProblem(errorText(error)));
          }}
        >
          {t("presets.copy", { project: focused?.projectName ?? focused?.name ?? "" })}
        </button>
      ) : null}
      <button type="button" className="s-link" onClick={() => setRenaming(card.name)}>{t("presets.rename")}</button>
      <button type="button" className="s-link quiet" onClick={() => setDeleting(true)}>{t("presets.delete")}</button>
      {!root ? <span className="s-note">{t("presets.needWorkspace")}</span> : null}
      {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
    </div>
  );
}

function Card({ card, place, sidebar, onStart, onChanged }: { card: PresetCard; place: Place; sidebar?: SidebarPresets; onStart(key: string): void; onChanged(): void }) {
  // An entry with nothing read has no mode, foreman or hands to show: its name, why, and delete or open the file.
  if (card.unreadable) {
    return (
      <article className="s-preset" aria-label={card.name}>
        <div className="s-preset-head"><b>{card.name}</b></div>
        <ul className="s-preset-problems">{card.problems.map((problem) => <Problem key={problem} raw={problem} />)}</ul>
        {sidebar ? <CardActions card={card} sidebar={sidebar} onChanged={onChanged} /> : null}
      </article>
    );
  }
  return (
    <article className="s-preset" aria-label={card.name}>
      <div className="s-preset-head">
        <b>{card.name}</b>
        <span className="s-chip">{t(`presets.mode.${card.mode}`)}</span>
      </div>
      {card.goal ? <p className="s-preset-goal">{card.goal}</p> : null}
      <div className="s-preset-who">
        <ProviderMark agent={card.foreman.agent} model={card.foreman.model} className="s-preset-mark" />
        <span>{t("presets.foreman", { who: [card.foreman.agent, card.foreman.model, card.foreman.effort].filter(Boolean).join(" ") })}</span>
      </div>
      {card.hands.length ? (
        <ul className="s-preset-hands">
          {card.hands.map((hand) => (
            <li key={hand.name}>
              <ProviderMark agent={hand.agent} model={hand.model} className="s-preset-mark" />
              <span><b>{hand.name}</b> · {[hand.agent, hand.model].filter(Boolean).join(" ")}{hand.fixed ? ` · ${t("presets.fixed")}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : <p className="s-note">{t("presets.noHands")}</p>}
      {card.problems.length ? <ul className="s-preset-problems">{card.problems.map((problem) => <Problem key={problem} raw={problem} />)}</ul> : null}
      <div className="s-acts">
        {card.problems.length ? null : place === "panel" || sidebar ? (
          <button type="button" className="s-btn sm" onClick={() => onStart(card.key)}>{t("presets.start")}</button>
        ) : <a className="s-btn sm" href={`${routeOf(location.pathname).base}start?preset=${encodeURIComponent(card.key)}`}>{t("presets.start")}</a>}
      </div>
      {sidebar ? <CardActions card={card} sidebar={sidebar} onChanged={onChanged} /> : null}
    </article>
  );
}

/** An agent drafts a preset into the project in focus, from a goal; it shows up as a project preset when done. */
function Draft({ sidebar }: { sidebar: SidebarPresets }) {
  const root = projectRootOf(sidebar.state.focused);
  const [goal, setGoal] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!root) return null;
  const go = () => {
    setBusy(true);
    setProblem(null);
    call("planTeam", { root, goal, name: name.trim() || "preset" })
      .then(() => { setGoal(""); setName(""); sidebar.refresh(); }, (error: unknown) => setProblem(errorText(error)))
      .finally(() => setBusy(false));
  };
  return (
    <section className="s-draft" aria-labelledby="s-draft">
      <h3 id="s-draft" className="s-sub">{t("presets.draft")}</h3>
      <p className="s-note">{t("presets.draftHint", { project: sidebar.state.focused?.projectName ?? sidebar.state.focused?.name ?? "" })}</p>
      <textarea className="s-input" rows={2} value={goal} placeholder={t("presets.draftGoal")} onChange={(event) => setGoal(event.target.value)} />
      <div className="s-acts">
        <input className="s-input" value={name} placeholder={t("presets.draftName")} aria-label={t("presets.draftName")} onChange={(event) => setName(event.target.value)} />
        <button type="button" className="s-btn sm" disabled={busy || !goal.trim()} onClick={go}>{t("presets.draftGo")}</button>
      </div>
      {problem ? <p className="s-failed" role="alert">{problem}</p> : null}
      {sidebar.state.planners.map((job) => (
        <div key={job.terminalId} className="s-draft-job">
          <span className={job.status === "failed" ? "s-failed" : "s-note"}>{t(`presets.draft${job.status === "planning" ? "Running" : job.status === "done" ? "Done" : "Failed"}`, { file: job.file.split("/").pop() ?? job.file })}</span>
          <button
            type="button"
            className="s-link"
            onClick={() => call("focus", { terminalId: job.terminalId }).then((result) => setProblem(result.ok ? null : result.error ?? t("shop.openFailed")), (error: unknown) => setProblem(errorText(error)))}
          >
            {t("shop.terminal")}
          </button>
        </div>
      ))}
    </section>
  );
}

export function Presets({ place, sidebar, onStart }: { place: Place; sidebar?: SidebarPresets; onStart?(key: string): void }) {
  const { value: view, error, load } = useRead<PresetsView>(() => call("presetCards", {}), 30_000);
  if (!view) {
    return error ? (
      <div className="s-error" role="alert"><span>{t("shop.loadFailed", { error })}</span><button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button></div>
    ) : <Sketch />;
  }
  const changed = () => {
    load();
    sidebar?.refresh();
  };
  const start = onStart ?? (() => undefined);
  const stored = view.presets.filter((card) => card.kind === "preset");
  const byProject = new Map<string, PresetCard[]>();
  for (const card of view.presets) if (card.kind === "project" && card.project) byProject.set(card.project, [...(byProject.get(card.project) ?? []), card]);
  return (
    <section className={`s-presets ${place}`} aria-labelledby="s-presets">
      <div className="s-title"><h2 id="s-presets">{t("presets.title")}</h2><span>{t("presets.hint")}</span></div>
      {error ? <p className="s-failed" role="alert">{t("shop.loadFailed", { error })}</p> : null}
      {!sidebar ? <p className="s-note">{t("presets.inOrca")}</p> : null}
      {stored.length ? <div className={`s-preset-grid ${place}`}>{stored.map((card) => <Card key={card.key} card={card} place={place} sidebar={sidebar} onStart={start} onChanged={changed} />)}</div> : <p className="s-empty">{t("presets.none")}</p>}
      {[...byProject].map(([project, cards]) => (
        <div key={project}>
          <h3 className="s-sub">{t("presets.ofProject", { project })}</h3>
          <div className={`s-preset-grid ${place}`}>{cards.map((card) => <Card key={card.key} card={card} place={place} sidebar={sidebar} onStart={start} onChanged={changed} />)}</div>
        </div>
      ))}
      {sidebar ? <Draft sidebar={sidebar} /> : null}
    </section>
  );
}
