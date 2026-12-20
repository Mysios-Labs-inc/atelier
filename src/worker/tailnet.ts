// The counter on the master's tailnet, so a phone on the same Tailscale network can open it in Safari. Orca's phone app
// cannot show plugin panels. These are the small pure parts: which address to listen on, which Host names to accept, and
// the link's token, which is kept in a file so a bookmark survives a restart of the worker.
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";

/** The port the `tailnetPort` setting has when it is unset or not a usable port. */
export const DEFAULT_TAILNET_PORT = 47700;

/** What `phoneUrl` answers: the counter's address on the tailnet, or why there is none. */
export interface PhoneUrl {
  url: string | null;
  /** off: the setting is off. no-tailnet: this Mac has no Tailscale address. failed: the server could not listen. */
  reason?: "off" | "no-tailnet" | "failed";
  error?: string;
}

/** The `tailnetPort` setting as stored: a whole number from 1024 to 65535, else the default. */
export function tailnetPortOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : DEFAULT_TAILNET_PORT;
}

/** True for an IPv4 address in 100.64.0.0/10, the range Tailscale gives its devices (RFC 6598 shared address space). */
export function inTailscaleRange(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
  const [a, b] = parts.map(Number) as [number, number];
  // 100.64.0.0 to 100.127.255.255: second octet 64..127.
  return a === 100 && b >= 64 && b <= 127 && parts.every((part) => Number(part) <= 255);
}

/** The first Tailscale IPv4 address among `os.networkInterfaces()`'s entries; null when this machine has none. IPv6 is
 *  left out on purpose: the server listens on one IPv4 address only. */
export function tailnetAddress(interfaces: Readonly<Record<string, ReadonlyArray<Pick<NetworkInterfaceInfo, "address" | "family" | "internal">> | undefined>>): string | null {
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      // Older Node versions say 4, newer ones "IPv4".
      const v4 = entry.family === "IPv4" || (entry.family as string | number) === 4;
      if (v4 && !entry.internal && inTailscaleRange(entry.address)) return entry.address;
    }
  }
  return null;
}

/** Which Host headers the tailnet server answers: this machine's Tailscale address, or a MagicDNS name (`<name>.ts.net`),
 *  each with the port. A page on another site cannot get a `*.ts.net` name of this tailnet to point at this machine, so
 *  the check still keeps DNS-rebinding pages out. */
export function tailnetHosts(address: string): (host: string | undefined, port: number) => boolean {
  return (host, port) => {
    if (host === undefined) return false;
    if (host === `${address}:${port}`) return true;
    const suffix = `:${port}`;
    if (!host.endsWith(suffix)) return false;
    const name = host.slice(0, -suffix.length);
    return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+ts\.net$/i.test(name);
  };
}

/** 24 random bytes in base64url make 32 characters; anything else in the file is not a token this code wrote. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{32}$/;

/**
 * The token of the tailnet link: read from `<dir>/tailnet-token`, or made and written there when the file is missing or
 * malformed. It is the key to the counter for anyone on the tailnet, so the file is private to this user (mode 0600).
 * Deleting the file rotates the link: the next start makes a new token and the old bookmark stops working.
 */
export function loadTailnetToken(dir: string): string {
  const path = join(dir, "tailnet-token");
  try {
    const text = readFileSync(path, "utf8").trim();
    if (TOKEN_SHAPE.test(text)) {
      // A file made by hand or copied may be looser than 0600; the token is a key, so tighten it.
      try {
        chmodSync(path, 0o600);
      } catch {
        // The folder's own permissions still apply.
      }
      return text;
    }
  } catch {
    // Missing or unreadable: make a new one below.
  }
  const token = randomBytes(24).toString("base64url");
  mkdirSync(dir, { recursive: true });
  // `mode` only applies when the file is created; chmod covers an existing malformed file.
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return token;
}
