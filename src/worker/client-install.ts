// How `atelier` finds the running plugin from any shell: the plugin writes where it listens (current.json), and
// the command installed in ~/.local/bin reads it, so it keeps working when an update moves the plugin's folder.
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CLIENT_BIN } from "./client";

export const currentFile = (home: string) => join(home, ".atelier", "current.json");

/** Records the running plugin: its socket, its `atelier` and a Node to run it with (Orca's own, as Node). */
export function writeCurrent(home: string, info: { socket: string; pluginRoot: string; node: string; pid: number }): void {
  const file = currentFile(home);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${info.pid}.tmp`;
  const record = { socket: info.socket, bin: join(info.pluginRoot, "bin", CLIENT_BIN), node: info.node, pluginRoot: info.pluginRoot, pid: info.pid, startedAt: new Date().toISOString() };
  writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

/** Removes the record when this process wrote it (a newer plugin's stays). */
export function removeCurrent(home: string, pid: number): void {
  try {
    const file = currentFile(home);
    if ((JSON.parse(readFileSync(file, "utf8")) as { pid?: number }).pid === pid) unlinkSync(file);
  } catch {
    // Not ours, or gone.
  }
}

/** The script installed as ~/.local/bin/atelier. */
export const CLIENT_SCRIPT = [
  "#!/bin/sh",
  "# Installed by the Atelier plugin for Orca: runs the atelier command of the plugin Orca is running now.",
  'info="$HOME/.atelier/current.json"',
  'field() { sed -n "s/.*\\"$1\\": *\\"\\([^\\"]*\\)\\".*/\\1/p" "$info" 2>/dev/null | head -n 1; }',
  "bin=$(field bin)",
  'if [ -z "$bin" ] || [ ! -x "$bin" ]; then',
  '  echo "atelier: Orca with the Atelier plugin is not running (open Orca and enable the plugin)." >&2',
  "  exit 2",
  "fi",
  'ATELIER_SOCKET="${ATELIER_SOCKET:-$(field socket)}" AGENT_TEAM_NODE="${AGENT_TEAM_NODE:-$(field node)}" exec "$bin" "$@"',
  "",
].join("\n");

/** Writes ~/.local/bin/atelier; returns its path. */
export function installClientCommand(home: string): string {
  const dir = join(home, ".local", "bin");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, CLIENT_BIN);
  writeFileSync(path, CLIENT_SCRIPT, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}
