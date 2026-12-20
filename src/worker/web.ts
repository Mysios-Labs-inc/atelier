// The browser view: the worker serves the plugin's frames on 127.0.0.1, under a random token, with a small stand-in for
// Orca's `window.orca` that sends the frame's requests to the worker over HTTP and its change events over server-sent
// events. `/<token>/counter` is the counter, `/<token>/c/<lead>` a commission's ticket (the same app page, which routes
// on the path), and `/<token>/report/<run>` sends an old run link on to that run's ticket. Anyone who can open the
// URL can do what these pages can (read sessions and runs, focus agents, confirm briefs, answer, message and end
// commissions), so the token is the key. The loopback server's token and port are kept in a file private to this user
// (browser-key.ts) so open pages survive a plugin update; a new Orca, or a saved port another program took, makes a new
// token (open pages keep calling the old port, and must not hand a live token to whatever listens there now). Left
// open by that design: a program that binds the port in the moment between the old worker and the new one sees the
// token once. They are given out only to this user's own panel and `atelier`. The opt-in tailnet server (see tailnet.ts) is the
// same server on the Tailscale address with a token kept in a file, so a phone's bookmark survives a restart.
import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { toJson } from "../shared/json";
import { SCREENS } from "../shared/pages";
import type { Api } from "./api";

/** A request handler of the frames' API (`api.<name>`), as the panel calls it. */
export type WebHandler = (input: unknown) => Promise<unknown>;

/** The calls the full-screen pages make (`call(...)` in src/ui), the only ones served to a browser: reading the
 *  board, tickets, runs, the floor, the dock and the ledger, focusing an agent, confirming a brief, changing a session's
 *  mode, answering a permission or a foreman's question, messaging the foreman, ending a commission, and the dock's two
 *  actions. The token, the server's Host check and JSON-only bodies keep other pages out. A commission starts from a
 *  browser only through `commission` (a project Orca knows by name, one of the master's preset cards, the request) or
 *  `commissionIssue` (an open issue the dock listed, the `fix` preset); the general `start` (any path, any inline
 *  team), adopting an agent and editing presets stay in Orca. */
export const BROWSER_CALLS = {
  board: true, ticket: true, runDetail: true, floor: true, dock: true, ledger: true, presetCards: true,
  focus: true, confirmBrief: true, setMode: true, say: true, answer: true, answerQuestion: true, endSession: true,
  commissionIssue: true, rerunOnce: true, commission: true,
} as const satisfies Partial<Record<keyof Api, true>>;

/** The pages served under the token besides a ticket (`c/<lead>`). */
const PAGES: ReadonlySet<string> = new Set(SCREENS);

/** The handler a browser may call for `name`, from the frames' API; undefined for any call outside BROWSER_CALLS. */
export function browserHandler(api: Readonly<Record<string, unknown>>, name: string): WebHandler | undefined {
  if (!Object.hasOwn(BROWSER_CALLS, name)) return undefined;
  const handler = api[name];
  return typeof handler === "function" ? async (input) => (handler as (input: unknown) => unknown)(input) : undefined;
}

export interface WebDeps {
  /** The built app page (dist/app.html): the counter and the tickets. */
  appHtml: string;
  /** The lead of a run, for sending an old `/report/<run>` link to the run's ticket; null for a run that is not known. */
  leadOfRun(runId: string): Promise<string | null>;
  /** The handler for `api.<name>`, or undefined when there is none. */
  handler(name: string): WebHandler | undefined;
  log(message: string): void;
}

export interface WebServer {
  /** Settles once the server listens (or failed to). */
  ready: Promise<void>;
  /** The URL of a page under the token (`c/<lead>` for a ticket), or of the counter without one, once the server listens; null before. */
  url(route?: string): string | null;
  /** True once the server failed to listen, so `url` stays null for good. */
  failed(): boolean;
  /** Why it failed to listen (for example the port is in use); null until it does. */
  error(): string | null;
  /** The port it listens on; null before it does. */
  port(): number | null;
  /** The token in its URLs: the one it was given, or a new one if it had to leave the port it was given. */
  token(): string;
  /** Tells the open browser reports what changed, as Orca's `panels.post("changed")` tells the frames. */
  post(event: string, data: unknown): void;
  close(): void;
}

/** Opens a URL in this machine's default browser. */
export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  const [command, args] = platform === "darwin" ? ["open", [url]] : platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  return new Promise((resolve, reject) => execFile(command, args, (error) => (error ? reject(error) : resolve())));
}

const MAX_BODY = 1024 * 1024;

/** The stand-in for Orca's frame API; `base` is the token's path. */
export function frameShim(base: string): string {
  // Kept to what the pages use: plugin.request/on, on("theme"), shell.openExternal.
  return `<script>(() => {
  const base = ${JSON.stringify(base)};
  const listeners = new Map();
  const events = new EventSource(base + "/events");
  events.addEventListener("message", (message) => {
    let parsed;
    try { parsed = JSON.parse(message.data); } catch { return; }
    for (const handler of listeners.get(parsed.event) ?? []) handler(parsed.data);
  });
  const subscribe = (name, handler) => {
    const set = listeners.get(name) ?? new Set();
    set.add(handler);
    listeners.set(name, set);
    return { dispose: () => set.delete(handler) };
  };
  const none = { dispose() {} };
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const scheme = () => { window.document.documentElement.classList.toggle("light", !dark.matches); window.document.documentElement.classList.toggle("dark", dark.matches); };
  scheme();
  dark.addEventListener("change", scheme);
  window.orca = Object.freeze({
    api: { major: 1, minor: 9 },
    inBrowser: true,
    locale: navigator.language,
    host: { call: () => Promise.reject(new Error("Not available in a browser tab.")), has: () => false },
    plugin: {
      request: async (name, input) => {
        const response = await fetch(base + "/api/" + encodeURIComponent(name), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input ?? {}) });
        const text = await response.text();
        if (!response.ok) throw new Error(text || response.statusText);
        return text ? JSON.parse(text) : null;
      },
      on: subscribe,
    },
    on: () => none,
    shell: { openExternal: async (url) => ({ opened: !!window.open(url, "_blank", "noopener") }) },
  });
})();</script>`;
}

/** A page with the stand-in put ahead of the page's own script, so `window.orca` exists when it runs. */
export function framePage(html: string, base: string): string {
  const at = html.indexOf("<script>");
  if (at < 0) throw new Error("The page has no script.");
  return html.slice(0, at) + frameShim(base) + html.slice(at);
}

/** A lead's id as it appears in a ticket's path: terminal handles and chat session ids, nothing that needs escaping. */
const LEAD_ID = /^[\w.:-]{1,200}$/;

/** A path piece decoded, or null when it isn't valid percent-encoding. */
function decoded(piece: string): string | null {
  try {
    return decodeURIComponent(piece);
  } catch {
    return null;
  }
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(request: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("The request is too large.");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Headers for every answer; the page itself also may not be framed, and loads nothing but its inline code and this server. */
const BASE_HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
const PAGE_HEADERS = { "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'", "x-frame-options": "DENY" };

function send(response: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void {
  response.writeHead(status, { "content-type": type, ...BASE_HEADERS, ...extra });
  response.end(body);
}

export interface WebOptions {
  /** The one address to listen on. Never 0.0.0.0: the tailnet server passes the Tailscale address only. */
  host?: string;
  /** 0 picks a free port. */
  port?: number;
  /** When `port` is taken, listen on a free one instead of failing, under a new token (the loopback server: a saved
   *  port is only a wish, and pages still calling the old one must not reach a live token there). */
  portFallback?: boolean;
  /** Before falling back, wait for the port this many times (each wait resolves when to try again). During a plugin
   *  update the old worker may still hold the port for a moment. Default: ten waits of 200 ms. */
  portRetry?: { tries: number; wait(): Promise<void> };
  /** The key in the URL. */
  token?: string;
  /** Which Host headers to answer, given the port it listens on. Only this machine's own address by default. */
  acceptHost?: (host: string | undefined, port: number) => boolean;
}

/** Starts the server. By default: a free port of 127.0.0.1, a new token, and only Host `127.0.0.1:<port>`. The loopback
 *  server passes its saved token and port (with `portFallback`); the tailnet counter its own address, port, saved token
 *  and Host names. */
export function startWebServer(deps: WebDeps, options: WebOptions = {}): WebServer {
  const host = options.host ?? "127.0.0.1";
  let token = options.token ?? randomBytes(24).toString("base64url");
  const acceptHost = options.acceptHost ?? ((given, listening) => given === `127.0.0.1:${listening}`);
  const clients = new Set<ServerResponse>();
  let port: number | null = null;
  let listenFailed = false;
  let listenError: string | null = null;
  const server: Server = createServer((request, response) => {
    void route(request, response).catch((error) => {
      deps.log(`browser report: ${String(error)}`);
      if (!response.headersSent) send(response, 500, "text/plain; charset=utf-8", "The plugin could not answer.");
      else response.end();
    });
  });

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // Only these names: a page on another site that resolves its own name to this address sends its own Host.
    if (port === null || !acceptHost(request.headers.host, port)) return send(response, 403, "text/plain; charset=utf-8", "Forbidden.");
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const [given, kind, ...rest] = url.pathname.split("/").filter(Boolean);
    // A page kept open across an Orca restart (or a port fallback) has an old token: say so (same status, so nothing else
    // is told apart).
    if (!given || !sameToken(given, token)) return send(response, 404, "text/plain; charset=utf-8", "This page is from an earlier Atelier session. Reopen it with Atelier: Open full screen.");
    const base = `/${token}`;
    if (request.method === "GET" && kind === undefined) {
      // The counter lives at `/<token>/counter`; the token's folder and the bare token go there.
      response.writeHead(308, { location: `${base}/counter`, ...BASE_HEADERS });
      return void response.end();
    }
    const leadId = kind === "c" && rest.length === 1 ? decoded(rest[0]!) : null;
    if (request.method === "GET" && ((kind !== undefined && PAGES.has(kind) && rest.length === 0) || (leadId !== null && LEAD_ID.test(leadId)))) {
      // The build writes dist/app.html; until it does, say so plainly instead of answering with a generic 500.
      const html = await readFile(deps.appHtml, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (html === null) return send(response, 503, "text/plain; charset=utf-8", `The app page is not built yet: ${deps.appHtml} is missing.`);
      return send(response, 200, "text/html; charset=utf-8", framePage(html, base), PAGE_HEADERS);
    }
    if (request.method === "GET" && kind === "report" && rest.length === 1) {
      // Links to a run's report from before tickets: the run's commission has its ticket now.
      const runId = decoded(rest[0]!);
      const owner = runId === null ? null : await deps.leadOfRun(runId);
      if (owner !== null) {
        response.writeHead(302, { location: `${base}/c/${encodeURIComponent(owner)}`, ...BASE_HEADERS });
        return void response.end();
      }
    }
    if (request.method === "GET" && kind === "events" && rest.length === 0) {
      response.writeHead(200, { "content-type": "text/event-stream", ...BASE_HEADERS, connection: "keep-alive" });
      response.write(": connected\n\n");
      clients.add(response);
      request.on("close", () => clients.delete(response));
      return;
    }
    if (request.method === "POST" && kind === "api" && rest.length === 1) {
      const name = decodeURIComponent(rest[0]!);
      const handler = name.startsWith("api.") ? deps.handler(name.slice(4)) : undefined;
      if (!handler) return send(response, 404, "text/plain; charset=utf-8", `No request ${name}.`);
      // A JSON body only: a form or a plain-text post from another page can't be sent as JSON without a preflight.
      if (!String(request.headers["content-type"] ?? "").startsWith("application/json")) return send(response, 415, "text/plain; charset=utf-8", "JSON only.");
      const text = await readBody(request);
      let input: unknown;
      try {
        input = text ? JSON.parse(text) : {};
      } catch {
        return send(response, 400, "text/plain; charset=utf-8", "The body is not JSON.");
      }
      // Handlers take an object: `null`, a number or a list would reach them and fail on the first property read.
      if (typeof input !== "object" || input === null || Array.isArray(input)) return send(response, 400, "text/plain; charset=utf-8", "The body must be a JSON object.");
      try {
        return send(response, 200, "application/json; charset=utf-8", JSON.stringify(toJson(await handler(input)) ?? null));
      } catch (error) {
        // The page is the user's own, so it gets the cause, not a generic line; the log keeps it too.
        deps.log(`browser report: ${name}: ${String(error)}`);
        return send(response, 500, "text/plain; charset=utf-8", error instanceof Error ? error.message : String(error));
      }
    }
    return send(response, 404, "text/plain; charset=utf-8", "Not found.");
  }

  // The executor form: the plugin targets Node 20 (ES2023), which has no Promise.withResolvers.
  const ready = new Promise<void>((resolve, reject) => {
    const retry = options.portRetry ?? { tries: 10, wait: () => new Promise<void>((done) => setTimeout(done, 200)) };
    let triesLeft = retry.tries;
    const listen = (wanted: number, fallback: boolean) => {
      const failed = (error: Error) => {
        server.off("listening", listening);
        if (fallback && "code" in error && error.code === "EADDRINUSE") {
          if (triesLeft > 0) {
            triesLeft -= 1;
            void retry.wait().then(() => listen(wanted, true));
            return;
          }
          token = randomBytes(24).toString("base64url");
          deps.log(`browser report: port ${wanted} is taken; listening on a free one under a new key (pages opened before need reopening)`);
          listen(0, false);
        } else reject(error);
      };
      const listening = () => {
        server.off("error", failed);
        // Errors from here on are the running server's; one before this is the listen's, logged once below.
        server.on("error", (error) => deps.log(`browser report: ${String(error)}`));
        port = (server.address() as AddressInfo).port;
        resolve();
      };
      server.once("error", failed);
      server.once("listening", listening);
      server.listen(wanted, host);
    };
    const wanted = options.port ?? 0;
    listen(wanted, options.portFallback === true && wanted !== 0);
  });
  // `ready` lets a caller wait on the listen; a failed one is logged here, once.
  ready.catch((error: unknown) => {
    listenFailed = true;
    listenError = error instanceof Error ? error.message : String(error);
    deps.log(`browser report: could not listen: ${listenError}`);
  });
  // Keep the event streams open through idle proxies and sleeping laptops.
  const ping = setInterval(() => {
    for (const client of clients) client.write(": ping\n\n");
  }, 25_000);
  ping.unref?.();

  return {
    ready,
    failed: () => listenFailed,
    error: () => listenError,
    port: () => port,
    token: () => token,
    url: (route) => (port === null ? null : `http://${host}:${port}/${token}/${route ?? "counter"}`),
    post(event, data) {
      const line = `data: ${JSON.stringify({ event, data })}\n\n`;
      for (const client of clients) client.write(line);
    },
    close() {
      clearInterval(ping);
      for (const client of clients) client.end();
      clients.clear();
      server.close();
      // Keep-alive connections would hold the server, and a phone's page, open after the setting is turned off.
      server.closeAllConnections?.();
    },
  };
}
