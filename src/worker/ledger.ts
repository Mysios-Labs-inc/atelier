// The board's durable record: one JSON line per CI verdict and per merge of a commission's PR, in the plugin's data
// folder. A run keeps only its latest events, so the measures read this instead. It starts once from the runs' own CI
// events, then is only appended to.
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LedgerEntry } from "../shared/board";
import type { Run } from "../shared/collab";

const FILE = "ledger.jsonl";

export async function appendLedger(dir: string, entry: LedgerEntry): Promise<void> {
  await appendFile(join(dir, FILE), `${JSON.stringify(entry)}\n`);
}

/**
 * The ledger the runs' own CI events still tell, oldest first: each run keeps its latest events, among them the PR's
 * start (with its URL), every finished verdict ("fail 1b15442") and the merge. The failed step isn't in them.
 */
export function ledgerFromRuns(runs: readonly Pick<Run, "id" | "leadAgentId" | "events">[], projectOf: (leadId: string) => string): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  for (const run of runs) {
    const repos = new Map<number, string>();
    const shas = new Map<number, string>();
    for (const event of run.events) {
      if (event.component !== "ci") continue;
      const pr = Number(event.subject.replace(/^#/, ""));
      if (!Number.isInteger(pr) || pr <= 0) continue;
      if (event.action === "start") {
        const repo = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/.exec(event.note)?.[1];
        if (repo) repos.set(pr, repo);
        continue;
      }
      const repo = repos.get(pr);
      if (!repo) continue;
      const base = { at: event.at, repo, pr, project: projectOf(run.leadAgentId), runId: run.id };
      const verdict = /^(pass|fail|infra) (\w+)$/.exec(event.note);
      if (event.action === "verdict" && verdict) {
        shas.set(pr, verdict[2]!);
        entries.push({ ...base, kind: "ci", verdict: verdict[1] as "pass" | "fail" | "infra", sha: verdict[2]!, job: null, step: null });
      } else if (event.action === "close" && event.note === "merged") {
        entries.push({ ...base, kind: "merged", sha: shas.get(pr) ?? "" });
      }
    }
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
}

/** Starts the ledger from the runs' CI events when there is none yet; an existing ledger is never touched. */
export async function seedLedger(dir: string, entries: readonly LedgerEntry[]): Promise<void> {
  const text = entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  await writeFile(join(dir, FILE), text, { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
}

/** Every entry, oldest first; a line that doesn't parse (a write cut short) is skipped. */
export async function readLedger(dir: string): Promise<LedgerEntry[]> {
  const raw = await readFile(join(dir, FILE), "utf8").catch(() => "");
  const entries: LedgerEntry[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as LedgerEntry;
      if ((entry.kind === "ci" || entry.kind === "merged") && typeof entry.at === "string") entries.push(entry);
    } catch {
      // A partial last line.
    }
  }
  return entries;
}
