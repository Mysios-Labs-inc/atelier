// The loopback server's key and port, kept across worker restarts so open full-screen tabs and browser pages keep
// working after a plugin update. A new Orca gets a new key: the file records which Orca process the worker ran under
// (its parent, which a plugin update keeps and an Orca restart replaces). Kept like the tailnet token, in a file private
// to this user in the plugin's data folder.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { errorCode, TOKEN_SHAPE, writePrivate } from "./tailnet";

const FILE = "browser-key.json";

export interface BrowserKey {
  token: string;
  /** The port the server last listened on; null for a new key. */
  port: number | null;
}

function isSaved(value: unknown): value is { token: string; port: number; orca: number } {
  if (!value || typeof value !== "object" || !("token" in value) || !("port" in value) || !("orca" in value)) return false;
  const { token, port, orca } = value;
  return typeof token === "string" && TOKEN_SHAPE.test(token) && typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536 && typeof orca === "number" && Number.isInteger(orca);
}

/** The saved key and port when this Orca (`orca`, the worker's parent process) saved them, else a new key. A parent of 1
 *  or less is no Orca (the worker was orphaned, and every orphan shares it), so it always gets a new key. */
export function loadBrowserKey(dir: string, orca: number, log: (message: string) => void): BrowserKey {
  const path = join(dir, FILE);
  const fresh = (why: string): BrowserKey => {
    log(`browser key: a new one (${why}); pages opened before need reopening`);
    return { token: randomBytes(24).toString("base64url"), port: null };
  };
  let saved: unknown = null;
  try {
    saved = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return fresh("none saved yet");
    return fresh(`${path} could not be read: ${String(error)}`);
  }
  if (!isSaved(saved)) return fresh(`${path} does not hold a key`);
  if (orca <= 1) return fresh("the worker has no Orca parent");
  if (saved.orca !== orca) return fresh("Orca restarted");
  log(`browser key: kept from before this start, port ${saved.port}`);
  return { token: saved.token, port: saved.port };
}

/** Saves the key and the port the server listens on, for the next worker start under the same Orca. */
export function saveBrowserKey(dir: string, key: { token: string; port: number }, orca: number, log: (message: string) => void): void {
  try {
    writePrivate(dir, FILE, `${JSON.stringify({ token: key.token, port: key.port, orca })}\n`);
  } catch (error) {
    log(`the browser key could not be saved (${String(error)}); pages open now will need reopening after the next plugin update`);
  }
}
