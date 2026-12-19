// The project the start dialog picks first: the one the focused workspace belongs to.
import type { AppState, ProjectView } from "../../shared/views";

const windowsPath = (path: string) => /^(?:[a-z]:[\\/]|\\\\)/i.test(path);

/**
 * Whether a project folder is a workspace's path or holds it. When either is a Windows path (`C:\…`, `\\host\…`), both
 * are compared with `/`, in lower case and with or without a trailing separator: Orca and git give them with `\` or `/`,
 * and Windows ignores case. Other paths are compared exactly, as `\` and case are part of a name there.
 */
function holds(folder: string, path: string): boolean {
  if (!windowsPath(folder) && !windowsPath(path)) return path === folder || path.startsWith(`${folder}/`);
  const [base, inside] = [folder, path].map((each) => each.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, ""));
  return inside === base || inside.startsWith(`${base}/`);
}

/** The project of the focused workspace (by id, else the one whose folder holds it), else one of its name, else the first. */
export function projectOfFocus(projects: ProjectView[], focused: AppState["focused"]): ProjectView | undefined {
  const own = focused?.projectId ? projects.find((project) => project.id === focused.projectId) : undefined;
  if (own) return own;
  const path = focused?.path;
  return (path ? projects.find((project) => holds(project.path, path)) : undefined) ?? projects.find((project) => project.name === focused?.name) ?? projects[0];
}
