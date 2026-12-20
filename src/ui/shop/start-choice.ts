// What Start would start, worked out from the newest preset cards: the preset, the project, and whether "this
// workspace" (Orca's sidebar, the checkout in focus) applies. A pure function, so the confirm can check that what the
// master confirmed is still what would start.
import type { PresetCard, PresetsView } from "../../shared/presets-view";

export interface StartFocus {
  projectName: string | null;
  path: string | null;
}

export interface StartChoice {
  card: PresetCard | null;
  project: string | null;
  git: boolean;
  /** The sidebar's checkout in focus belongs to the chosen project. */
  inFocus: boolean;
  /** A preset was asked for by key (picked, or `?preset=`) and can't be started now: it is gone or has problems. */
  presetGone: boolean;
}

export function chooseStart(view: PresetsView, focus: StartFocus | null, picked: string | null, project: string | null): StartChoice {
  const startable = view.presets.filter((card) => !card.problems.length);
  const wanted = picked ? startable.find((card) => card.key === picked) ?? null : null;
  const card = wanted ?? startable[0] ?? null;
  const listed = (name: string | null | undefined) => (name && view.projects.some((entry) => entry.name === name) ? name : null);
  // A project preset starts in its own project; else the one picked, else the one in focus, else the first.
  const chosen = card?.project ? listed(card.project) : listed(project) ?? listed(focus?.projectName) ?? view.projects[0]?.name ?? null;
  return {
    card,
    project: chosen,
    git: view.projects.find((entry) => entry.name === chosen)?.git ?? false,
    inFocus: !!focus?.path && !!chosen && focus.projectName === chosen,
    presetGone: !!picked && !wanted,
  };
}
