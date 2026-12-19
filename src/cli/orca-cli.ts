// Orca's CLI as an agent's own shell runs it: `atelier-team` runs it for the plugin, as that agent.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { commandLineTooLong, orcaCliName } from "../shared/paths";

/** Orca's CLI as this agent's shell finds it: the one Orca names, else the one beside it, else `orca` on the PATH. */
export function orcaCli(): string {
  if (process.env.ORCA_CLI_COMMAND && existsSync(process.env.ORCA_CLI_COMMAND)) return process.env.ORCA_CLI_COMMAND;
  const beside = process.env.ORCA_CLI_BIN_DIR ? join(process.env.ORCA_CLI_BIN_DIR, orcaCliName()) : null;
  if (beside && existsSync(beside)) return beside;
  return "orca";
}

/**
 * Runs `orca <args> --json` for the plugin, in this shell with this agent's environment: Orca then knows this agent as
 * the one acting (a launch shows in its chat as a handoff; orchestration takes it as the sender).
 */
export function runOrca(args: string[], timeoutMs: number): Promise<{ ok: boolean; result?: unknown; error?: string; code?: string }> {
  return new Promise((resolve) => {
    try {
      execFile(orcaCli(), [...args, "--json"], { env: process.env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        let parsed: { ok?: boolean; result?: unknown; error?: { message?: string; code?: string } } | null = null;
        try {
          // Some commands print progress before the JSON: take the last JSON object.
          const text = String(stdout).trim();
          parsed = JSON.parse(text.startsWith("{") ? text : text.slice(text.lastIndexOf("\n{") + 1));
        } catch {
          parsed = null;
        }
        if (parsed?.ok) return resolve({ ok: true, result: parsed.result });
        resolve({ ok: false, error: parsed?.error?.message ?? (String(stderr).trim() || error?.message || "orca CLI failed"), code: parsed?.error?.code });
      });
    } catch (error) {
      // Node throws some failures before the call starts, such as a command line too long for Windows: the plugin is
      // waiting for an answer, which this process would otherwise never send.
      const failure = error as { code?: unknown; message?: string };
      resolve({ ok: false, error: commandLineTooLong(failure) ?? (failure.message || "orca CLI failed") });
    }
  });
}
