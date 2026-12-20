// The board's durable record: one JSON line per CI verdict and per merge of a commission's PR, in the plugin's data
// folder. A run keeps only its latest events, so the measures read this instead; it is only appended to.
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { LedgerEntry } from "../shared/board";

const FILE = "ledger.jsonl";

export async function appendLedger(dir: string, entry: LedgerEntry): Promise<void> {
  await appendFile(join(dir, FILE), `${JSON.stringify(entry)}\n`);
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
