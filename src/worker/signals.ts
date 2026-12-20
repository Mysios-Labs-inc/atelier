// The desktop notification for what waits on the master: one per new wait, never again for the same one. The keys of
// the waits already announced are kept in a file in the store folder, so a restart does not announce them twice.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { waitTitle, type WaitItem } from "../shared/board";
import type { PromptLanguage } from "../shared/modes";
import { errorCode } from "./tailnet";

const FILE = "seen-waits.json";
/** At most this many notifications per read; the rest become one summary. */
export const NOTIFY_CAP = 3;
/** A wait is forgotten once two reads in a row missed it and it has been gone this long, so when the same agent stops
 *  again it is announced again. One read missing a wait for a moment (Orca's status not known yet after a restart) does
 *  not forget it; counting reads, not only time, holds when the board is read only every two minutes. */
export const GRACE_MS = 30_000;
const MISSES = 2;

/** What makes a wait the same wait for its notification: what it is and whom it concerns, not the prompt on screen or
 *  the time it is dated (both move while the same wait stands: a prompt becomes readable, a date falls back while
 *  Orca's status is unknown). A PR's date stays in: it is when CI finished on its head, so a new push is a new wait. */
export function waitKey(item: WaitItem): string {
  const dated = item.kind === "merge" || item.ci === "rerun-failed";
  return [item.kind, item.terminalId, item.pr ?? "", item.ci ?? "", item.who ?? "", item.brief ?? "", item.question?.id ?? "", dated ? item.since : ""].join("\u0000");
}

export interface WaitNotifierDeps {
  dir: string;
  /** The `notifyWaits` setting. */
  enabled(): Promise<boolean>;
  language(): PromptLanguage;
  notify(title: string, body?: string): Promise<void>;
  now(): number;
  log(message: string): void;
}

export interface WaitNotifier {
  /** Announces the waits not seen before; reads run one after another. */
  read(waiting: readonly WaitItem[]): Promise<void>;
}

const keyOf = (item: WaitItem) => createHash("sha1").update(waitKey(item)).digest("hex");

/** The announced keys, each with when it was last on the board and how many reads since missed it; null when there is
 *  no file yet (a fresh start). The file keeps the times only. */
type Seen = Map<string, { at: number; missed: number }>;
async function load(deps: WaitNotifierDeps): Promise<Seen | null> {
  let text: string;
  try {
    text = await readFile(join(deps.dir, FILE), "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    deps.log(`signals: could not read ${FILE}, so no notification is sent for the waits there now: ${String(error)}`);
    return null;
  }
  try {
    // Loaded keys start a new grace window: a worker that was down longer than it must not forget them on its first
    // read, which may miss a wait for a moment, and then announce that wait again on the next.
    return new Map(Object.keys(JSON.parse(text) as Record<string, number>).map((key) => [key, { at: deps.now(), missed: 0 }]));
  } catch (error) {
    deps.log(`signals: ${FILE} is not valid JSON, so no notification is sent for the waits there now: ${String(error)}`);
    return null;
  }
}

export function createWaitNotifier(deps: WaitNotifierDeps): WaitNotifier {
  let seen: Seen | null | undefined;
  let tail: Promise<void> = Promise.resolve();

  async function run(waiting: readonly WaitItem[]): Promise<void> {
    if (seen === undefined) seen = await load(deps);
    const now = deps.now();
    const fresh = seen === null;
    const known: Seen = seen ?? new Map();
    const added: WaitItem[] = [];
    const here = new Set<string>();
    for (const item of waiting) {
      const key = keyOf(item);
      if (!known.has(key) && !here.has(key)) added.push(item);
      here.add(key);
      known.set(key, { at: now, missed: 0 });
    }
    for (const [key, entry] of known) {
      if (here.has(key)) continue;
      entry.missed += 1;
      if (entry.missed >= MISSES && now - entry.at >= GRACE_MS) known.delete(key);
    }
    seen = known;
    try {
      await writeFile(join(deps.dir, FILE), JSON.stringify(Object.fromEntries([...known].map(([key, entry]) => [key, entry.at]))));
    } catch (error) {
      deps.log(`signals: could not save ${FILE}, so a restart may announce these waits again: ${String(error)}`);
    }
    // The first read, and a read with the setting off, only mark: turning it on later must not announce old waits.
    if (fresh || !added.length || !(await deps.enabled())) return;
    const lang = deps.language();
    // A notification Orca did not show is not tried again (the wait is still on the counter), but the log says so.
    const show = (title: string, body: string) => deps.notify(title, body).catch((error: unknown) => deps.log(`signals: the notification "${title}" was not shown: ${error instanceof Error ? error.message : String(error)}`));
    for (const item of added.slice(0, NOTIFY_CAP)) await show(waitTitle(item, lang), `${item.project} · ${item.commission}`);
    const more = added.length - NOTIFY_CAP;
    if (more > 0) await show("Atelier", lang === "zh" ? `还有 ${more} 件事在等你` : more === 1 ? "1 more thing waits on you" : `${more} more things wait on you`);
  }

  return {
    read(waiting) {
      const next = tail.then(() => run(waiting));
      tail = next.catch(() => undefined);
      return next;
    },
  };
}
