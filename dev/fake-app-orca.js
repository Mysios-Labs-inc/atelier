// Stand-in for Orca's window.orca for the app harness (dev/app-harness.html). It answers the app's requests with
// realistic invented data, so the app can be checked in a plain browser without Orca.
// Use: `node build.mjs && npm run harness`, then open dev/app-harness.html.
// Query flags: ?theme=light (default dark), ?lang=zh (default en), ?empty=1 (a board with nothing in it).
// Ticket route: open dev/app-harness.html#c/<leadId> (for example #c/lead-team-1). The fake sets window.__ROUTE to
// "c/<leadId>" from the hash, which the app reads in place of the path (src/ui/shop/route.ts); reload after changing it.
// Ticket data comes from dev/tickets.js, which dev/build-app-harness.mjs injects before this file.
(function () {
  const params = new URLSearchParams(location.search);
  const dark = params.get("theme") !== "light";
  const locale = params.get("lang") === "zh" ? "zh-CN" : "en-US";
  const empty = params.get("empty") === "1";
  // The same tickets with the strip's notes in Chinese, for ?lang=zh (dev/make-fixtures.ts).
  const tickets = (locale === "zh-CN" ? window.__TICKETS_ZH : window.__TICKETS) ?? {};
  const routed = /^#c\/(.+)$/.exec(location.hash);
  window.__ROUTE = routed ? `c/${routed[1]}` : null;

  // The app's CSS keys off these classes, as in the plugin frame (frameShim in src/worker/web.ts).
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.classList.toggle("light", !dark);

  const MINUTE = 60_000;
  // Times are relative to page load, so the board always looks fresh: "4 minutes ago" stays true on reload.
  const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
  const pr = (repo, number, state, verdict) => ({ number, url: `https://github.com/acme/${repo}/pull/${number}`, state, verdict });
  const hand = (title, model, state) => ({ title, agent: "omp", model, state });

  function fullBoard() {
    // What the worker returns for omp's "Allow tool:" prompt (recognizePrompt, from a live omp 19.8.4 screen).
    const permissionPrompt = ["Allow tool: bash", "Command: npm install express-rate-limit@7", "❯ Approve", "  Approve bash for this session", "  Deny"];
    // Order matters only for the look of the list: the board sorts its own waiting items.
    const waiting = [
      { kind: "permission", leadId: "lead-api-1", terminalId: "t-builder2", project: "acme-api", commission: "Rate-limit the export endpoint", who: "builder#2", pr: null, brief: null, ci: null, detail: null, url: null, since: ago(4), prompt: { lines: permissionPrompt, truncated: false } },
      // A prompt longer than the card: the worker cuts it and the card offers only Deny.
      { kind: "permission", leadId: "lead-web-1", terminalId: "t-deploy1", project: "acme-web", commission: "Fix the checkout totals", who: "deploy#1", pr: null, brief: null, ci: null, detail: null, url: null, since: ago(6), prompt: { lines: ["Allow tool: bash", "Command: ./scripts/migrate.sh --env staging \\", "  --tables orders,payments \\", "… 4 more rows", "❯ Approve", "  Approve bash for this session", "  Deny"], truncated: true } },
      // "t-stale" is the terminal the fake refuses to answer (answer returns not-recognized below): a card whose agent moved on.
      { kind: "permission", leadId: "lead-web-1", terminalId: "t-stale", project: "acme-web", commission: "Fix the checkout totals", who: null, pr: null, brief: null, ci: null, detail: null, url: null, since: ago(12), prompt: null },
      { kind: "brief", leadId: "lead-api-1", terminalId: "lead-api-1", project: "acme-api", commission: "Rate-limit the export endpoint", who: null, pr: null, brief: "Rate-limit the export endpoint", ci: null, detail: null, url: null, since: ago(18), prompt: null },
      { kind: "ci", leadId: "lead-web-1", terminalId: "lead-web-1", project: "acme-web", commission: "Fix the checkout totals", who: null, pr: 41, brief: null, ci: "rerun-failed", detail: "test · Install dependencies", url: "https://github.com/acme/acme-web/pull/41", since: ago(9), prompt: null },
      { kind: "ci", leadId: "lead-web-1", terminalId: "t-search4", project: "acme-web", commission: "Fix the checkout totals", who: "search#4", pr: 412, brief: null, ci: "unfollowed", detail: "gh: HTTP 502", url: "https://github.com/acme/acme-web/pull/412", since: ago(30), prompt: null },
      { kind: "merge", leadId: "lead-sb-1", terminalId: "lead-sb-1", project: "atelier-sandbox", commission: "Sandbox smoke check", who: null, pr: 4, brief: null, ci: null, detail: "touches CI config", url: "https://github.com/acme/atelier-sandbox/pull/4", since: ago(95), prompt: null },
      { kind: "merge", leadId: "lead-web-1", terminalId: "lead-web-1", project: "acme-web", commission: "Fix the checkout totals", who: "builder#3", pr: 413, brief: null, ci: null, detail: null, url: "https://github.com/acme/acme-web/pull/413", since: ago(40), prompt: null },
      // Fixture (e): a foreman's question. WaitKind in src/shared/board.ts is permission | brief | ci | merge, so this
      // "question" kind exists only in this harness. Remove it once the real type has a question kind.
      { kind: "question", leadId: "lead-question-1", terminalId: "lead-question-1", project: "acme-web", commission: "Pick the migration window", who: null, pr: null, brief: null, ci: null, detail: "Run the orders migration now or after the sale?", url: null, since: ago(20), prompt: null },
    ];
    return {
      waiting,
      hands: { working: 3, cap: 4, byModel: [{ model: "claude-haiku-5-5", count: 2 }, { model: "claude-opus-5-5", count: 1 }] },
      lanes: [
        {
          project: "acme-api",
          commissions: [{ leadId: "lead-api-1", runId: "run-api-1", title: "Rate-limit the export endpoint", team: "feature", state: "working", tasks: { todo: 1, doing: 1, done: 0 }, hands: [hand("builder#2", "claude-haiku-5-5", "working")], prs: [], waiting: 2, updatedAt: ago(4) }],
        },
        {
          project: "acme-web",
          commissions: [{
            leadId: "lead-web-1", runId: "run-web-1", title: "Fix the checkout totals", team: "fix", state: "working", tasks: { todo: 0, doing: 2, done: 2 },
            hands: [hand("builder#1", "claude-haiku-5-5", "working"), hand("builder#3", "claude-haiku-5-5", "done"), hand("builder#4", "claude-opus-5-5", "working"), hand("reviewer#1", "claude-haiku-5-5", "done")],
            prs: [pr("acme-web", 412, "open", "pending"), pr("acme-web", 413, "open", "pass"), pr("acme-web", 415, "open", "fail")],
            waiting: 4, updatedAt: ago(9),
          }],
        },
        {
          project: "atelier-sandbox",
          commissions: [{ leadId: "lead-sb-1", runId: "run-sb-1", title: "Sandbox smoke check", team: "fix", state: "working", tasks: { todo: 0, doing: 0, done: 1 }, hands: [hand("builder#5", "claude-haiku-5-5", "done")], prs: [pr("atelier-sandbox", 4, "open", "pass")], waiting: 1, updatedAt: ago(95) }],
        },
      ],
      metrics: {
        accepted: { week: 2, month: 9 },
        costPerAccepted: 1.59,
        tokensPerAccepted: 193386,
        readyToMerge: { medianMinutes: 47, samples: 19 },
        ci: { finished: 33, failed: 5, infra: 1, topSteps: [{ step: "test · Integration (pg17)", count: 3 }] },
        reverts: { count: 0, prs: [] },
        since: ago(9 * 24 * 60),
      },
      at: new Date().toISOString(),
    };
  }

  function emptyBoard() {
    return {
      waiting: [],
      hands: { working: 0, cap: 4, byModel: [] },
      lanes: [],
      metrics: {
        accepted: { week: 0, month: 0 },
        costPerAccepted: null,
        tokensPerAccepted: null,
        readyToMerge: { medianMinutes: null, samples: 0 },
        ci: { finished: 0, failed: 0, infra: 0, topSteps: [] },
        reverts: { count: 0, prs: [] },
        since: null,
      },
      at: new Date().toISOString(),
    };
  }

  // Each answer the app can get from the plugin, keyed by the name without its "api." prefix.
  const api = {
    board: () => (empty ? emptyBoard() : fullBoard()),
    // A terminal the fake treats as gone: the app should show that the card can no longer be answered.
    answer: (input) => (input.terminalId === "t-stale" ? { ok: false, reason: "not-recognized" } : { ok: true }),
    openFullScreen: () => ({ ok: false, error: "No Orca window in the harness." }),
    openInBrowser: () => ({ ok: true }),
    runDetail: () => null,
    confirmBrief: () => ({ ok: true }),
    say: () => ({ ok: true }),
    endSession: () => ({ ok: true }),
    focus: () => ({ ok: true }),
    // The ticket for a lead id, or null when the harness has none. The check is an own-key lookup so an id like
    // "constructor" does not hit Object.prototype.
    ticket: ({ leadId }) => (Object.hasOwn(tickets, leadId) ? tickets[leadId] : null),
  };

  // The delay mimics a plugin round trip, so loading states show up in the browser as they do in Orca.
  async function request(name, input) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    console.log("[harness]", name, input ?? {});
    const key = name.replace(/^api\./, "");
    if (!name.startsWith("api.") || !Object.hasOwn(api, key)) throw new Error(`No request ${name} in the harness`);
    return api[key](input ?? {});
  }

  const none = { dispose() {} };
  // The app learns the scheme from the frame once it subscribes; deliver it on the next tick, as the frame does.
  const on = (name, handler) => {
    if (name === "theme") setTimeout(() => handler({ colorScheme: dark ? "dark" : "light" }), 0);
    return none;
  };

  window.orca = Object.freeze({
    api: { major: 1, minor: 9 },
    locale,
    // The host calls exist only in Orca; the harness refuses them with a plain message.
    host: { call: () => Promise.reject(new Error("Not available in the harness")), has: () => false },
    plugin: { request, on: () => none },
    on,
    shell: {
      openExternal: async (url) => {
        console.log("[harness] openExternal", url);
        return { opened: true };
      },
    },
  });
})();
