// The counter on the master's tailnet, so a phone on the same Tailscale network can open it in Safari. Orca's phone app
// cannot show plugin panels. Here: which address to listen on, which Host names to accept, the link's token (kept in a
// file so a bookmark survives a restart), and the controller that starts and stops the tailnet server by the settings.
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";
import type { WebServer } from "./web";

/** The port the `tailnetPort` setting has when it is unset or not a usable port. */
export const DEFAULT_TAILNET_PORT = 47700;

/** What `phoneUrl` answers: the counter's address on the tailnet, or why there is none. */
export interface PhoneUrl {
  url: string | null;
  /** off: the setting is off. no-tailnet: this Mac has no Tailscale address. failed: the server could not start, or
   *  the settings or the token file could not be read. */
  reason?: "off" | "no-tailnet" | "failed";
  error?: string;
}

/** The `tailnetPort` setting as stored: a whole number from 1024 to 65535, else the default. */
export function tailnetPortOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : DEFAULT_TAILNET_PORT;
}

/** True for an IPv4 address in 100.64.0.0/10 (RFC 6598 shared address space), the range Tailscale gives its devices. */
export function inTailscaleRange(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
  const [a, b] = parts.map(Number) as [number, number];
  // 100.64.0.0 to 100.127.255.255: second octet 64..127.
  return a === 100 && b >= 64 && b <= 127 && parts.every((part) => Number(part) <= 255);
}

/** True for an IPv6 address in fd7a:115c:a1e0::/48, the prefix Tailscale gives every device of every tailnet. */
function inTailscaleV6(address: string): boolean {
  return /^fd7a:115c:a1e0:/i.test(address.split("%")[0] ?? "");
}

/** The interfaces of `os.networkInterfaces()`, as far as the picker reads them. */
export type Interfaces = Readonly<Record<string, ReadonlyArray<Pick<NetworkInterfaceInfo, "address" | "family" | "internal">> | undefined>>;

/**
 * The Tailscale IPv4 address among `os.networkInterfaces()`'s entries; null when this machine has none. 100.64.0.0/10 is
 * shared: Cloudflare WARP uses 100.96.0.0/12 and carrier-grade NAT networks hand out 100.64.x on a normal interface. So an
 * address in that range counts only on an interface that also has an IPv6 address in Tailscale's own fd7a:115c:a1e0::/48.
 * Only IPv4 is returned: the server listens on one IPv4 address.
 */
export function tailnetAddress(interfaces: Interfaces): string | null {
  for (const entries of Object.values(interfaces)) {
    const list = entries ?? [];
    // Older Node versions say 4, newer ones "IPv4".
    const isV4 = (family: string | number) => family === "IPv4" || family === 4;
    const isV6 = (family: string | number) => family === "IPv6" || family === 6;
    if (!list.some((entry) => isV6(entry.family) && inTailscaleV6(entry.address))) continue;
    for (const entry of list) if (isV4(entry.family) && !entry.internal && inTailscaleRange(entry.address)) return entry.address;
  }
  return null;
}

/** Which Host header the tailnet server answers: exactly this machine's Tailscale address with the port, the link the
 *  panel hands out. Nothing else, not even a MagicDNS name: a name the plugin never issues is only more surface for a
 *  page elsewhere to aim at this server (DNS rebinding). */
export function tailnetHosts(address: string): (host: string | undefined, port: number) => boolean {
  return (host, port) => host === `${address}:${port}`;
}

/** 24 random bytes in base64url make 32 characters; anything else in the file is not a token this code wrote. */
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{32}$/;

export function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

/**
 * The token of the tailnet link: read from `<dir>/tailnet-token`. A new one is made only when the file is missing or holds
 * something that is not a token; any other read error (no permission, a failing disk) is thrown, so a file that cannot be
 * read is never overwritten. The file is private to this user (mode 0600): the token is the key to the counter for
 * anyone on the tailnet. Deleting the file rotates the link: the next refresh makes a new token and the old bookmark
 * stops working. A new file is written beside the old one and renamed over it, so a reader never sees half a token.
 */
export function loadTailnetToken(dir: string, log: (message: string) => void = () => undefined): string {
  const path = join(dir, "tailnet-token");
  let text: string | null = null;
  try {
    text = readFileSync(path, "utf8").trim();
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  if (text !== null && TOKEN_SHAPE.test(text)) {
    // A file made by hand or copied may be looser than 0600; the token is a key, so tighten it.
    try {
      chmodSync(path, 0o600);
    } catch (error) {
      log(`the tailnet token file ${path} could not be made private: ${String(error)}`);
    }
    return text;
  }
  if (text !== null) log(`the tailnet token file ${path} does not hold a token; replacing it with a new one, so the old link stops working`);
  const token = randomBytes(24).toString("base64url");
  writePrivate(dir, "tailnet-token", `${token}\n`);
  return token;
}

/** Writes `<dir>/<name>` private to this user (mode 0600): beside the old file first, then renamed over it, so a reader
 *  never sees half of it. Throws when it can't be written. */
export function writePrivate(dir: string, name: string, text: string): void {
  mkdirSync(dir, { recursive: true });
  const temp = join(dir, `.${name}.${process.pid}.tmp`);
  try {
    writeFileSync(temp, text, { mode: 0o600 });
    // `mode` only applies to a new file; a temp file left by a crashed start may be looser.
    chmodSync(temp, 0o600);
    renameSync(temp, join(dir, name));
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // Nothing was written.
    }
    throw error;
  }
}

/** The part of a web server the controller uses (a `WebServer`; tests pass their own). */
export type TailnetServer = Pick<WebServer, "ready" | "url" | "failed" | "error" | "post" | "close">;

export interface TailnetCounterDeps {
  /** Orca's settings for this plugin; throws when they cannot be read. */
  readSettings(): Promise<Readonly<Record<string, unknown>>>;
  interfaces(): Interfaces;
  /** The saved token (see `loadTailnetToken`); throws when the file cannot be read or written. */
  loadToken(): string;
  /** Starts the counter's server on one address, port and token, accepting these Host headers. */
  start(options: { host: string; port: number; token: string; acceptHost: (host: string | undefined, port: number) => boolean }): TailnetServer;
  /** Tells `handler` when the settings change; null when Orca has no such event. Throws are treated as none. */
  watch?(handler: () => void): { dispose(): void } | null;
  log(message: string): void;
  /** Called when the answer of `phoneUrl` changed (its address or its reason), so an open panel asks again. */
  changed(): void;
}

export interface TailnetCounter {
  /** Reads the settings and the machine's addresses and brings the server in line: starts, restarts or stops it. Calls
   *  are run one after another, so two at once never start two servers. Never rejects. */
  refresh(): Promise<PhoneUrl>;
  /** The answer as of the last refresh. */
  current(): PhoneUrl;
  /** Tells the open tailnet pages what changed, when the server runs. */
  post(event: string, data: unknown): void;
  /** Closes the server and stops listening for settings changes; no refresh starts anything afterwards. */
  dispose(): void;
}

/**
 * Keeps the tailnet server as the settings say: off, or on at this Mac's Tailscale address and `tailnetPort`, under the
 * saved token. The token is part of what the server was started with, so a deleted token file restarts the server with
 * a new token at the next refresh and the old link dies. Only a server that listens is kept: a failed start keeps
 * nothing and is tried again at the next refresh. A failed read of the settings leaves the running server alone.
 */
export function createTailnetCounter(deps: TailnetCounterDeps): TailnetCounter {
  let running: { key: string; web: TailnetServer } | null = null;
  let state: PhoneUrl = { url: null, reason: "off" };
  let disposed = false;
  let chain: Promise<unknown> = Promise.resolve();
  let lastNote = "";

  // The same line twice in a row is not logged again: a periodic refresh would repeat a standing problem forever.
  const note = (message: string) => {
    if (message === lastNote) return;
    lastNote = message;
    deps.log(message);
  };
  const stop = () => {
    running?.web.close();
    running = null;
  };
  const settle = (next: PhoneUrl): PhoneUrl => {
    const moved = next.url !== state.url || next.reason !== state.reason;
    state = next;
    if (moved) deps.changed();
    return next;
  };
  const failed = (error: unknown): PhoneUrl => {
    const message = error instanceof Error ? error.message : String(error);
    note(`Counter on your tailnet: ${message}`);
    return settle({ url: null, reason: "failed", error: message });
  };

  async function apply(): Promise<PhoneUrl> {
    if (disposed) return state;
    let read: Readonly<Record<string, unknown>>;
    try {
      read = await deps.readSettings();
    } catch (error) {
      // The server runs as it did: a settings read that fails once says nothing about the setting. The state stays too.
      const message = error instanceof Error ? error.message : String(error);
      note(`Counter on your tailnet: the settings could not be read: ${message}`);
      return { url: null, reason: "failed", error: message };
    }
    if (disposed) return state;
    if (read.tailnetCounter !== true) {
      stop();
      lastNote = "";
      return settle({ url: null, reason: "off" });
    }
    try {
      const port = tailnetPortOf(read.tailnetPort);
      const address = tailnetAddress(deps.interfaces());
      if (address === null) {
        stop();
        note("Counter on your tailnet is on, but this Mac has no Tailscale address; it starts when Tailscale is up.");
        return settle({ url: null, reason: "no-tailnet" });
      }
      const token = deps.loadToken();
      const key = `${address}:${port}:${token}`;
      if (running?.key === key) return state;
      stop();
      const web = deps.start({ host: address, port, token, acceptHost: tailnetHosts(address) });
      await web.ready.catch(() => undefined);
      if (disposed) {
        web.close();
        return state;
      }
      if (web.failed()) {
        web.close();
        return failed(new Error(`it could not listen on ${address}:${port}: ${web.error() ?? "unknown error"}`));
      }
      running = { key, web };
      note(`Counter on your tailnet: listening on ${address}:${port}`);
      return settle({ url: web.url() });
    } catch (error) {
      stop();
      return failed(error);
    }
  }

  const refresh = (): Promise<PhoneUrl> => {
    const next = chain.then(apply, apply);
    chain = next.catch(() => undefined);
    return next;
  };

  let subscription: { dispose(): void } | null = null;
  try {
    subscription = deps.watch?.(() => void refresh()) ?? null;
  } catch {
    subscription = null;
  }
  if (subscription === null) deps.log("Counter on your tailnet: setting changes take effect within two minutes");

  return {
    refresh,
    current: () => state,
    post: (event, data) => running?.web.post(event, data),
    dispose() {
      disposed = true;
      stop();
      subscription?.dispose();
      subscription = null;
    },
  };
}
