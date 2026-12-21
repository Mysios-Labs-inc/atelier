// Stand-in for Orca's window.orca for the app harness (dev/app-harness.html). It answers the app's requests with
// realistic invented data, so the app can be checked in a plain browser without Orca.
// Use: `node build.mjs && npm run harness`, then open dev/app-harness.html.
// Query flags: ?theme=light (default dark), ?lang=zh (default en), ?empty=1 (a board with nothing in it),
// ?place=sidebar (the app as Orca's sidebar instead of a browser tab; view it about 360 px wide), ?full=1 (a crowded
// shop: 12 commissions in 6 projects, 18 hands, 14 waits, 30 PRs, a long ticket and many ended commissions),
// ?down=1 (the board answers once, then fails, as a Mac that went to sleep under the phone).
// Routes: open dev/app-harness.html#c/<leadId> for a ticket (for example #c/lead-team-1), or #floor, #dock, #ledger,
// #start, #presets.
// The fake sets window.__ROUTE from the hash, which the app reads in place of the path (src/ui/shop/route.ts); reload
// after changing it.
// Ticket data comes from dev/tickets.js, which dev/build-app-harness.mjs injects before this file.
(function () {
  const params = new URLSearchParams(location.search);
  const dark = params.get("theme") !== "light";
  const locale = params.get("lang") === "zh" ? "zh-CN" : "en-US";
  const empty = params.get("empty") === "1";
  const full = !empty && params.get("full") === "1";
  const down = params.get("down") === "1";
  // ?unreadable=1: a stored preset this version can't read (written by a newer Atelier).
  const unreadable = params.get("unreadable") === "1";
  // The same tickets with the strip's notes in Chinese, for ?lang=zh (dev/make-fixtures.ts).
  const tickets = crowdTickets((locale === "zh-CN" ? window.__TICKETS_ZH : window.__TICKETS) ?? {});
  const routed = /^#(c\/.+|floor|dock|ledger|start|presets)$/.exec(location.hash);
  window.__ROUTE = routed ? routed[1] : null;

  // The app's CSS keys off these classes, as in the plugin frame (frameShim in src/worker/web.ts).
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.classList.toggle("light", !dark);
  // In Orca's panel the sidebar sits on Orca's own background (`--bg`); stand in for it, as Orca's themes draw it.
  if (params.get("place") === "sidebar") {
    root.style.setProperty("--bg", dark ? "#16171a" : "#ffffff");
    root.style.background = "var(--bg)";
  }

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
      { kind: "permission", leadId: "lead-api-1", terminalId: "t-builder2", project: "acme-api", commission: "Rate-limit the export endpoint", who: "builder#2", pr: null, brief: null, ci: null, detail: null, url: null, since: ago(4), prompt: { lines: permissionPrompt, truncated: false, options: 3 } },
      // A prompt longer than the card: the worker cuts it and the card offers only Deny.
      { kind: "permission", leadId: "lead-web-1", terminalId: "t-deploy1", project: "acme-web", commission: "Fix the checkout totals", who: "deploy#1", pr: null, brief: null, ci: null, detail: null, url: null, since: ago(6), prompt: { lines: ["Allow tool: bash", "Command: ./scripts/migrate.sh --env staging \\", "  --tables orders,payments \\", "… 4 more rows", "❯ Approve", "  Approve bash for this session", "  Deny"], truncated: true, options: 3 } },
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

  // ?full=1: the crowded shop. Six projects; the first three have what waits on the master, the other three are quiet.
  const CROWD = [
    { project: "acme-api", commissions: ["Rate-limit the export endpoint", "Paginate the audit log", "Drop the v1 tokens"] },
    { project: "acme-web", commissions: ["Fix the checkout totals", "Dark mode for the settings page", "Lazy-load the order history"] },
    { project: "billing", commissions: ["Retry failed card payments", "Invoice PDF footer"] },
    { project: "acme-docs", commissions: ["Rewrite the quickstart", "Link check in CI"] },
    { project: "mobile", commissions: ["Offline cart"] },
    { project: "atelier-sandbox", commissions: ["Sandbox smoke check"] },
  ];
  const crowdLeads = CROWD.flatMap(({ project, commissions }) => commissions.map((title, index) => ({ project, title, leadId: `lead-${project}-${index + 1}` })));

  function crowdedBoard() {
    const permissionPrompt = (command) => ["Allow tool: bash", `Command: ${command}`, "❯ Approve", "  Approve bash for this session", "  Deny"];
    const at = (n) => crowdLeads[n];
    const wait = (n, kind, minutes, over = {}) => ({ kind, leadId: at(n).leadId, terminalId: `${at(n).leadId}-${kind}-${minutes}`, project: at(n).project, commission: at(n).title, who: null, pr: null, brief: null, ci: null, detail: null, url: null, since: ago(minutes), prompt: null, question: null, ...over });
    const waiting = [
      wait(0, "permission", 3, { who: "api#2", prompt: { lines: permissionPrompt("npm install express-rate-limit@7"), truncated: false, options: 3 } }),
      wait(3, "permission", 5, { who: "builder#1", prompt: { lines: permissionPrompt("pnpm test --filter checkout"), truncated: false, options: 3 } }),
      wait(6, "permission", 8, { who: "pay#1", prompt: { lines: permissionPrompt("stripe fixtures load ./fixtures/cards.json"), truncated: false, options: 3 } }),
      wait(1, "permission", 14, { who: "audit#1" }),
      wait(4, "question", 11, { question: { id: "q-dark", text: "Ship dark mode behind a flag, or on for everyone?", options: [{ label: "Behind a flag", detail: "Turn it on next week" }, { label: "On for everyone", detail: null }], recommended: 0 } }),
      wait(7, "question", 25, { question: { id: "q-pdf", text: "Keep the old footer for invoices sent before today?", options: [{ label: "Keep it", detail: null }, { label: "Redo them all", detail: "About 4,000 PDFs" }], recommended: 0 } }),
      wait(2, "brief", 17, { brief: "Drop the v1 tokens" }),
      wait(5, "brief", 32, { brief: "Lazy-load the order history" }),
      wait(3, "ci", 9, { pr: 41, ci: "rerun-failed", detail: "test · Install dependencies", url: "https://github.com/acme/web/pull/41" }),
      wait(0, "ci", 30, { who: "search#4", pr: 412, ci: "unfollowed", detail: "gh: HTTP 502", url: "https://github.com/acme/api/pull/412" }),
      wait(6, "ci", 44, { pr: 77, ci: "rerun-failed", detail: "e2e · Checkout", url: "https://github.com/acme/billing/pull/77" }),
      wait(3, "merge", 40, { pr: 413, url: "https://github.com/acme/web/pull/413" }),
      wait(1, "merge", 70, { pr: 418, detail: "touches CI config", url: "https://github.com/acme/api/pull/418" }),
      wait(7, "merge", 95, { pr: 80, url: "https://github.com/acme/billing/pull/80" }),
    ];
    const models = ["claude-haiku-5-5", "claude-haiku-5-5", "claude-sonnet-5-5"];
    const lanes = CROWD.map(({ project }) => ({
      project,
      commissions: crowdLeads.filter((lead) => lead.project === project).map((lead, index) => ({
        leadId: lead.leadId, runId: `run-${lead.leadId}`, title: lead.title, team: index % 2 ? "feature" : "fix", state: "working",
        tasks: { todo: index, doing: 1 + (index % 2), done: 2 },
        hands: [hand(`${project.split("-").pop()}#1`, models[index % 3], "working"), hand(`${project.split("-").pop()}#2`, models[(index + 1) % 3], "done")],
        prs: [pr(project, 400 + index * 3, "open", ["pending", "pass", "fail"][index % 3]), pr(project, 401 + index * 3, "merged", "pass")],
        waiting: waiting.filter((item) => item.leadId === lead.leadId).length,
        updatedAt: ago(5 + index * 7),
      })),
    }));
    return { ...fullBoard(), waiting, lanes, hands: { working: 4, cap: 4, byModel: [{ model: "claude-haiku-5-5", count: 3 }, { model: "claude-sonnet-5-5", count: 1 }] } };
  }

  function crowdedFloor() {
    const poses = ["working", "waits", "working", "idle", "failed", "idle", "idle"];
    const marks = [["omp", "claude-haiku-5-5"], ["claude", "claude-sonnet-5-5"], ["codex", "gpt-5.5"], ["gemini", "gemini-2.5-pro"]];
    // Hands per commission, in crowdLeads order: one big commission (7), the rest small; 18 in all.
    const crews = [3, 1, 1, 7, 2, 1, 1, 0, 1, 0, 1, 0];
    let hands = 0;
    const rooms = CROWD.map(({ project }) => {
      const leads = crowdLeads.filter((lead) => lead.project === project);
      const agents = leads.flatMap((lead) => {
        const foreman = { terminalId: `${lead.leadId}-f`, leadId: lead.leadId, role: "foreman", title: "fix", agent: "omp", model: "claude-opus-5-5", pose: "working", commission: lead.title, piece: null, since: null, onCounter: false };
        const crew = Array.from({ length: crews[crowdLeads.indexOf(lead)] }, (_, n) => {
          hands += 1;
          const [agent, model] = marks[hands % marks.length];
          const pose = poses[hands % poses.length];
          const busy = pose === "working" || pose === "waits";
          return { terminalId: `${lead.leadId}-h${n}`, leadId: lead.leadId, role: "hand", title: `${project.split("-").pop()}#${n + 1}`, agent, model, pose, commission: lead.title, piece: busy ? { id: `T${n + 2}`, title: `Piece ${n + 2} of ${lead.title}` } : null, since: busy ? ago(5 + hands * 3) : null, onCounter: false };
        });
        return [foreman, ...crew];
      });
      return { project, agents, commissions: leads.length };
    });
    return { rooms, cap: { inUse: 4, max: 4 }, at: new Date().toISOString() };
  }

  function crowdedDock() {
    const base = fullDock();
    const prOf = (repo, number, title, checks, reviewRequested, ticket) => ({ number, title, url: `https://github.com/${repo}/pull/${number}`, author: "builder-bot", draft: false, branch: `feat/${number}`, ticket, checks, reviewRequested });
    const runOf = (repo, id, branch, conclusion, minutes) => ({ id, branch, sha: `${id}abc`, workflow: "CI", status: "completed", conclusion, url: `https://github.com/${repo}/actions/runs/${id}`, createdAt: ago(minutes), rerun: conclusion === "failure" ? { offered: true, reason: null } : null });
    const quiet = (project, repo, prs) => ({
      project, repo, problem: null,
      issues: [{ number: 7, title: "Typo on the pricing page", url: `https://github.com/${repo}/issues/7`, labels: [], createdAt: ago(5 * 24 * 60), ticket: null }],
      prs: Array.from({ length: prs }, (_, n) => prOf(repo, 200 + n, `Chore ${n + 1}: bump dependencies`, "pass", false, null)),
      runs: [runOf(repo, 7000 + prs, "main", "success", 50)],
      checkedAt: ago(1),
    });
    const web = base.lanes[1];
    const webPrs = [
      ...web.prs,
      ...Array.from({ length: 9 }, (_, n) => prOf("acme/web", 420 + n, `Lazy-load the order history, part ${n + 1}`, n === 6 ? "fail" : n % 3 ? "pass" : "pending", n === 8, null)),
    ];
    return {
      lanes: [
        base.lanes[0],
        { ...web, prs: webPrs, runs: [...web.runs, runOf("acme/web", 9020, "feat/lazy-history", "failure", 12), runOf("acme/web", 9021, "feat/dark-mode", "success", 20)] },
        { ...quiet("billing", "acme/billing", 4), prs: [prOf("acme/billing", 77, "Retry failed card payments", "fail", false, { leadId: "lead-billing-1", title: "Retry failed card payments" }), prOf("acme/billing", 80, "Invoice PDF footer", "pass", true, null)] },
        quiet("acme-docs", "acme/docs", 6),
        quiet("mobile", "acme/mobile", 5),
        base.lanes[2],
      ],
      at: new Date().toISOString(),
    };
  }

  // ?full=1 gives the demo ticket four more finished pieces, so its Done column is long.
  function crowdTickets(source) {
    if (!full || !source["lead-team-1"]?.run) return source;
    const ticket = source["lead-team-1"];
    const done = ticket.run.tasks.find((task) => task.state === "done");
    const more = ["Contrast pass on every form field", "Dark screenshots for the docs", "Remove the old theme cookie", "Theme in the email previews"].map((title, n) => ({ ...done, id: `T${6 + n}`, title }));
    return { ...source, "lead-team-1": { ...ticket, run: { ...ticket.run, tasks: [...ticket.run.tasks, ...more] } } };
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

  function fullFloor() {
    // The foremen's terminals are their commissions', and the hands that wait are the counter's (fullBoard), so the
    // floor's "Its card on the Counter" finds a card.
    const agent = (terminalId, leadId, role, title, cli, model, pose, commission, extra = {}) => ({ terminalId, leadId, role, title, agent: cli, model, pose, commission, piece: null, since: null, onCounter: false, ...extra });
    const apiCommission = "Rate-limit the export endpoint";
    const webCommission = "Fix the checkout totals";
    return {
      rooms: [
        {
          project: "acme-api",
          agents: [
            agent("lead-api-1", "lead-api-1", "foreman", "feature", "omp", "claude-opus-5-5", "working", apiCommission, { onCounter: true }),
            agent("t-api1", "lead-api-1", "hand", "api#1", "omp", "claude-haiku-5-5", "working", apiCommission, { piece: { id: "T1", title: "Add the limiter middleware to the export route" }, since: ago(25) }),
            agent("t-builder2", "lead-api-1", "hand", "builder#2", "claude", "claude-sonnet-5-5", "waits", apiCommission, { piece: { id: "T2", title: "Install express-rate-limit" }, since: ago(7), onCounter: true }),
          ],
          commissions: 1,
        },
        {
          project: "acme-web",
          agents: [
            agent("lead-web-1", "lead-web-1", "foreman", "fix", "omp", "claude-opus-5-5", "working", webCommission, { onCounter: true }),
            agent("t-web1", "lead-web-1", "hand", "builder#1", "claude", "claude-haiku-5-5", "working", webCommission, { piece: { id: "T3", title: "Round totals per line, not per order" }, since: ago(40) }),
            agent("t-web3", "lead-web-1", "hand", "builder#3", "codex", "gpt-5.5", "idle", webCommission),
            agent("t-deploy1", "lead-web-1", "hand", "deploy#1", "gemini", "gemini-2.5-pro", "waits", webCommission, { piece: { id: "T4", title: "Migrate the staging orders and payments tables" }, since: ago(9), onCounter: true }),
            agent("t-search4", "lead-web-1", "hand", "search#4", "omp", "claude-haiku-5-5", "failed", webCommission),
          ],
          commissions: 1,
        },
      ],
      cap: { inUse: 3, max: 4 },
      at: new Date().toISOString(),
    };
  }

  function emptyFloor() {
    return { rooms: [], cap: { inUse: 0, max: 4 }, at: new Date().toISOString() };
  }

  function fullDock() {
    const apiTicket = { leadId: "lead-api-1", title: "Rate-limit the export endpoint" };
    const webTicket = { leadId: "lead-web-1", title: "Fix the checkout totals" };
    const webPr = (number, title, draft, checks, reviewRequested, ticket) => ({
      number, title, url: `https://github.com/acme/web/pull/${number}`, author: "builder-bot", draft, branch: `fix/pr-${number}`, ticket, checks, reviewRequested,
    });
    return {
      lanes: [
        {
          project: "acme-api",
          repo: "acme/api",
          problem: null,
          issues: [
            { number: 128, title: "Export endpoint returns 500 on an empty range", url: "https://github.com/acme/api/issues/128", labels: ["bug"], createdAt: ago(3 * 24 * 60), ticket: apiTicket },
            { number: 131, title: "Document the CSV export", url: "https://github.com/acme/api/issues/131", labels: ["docs"], createdAt: ago(2 * 24 * 60), ticket: null },
          ],
          prs: [
            { number: 412, title: "Rate-limit the export endpoint", url: "https://github.com/acme/api/pull/412", author: "builder-bot", draft: false, branch: "feat/rate-limit-export", ticket: apiTicket, checks: "pending", reviewRequested: false },
          ],
          runs: [
            { id: 9001, branch: "feat/rate-limit-export", sha: "3f9a1c2", workflow: "CI", status: "in_progress", conclusion: null, url: "https://github.com/acme/api/actions/runs/9001", createdAt: ago(4), rerun: null },
            { id: 8998, branch: "main", sha: "a1b2c3d", workflow: "CI", status: "completed", conclusion: "success", url: "https://github.com/acme/api/actions/runs/8998", createdAt: ago(60), rerun: null },
          ],
          checkedAt: ago(2),
        },
        {
          project: "acme-web",
          repo: "acme/web",
          problem: null,
          issues: [],
          prs: [
            webPr(413, "Fix checkout totals rounding", false, "pass", true, webTicket),
            webPr(414, "Update the footer links", false, "none", false, null),
            webPr(415, "Checkout copy", true, "fail", false, null),
          ],
          runs: [
            { id: 9010, branch: "fix/checkout-totals", sha: "d4e5f6a", workflow: "CI", status: "completed", conclusion: "failure", url: "https://github.com/acme/web/actions/runs/9010", createdAt: ago(30), rerun: { offered: true, reason: null } },
            { id: 9008, branch: "main", sha: "7b8c9d0", workflow: "CI", status: "completed", conclusion: "success", url: "https://github.com/acme/web/actions/runs/9008", createdAt: ago(120), rerun: null },
          ],
          checkedAt: ago(2),
        },
        {
          project: "atelier-sandbox",
          repo: null,
          problem: "No GitHub remote: origin is not set.",
          issues: [],
          prs: [],
          runs: [],
          checkedAt: null,
        },
      ],
      at: new Date().toISOString(),
    };
  }

  function emptyDock() {
    return { lanes: [], at: new Date().toISOString() };
  }

  // The Monday (UTC) of the week that is `weeksAgo` weeks before this one.
  const mondayOf = (weeksAgo) => {
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7) - 7 * weeksAgo);
    return day.toISOString().slice(0, 10);
  };

  function fullLedger() {
    return {
      weeks: [
        { start: mondayOf(3), accepted: 3, ciFinished: 8, ciFailed: 1 },
        { start: mondayOf(2), accepted: 5, ciFinished: 12, ciFailed: 3 },
        { start: mondayOf(1), accepted: 4, ciFinished: 10, ciFailed: 2 },
        { start: mondayOf(0), accepted: 2, ciFinished: 6, ciFailed: 1 },
      ],
      totals: {
        accepted: 14,
        readyMedianMinutes: 47,
        ci: { finished: 36, failed: 7, infra: 1 },
        reverts: 0,
        tokensPerAccepted: 193386,
        costPerAccepted: 1.59,
      },
      topSteps: [
        { step: "test · Integration (pg17)", count: 3 },
        { step: "lint · Typecheck", count: 2 },
        { step: "test · Unit", count: 1 },
      ],
      since: null,
      at: new Date().toISOString(),
    };
  }

  function emptyLedger() {
    return {
      weeks: [3, 2, 1, 0].map((weeksAgo) => ({ start: mondayOf(weeksAgo), accepted: 0, ciFinished: 0, ciFailed: 0 })),
      totals: {
        accepted: 0,
        readyMedianMinutes: null,
        ci: { finished: 0, failed: 0, infra: 0 },
        reverts: null,
        tokensPerAccepted: null,
        costPerAccepted: null,
      },
      topSteps: [],
      since: null,
      at: new Date().toISOString(),
    };
  }

  // The preset cards: four stored presets (one with a problem), and a project's own preset.
  const presetHand = (name, agent, model, fixed = false) => ({ name, agent, model, effort: null, fixed });
  const card = (name, over) => ({ key: `preset:p-${name}`, kind: "preset", project: null, file: null, id: `p-${name}`, name, goal: "", mode: "solo", language: "en", foreman: { agent: "omp", model: "@plan", effort: null }, hands: [], problems: [], ...over });
  function presetCards() {
    return {
      presets: empty ? [] : [
        card("fix", { goal: "Reproduce one defect, fix it where it starts, verify it with a test that fails without the fix.", hands: [presetHand("builder", "omp", "@task"), presetHand("investigator", "omp", "@task")] }),
        card("feature", { goal: "Name the data shape, split into independent subtasks, verify each with the checks that cover it.", mode: "shared", hands: [presetHand("api", "claude", "claude-sonnet-5-5", true), presetHand("web", "codex", "gpt-5.6", true), presetHand("builder", "omp", "@task")] }),
        card("review", { goal: "A scout reads, reviewers try to break the change; only verified findings are kept.", foreman: { agent: "omp", model: "@plan", effort: "high" }, hands: [presetHand("scout", "omp", "@smol"), presetHand("lens", "gemini", "gemini-3-pro")] }),
        // A project file that didn't parse, as the worker sends it: placeholders, marked unreadable.
        card("debug", { key: "file:acme-web:.agents/teams/debug.team.json", kind: "project", project: "acme-web", file: ".agents/teams/debug.team.json", id: null, mode: "auto", language: null, foreman: { agent: "", model: null, effort: null }, unreadable: true, problems: ["mode: Invalid option: expected one of \"auto\"|\"team\"|\"delegation\"|\"none\"", "roles.0.folders: Invalid input: expected array, received string"] }),
        ...(unreadable ? [{ ...card("future", { hands: [], foreman: { agent: "", model: null, effort: null }, problems: ["This version of Atelier can't read this stored preset (team.version: Invalid literal value, expected 1). It is kept as it is: update Atelier, or delete it."] }), unreadable: true }] : []),
        { ...card("web team", { mode: "auto", hands: [presetHand("ui", "claude", "claude-opus-5-5", true)] }), key: "file:acme-web:.agents/teams/web.team.json", kind: "project", project: "acme-web", file: ".agents/teams/web.team.json", id: null },
      ],
      projects: [{ name: "acme-api", git: true }, { name: "acme-web", git: true }, { name: "notes", git: false }],
      at: new Date().toISOString(),
    };
  }
  // The sidebar's state: a focused workspace in acme-web with one agent not yet on a commission.
  function appState() {
    // The question commission waits on the master; two ended runs of one preset with no title (the picker tells them apart).
    const lead = (terminalId, title, over = {}) => ({ terminalId, teamTitle: title, workspaceName: "web", path: "/work/acme-web", ended: false, createdAt: new Date(Date.now() - 3_600_000).toISOString(), run: { title }, pendingBrief: null, questionWaits: false, ...over });
    return {
      focused: { workspaceId: "acme-web::/work/acme-web", name: "acme-web", branch: "main", path: "/work/acme-web", projectId: "acme-web", projectPath: "/work/acme-web", projectName: "acme-web", projectKind: "git", agents: [{ terminalId: "t-loose", title: "claude", agent: "claude", role: null, state: "done" }] },
      leads: empty ? [] : [
        lead("lead-question-1", "Pick the migration window", { questionWaits: true }),
        lead("lead-team-1", "Dark mode for the settings page"),
        lead("lead-old-1", "fix", { ended: true, run: null, createdAt: new Date(Date.now() - 30 * 3_600_000).toISOString() }),
        lead("lead-old-2", "fix", { ended: true, run: null, createdAt: new Date(Date.now() - 34 * 3_600_000).toISOString() }),
        // ?full=1: a workspace with a long history of ended commissions.
        ...(full ? ["Footer links", "Checkout copy", "Order history paging", "Cart badge", "Price rounding", "Search filters", "Coupon field"].map((title, n) => lead(`lead-old-${n + 3}`, title, { ended: true, createdAt: new Date(Date.now() - (40 + n * 20) * 3_600_000).toISOString() })) : []),
      ],
      planners: [],
      projects: [{ id: "acme-web", name: "acme-web", path: "/work/acme-web", kind: "git", hostId: "local", teams: [] }, { id: "acme-api", name: "acme-api", path: "/work/acme-api", kind: "git", hostId: "local", teams: [] }],
      presets: [],
      presetsProblem: null,
      unreadablePresets: [],
      settings: { language: "auto", directive: true, defaultTeam: "", maxHands: 4 },
      locale,
      pluginReady: { cli: true, problems: [] },
    };
  }

  let boardReads = 0;
  // Each answer the app can get from the plugin, keyed by the name without its "api." prefix.
  const api = {
    presetCards,
    // A request mentioning "fail" is refused, to show how the screen says why.
    commission: ({ request }) => (String(request).includes("fail") ? { ok: false, error: "The preset \"debug\" can't start as it is: roles.0.folders: Invalid input: expected array, received string" } : { ok: true, leadId: "lead-team-1" }),
    state: appState,
    start: () => ({ terminalId: "lead-team-1", workspaceId: null, path: "/work/acme-web", team: "the preset \"fix\"" }),
    adopt: () => ({ ok: true }),
    phoneUrl: () => ({ url: null, reason: "off" }),
    editPreset: () => ({ ok: false, error: "No Orca editor in the harness." }),
    renamePreset: ({ name }) => (String(name).trim().toLowerCase() === "fix" ? { ok: false, error: "taken" } : { ok: true }),
    deletePreset: () => ({ ok: true }),
    createTeam: () => ({ opened: true }),
    planTeam: () => ({ ok: true }),
    openTeamFile: () => ({ ok: false, error: "No Orca editor in the harness." }),
    // ?down=1: the first read works, every later one fails, as when the Mac stops answering.
    board: () => {
      boardReads += 1;
      if (down && boardReads > 1) throw new Error("The Mac did not answer.");
      return empty ? emptyBoard() : full ? crowdedBoard() : fullBoard();
    },
    floor: () => (empty ? emptyFloor() : full ? crowdedFloor() : fullFloor()),
    dock: () => (empty ? emptyDock() : full ? crowdedDock() : fullDock()),
    ledger: () => (empty ? emptyLedger() : fullLedger()),
    // Dock actions: a fixed foreman id for a new commission, and a plain success for a rerun.
    commissionIssue: () => ({ ok: true, leadId: "lead-team-1" }),
    rerunOnce: () => ({ ok: true }),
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
    // ?place=sidebar: the app lays itself out as Orca's sidebar; else as a browser tab (the engine's stand-in says so).
    inBrowser: params.get("place") !== "sidebar",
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
