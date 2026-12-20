// The plugin's worker: Orca starts it when the plugin is enabled (it has hooks and a status bar item, so it stays up).
import { chmodSync, realpathSync, unlinkSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { homedir, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toJson } from "../shared/json";
import { PLUGIN_MESSAGE_PREFIX } from "../shared/modes";
import { maxHandsOf, waitTitle, type WaitItem } from "../shared/board";
import { dataDir, socketPath } from "../shared/paths";
import type { ShimExec, ShimExecResult, ShimRequest } from "../shared/ipc";
import type { Caller } from "./caller";
import type { AppState } from "../shared/views";
import { OrcaAdapter, type OrcaWorker } from "./adapter";
import { createApi } from "./api";
import { CLIENT_BIN, handleClient } from "./client";
import { installClientCommand, removeCurrent, writeCurrent } from "./client-install";
import { handleShim, initCollaboration, lastMessage, noteAgentWorking, onAgentStatus, startSweep } from "./collab";
import { onAgentLaunch, onAgentPrompt, type HookDeps } from "./hooks";
import { listenRetrying, privateSocketFolder } from "./listen";
import { PresetEdits } from "./preset-edits";
import { ledgerFromRuns, seedLedger } from "./ledger";
import { createWaitNotifier } from "./signals";
import { Store } from "./store";
import { installTeamLauncher } from "./team-launcher";
import { seedPresets, teamOfLead } from "./teams";
import { adoptVersionData, versionSockets } from "./versions";
import { createTailnetCounter, loadTailnetToken } from "./tailnet";
import { loadBrowserKey, saveBrowserKey } from "./browser-key";
import { browserHandler, openInBrowser, startWebServer } from "./web";

const pluginRoot = (() => {
  const here = dirname(fileURLToPath(import.meta.url));
  try {
    return realpathSync(join(here, ".."));
  } catch {
    return join(here, "..");
  }
})();

let locale = "en";
/** Logs every agent status change to `orca plugin logs`; on while the plugin is young. */
const debugStatus = false;

export default async function activate(orca: OrcaWorker): Promise<void> {
  const adapter = new OrcaAdapter(orca);
  // The commissions an earlier version kept under its own folder, once (see versions.ts).
  try {
    const adopted = adoptVersionData(pluginRoot);
    if (adopted) orca.log(`${PLUGIN_MESSAGE_PREFIX} took over the commissions in ${adopted}`);
  } catch (error) {
    orca.log(`${PLUGIN_MESSAGE_PREFIX} could not take over an earlier version's commissions: ${String(error)}`);
  }
  const store = new Store(dataDir(pluginRoot));
  await store.load();
  // The board's ledger starts from what the runs' CI events still tell, the first time there is none.
  void seedLedger(store.dir, ledgerFromRuns(store.allRuns(), (leadId) => store.lead(leadId)?.projectName ?? ""))
    .catch((error) => orca.log(`${PLUGIN_MESSAGE_PREFIX} could not start the board's ledger: ${String(error)}`));
  // What the sidebar shows as the plugin's problems; read each time the state is.
  const problems: string[] = [];
  // Agents call `atelier-team` through a launcher that outlives updates (see team-launcher.ts); Windows has no sh to run
  // it, so its agents keep this version's own command.
  const ownTeamBin = join(pluginRoot, "bin", "atelier-team");
  let teamBin = ownTeamBin;
  if (process.platform !== "win32") {
    try {
      teamBin = installTeamLauncher(join(dataDir(pluginRoot), "bin"), ownTeamBin);
    } catch (error) {
      const problem = `Could not write the atelier-team launcher, so agents started now lose their command once an update removes this version's folder: ${String(error)}`;
      orca.log(`${PLUGIN_MESSAGE_PREFIX} ${problem}`);
      problems.push(problem);
    }
  }
  initCollaboration(adapter, store, (lead) => teamOfLead(orca, lead), teamBin);
  // The commission presets shipped in presets/ (fix, feature, epic, review, debug, chore), added once each.
  void seedPresets(orca, join(pluginRoot, "presets"))
    .then(({ added, skipped }) => {
      if (added.length) orca.log(`${PLUGIN_MESSAGE_PREFIX} added the shipped presets: ${added.join(", ")}`);
      if (skipped.length) orca.log(`${PLUGIN_MESSAGE_PREFIX} kept your own presets named ${skipped.join(", ")} instead of the shipped ones`);
    })
    .catch((error) => {
      orca.log(`${PLUGIN_MESSAGE_PREFIX} could not add the shipped presets: ${String(error)}`);
      problems.push(`Could not add the shipped presets: ${error instanceof Error ? error.message : String(error)}`);
    });
  if (!adapter.cliPath) problems.push("The orca CLI was not found beside Orca, so hands can't be started or messaged in the background.");

  const settings = async (): Promise<AppState["settings"]> => {
    const read: Record<string, unknown> = (await orca.host.call<{ settings: Record<string, unknown> }>("settings.get", {}).catch(() => ({ settings: {} as Record<string, unknown> }))).settings;
    const language = read.language === "zh" || read.language === "en" ? read.language : "auto";
    return { language, directive: read.nativeDirective !== false, defaultTeam: typeof read.defaultTeam === "string" ? read.defaultTeam : "", maxHands: maxHandsOf(read.maxHands) };
  };

  // ----- The browser view (board and tickets): only the calls in BROWSER_CALLS, over HTTP on 127.0.0.1.
  const leadOfRun = async (runId: string) => {
    await store.load();
    return store.get(runId)?.leadAgentId ?? null;
  };
  // Its key and port are kept across worker restarts (a plugin update) so open pages keep working; the worker's parent
  // process is the Orca it runs under, which an update keeps and a restart of Orca replaces, so a new Orca gets a new key.
  const browserLog = (message: string) => orca.log(`${PLUGIN_MESSAGE_PREFIX} ${message}`);
  const browserKey = loadBrowserKey(dataDir(pluginRoot), process.ppid, browserLog);
  const web = startWebServer({
    appHtml: join(pluginRoot, "dist", "app.html"),
    leadOfRun,
    handler: (name) => browserHandler(api, name),
    log: (message) => orca.log(message),
  }, { token: browserKey.token, port: browserKey.port ?? 0, portFallback: true });
  // Saved with the port it got and the token it serves (a new one if the saved port was taken). A failed listen was
  // logged by the server and keeps the old file.
  void web.ready.then(() => {
    const port = web.port();
    if (port !== null) saveBrowserKey(dataDir(pluginRoot), { token: web.token(), port }, process.ppid, browserLog);
  }, () => undefined);

  // ----- Panels: one request handler per API method; changes are pushed so panels refresh.
  // A preset saved from its edit file reaches the panels as a change too.
  const presetEdits = new PresetEdits(orca, () => store.onChange(null));
  void presetEdits.restore().catch(() => undefined);
  // ----- The counter on the tailnet (opt-in): the same server on this Mac's Tailscale address, under a token kept in a file.
  // tailnet.ts decides when it runs; it is brought in line at start, on a settings change, when the Counter tab asks for
  // the phone link, and every two minutes (the liveness timer below).
  const tailnet = createTailnetCounter({
    readSettings: async () => {
      const result = await orca.host.call<{ settings?: Record<string, unknown> | null }>("settings.get", {});
      // A reply without settings is a failed read: reading it as "everything unset" would switch the counter off.
      if (typeof result?.settings !== "object" || result.settings === null) throw new Error("Orca returned no settings.");
      return result.settings;
    },
    interfaces: () => networkInterfaces(),
    loadToken: () => loadTailnetToken(dataDir(pluginRoot), (message) => orca.log(`${PLUGIN_MESSAGE_PREFIX} ${message}`)),
    start: (options) =>
      startWebServer({ appHtml: join(pluginRoot, "dist", "app.html"), leadOfRun, handler: (name) => browserHandler(api, name), log: (message) => orca.log(message) }, options),
    // `settings.onDidChange` is in Orca's worker API but not in OrcaWorker's typing (adapter.ts), so it is looked up, not assumed.
    watch: (handler) => {
      const subscribe: unknown = Reflect.get(orca.settings, "onDidChange");
      if (typeof subscribe !== "function") return null;
      const handle: unknown = Reflect.apply(subscribe, orca.settings, [handler]);
      const release: unknown = typeof handle === "object" && handle !== null ? Reflect.get(handle, "dispose") : undefined;
      return { dispose: () => void (typeof release === "function" && Reflect.apply(release, handle, [])) };
    },
    log: (message) => orca.log(`${PLUGIN_MESSAGE_PREFIX} ${message}`),
    changed: () => {
      try {
        // Its own event: "changed" fires on every board change, and the Counter tab's phone link only needs this one.
        orca.panels.post("tailnet", {});
      } catch {
        // No panel open.
      }
    },
  });

  const api = createApi({ adapter, store, settings, locale: () => locale, problems: () => problems, browser: { url: web.url, open: (url) => openInBrowser(url), failed: web.failed }, phone: tailnet.refresh, presetEdits, log: (message) => orca.log(message) });
  void tailnet.refresh();
  // The dock reads GitHub at the start, then each minute while someone looks at it and every 15 minutes otherwise (dock.ts).
  const readDock = () => api.tickDock()?.catch((error) => orca.log(`${PLUGIN_MESSAGE_PREFIX} dock: the read failed: ${String(error)}`));
  void readDock();
  const dockTimer = setInterval(() => void readDock(), 60_000);
  dockTimer.unref();
  for (const [name, handler] of Object.entries(api)) {
    orca.panels.handle(`api.${name}`, async (input: { locale?: string } & Record<string, unknown>) => {
      if (input && typeof input.locale === "string") locale = input.locale;
      // The answer must be plain JSON too (see shared/json.ts).
      return toJson(await (handler as (input: unknown) => unknown)(input ?? {}));
    });
  }
  let pending: ReturnType<typeof setTimeout> | null = null;
  const changed = new Set<string>();
  store.onChange = (runId) => {
    if (runId) changed.add(runId);
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      const runs = [...changed];
      changed.clear();
      try {
        orca.panels.post("changed", { runs });
      } catch {
        // No panel open.
      }
      web.post("changed", { runs });
      tailnet.post("changed", { runs });
      refreshStatusBar();
    }, 400);
  };

  // ----- Status bar: what the teams are doing, and what waits on the master.
  const notifier = createWaitNotifier({
    dir: store.dir,
    // A settings read that fails sends nothing: a master who turned notifications off must not get them because of it.
    enabled: () => orca.host.call<{ settings?: Record<string, unknown> }>("settings.get", {}).then((read) => read?.settings?.notifyWaits !== false, (error: unknown) => {
      orca.log(`${PLUGIN_MESSAGE_PREFIX} notifications: the settings could not be read, so none is sent now: ${String(error)}`);
      return false;
    }),
    language: () => (locale.toLowerCase().startsWith("zh") ? "zh" : "en"),
    notify: (title, body) => adapter.showNotification(title, body),
    now: () => Date.now(),
    log: (message) => orca.log(`${PLUGIN_MESSAGE_PREFIX} ${message}`),
  });
  // Updates run on store changes and on the liveness timer, and can overlap: only the newest one writes the bar.
  let statusGeneration = 0;
  function refreshStatusBar(): void {
    const generation = ++statusGeneration;
    updateStatusBar(() => generation === statusGeneration).catch((error: unknown) => orca.log(`${PLUGIN_MESSAGE_PREFIX} status bar: ${String(error)}`));
  }
  async function updateStatusBar(current: () => boolean): Promise<void> {
    const zh = locale.toLowerCase().startsWith("zh");
    // The board is what counts what waits; when it can't be read the bar says so in its tooltip instead of showing nothing.
    const board = await api.board().then((view) => ({ waiting: view.waiting }), (error: unknown) => {
      orca.log(`${PLUGIN_MESSAGE_PREFIX} status bar: the board could not be read: ${String(error)}`);
      return { waiting: [] as WaitItem[], failed: true };
    });
    if (!("failed" in board)) await notifier.read(board.waiting).catch((error) => orca.log(`${PLUGIN_MESSAGE_PREFIX} notifications: ${String(error)}`));
    const first = board.waiting[0];
    if (first) {
      const more = board.waiting.length - 1;
      const title = waitTitle(first, zh ? "zh" : "en");
      if (!current()) return;
      await orca.host.call("statusBar.update", { id: "teams", text: zh ? `${board.waiting.length} 件事在等你` : `${board.waiting.length} waiting on you`, icon: "hammer", tone: "warning", tooltip: more ? `${title} ${zh ? `（还有 ${more} 件）` : `(+${more} more)`}` : title, visible: true }).catch(() => undefined);
      return;
    }
    const active = store.activeRuns();
    const working = active.reduce((sum, run) => sum + run.members.filter((member) => member.state === "working").length, 0);
    // A red PR of a live commission needs the user as much as a hand that waits for them: its foreman was told, and may not be able to act.
    const live = new Set(store.leads().filter((lead) => !lead.endedAt).map((lead) => lead.terminalId));
    const redPr = store.members().some((member) => live.has(member.leadTerminalId) && member.pr?.state === "open" && (member.pr.verdict === "fail" || member.pr.verdict === "infra"));
    const attention = redPr || active.some((run) => run.members.some((member) => member.state === "attention"));
    const briefs = store.leads().filter((lead) => lead.brief && !lead.endedAt).length;
    const text = active.length
      ? zh ? `Atelier · ${active.length} 个委托 · ${working} 名帮手工作中${briefs ? ` · ${briefs} 待确认` : ""}` : `Atelier · ${active.length} commission${active.length === 1 ? "" : "s"} · ${working} hand${working === 1 ? "" : "s"} working${briefs ? ` · ${briefs} to confirm` : ""}`
      : briefs ? (zh ? `Atelier · ${briefs} 待确认` : `Atelier · ${briefs} to confirm`) : "Atelier";
    const tooltip = "failed" in board ? (zh ? "Atelier：无法读取柜台，打开面板查看" : "Atelier: the counter could not be read, open the panel") : zh ? "Atelier：打开面板" : "Atelier: open the panel";
    if (!current()) return;
    await orca.host.call("statusBar.update", { id: "teams", text, icon: "hammer", tone: attention ? "warning" : briefs ? "accent" : working ? "success" : "neutral", tooltip, visible: true }).catch(() => undefined);
  }
  refreshStatusBar();

  // ----- Agent status
  orca.events.on("agent.status.changed", (payload) => {
    // A chat's status carries no terminal id: its pane key names the chat.
    const terminalId = OrcaAdapter.handleOf(payload) ?? undefined;
    if (process.env.AGENT_TEAM_DEBUG || debugStatus) {
      const role = store.lead(terminalId) ? "lead" : store.member(terminalId)?.title ?? "-";
      orca.log(`status ${role} ${terminalId?.slice(5, 13)} ${payload.state} main=${payload.mainAgent?.state ?? "-"}/${payload.mainAgent?.outcome ?? "-"}`);
    }
    adapter.noteStatus({ ...payload, terminalId });
    void onAgentStatus({ ...payload, terminalId }).catch((error) => orca.log(`status: ${String(error)}`));
  });
  orca.events.on("workspace.removed", (payload: { workspaceId: string; path: string }) => {
    void (async () => {
      for (const lead of store.leads()) if (lead.path === payload.path && !lead.endedAt) await store.patchLead(lead.terminalId, { endedAt: new Date().toISOString() });
    })();
  });

  // ----- Hooks
  const hookDeps: HookDeps = {
    orca,
    store,
    pluginRoot,
    socket: socketPath(pluginRoot),
    nodeBin: process.execPath,
    teamBinDir: dirname(teamBin),
    settings: async () => {
      const value = await settings();
      return { directive: value.directive, defaultTeam: value.defaultTeam, language: value.language };
    },
    locale: () => locale,
  };
  orca.hooks.on("agent.launch.before", async (event, next) => next(await onAgentLaunch(hookDeps, event).catch((error) => {
    orca.log(`launch hook: ${String(error)}`);
    return event;
  })));
  orca.hooks.on("agent.prompt.before", async (event, next) => {
    const changedPrompt = await onAgentPrompt(hookDeps, event, async (terminalId) => {
      const row = adapter.agents.get(terminalId);
      const context = await adapter.focusedWorkspace().catch(() => null);
      const workspaceId = row?.workspaceId ?? context?.workspaceId ?? null;
      const path = workspaceId?.includes("::") ? workspaceId.slice(workspaceId.indexOf("::") + 2) : null;
      return path ? { workspaceId, path } : null;
    }).catch(() => null);
    return next(changedPrompt ?? event);
  });

  // ----- Commands
  orca.commands.register("atelier.openLatestReport", async () => {
    await store.load();
    // The newest commission still running, else the newest one: a commission at its brief has a ticket too.
    const newest = [...store.leads()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const lead = newest.find((entry) => !entry.endedAt) ?? newest[0];
    if (!lead) return locale.startsWith("zh") ? "还没有委托。" : "No commission yet.";
    const result = await api.openTicket({ leadId: lead.terminalId });
    return result.ok ? undefined : result.error;
  });
  orca.commands.register("atelier.openFullScreen", async () => {
    const result = await api.openFullScreen({});
    return result.ok ? undefined : result.error;
  });
  orca.commands.register("atelier.installCommand", async () => {
    const zh = locale.startsWith("zh");
    try {
      const path = installClientCommand(homedir());
      return zh
        ? `已安装 ${path}。其他 agent 或终端可以运行 \`${CLIENT_BIN} help\` 来驱动委托（需要 ~/.local/bin 在 PATH 上，否则用完整路径）。`
        : `Installed ${path}. Other agents and shells can run \`${CLIENT_BIN} help\` to drive commissions (with ~/.local/bin on the PATH, or by its full path).`;
    } catch (error) {
      return zh ? `安装失败：${String(error)}` : `Could not install the command: ${String(error)}`;
    }
  });
  orca.commands.register("atelier.startHere", async () => {
    await orca.host.call("commands.run", { action: "sidebar.right.toggle" }).catch(() => undefined);
    return locale.startsWith("zh") ? "在右侧 Atelier 面板里选择预设并开始委托。也可以在新 agent 的第一条消息开头写 @atelier。" : "Pick a preset in the Atelier panel on the right and start a commission. You can also begin a new agent's first prompt with @atelier.";
  });

  // ----- The agents' `atelier-team` command: on the plugin's socket, and on the sockets earlier versions served, which
  // the agents they started still call.
  const servers = [socketPath(pluginRoot), ...versionSockets(pluginRoot)].map((path) =>
    serveShim(path, (request, caller) => {
      // `atelier`, from any shell: the panel's actions, for other agents and people.
      if (request.client) return handleClient(request, { api, lastReply: lastMessage, send: (id, text) => adapter.send(id, text), state: (id) => adapter.stateOf(id), workspaces: () => adapter.listWorkspaces() });
      if (request.terminalId) noteAgentWorking(request.terminalId);
      return handleShim(request, caller);
    }, (message) => orca.log(message)),
  );
  try {
    writeCurrent(homedir(), { socket: socketPath(pluginRoot), pluginRoot, node: process.execPath, pid: process.pid });
  } catch {
    // `atelier` still finds this plugin by its own folder.
  }
  const stopSweep = startSweep();

  // Leads whose terminal is gone end; checked now and then, not on every view.
  const liveness = setInterval(() => {
    // What waits can change without a change in the store (a permission prompt, a PR going green on GitHub).
    refreshStatusBar();
    void (async () => {
      for (const lead of store.leads().filter((entry) => !entry.endedAt)) {
        const seen = adapter.agents.get(lead.terminalId);
        if (seen && Date.now() - seen.at < 120_000) continue;
        if (!(await adapter.terminalAlive(lead.terminalId))) await store.patchLead(lead.terminalId, { endedAt: new Date().toISOString() });
      }
      await store.prune();
    })().catch(() => undefined);
    // Tailscale coming up later, a new address or a freed port, and a setting change Orca did not announce.
    void tailnet.refresh();
  }, 120_000);
  liveness.unref?.();

  orca.log(`${PLUGIN_MESSAGE_PREFIX} ready: socket ${socketPath(pluginRoot)}, data ${dataDir(pluginRoot)}, cli ${adapter.cliPath ?? "missing"}`);
  deactivateHandlers.push(() => {
    stopSweep();
    clearInterval(liveness);
    clearInterval(dockTimer);
    for (const server of servers) server.close();
    web.close();
    tailnet.dispose();
    presetEdits.close();
    removeCurrent(homedir(), process.pid);
  });
}

const deactivateHandlers: Array<() => void> = [];

export function deactivate(): void {
  for (const handler of deactivateHandlers.splice(0)) handler();
}

/**
 * Serves `atelier-team` on a Unix socket (a named pipe on Windows). Protocol 1: one JSON request line in, one JSON
 * response out. Protocol 2 (the request says `protocol: 2`): while the request is handled, the worker may send `exec`
 * lines, which the command runs as `orca <args> --json` in its own shell and answers with `exec-result` lines; the reply
 * line ends the connection.
 */
function serveShim(path: string, handle: (request: ShimRequest, caller: Caller | null) => Promise<{ text: string; isError: boolean; data?: unknown }>, log: (message: string) => void): Server {
  // Only in a folder of this user's alone: no one else can make the socket first, or reach it.
  const problem = privateSocketFolder(path);
  if (problem) {
    log(`atelier-team socket: not served at ${path}: ${problem}`);
    return createServer();
  }
  // A pipe can't be removed (trying connects to whoever holds it), and goes away with its last holder.
  if (process.platform !== "win32") {
    try {
      unlinkSync(path);
    } catch {
      // No stale socket.
    }
  }
  const server = createServer((socket) => {
    let buffer = "";
    let request: ShimRequest | null = null;
    let next = 1;
    let closed = false;
    const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
    const settleAll = (error: Error) => {
      for (const [, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      pending.clear();
    };
    socket.setEncoding("utf8");
    socket.on("close", () => {
      closed = true;
      settleAll(new Error("The atelier-team command went away."));
    });
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        if (request) {
          // An answer to one of our exec lines.
          let answer: ShimExecResult;
          try {
            answer = JSON.parse(line) as ShimExecResult;
          } catch {
            continue;
          }
          const entry = answer?.kind === "exec-result" ? pending.get(answer.id) : undefined;
          if (!entry) continue;
          pending.delete(answer.id);
          clearTimeout(entry.timer);
          if (answer.ok) entry.resolve(answer.result);
          else entry.reject(Object.assign(new Error(answer.error || "orca CLI failed"), { code: answer.code }));
          continue;
        }
        try {
          request = JSON.parse(line) as ShimRequest;
        } catch {
          socket.end(JSON.stringify({ text: "Malformed request.", isError: true }) + "\n");
          return;
        }
        const live = request;
        const twoWay = (live.protocol ?? 1) >= 2 && !!live.terminalId;
        const caller: Caller | null = twoWay
          ? {
              handle: live.terminalId!,
              exec: <T,>(args: string[], timeoutMs = 120_000) =>
                new Promise<T>((resolve, reject) => {
                  if (closed) return reject(new Error("The atelier-team command went away."));
                  const id = next++;
                  const timer = setTimeout(() => {
                    pending.delete(id);
                    reject(new Error(`orca ${args.slice(0, 2).join(" ")} timed out in the agent's shell`));
                  }, timeoutMs + 5_000);
                  pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
                  const message: ShimExec = { kind: "exec", id, args, timeoutMs };
                  socket.write(JSON.stringify(message) + "\n");
                }),
            }
          : null;
        const finish = (response: { text: string; isError: boolean; data?: unknown }) => {
          settleAll(new Error("The request finished."));
          if (!closed) socket.end(JSON.stringify(twoWay ? { kind: "reply", ...response } : response) + "\n");
        };
        void handle(live, caller).then(finish, (error) => finish({ text: String(error), isError: true }));
      }
    });
    socket.on("error", () => undefined);
  });
  // Only this user may talk to the plugin: `atelier` can start agents. (A Windows pipe has no mode to set.)
  if (process.platform !== "win32") {
    server.on("listening", () => {
      try {
        chmodSync(path, 0o600);
      } catch {
        // The folder's own permissions still apply.
      }
    });
  }
  listenRetrying(server, path, log);
  return server;
}
