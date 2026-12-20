import { mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lanesOf, waitingItems } from "../src/shared/board";
import type { OrcaAdapter } from "../src/worker/adapter";
import { createApi } from "../src/worker/api";
import { loadTailnetToken, tailnetHosts } from "../src/worker/tailnet";
import { browserHandler, startWebServer, type WebServer } from "../src/worker/web";
import type { LeadView, RunView } from "../src/shared/views";

const TOKEN = "t0ken-for-tests-0123456789abcdef";

/** One HTTP request to the server, with the Host header given (Node's fetch can't set it). */
function hit(url: string, options: { method?: string; host?: string; type?: string; body?: string } = {}): Promise<{ status: number; body: string }> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: target.port, path: target.pathname, method: options.method ?? "GET", headers: { host: options.host ?? target.host, ...(options.type ? { "content-type": options.type } : {}) } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

/** The Location header of a GET, for the redirects. */
function location(url: string): Promise<string | undefined> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: target.port, path: target.pathname, headers: { host: target.host } }, (res) => {
      res.resume();
      resolve(res.headers.location);
    });
    req.on("error", reject);
    req.end();
  });
}

async function listening(web: WebServer): Promise<string> {
  await web.ready;
  return web.url()!;
}

describe("the browser report server", () => {
  let web: WebServer | null = null;
  afterEach(() => web?.close());

  const start = () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-web-"));
    const counter = join(dir, "app.html");
    writeFileSync(counter, `<!doctype html><html><head></head><body><div id="root"></div><script>window.__counter = 1;</script></body></html>`);
    // R1 belongs to the commission led by term_lead.
    web = startWebServer({ appHtml: counter, leadOfRun: async (runId) => (runId === "R1" ? "term_lead" : null), handler: (name) => (name === "runDetail" ? async (input) => ({ echoed: input }) : undefined), log: () => undefined }, { token: TOKEN });
    return web;
  };

  it("serves a commission's ticket at /c/<lead> as the app page, with the frame stand-in ahead of its script", async () => {
    const server = start();
    await server.ready;
    const ticket = server.url("c/term_lead")!;
    expect(ticket.endsWith(`/${TOKEN}/c/term_lead`)).toBe(true);
    const page = await hit(ticket);
    expect(page.status).toBe(200);
    const shim = page.body.indexOf("window.orca = Object.freeze(");
    expect(shim).toBeGreaterThan(0);
    expect(shim).toBeLessThan(page.body.indexOf("window.__counter"));
    // The same page the counter is: the app routes on the path.
    expect(page.body).toBe((await hit(server.url()!)).body);
  });

  it("answers an id that is no lead id with 404, and still checks the token and Host first", async () => {
    const server = start();
    await server.ready;
    const origin = new URL(server.url()!).origin;
    expect((await hit(`${origin}/${TOKEN}/c/${encodeURIComponent("a b/../x")}`)).status).toBe(404);
    expect((await hit(`${origin}/${TOKEN}/c/%E0%A4%A`)).status).toBe(404);
    expect((await hit(`${origin}/${TOKEN}/c/`)).status).toBe(404);
    expect((await hit(`${origin}/wrong-token-wrong-token-wrong-tok/c/term_lead`)).status).toBe(404);
    expect((await hit(`${origin}/${TOKEN}/c/term_lead`, { host: "evil.example:80" })).status).toBe(403);
  });

  it("sends an old run link to the ticket of the run's commission, and 404s a run it does not know", async () => {
    const server = start();
    await server.ready;
    const origin = new URL(server.url()!).origin;
    const known = await hit(`${origin}/${TOKEN}/report/R1`);
    expect(known.status).toBe(302);
    expect(await location(`${origin}/${TOKEN}/report/R1`)).toBe(`/${TOKEN}/c/term_lead`);
    expect(await hit(`${origin}/${TOKEN}/report/R2`)).toEqual({ status: 404, body: "Not found." });
    expect((await hit(`${origin}/${TOKEN}/report/%E0%A4%A`)).status).toBe(404);
    expect((await hit(`${origin}/wrong-token-wrong-token-wrong-tok/report/R1`)).status).toBe(404);
    expect((await hit(`${origin}/${TOKEN}/report/R1`, { host: "evil.example:80" })).status).toBe(403);
  });

  it("serves the counter at /counter, and sends the token's folder and the bare token there", async () => {
    const server = start();
    await server.ready;
    const counter = server.url()!;
    expect(counter.endsWith(`/${TOKEN}/counter`)).toBe(true);
    const page = await hit(counter);
    expect(page.status).toBe(200);
    expect(page.body.indexOf("window.orca = Object.freeze(")).toBeLessThan(page.body.indexOf("window.__counter"));
    expect(page.body).not.toContain("agentTeamRun");
    const origin = new URL(counter).origin;
    expect((await hit(`${origin}/${TOKEN}`)).status).toBe(308);
    expect((await hit(`${origin}/${TOKEN}/`)).status).toBe(308);
    expect((await hit(`${origin}/${TOKEN}/nope`)).status).toBe(404);
  });

  it("serves the floor, the dock and the ledger as the same page, and nothing else under the token", async () => {
    const server = start();
    await server.ready;
    const origin = new URL(server.url()!).origin;
    for (const page of ["floor", "dock", "ledger", "start", "presets"]) expect((await hit(`${origin}/${TOKEN}/${page}`)).status).toBe(200);
    expect((await hit(`${origin}/${TOKEN}/ticket`)).status).toBe(404);
    expect((await hit(`${origin}/${TOKEN}/floor/extra`)).status).toBe(404);
  });

  it("listens on a free port when the saved one is taken, so the counter still opens; without the fallback it fails", async () => {
    const blocker = createNetServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const taken = (blocker.address() as AddressInfo).port;
    try {
      const dir = mkdtempSync(join(tmpdir(), "oat-web-"));
      const html = join(dir, "app.html");
      writeFileSync(html, `<!doctype html><html><head></head><body><div id="root"></div><script>window.__counter = 1;</script></body></html>`);
      const deps = { appHtml: html, leadOfRun: async () => null, handler: () => undefined, log: () => undefined };
      web = startWebServer(deps, { token: TOKEN, port: taken, portFallback: true, portRetry: { tries: 2, wait: async () => undefined } });
      const url = await listening(web);
      expect(web.port()).not.toBe(taken);
      expect((await hit(url)).status).toBe(200);
      // Open pages still call the taken port, so whatever listens there must not see a key that works: a new one.
      expect(web.token()).not.toBe(TOKEN);
      expect((await hit(url.replace(web.token(), TOKEN))).status).toBe(404);
      web.close();
      web = startWebServer(deps, { token: TOKEN, port: taken });
      await expect(web.ready).rejects.toThrow(/EADDRINUSE/);
    } finally {
      blocker.close();
    }
  });

  it("waits for the saved port while the old worker lets go of it, and keeps its key there", async () => {
    // During a plugin update the old worker can hold the port a moment longer than the new one takes to start.
    const blocker = createNetServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const held = (blocker.address() as AddressInfo).port;
    const dir = mkdtempSync(join(tmpdir(), "oat-web-"));
    const html = join(dir, "app.html");
    writeFileSync(html, `<!doctype html><html><head></head><body><div id="root"></div><script>window.__counter = 1;</script></body></html>`);
    // The first wait is when the old worker closes: the next try finds the port free.
    const wait = () => new Promise<void>((resolve) => blocker.close(() => resolve()));
    web = startWebServer({ appHtml: html, leadOfRun: async () => null, handler: () => undefined, log: () => undefined }, { token: TOKEN, port: held, portFallback: true, portRetry: { tries: 3, wait } });
    const url = await listening(web);
    expect(web.port()).toBe(held);
    expect(web.token()).toBe(TOKEN);
    expect((await hit(url)).status).toBe(200);
  });

  it("answers 503 with the missing file named when the counter is not built", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-web-"));
    const missing = join(dir, "app.html");
    web = startWebServer({ appHtml: missing, leadOfRun: async () => null, handler: () => undefined, log: () => undefined }, { token: TOKEN });
    const origin = new URL(await listening(web)).origin;
    const answer = await hit(`${origin}/${TOKEN}/counter`);
    expect(answer.status).toBe(503);
    expect(answer.body).toContain(missing);
  });

  it("answers only its token, its own Host, the report's calls, and JSON", async () => {
    const url = await listening(start());
    const origin = new URL(url).origin;
    expect((await hit(`${origin}/wrong-token-wrong-token-wrong-tok/report/R1`)).status).toBe(404);
    expect((await hit(url, { host: "evil.example:80" })).status).toBe(403);
    const api = `${origin}/${TOKEN}/api/`;
    const ok = await hit(`${api}api.runDetail`, { method: "POST", type: "application/json", body: JSON.stringify({ runId: "R1" }) });
    expect(ok).toEqual({ status: 200, body: JSON.stringify({ echoed: { runId: "R1" } }) });
    expect((await hit(`${api}api.start`, { method: "POST", type: "application/json", body: "{}" })).status).toBe(404);
    expect((await hit(`${api}api.runDetail`, { method: "POST", type: "text/plain", body: "{}" })).status).toBe(415);
    expect((await hit(`${api}api.runDetail`, { method: "POST", type: "application/json", body: "{not json" })).status).toBe(400);
  });

  it("answers a body that is not a JSON object with 400 and never calls the handler", async () => {
    const origin = new URL(await listening(start())).origin;
    for (const body of ["null", "[]", "7", '"text"']) {
      expect(await hit(`${origin}/${TOKEN}/api/api.runDetail`, { method: "POST", type: "application/json", body })).toEqual({ status: 400, body: "The body must be a JSON object." });
    }
    expect((await hit(`${origin}/${TOKEN}/api/api.runDetail`, { method: "POST", type: "application/json", body: "" })).status).toBe(200);
  });

  it("answers a handler's error with 500 and its message, and logs it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-web-"));
    const html = join(dir, "app.html");
    writeFileSync(html, "<html></html>");
    const logs: string[] = [];
    web = startWebServer({ appHtml: html, leadOfRun: async () => null, handler: () => async () => { throw new Error("The store is locked."); }, log: (message) => logs.push(message) }, { token: TOKEN });
    const origin = new URL(await listening(web)).origin;
    expect(await hit(`${origin}/${TOKEN}/api/api.board`, { method: "POST", type: "application/json", body: "{}" })).toEqual({ status: 500, body: "The store is locked." });
    expect(logs.join("\n")).toContain("The store is locked.");
  });

  it("tells a page with an old token to reopen the counter, with the same status as any other wrong token", async () => {
    const origin = new URL(await listening(start())).origin;
    const answer = await hit(`${origin}/wrong-token-wrong-token-wrong-tok/counter`);
    expect(answer).toEqual({ status: 404, body: "This page is from an earlier Atelier session. Reopen it with Atelier: Open full screen." });
    expect((await hit(`${origin}/wrong-token-wrong-token-wrong-tok/api/api.runDetail`, { method: "POST", type: "application/json", body: "{}" })).status).toBe(404);
  });

  it("serves a browser only the pages' calls, never the general start, presets, team edits or the worker's own dock read", async () => {
    const called: string[] = [];
    // phoneUrl hands out the tailnet link's token: a page holding one server's token must never learn the other's.
    // refreshDock is the worker's timer: a page calling it in a loop would spend the GitHub rate limit.
    // A browser starts a commission only through `commission` and `commissionIssue`: never the general start, adopt,
    // or the preset edits.
    const names = ["board", "ticket", "runDetail", "floor", "dock", "ledger", "presetCards", "focus", "state", "start", "adopt", "confirmBrief", "endSession", "say", "answer", "answerQuestion", "saveTeam", "savePreset", "editPreset", "renamePreset", "deletePreset", "createTeam", "planTeam", "setMode", "openTicket", "openInBrowser", "openFullScreen", "phoneUrl", "refreshDock", "commissionIssue", "rerunOnce", "commission", "constructor", "toString"];
    const api = Object.fromEntries(names.map((name) => [name, (input: unknown) => (called.push(name), input)]));
    const served = names.filter((name) => browserHandler(api, name));
    expect(served).toEqual(["board", "ticket", "runDetail", "floor", "dock", "ledger", "presetCards", "focus", "confirmBrief", "endSession", "say", "answer", "answerQuestion", "setMode", "commissionIssue", "rerunOnce", "commission"]);
    await browserHandler(api, "focus")!({ terminalId: "t1" });
    expect(called).toEqual(["focus"]);
  });

  it("puts a session on the board with its tasks by state and its unconfirmed brief, and leaves out paths and texts", () => {
    const task = (state: "todo" | "doing" | "done" | "dropped") => ({ state, title: "SECRET task text" }) as RunView["tasks"][number];
    const lead = {
      terminalId: "t1", teamTitle: "web", workspaceName: "app", path: "/Users/someone/app", workspaceId: "p1::/Users/someone/app", state: "working", effective: "team", createdAt: "2026-12-04T14:00:00.000Z", runCount: 2,
      team: { goal: "SECRET team goal" },
      members: [{ terminalId: "m1", role: "api", title: "api#1", agent: "omp", model: "anthropic/claude-sonnet-5-5", state: "working", worktree: { name: "SECRET-wt", branch: "SECRET-branch", path: "/Users/someone/SECRET-wt", removed: false, issue: { number: 1, url: "https://github.com/x/y/issues/1" } } }],
      pendingBrief: { brief: { title: "Dark mode", goal: "SECRET brief goal" }, confirmed: false },
      run: { id: "R1", title: "Dark mode", status: "active", round: 1, rounds: 2, updatedAt: "2026-12-04T14:05:00.000Z", posts: [{ text: "SECRET post" }], tasks: [task("done"), task("done"), task("doing"), task("todo"), task("dropped")] },
    } as unknown as LeadView;
    const leads = [{ view: lead, project: "app", question: null }];
    const waiting = waitingItems(leads);
    const lanes = lanesOf(leads, waiting);
    expect(lanes[0]!.commissions[0]!.tasks).toEqual({ todo: 1, doing: 1, done: 2 });
    expect(lanes[0]!.commissions[0]!.hands).toEqual([{ title: "api#1", agent: "omp", model: "anthropic/claude-sonnet-5-5", state: "working" }]);
    expect(waiting).toMatchObject([{ kind: "brief", brief: "Dark mode", detail: null }]);
    const sent = JSON.stringify({ waiting, lanes });
    expect(sent).not.toContain("/Users/");
    expect(sent).not.toContain("SECRET");
    expect(waitingItems([{ view: { ...lead, pendingBrief: { ...lead.pendingBrief!, confirmed: true } }, project: "app", question: null }])).toEqual([]);
  });

  it("sends the page with a policy that keeps it unframed and talking only to this server", async () => {
    const url = await listening(start());
    const target = new URL(url);
    const headers = await new Promise<Record<string, string | string[] | undefined>>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: target.port, path: target.pathname, headers: { host: target.host } }, (res) => {
        res.resume();
        resolve(res.headers);
      });
      req.on("error", reject);
      req.end();
    });
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["content-security-policy"]).toContain("connect-src 'self'");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["referrer-policy"]).toBe("no-referrer");
  });

  it("streams the worker's change events to open reports", async () => {
    const server = start();
    const url = await listening(server);
    const events = new URL(`/${TOKEN}/events`, url);
    const seenEvent = new Promise<string>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: events.port, path: events.pathname, headers: { host: events.host } }, (res) => {
        let seen = "";
        let posted = false;
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          seen += chunk;
          // Post once the stream is open, so the event can't be sent before this report listens.
          if (!posted && seen.includes(": connected")) {
            posted = true;
            server.post("changed", { runs: ["R1"] });
          }
          if (seen.includes("data: ")) {
            resolve(seen);
            req.destroy();
          }
        });
      });
      req.on("error", (error) => (error.message.includes("aborted") ? undefined : reject(error)));
      req.end();
    });
    expect(await seenEvent).toContain(`data: ${JSON.stringify({ event: "changed", data: { runs: ["R1"] } })}`);
  });
});

describe("the full screen command", () => {
  const fullScreenApi = (adapter: OrcaAdapter, url: (route?: string) => string | null) =>
    createApi({ adapter, store: null as never, settings: async () => ({ language: "auto", directive: true, defaultTeam: "", maxHands: 4 }), locale: () => "en", problems: () => [], browser: { url, open: async () => undefined } });

  const focused = async () => ({ workspaceId: "repo-1::/work/web", branch: "main", displayName: "web", terminals: [] });
  const listWorkspaces = async () => [{ id: "repo-1::/work/web", kind: "worktree", name: "web", path: "/work/web", branch: "main", hostId: "local" }];

  it("opens the counter in a tab of the workspace Orca shows, named by its path, not by the worker's folder", async () => {
    const calls: string[][] = [];
    const adapter = { focusedWorkspace: focused, listWorkspaces, runCli: async (args: string[]) => (calls.push(args), {}) } as unknown as OrcaAdapter;
    const api = fullScreenApi(adapter, () => "http://127.0.0.1:9/token/counter");
    expect(await api.openFullScreen({})).toEqual({ ok: true, url: "http://127.0.0.1:9/token/counter" });
    // `--worktree active` resolves through the caller's folder, and the worker's folder is in no workspace.
    expect(calls).toEqual([["tab", "create", "--url", "http://127.0.0.1:9/token/counter", "--worktree", "path:/work/web", "--focus"]]);
  });

  it("opens the ledger when asked for it, and the counter for a page the shop does not have", async () => {
    const opened: string[] = [];
    const adapter = { focusedWorkspace: focused, listWorkspaces, runCli: async (args: string[]) => (opened.push(args[3]!), {}) } as unknown as OrcaAdapter;
    const api = fullScreenApi(adapter, (route) => `http://127.0.0.1:9/token/${route ?? "counter"}`);
    await api.openFullScreen({ screen: "ledger" });
    await api.openFullScreen({ screen: "../settings" });
    expect(opened).toEqual(["http://127.0.0.1:9/token/ledger", "http://127.0.0.1:9/token/counter"]);
  });

  it("finds the path in a `<repo>::<path>` id when workspace.list does not list it", async () => {
    const calls: string[][] = [];
    const adapter = { focusedWorkspace: async () => ({ workspaceId: "repo-2::/work/api", branch: "main", displayName: "api", terminals: [] }), listWorkspaces: async () => [], runCli: async (args: string[]) => (calls.push(args), {}) } as unknown as OrcaAdapter;
    await fullScreenApi(adapter, () => "http://127.0.0.1:9/token/counter").openFullScreen({});
    expect(calls[0]).toContain("path:/work/api");
  });

  it("asks for a workspace when Orca shows none, and runs nothing", async () => {
    const calls: string[][] = [];
    const adapter = { focusedWorkspace: async () => null, listWorkspaces, runCli: async (args: string[]) => (calls.push(args), {}) } as unknown as OrcaAdapter;
    const result = await fullScreenApi(adapter, () => "http://127.0.0.1:9/token/counter").openFullScreen({});
    expect(result).toMatchObject({ ok: false, error: "Open a workspace in Orca first: the counter opens as a tab of the workspace you are in." });
    expect(calls).toEqual([]);
  });

  it("reports the address and the cause when the tab can't be created", async () => {
    const adapter = { focusedWorkspace: focused, listWorkspaces, runCli: async () => { throw new Error("no desktop"); } } as unknown as OrcaAdapter;
    const result = await fullScreenApi(adapter, () => "http://127.0.0.1:9/token/counter").openFullScreen({});
    expect(result.ok).toBe(false);
    expect(result.url).toBe("http://127.0.0.1:9/token/counter");
    expect(result.error).toContain("no desktop");
  });

  it("says the view is not ready before the server listens", async () => {
    const adapter = { runCli: async () => ({}) } as unknown as OrcaAdapter;
    expect(await fullScreenApi(adapter, () => null).openFullScreen({})).toEqual({ ok: false, error: "The browser view is not available yet; try again in a moment." });
  });

  it("says the view did not start when the server never listened", async () => {
    const calls: string[][] = [];
    const adapter = { runCli: async (args: string[]) => (calls.push(args), {}) } as unknown as OrcaAdapter;
    const api = createApi({ adapter, store: null as never, settings: async () => ({ language: "auto", directive: true, defaultTeam: "", maxHands: 4 }), locale: () => "en", problems: () => [], browser: { url: () => null, open: async () => undefined, failed: () => true } });
    expect(await api.openFullScreen({})).toEqual({ ok: false, error: "The browser view did not start; see the plugin log." });
    expect(calls).toEqual([]);
  });
});

describe("the counter on the tailnet", () => {
  const open: WebServer[] = [];
  afterEach(() => {
    for (const web of open.splice(0)) web.close();
  });

  const pages = () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-tailnet-"));
    const page = join(dir, "app.html");
    writeFileSync(page, `<!doctype html><html><head></head><body><script>window.__counter = 1;</script></body></html>`);
    return { dir, deps: { appHtml: page, leadOfRun: async () => null, handler: () => undefined, log: () => undefined } };
  };
  // The tests listen on 127.0.0.1; the Host names are the ones a phone would send for a Tailscale address.
  const tailnetServer = (deps: ReturnType<typeof pages>["deps"], token: string) => {
    const web = startWebServer(deps, { host: "127.0.0.1", port: 0, token, acceptHost: tailnetHosts("100.64.1.2") });
    open.push(web);
    return web;
  };

  it("answers only the Tailscale address with its port, the link the panel hands out", async () => {
    const { dir, deps } = pages();
    const web = tailnetServer(deps, loadTailnetToken(dir));
    await web.ready;
    const counter = web.url()!;
    const port = new URL(counter).port;
    expect((await hit(counter, { host: `100.64.1.2:${port}` })).status).toBe(200);
    for (const host of [`macbook.tail1234.ts.net:${port}`, `127.0.0.1:${port}`, `100.64.1.3:${port}`, `100.64.1.2:${Number(port) + 1}`, `evil.example:${port}`, `evilts.net:${port}`, `macbook.ts.net.evil.example:${port}`, `.ts.net:${port}`]) {
      expect((await hit(counter, { host })).status, host).toBe(403);
    }
  });

  it("is refused by the default local server: only its own 127.0.0.1 Host is answered", async () => {
    const { deps } = pages();
    const local = startWebServer(deps, { token: TOKEN });
    open.push(local);
    await local.ready;
    const counter = local.url()!;
    const port = new URL(counter).port;
    expect((await hit(counter)).status).toBe(200);
    for (const host of [`100.64.1.2:${port}`, `x.ts.net:${port}`, `localhost:${port}`]) expect((await hit(counter, { host })).status, host).toBe(403);
  });

  it("keeps its token across two starts that share a token file, and refuses another token", async () => {
    const { dir, deps } = pages();
    const first = tailnetServer(deps, loadTailnetToken(dir));
    const before = await listening(first);
    first.close();
    const second = tailnetServer(deps, loadTailnetToken(dir));
    const after = await listening(second);
    const token = (address: string) => new URL(address).pathname.split("/")[1];
    expect(token(after)).toBe(token(before));
    const port = new URL(after).port;
    expect((await hit(`http://127.0.0.1:${port}/${token(after)}/counter`, { host: `100.64.1.2:${port}` })).status).toBe(200);
    expect((await hit(`http://127.0.0.1:${port}/wrong-token-wrong-token-wrong-tok/counter`, { host: `100.64.1.2:${port}` })).status).toBe(404);
  });

  it("reports a port in use instead of throwing", async () => {
    const { dir, deps } = pages();
    const first = tailnetServer(deps, loadTailnetToken(dir));
    await first.ready;
    const port = Number(new URL(first.url()!).port);
    const clash = startWebServer(deps, { host: "127.0.0.1", port, token: loadTailnetToken(dir) });
    open.push(clash);
    await clash.ready.catch(() => undefined);
    expect(clash.failed()).toBe(true);
    expect(clash.error()).toContain("EADDRINUSE");
    expect(clash.url()).toBeNull();
  });
});
