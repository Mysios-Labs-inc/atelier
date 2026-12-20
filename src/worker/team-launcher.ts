// How an agent keeps its `atelier-team` command across plugin updates. Orca installs each version in a folder of its
// own and deletes older ones, while an agent keeps the PATH it was launched with. So agents get a launcher in the
// plugin's data folder (it outlives updates, see dataDir), which runs the command of the version Orca runs now.
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TEAM_BIN } from "../shared/modes";

/** The launcher: runs the command named in `current`, next to it. */
export const TEAM_LAUNCHER = [
  "#!/bin/sh",
  "# Installed by the Atelier plugin for Orca: runs the atelier-team command of the plugin version Orca runs now, so an",
  "# agent keeps its command when an update moves the plugin to a new folder.",
  'target=$(cat "$(dirname "$0")/current" 2>/dev/null)',
  'if [ -z "$target" ] || [ ! -e "$target" ]; then',
  "  echo \"atelier-team: the Atelier plugin is not running in Orca (enable it in Settings → Plugins), so its commission can't be reached.\" >&2",
  "  exit 2",
  "fi",
  'if [ ! -x "$target" ]; then',
  '  echo "atelier-team: $target cannot be run (it is not executable); reinstall the Atelier plugin in Orca." >&2',
  "  exit 2",
  "fi",
  'exec "$target" "$@"',
  "",
].join("\n");

/** Writes `content` to `path` whole: an agent running the file while it is rewritten gets the old or the new one. */
function replace(path: string, content: string, mode: number, pid: number): void {
  const temporary = `${path}.${pid}.tmp`;
  writeFileSync(temporary, content, { mode });
  chmodSync(temporary, mode);
  renameSync(temporary, path);
}

/** Writes the launcher in `dir`, pointed at `target` (this version's command); returns the launcher's path. */
export function installTeamLauncher(dir: string, target: string, pid: number = process.pid): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  replace(join(dir, "current"), `${target}\n`, 0o600, pid);
  const launcher = join(dir, TEAM_BIN);
  replace(launcher, TEAM_LAUNCHER, 0o755, pid);
  return launcher;
}
