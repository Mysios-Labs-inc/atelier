// A stand-in for Orca's frame API (window.orca) for the static harnesses: ?run=<id>&lang=en|zh&theme=dark|light.
// Theme colors are Orca's own (out/renderer client CSS); run fixtures come from dev/fixtures.js, shifted in time so the
// newest event happened a few seconds ago and the diagram shows live flows.
(function () {
  const params = new URLSearchParams(location.search);
  const lang = params.get("lang") || "en";
  const theme = params.get("theme") || "dark";
  const THEMES = {
    dark: { background: "#0a0a0a", foreground: "#fafafa", card: "#171717", "card-foreground": "#fafafa", popover: "#171717", primary: "#e5e5e5", "primary-foreground": "#171717", secondary: "#262626", "secondary-foreground": "#fafafa", muted: "#262626", "muted-foreground": "#a1a1a1", accent: "#404040", border: "#ffffff12", input: "#ffffff26", ring: "#737373", destructive: "#ff6467", radius: "10px" },
    light: { background: "#ffffff", foreground: "#0a0a0a", card: "#ffffff", "card-foreground": "#0a0a0a", popover: "#ffffff", primary: "#171717", "primary-foreground": "#fafafa", secondary: "#f5f5f5", "secondary-foreground": "#171717", muted: "#f5f5f5", "muted-foreground": "#737373", accent: "#f5f5f5", border: "#e5e5e5", input: "#e5e5e5", ring: "#a1a1a1", destructive: "#e7000b", radius: "10px" },
  };
  window.__setTheme = (name) => {
    document.documentElement.className = name;
    for (const [key, value] of Object.entries(THEMES[name])) document.documentElement.style.setProperty(`--orca-${key}`, value);
  };
  window.__setTheme(theme);

  const fixtures = JSON.parse(JSON.stringify(window.__FIXTURES || {}));
  const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
  const shift = (value, offset) => {
    if (typeof value === "string") return iso.test(value) ? new Date(Date.parse(value) + offset).toISOString() : value;
    if (Array.isArray(value)) return value.map((entry) => shift(entry, offset));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, shift(entry, offset)]));
    return value;
  };
  const ago = Number(params.get("ago") || 6) * 1000;
  for (const [id, run] of Object.entries(fixtures)) {
    const newest = Math.max(Date.parse(run.updatedAt), ...run.events.map((event) => Date.parse(event.at)));
    fixtures[id] = shift(run, Date.now() - ago - newest);
  }
  const runId = params.get("run") || Object.keys(fixtures)[0];
  window.__focused = [];
  window.orca = Object.freeze({
    api: { major: 1, minor: 0 },
    locale: lang === "zh" ? "zh-CN" : "en-US",
    host: { call: async () => ({}), has: () => false },
    plugin: {
      request: async (name, input) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (name === "api.runDetail") return fixtures[input.runId] ? JSON.parse(JSON.stringify(fixtures[input.runId])) : null;
        if (name === "api.board") {
          // One commission per fixture run (the CI demo first), in two projects, with what the worker would send.
          const runs = [fixtures.RCIDEMO001, ...Object.values(fixtures).slice(-3)].filter(Boolean);
          const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
          const item = (over) => ({ who: null, pr: null, brief: null, ci: null, detail: null, url: null, ...over });
          const commissions = runs.map((run, index) => {
            const count = (state) => run.tasks.filter((task) => task.state === state).length;
            return {
              project: index % 2 ? "acme-api" : "acme-web",
              commission: {
                leadId: `term_${run.id}`, runId: run.id, title: run.title, team: index % 2 ? "feature" : "fix", state: index ? "done" : "working",
                tasks: { todo: count("todo"), doing: count("doing"), done: count("done") },
                hands: run.members.filter((member) => !member.retired).map((member) => ({ title: member.title, agent: member.agent || "omp", model: member.model || null, state: member.state === "working" ? "working" : "done" })),
                prs: run.members.flatMap((member) => (member.pr ? [{ number: member.pr.number, url: member.pr.url, state: member.pr.state, verdict: member.pr.verdict }] : [])),
                waiting: index < 2 ? 1 : 0, updatedAt: ago(index * 25 + 2),
              },
            };
          });
          const lanes = ["acme-api", "acme-web"].map((project) => ({ project, commissions: commissions.filter((entry) => entry.project === project).map((entry) => entry.commission) }));
          const first = commissions[0].commission;
          const second = (commissions[1] ?? commissions[0]).commission;
          return {
            waiting: [
              item({ kind: "permission", leadId: second.leadId, terminalId: "term_hand", project: "acme-api", commission: second.title, who: "builder#2", since: ago(4) }),
              item({ kind: "brief", leadId: second.leadId, terminalId: second.leadId, project: "acme-api", commission: second.title, brief: "Rate-limit the export endpoint", since: ago(18) }),
              item({ kind: "ci", ci: "rerun-failed", leadId: first.leadId, terminalId: first.leadId, project: "acme-web", commission: first.title, who: "builder#1", pr: 41, detail: "test · Install dependencies", url: "https://github.com/acme/web/pull/41", since: ago(9) }),
              item({ kind: "merge", leadId: first.leadId, terminalId: first.leadId, project: "acme-web", commission: first.title, who: "builder#1", pr: 38, url: "https://github.com/acme/web/pull/38", since: ago(95) }),
              item({ kind: "merge", leadId: first.leadId, terminalId: first.leadId, project: "acme-web", commission: first.title, who: "builder#3", pr: 39, detail: "touches .github/workflows/ci.yml", url: "https://github.com/acme/web/pull/39", since: ago(40) }),
              item({ kind: "merge", leadId: second.leadId, terminalId: second.leadId, project: "acme-api", commission: second.title, who: "builder#2", pr: 12, url: "https://github.com/acme/api/pull/12", since: ago(12) }),
            ],
            hands: { working: 3, cap: 4, byModel: [{ model: "@task", count: 3 }] },
            lanes,
            metrics: {
              accepted: { week: 6, month: 21 },
              costPerAccepted: 1.84, tokensPerAccepted: 412000,
              readyToMerge: { medianMinutes: 47, samples: 19 },
              ci: { finished: 33, failed: 5, infra: 1, topSteps: [{ step: "test · Integration (pg17)", count: 3 }, { step: "lint · ESLint", count: 2 }] },
              reverts: { count: 0, prs: [] },
              since: ago(9 * 24 * 60),
            },
            at: new Date().toISOString(),
          };
        }
        if (name === "api.openReport" || name === "api.openInBrowser") return { ok: true };
        if (name === "api.focus") { window.__focused.push(input.terminalId); return { ok: true }; }
        throw new Error(`fake orca: no handler for ${name}`);
      },
      on: () => ({ dispose() {} }),
    },
    on: () => ({ dispose() {} }),
    document: {
      get: async () => ({ version: 1, readOnly: false, content: { kind: "text", text: params.get("doc") ?? JSON.stringify({ agentTeamRun: runId, note: "Opens the Atelier run report." }) } }),
      onDidChange: () => ({ dispose() {} }),
      applyEdit: async () => { throw new Error("the run report must not edit its document"); },
    },
  });
})();
