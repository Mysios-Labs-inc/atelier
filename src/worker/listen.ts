// Serving the `atelier-team` socket. On Windows it is a named pipe, which can't be removed like a stale Unix socket: while
// a worker Orca is replacing still holds it, a new worker's listen fails with EADDRINUSE, so it keeps trying.
import { chmodSync, lstatSync, mkdirSync, statSync } from "node:fs";
import type { Server } from "node:net";
import { homedir } from "node:os";
import { dirname, sep } from "node:path";

/**
 * Makes the folder of a Unix socket this user's alone (0700) before the socket is served there: ~/.atelier, or the
 * folder in /tmp used when that path is too long, which must then be a real folder of this user's, not a link and not one
 * someone else made first. Returns what is wrong, or null. Windows pipes have no folder.
 */
export function privateSocketFolder(path: string, uid: number | undefined = process.getuid?.(), home: string = homedir()): string | null {
  if (path.startsWith("\\\\")) return null;
  const dir = dirname(path);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // In the home folder a link is the user's own doing; elsewhere it may be anyone's.
    const stat = dir.startsWith(home + sep) ? statSync(dir) : lstatSync(dir);
    if (!stat.isDirectory()) return `${dir} is not a folder`;
    if (uid !== undefined && stat.uid !== uid) return `${dir} belongs to another user`;
    if ((stat.mode & 0o077) !== 0) chmodSync(dir, 0o700);
    return null;
  } catch (error) {
    return String(error);
  }
}

/**
 * Listens on a socket or pipe, trying again while another process holds it: every `delayMs` for `attempts` tries, then
 * says so once and keeps trying ten times slower, so a late release is still taken. Closing the server ends the tries.
 * Any other error is logged.
 */
export function listenRetrying(server: Server, path: string, log: (message: string) => void, attempts = 20, delayMs = 500): void {
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  server.once("close", () => {
    closed = true;
    clearTimeout(timer);
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EADDRINUSE" || server.listening) {
      log(`atelier-team socket: ${String(error)}`);
      return;
    }
    tries += 1;
    if (tries === attempts) log(`atelier-team socket: ${path} is still in use by another process; still trying`);
    if (!closed) timer = setTimeout(() => closed || server.listen(path), tries >= attempts ? delayMs * 10 : delayMs);
  });
  server.listen(path);
}
