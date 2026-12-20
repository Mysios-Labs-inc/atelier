// Start: a commission from a preset, in a project, with the master's request. The same screen in the sidebar, full
// screen and on the phone; starting asks first, naming the preset, the place and the mode, since it puts agents to
// work, and starts exactly what the master confirmed (or says it changed). In a browser it goes through `commission`
// (a project Orca knows, a preset card, the request); in Orca's sidebar "this workspace" starts in the checkout in
// focus through `start`, and an agent already running there can be made the foreman.
import { useEffect, useState } from "react";
import { modeOfWord, type ModeWord, type PresetCard, type PresetsView } from "../../shared/presets-view";
import type { PromptLanguage } from "../../shared/modes";
import type { AppState, StartInput } from "../../shared/views";
import { t } from "../i18n";
import { ProviderMark } from "../kit";
import { call } from "../orca";
import type { Place } from "./counter";
import { Problem } from "./presets";
import { routeOf } from "./route";
import { chooseStart } from "./start-choice";
import { Sketch } from "./states";
import { useRead } from "./use-read";

export type SidebarStart = { state: AppState; onStarted(leadId: string): void };

type ModeChoice = ModeWord | "preset";
type LanguageChoice = PromptLanguage | "auto";
/** What the master confirmed: sent as it is, or not at all. */
type Pending = { key: string; project: string; here: string | null; worktree: string | null; mode: ModeChoice; language: LanguageChoice; request: string; ask: string };

const MODES: readonly ModeChoice[] = ["preset", "auto", "shared", "solo", "none"];
const LANGUAGES: readonly LanguageChoice[] = ["auto", "en", "zh"];
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** A call that gave up waiting (Orca's request timeout): the worker may still be starting the foreman. */
const timedOut = (error: unknown) => /time(d)?[ -]?out/i.test(errorText(error));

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
        {card.unreadable ? null : <span className="s-chip">{t(`presets.mode.${card.mode}`)}</span>}
      </span>
      {card.unreadable ? null : (
        <span className="s-preset-who">
          <ProviderMark agent={card.foreman.agent} model={card.foreman.model} className="s-preset-mark" />
          <span>{t("presets.foreman", { who: [card.foreman.agent, card.foreman.model].filter(Boolean).join(" ") })}</span>
          <span>· {t("presets.hands", { count: card.hands.length })}</span>
        </span>
      )}
      {card.project ? <span className="s-note">{t("presets.inProject", { project: card.project })}</span> : null}
      {blocked ? <Problem as="span" raw={card.problems[0]!} /> : null}
    </button>
  );
}

export function Start({ place, preset, sidebar }: { place: Place; preset?: string | null; sidebar?: SidebarStart }) {
  const { value: view, error: readError, load } = useRead<PresetsView>(() => call("presetCards", {}), 30_000);
  const focused = sidebar?.state.focused ?? null;
  const [picked, setPicked] = useState<string | null>(() => preset ?? (typeof location === "undefined" ? null : new URLSearchParams(location.search).get("preset")));
  const [project, setProject] = useState<string | null>(null);
  const [where, setWhere] = useState<"here" | "worktree">("here");
  const [worktree, setWorktree] = useState("");
  const [request, setRequest] = useState("");
  const [mode, setMode] = useState<ModeChoice>("preset");
  const [language, setLanguage] = useState<LanguageChoice>("auto");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  useEffect(() => {
    if (preset) setPicked(preset);
  }, [preset]);

  if (!view) {
    return readError ? (
      <div className="s-error" role="alert"><span>{t("shop.loadFailed", { error: readError })}</span><button type="button" className="s-btn" onClick={load}>{t("shop.retry")}</button></div>
    ) : <Sketch />;
  }

  const focus = focused ? { projectName: focused.projectName, path: focused.path } : null;
  const choice = chooseStart(view, focus, picked, project);
  const { card, git, inFocus } = choice;
  const startable = view.presets.some((entry) => !entry.problems.length);

  /** The team source the in-Orca `start` and `adopt` take for a card, in the checkout in focus; null when it has none. */
  const sourceOf = (chosen: PresetCard | null): StartInput["team"] | null => {
    if (!chosen) return null;
    if (chosen.kind === "preset" && chosen.id) return { kind: "preset", presetId: chosen.id };
    const root = chosen.project === focused?.projectName ? focused?.projectPath : null;
    return chosen.file && root ? { kind: "file", file: chosen.file, root } : null;
  };
  const worktreeName = worktree.trim() || suggestedWorktree(request);
  // Mid-sentence in the confirm ("Start fix in acme, in the project's checkout"), not the buttons' own labels.
  const placeName = where === "worktree" && git ? t("start.newWorktree", { name: worktreeName }) : inFocus ? t("start.inWorkspace", { name: focused!.name }) : t("start.inCheckout");
  const missing = !request.trim() ? t("start.needRequest") : !choice.project ? t("start.noProject") : !card ? t("start.noPresets") : null;
  const modeLabel = (chosenMode: ModeChoice) => t(`presets.mode.${chosenMode === "preset" ? card?.mode ?? "auto" : chosenMode}`);
  const loose = inFocus ? focused!.agents.filter((agent) => agent.role === null) : [];
  const adoptSource = sourceOf(card);

  const review = () => {
    if (!card || !choice.project) return;
    setFailed(null);
    setRunning(null);
    setPending({
      key: card.key,
      project: choice.project,
      // "This workspace": the checkout in focus now, which is where it starts, even if the focus moves meanwhile.
      here: inFocus && where === "here" ? focused?.path ?? null : null,
      worktree: where === "worktree" && git ? worktreeName : null,
      mode,
      language,
      request,
      ask: t("start.ask", { preset: card.name, project: choice.project, place: placeName, mode: modeLabel(mode) }),
    });
  };
  const done = (leadId: string) => {
    setPending(null);
    setRequest("");
    if (sidebar) sidebar.onStarted(leadId);
    else location.href = `${routeOf(location.pathname).base}c/${encodeURIComponent(leadId)}`;
  };
  const go = (confirmed: Pending) => {
    // The cards may have changed since the confirm opened: start only what was confirmed.
    const now = chooseStart(view, focus, confirmed.key, confirmed.project);
    if (now.card?.key !== confirmed.key || now.project !== confirmed.project) {
      setPending(null);
      setFailed(t("start.changed"));
      return;
    }
    const storedMode = confirmed.mode === "preset" ? undefined : modeOfWord(confirmed.mode) ?? undefined;
    const lang = confirmed.language === "auto" ? {} : { language: confirmed.language };
    let started: Promise<{ ok: boolean; leadId?: string; error?: string }>;
    if (confirmed.here) {
      const source = sourceOf(now.card);
      if (!source) {
        setPending(null);
        setFailed(t("start.noSource"));
        return;
      }
      started = call("start", { workspacePath: confirmed.here, team: source, request: confirmed.request, ...(storedMode ? { mode: storedMode } : {}), ...lang }, 200_000).then(
        (result) => ({ ok: true, leadId: result.terminalId }),
        // A start that timed out may still be launching its foreman: say where to look before trying again.
        (error: unknown) => ({ ok: false, error: timedOut(error) ? `${errorText(error)} ${t("start.mayRun")}` : errorText(error) }),
      );
    } else {
      started = call("commission", { project: confirmed.project, preset: confirmed.key, request: confirmed.request, worktree: confirmed.worktree, ...(confirmed.mode === "preset" ? {} : { mode: confirmed.mode }), ...lang }, 200_000);
    }
    setBusy(true);
    setFailed(null);
    started
      .then((result) => {
        if (result.ok && result.leadId) return done(result.leadId);
        setPending(null);
        setFailed(result.error ?? t("start.failed"));
        if (result.leadId) setRunning(result.leadId);
      })
      .catch((error: unknown) => {
        // The call itself failed (Orca gave up waiting, or the worker could not list the projects): no second Go on it.
        setPending(null);
        setFailed(timedOut(error) ? `${errorText(error)} ${t("start.mayRun")}` : errorText(error));
      })
      .finally(() => setBusy(false));
  };
  const adopt = (terminalId: string) => {
    if (!adoptSource || !focused?.path) return;
    const storedMode = mode === "preset" ? undefined : modeOfWord(mode) ?? undefined;
    setBusy(true);
    setFailed(null);
    call("adopt", { terminalId, workspaceId: focused.workspaceId, path: focused.path, team: adoptSource, ...(storedMode ? { mode: storedMode } : {}), ...(language === "auto" ? {} : { language }) })
      .then(() => done(terminalId))
      .catch((error: unknown) => setFailed(errorText(error)))
      .finally(() => setBusy(false));
  };
  const openRunning = (leadId: string) => (sidebar ? sidebar.onStarted(leadId) : (location.href = `${routeOf(location.pathname).base}c/${encodeURIComponent(leadId)}`));

  return (
    <section className={`s-start ${place}`} aria-labelledby="s-start">
      <div className="s-title"><h2 id="s-start">{t("start.title")}</h2><span>{t("start.hint")}</span></div>
      {readError ? <p className="s-failed" role="alert">{t("shop.loadFailed", { error: readError })}</p> : null}

      <fieldset className="s-field">
        <legend>{t("start.preset")}</legend>
        {choice.presetGone ? <p className="s-note" role="status">{t("start.presetGone")}</p> : null}
        {view.presets.length ? (
          <div className={`s-preset-picks ${place}`}>
            {view.presets.map((entry) => <PresetChoice key={entry.key} card={entry} on={entry.key === card?.key} onPick={() => { setPicked(entry.key); setPending(null); }} />)}
          </div>
        ) : null}
        {!startable ? <p className="s-empty">{t("start.noPresets")}</p> : null}
      </fieldset>

      <label className="s-field">
        <span className="s-label">{t("start.request")}</span>
        <textarea className="s-input" rows={place === "panel" ? 4 : 5} value={request} placeholder={t("start.requestHint")} onChange={(event) => { setRequest(event.target.value); setPending(null); }} />
      </label>

      <div className="s-field">
        <span className="s-label">{t("start.where")}</span>
        {card?.project ? <p className="s-note">{t("start.projectOfPreset", { project: card.project })}</p> : view.projects.length ? (
          <select className="s-input" value={choice.project ?? ""} onChange={(event) => { setProject(event.target.value); setPending(null); }} aria-label={t("start.project")}>
            {view.projects.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
          </select>
        ) : null}
        <div className="s-seg" role="radiogroup" aria-label={t("start.where")}>
          <button type="button" role="radio" aria-checked={where === "here"} onClick={() => { setWhere("here"); setPending(null); }}>{inFocus ? t("start.thisWorkspace", { name: focused!.name }) : t("start.checkout")}</button>
          {git ? <button type="button" role="radio" aria-checked={where === "worktree"} onClick={() => { setWhere("worktree"); setPending(null); }}>{t("start.worktree")}</button> : null}
        </div>
        {where === "worktree" && git ? <input className="s-input" value={worktree} placeholder={suggestedWorktree(request)} aria-label={t("start.worktreeName")} onChange={(event) => { setWorktree(event.target.value); setPending(null); }} /> : null}
      </div>

      <details className="s-more">
        <summary>{t("start.more")}</summary>
        <label className="s-field">
          <span className="s-label">{t("start.mode")}</span>
          <select className="s-input" value={mode} onChange={(event) => { setMode(MODES.find((entry) => entry === event.target.value) ?? "preset"); setPending(null); }}>
            {MODES.map((entry) => <option key={entry} value={entry}>{entry === "preset" ? t("start.modeOfPreset", { mode: t(`presets.mode.${card?.mode ?? "auto"}`) }) : t(`presets.mode.${entry}`)}</option>)}
          </select>
          <span className="s-note">{t(`presets.modeHint.${mode === "preset" ? card?.mode ?? "auto" : mode}`)}</span>
        </label>
        <label className="s-field">
          <span className="s-label">{t("start.language")}</span>
          <select className="s-input" value={language} onChange={(event) => { setLanguage(LANGUAGES.find((entry) => entry === event.target.value) ?? "auto"); setPending(null); }}>
            <option value="auto">{t("start.languageAuto")}</option>
            <option value="en">English</option>
            <option value="zh">中文</option>
          </select>
        </label>
      </details>

      {pending ? (
        <div className="s-confirm" role="group" aria-label={t("start.go")}>
          <span>{pending.ask}</span>
          <button type="button" className="s-btn sm" disabled={busy} onClick={() => go(pending)}>{busy ? t("start.starting") : t("start.go")}</button>
          <button type="button" className="s-btn sm" disabled={busy} onClick={() => setPending(null)}>{t("shop.cancel")}</button>
        </div>
      ) : (
        <div className="s-acts">
          <button type="button" className="s-btn" disabled={!!missing} onClick={review}>{t("start.review")}</button>
          {missing ? <span className="s-note">{missing}</span> : null}
        </div>
      )}
      {failed ? <p className="s-failed" role="alert">{failed}</p> : null}
      {running ? <button type="button" className="s-link" onClick={() => openRunning(running)}>{t("start.openRunning")}</button> : null}

      {sidebar && inFocus ? (
        <div className="s-field s-adopt">
          <span className="s-label">{t("start.adoptTitle")}</span>
          <span className="s-note">{t("start.adoptHint")}</span>
          {loose.length ? (
            <ul className="s-dock-list">
              {loose.map((agent) => (
                <li key={agent.terminalId} className="s-adopt-row">
                  <span>{agent.title ?? agent.agent ?? agent.terminalId}{agent.agent ? <small> · {agent.agent}</small> : null}</span>
                  <button type="button" className="s-link" disabled={busy || !adoptSource} onClick={() => adopt(agent.terminalId)}>{t("start.adopt")}</button>
                </li>
              ))}
            </ul>
          ) : <span className="s-note">{t("start.noAgents")}</span>}
          {loose.length && !adoptSource ? <span className="s-note">{t("start.noSource")}</span> : null}
          <span className="s-note">{t("start.nativeHint")}</span>
        </div>
      ) : null}
    </section>
  );
}
