// The desktop notification for what waits on the master: one per new wait, never again for the same one. The keys of
// the waits already announced are kept in a file in the store folder, so a restart does not announce them twice.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cardKey, waitTitle, type WaitItem } from "../shared/board";
import type { PromptLanguage } from "../shared/modes";

const FILE = "seen-waits.json";
/** At most this many notifications per read; the rest become one summary. */
export const NOTIFY_CAP = 3;
/** A wait not on the board for this long is forgotten. */
const FORGET_MS = 7 * 86_400_000;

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

const keyOf = (item: WaitItem) => createHash("sha1").update(cardKey(item)).digest("hex");

/** The announced keys with the time each was last on the board; null when there is no file yet (a fresh start). */
async function load(deps: WaitNotifierDeps): Promise<Map<string, number> | null> {
  let text: string;
  try {
    text = await readFile(join(deps.dir, FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    deps.log(`signals: could not read ${FILE}, so no notification is sent for the waits there now: ${String(error)}`);
    return null;
  }
  try {
    return new Map(Object.entries(JSON.parse(text) as Record<string, number>));
  } catch (error) {
    deps.log(`signals: ${FILE} is not valid JSON, so no notification is sent for the waits there now: ${String(error)}`);
    return null;
  }
}

export function createWaitNotifier(deps: WaitNotifierDeps): WaitNotifier {
  let seen: Map<string, number> | null | undefined;
  let tail: Promise<void> = Promise.resolve();

  async function run(waiting: readonly WaitItem[]): Promise<void> {
    if (seen === undefined) seen = await load(deps);
    const now = deps.now();
    const fresh = seen === null;
    const known = seen ?? new Map<string, number>();
    const added: WaitItem[] = [];
    for (const item of waiting) {
      const key = keyOf(item);
      if (!known.has(key)) added.push(item);
      known.set(key, now);
    }
    for (const [key, at] of known) if (now - at > FORGET_MS) known.delete(key);
    seen = known;
    try {
      await writeFile(join(deps.dir, FILE), JSON.stringify(Object.fromEntries(known)));
    } catch (error) {
      deps.log(`signals: could not save ${FILE}, so a restart may announce these waits again: ${String(error)}`);
    }
    // The first read, and a read with the setting off, only mark: turning it on later must not announce old waits.
    if (fresh || !added.length || !(await deps.enabled())) return;
    const lang = deps.language();
    for (const item of added.slice(0, NOTIFY_CAP)) await deps.notify(waitTitle(item, lang), `${item.project} · ${item.commission}`);
    const more = added.length - NOTIFY_CAP;
    if (more > 0) await deps.notify("Atelier", lang === "zh" ? `还有 ${more} 件事在等你` : more === 1 ? "1 more thing waits on you" : `${more} more things wait on you`);
  }

  return {
    read(waiting) {
      const next = tail.then(() => run(waiting));
      tail = next.catch(() => undefined);
      return next;
    },
  };
}
