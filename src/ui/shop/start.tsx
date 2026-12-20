// Start: a commission from a preset, in a project, with the master's request. The same screen in the sidebar, full
// screen and on the phone; starting asks first, naming the preset, the place and the mode, since it puts agents to
// work. In a browser it goes through `commission` (a project Orca knows, a preset card, the request); in Orca's sidebar
// "this workspace" starts in the checkout in focus through `start`, and an agent already running there can be made the
// foreman.
import { useEffect, useMemo, useState } from "react";
import { modeOfWord, type ModeWord, type PresetCard, type PresetsView } from "../../shared/presets-view";
import type { PromptLanguage } from "../../shared/modes";
import type { AppState, StartInput } from "../../shared/views";
import { t } from "../i18n";
import { ProviderMark } from "../kit";
import { call } from "../orca";
import type { Place } from "./counter";
import { routeOf } from "./route";
import { useRead } from "./use-read";

export type SidebarStart = { state: AppState; onStarted(leadId: string): void };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A worktree name from the request's first line, as git allows it. */
export function suggestedWorktree(request: string): string {
  return (request.trim().split("\n")[0] ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "commission";
}

/** One preset as a choice: its name, mode, foreman and hands, or why it can't start. */
export function PresetChoice({ card, on, onPick }: { card: PresetCard; on: boolean; onPick(): void }) {
  const blocked = card.problems.length > 0;
  return (
    <button type="button" className={`s-preset-pick${on ? " on" : ""}`} aria-pressed={on} disabled={blocked} onClick={onPick}>
      <span className="s-preset-head">
        <b>{card.name}</b>
        <span className="s-chip">{t(`presets.mode.${card.mode}`)}</span>
      </span>
      <span className="s-preset-who">
        <ProviderMark agent={card.foreman.agent} model={card.foreman.model} className="s-preset-mark" />
        <span>{t("presets.foreman", { who: [card.foreman.agent, card.foreman.model].filter(Boolean).join(" ") })}</span>
        <span>· {t("presets.hands", { count: card.hands.length })}</span>
      </span>
      {card.project ? <span className="s-note">{t("presets.inProject", { project: card.project })}</span> : null}
      {blocked ? <span className="s-failed">{card.problems[0]}</span> : null}
    </button>
  );
}

export function Start({ place, preset, sidebar }: { place: Place; preset?: string | null; sidebar?: SidebarStart }) {
  const { value: view, error: readError, load } = useRead<PresetsView>(() => call("presetCards", {}), 30_000);
  const focused = sidebar?.state.focused ?? null;
  const wanted = preset ?? (typeof location === "undefined" ? null : new URLSearchParams(location.search).get("preset"));
  const [picked, setPicked] = useState<string | null>(wanted);
  const [project, setProject] = useState<string | null>(null);
  const [where, setWhere] = useState<"here" | "worktree">("here");
  const [worktree, setWorktree] = useState("");
  const [request, setRequest] = useState("");
  const [mode, setMode] = useState<ModeWord | "preset">("preset");
  const [language, setLanguage] = useState<PromptLanguage | "auto">("auto");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (preset) setPicked(preset);
  }, [preset]);

  const cards = view?.presets ?? [];
  const startable = cards.filter((card) => !card.problems.length);
  const card = cards.find((entry) => entry.key === picked && !entry.problems.length) ?? startable[0] ?? null;
  // A project preset starts in its own project; else the sidebar's project in focus, else the first one.
  const projects = view?.projects ?? [];
  const chosenProject = card?.project ?? projects.find((entry) => entry.name === project)?.name ?? (focused?.projectName && projects.some((entry) => entry.name === focused.projectName) ? focused.projectName : projects[0]?.name ?? null);
  const git = projects.find((entry) => entry.name === chosenProject)?.git ?? false;
  // "This workspace" is the sidebar's checkout in focus when it belongs to the project; else the project's checkout.
  const inFocus = !!sidebar && !!focused?.path && focused.projectName === chosenProject;
  const placeName = where === "worktree" && git ? t("start.newWorktree", { name: worktree.trim() || suggestedWorktree(request) }) : inFocus ? t("start.thisWorkspace", { name: focused!.name }) : t("start.checkout");
  const ready = !!card && !!chosenProject && request.trim().length > 0;
  const modeLabel = t(`presets.mode.${mode === "preset" ? card?.mode ?? "auto" : mode}`);
  const loose = useMemo(() => (inFocus ? focused!.agents.filter((agent) => agent.role === null) : []), [inFocus, focused]);

  if (!view) {
    return readError ? (
      <div className="s-error" role="alert"><span>{t("shop.loadFailed", { error: readError })}</span><button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button></div>
    ) : <p className="s-empty">{t("shop.loading")}</p>;
  }

  /** The team source the in-Orca `start` and `adopt` take for this card. */
  const sourceOf = (chosen: PresetCard): StartInput["team"] | null => {
    if (chosen.kind === "preset" && chosen.id) return { kind: "preset", presetId: chosen.id };
    const root = sidebar?.state.projects.find((entry) => entry.name === chosen.project)?.path;
    return chosen.file && root ? { kind: "file", file: chosen.file, root } : null;
  };
  const storedMode = mode === "preset" ? undefined : modeOfWord(mode) ?? undefined;
  const done = (leadId: string) => {
    setAsking(false);
    setRequest("");
    if (sidebar) sidebar.onStarted(leadId);
    else location.href = `${routeOf(location.pathname).base}c/${encodeURIComponent(leadId)}`;
  };
  const go = () => {
    if (!card || !chosenProject) return;
    setBusy(true);
    setFailed(null);
    const here = inFocus && where === "here" ? sourceOf(card) : null;
    const started: Promise<{ ok: boolean; leadId?: string; error?: string }> = here && focused?.path
      ? call("start", { workspacePath: focused.path, team: here, request, ...(storedMode ? { mode: storedMode } : {}), ...(language === "auto" ? {} : { language }) }, 200_000).then((result) => ({ ok: true, leadId: result.terminalId }))
      : call("commission", { project: chosenProject, preset: card.key, request, worktree: where === "worktree" && git ? worktree.trim() || suggestedWorktree(request) : null, ...(mode === "preset" ? {} : { mode }), ...(language === "auto" ? {} : { language }) }, 200_000);
    started
      .then((result) => (result.ok && result.leadId ? done(result.leadId) : setFailed(result.error ?? t("start.failed"))))
      .catch((error: unknown) => setFailed(errorText(error)))
      .finally(() => setBusy(false));
  };
  const adopt = (terminalId: string) => {
    const source = card ? sourceOf(card) : null;
    if (!source || !focused?.path) return;
    setBusy(true);
    setFailed(null);
    call("adopt", { terminalId, workspaceId: focused.workspaceId, path: focused.path, team: source, ...(storedMode ? { mode: storedMode } : {}), ...(language === "auto" ? {} : { language }) })
      .then(() => done(terminalId))
      .catch((error: unknown) => setFailed(errorText(error)))
      .finally(() => setBusy(false));
  };

  return (
    <section className={`s-start ${place}`} aria-labelledby="s-start">
      <div className="s-title"><h2 id="s-start">{t("start.title")}</h2><span>{t("start.hint")}</span></div>
      {readError ? <p className="s-failed" role="alert">{t("shop.loadFailed", { error: readError })}</p> : null}

      <fieldset className="s-field">
        <legend>{t("start.preset")}</legend>
        {cards.length ? (
          <div className={`s-preset-picks ${place}`}>
            {cards.map((entry) => <PresetChoice key={entry.key} card={entry} on={entry.key === card?.key} onPick={() => setPicked(entry.key)} />)}
          </div>
        ) : <p className="s-empty">{t("start.noPresets")}</p>}
      </fieldset>

      <label className="s-field">
        <span className="s-label">{t("start.request")}</span>
        <textarea className="s-input" rows={place === "panel" ? 4 : 5} value={request} placeholder={t("start.requestHint")} onChange={(event) => setRequest(event.target.value)} />
      </label>

      <div className="s-field">
        <span className="s-label">{t("start.where")}</span>
        {card?.project ? <p className="s-note">{t("start.projectOfPreset", { project: card.project })}</p> : (
          <select className="s-input" value={chosenProject ?? ""} onChange={(event) => setProject(event.target.value)} aria-label={t("start.project")}>
            {projects.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
          </select>
        )}
        <div className="s-seg" role="radiogroup" aria-label={t("start.where")}>
          <button type="button" role="radio" aria-checked={where === "here"} onClick={() => setWhere("here")}>{inFocus ? t("start.thisWorkspace", { name: focused!.name }) : t("start.checkout")}</button>
          {git ? <button type="button" role="radio" aria-checked={where === "worktree"} onClick={() => setWhere("worktree")}>{t("start.worktree")}</button> : null}
        </div>
        {where === "worktree" && git ? <input className="s-input" value={worktree} placeholder={suggestedWorktree(request)} aria-label={t("start.worktreeName")} onChange={(event) => setWorktree(event.target.value)} /> : null}
      </div>

      <details className="s-more">
        <summary>{t("start.more")}</summary>
        <label className="s-field">
          <span className="s-label">{t("start.mode")}</span>
          <select className="s-input" value={mode} onChange={(event) => setMode(event.target.value as ModeWord | "preset")}>
            <option value="preset">{t("start.modeOfPreset", { mode: t(`presets.mode.${card?.mode ?? "auto"}`) })}</option>
            {(["auto", "shared", "solo", "none"] as const).map((word) => <option key={word} value={word}>{t(`presets.mode.${word}`)}</option>)}
          </select>
          <span className="s-note">{t(`presets.modeHint.${mode === "preset" ? card?.mode ?? "auto" : mode}`)}</span>
        </label>
        <label className="s-field">
          <span className="s-label">{t("start.language")}</span>
          <select className="s-input" value={language} onChange={(event) => setLanguage(event.target.value as PromptLanguage | "auto")}>
            <option value="auto">{t("start.languageAuto")}</option>
            <option value="en">English</option>
            <option value="zh">中文</option>
          </select>
        </label>
      </details>

      {asking && card ? (
        <div className="s-confirm" role="group" aria-label={t("start.go")}>
          <span>{t("start.ask", { preset: card.name, project: chosenProject ?? "", place: placeName, mode: modeLabel })}</span>
          <button type="button" className="s-btn sm" disabled={busy} onClick={go}>{busy ? t("start.starting") : t("start.go")}</button>
          <button type="button" className="s-btn sm" disabled={busy} onClick={() => setAsking(false)}>{t("shop.cancel")}</button>
        </div>
      ) : (
        <div className="s-acts">
          <button type="button" className="s-btn" disabled={!ready} onClick={() => setAsking(true)}>{t("start.review")}</button>
          {!request.trim() ? <span className="s-note">{t("start.needRequest")}</span> : null}
        </div>
      )}
      {failed ? <p className="s-failed" role="alert">{failed}</p> : null}

      {sidebar && inFocus ? (
        <div className="s-field s-adopt">
          <span className="s-label">{t("start.adoptTitle")}</span>
          <span className="s-note">{t("start.adoptHint")}</span>
          {loose.length ? (
            <ul className="s-dock-list">
              {loose.map((agent) => (
                <li key={agent.terminalId} className="s-adopt-row">
                  <span>{agent.title ?? agent.agent ?? agent.terminalId}{agent.agent ? <small> · {agent.agent}</small> : null}</span>
                  <button type="button" className="s-link" disabled={busy || !card} onClick={() => adopt(agent.terminalId)}>{t("start.adopt")}</button>
                </li>
              ))}
            </ul>
          ) : <span className="s-note">{t("start.noAgents")}</span>}
          <span className="s-note">{t("start.nativeHint")}</span>
        </div>
      ) : null}
    </section>
  );
}
