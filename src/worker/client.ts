// `atelier`: how an agent or a person outside Orca's agent terminals drives the plugin. It reaches the worker over
// the same socket as `atelier-team`, without a terminal of its own: it lists projects and presets, starts a commission
// with a request, waits for the foreman, confirms a brief, talks to the foreman and reads the ticket. Atelier's own
// actions do the work, so a commission started here is the same as one started in Orca.
//
// The 1.0 names (`sessions`, `board`, `report`, `--team`) now fail with a message naming the new one.
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DECIDE_NOW, waitTitle, type BoardView } from "../shared/board";
import type { ShimRequest, ShimResponse } from "../shared/ipc";
import { isPromptLanguage, RENAMED_MODE_WORDS, renamedName, type TeamMode } from "../shared/modes";
import { modeOfWord, modeWord } from "../shared/presets-view";
import { parseTeam, teamTitle } from "../shared/team";
import type { LeadView, ProjectView, RunDetail, StartInput } from "../shared/views";
import type { Api } from "./api";
import { prText } from "./pr-lines";

export const CLIENT_BIN = "atelier";

/** What the client handler needs: the panel API, the foreman's last words, and a way to type into its terminal. */
export interface ClientDeps {
  api: Api;
  lastReply(terminalId: string): Promise<string | null>;
  send(terminalId: string, text: string): Promise<boolean>;
  state(terminalId: string): string | null;
  /** Orca's workspaces (worktrees and folders), to find the project of a worktree outside the project's folder. */
  workspaces(): Promise<{ path: string; projectId?: string | null }[]>;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

type Args = { words: string[]; flags: Record<string, string | true> };

/** Flags that take a value: `--preset web`. The rest (`--open`, `--all`, `--wait`, `--no-roles`) are switches. */
// `team` stays so `--team web` takes its value and is then refused, rather than misparsing.
const VALUED: ReadonlySet<string> = new Set(["team", "preset", "mode", "language", "worktree", "timeout", "name"]);

/** The command line after the command: `--name value`, `--name=value`, `--flag`, and the rest as words. */
export function parseArgs(input: unknown): Args {
  const raw = input as { args?: unknown; text?: unknown } | null;
  const list: string[] = Array.isArray(raw?.args) ? raw.args.filter((item): item is string => typeof item === "string") : typeof raw?.text === "string" ? [raw.text] : [];
  const words: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index]!;
    if (item === "--") {
      words.push(...list.slice(index + 1));
      break;
    }
    const match = item.match(/^--([a-z][a-z-]*)(?:=(.*))?$/);
    if (!match) {
      words.push(item);
      continue;
    }
    const [, name, value] = match;
    const next = list[index + 1];
    if (value !== undefined) flags[name!] = value;
    // Only these flags take the next word; `--wait` takes it when it is a number of seconds.
    else if (next !== undefined && !next.startsWith("--") && (VALUED.has(name!) || (name === "wait" && /^\d+$/.test(next)))) flags[name!] = list[++index]!;
    else flags[name!] = true;
  }
  return { words, flags };
}

const text = (value: string | true | undefined): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const ok = (lines: (string | null | false | undefined)[], data: unknown): ShimResponse => ({ isError: false, text: lines.filter((line): line is string => typeof line === "string").join("\n"), data });
const fail = (message: string): ShimResponse => ({ isError: true, text: message, data: { error: message } });

export const CLIENT_HELP = `${CLIENT_BIN}: start and follow Atelier commissions in Orca, from any shell.

  ${CLIENT_BIN} projects                         Orca's projects, their project presets, and the stored presets
  ${CLIENT_BIN} presets                          The stored presets: foreman, roles, candidates, mode
  ${CLIENT_BIN} presets save <project preset> [--name <name>] [--no-roles]
                                                 Save a project preset (a .team.json file) as a stored preset,
                                                 checked as the Presets screen checks it; a preset of that name is
                                                 updated. --no-roles leaves out the fixed roles (their folders
                                                 belong to one project)
  ${CLIENT_BIN} presets rm <name|id>             Delete a stored preset, named in full or by id
  ${CLIENT_BIN} start <path> [options] <request> Start a commission on the request; prints the foreman's id
      --preset <name|id|file>     the preset to start from. Looked up in this order: a project preset of the
                                  project (its name or its .agents/teams/… path), then a stored preset (its id,
                                  its name, or a name only it starts with). A name that is both a project preset
                                  and an unrelated stored preset is refused: give the file or the id. Default: the
                                  project's only project preset, else the "Default preset" setting
      --mode auto|shared|solo|none   this commission's mode (default: the preset's): hands share one bench
                                  (shared), or work solo and report to the foreman (solo)
      --language zh|en            the agents' language (default: the preset's, else Orca's)
      --worktree <name>           work on a new bench (a worktree) of the project instead of <path> itself
      --wait [seconds]            then wait as \`wait\` does
  ${CLIENT_BIN} counter [--browser]              What waits on you across every commission (five first), the hands at
                                                 work, the commissions by project and the measures; --browser opens
                                                 the counter, live, in a tab of your default browser
  ${CLIENT_BIN} commissions [--all] [--browser]  The commissions and their state (--all: ended ones too);
                                                 --browser opens the counter
  ${CLIENT_BIN} status <foreman>                 A commission: mode, hands, pending brief, the foreman's last reply
  ${CLIENT_BIN} wait <foreman> [--timeout seconds]  Wait until the foreman stops working (default 540 s): it
                                                 replied, a brief waits for confirmation, or it needs a permission
  ${CLIENT_BIN} say <foreman> <message>          Send the foreman a message, as the person it works for
  ${CLIENT_BIN} confirm <foreman>                Confirm the brief and piece plan waiting on a shared bench (as
                                                 Confirm in Atelier does)
  ${CLIENT_BIN} mode <foreman> <auto|shared|solo|none>   Switch the commission's mode (until auto has chosen)
  ${CLIENT_BIN} ticket <foreman|commission> [--open] [--browser]   The commission's ticket: brief, pieces, hands and
                                                 their results; --open shows it in Orca, --browser in a tab of your
                                                 default browser (live)
  ${CLIENT_BIN} end <foreman>                    End the commission (its agents keep running in Orca)

  Add --json to any command for JSON. <path> is a project or workspace folder Orca knows; <foreman> is the id \`start\`
  printed (a prefix is enough).

A typical commission, for an agent driving it:
  ${CLIENT_BIN} start ~/code/app --preset web "Add a dark mode toggle to the settings page" --wait
  ${CLIENT_BIN} start ~/code/app --preset "Fast pair" "Fix the flaky login test"
  # shared bench: the foreman first asks questions and records a brief; answer with \`say\`, confirm with \`confirm\`
  ${CLIENT_BIN} wait <foreman>        # until the foreman reports
  ${CLIENT_BIN} ticket <foreman>      # what each hand did`;

type PresetEntry = { id: string; team: { name?: string; mode: string; lead: { agent: string; model?: string }; roles: unknown[]; candidates: { agent: string; model?: string }[] } };

/** The preset a name or id names: its id, its name (any case), else a name it alone starts with. */
function pickPreset<P extends PresetEntry>(presets: P[], given: string): P | string {
  const key = given.trim().toLowerCase();
  const exact = presets.find((entry) => entry.id === given.trim()) ?? presets.find((entry) => teamTitle(entry.team as never).toLowerCase() === key);
  if (exact) return exact;
  const starts = presets.filter((entry) => teamTitle(entry.team as never).toLowerCase().startsWith(key));
  if (starts.length === 1) return starts[0]!;
  const names = presets.map((entry) => `"${teamTitle(entry.team as never)}"`).join(", ") || `none yet (save one from the Presets screen, or with \`${CLIENT_BIN} presets save\`)`;
  return starts.length ? `"${given}" matches ${starts.length} presets: ${starts.map((entry) => `"${teamTitle(entry.team as never)}"`).join(", ")}.` : `No preset "${given}". Presets: ${names}.`;
}

const presetLine = (preset: PresetEntry) => {
  const team = preset.team;
  const runtime = (entry: { agent: string; model?: string }) => `${entry.agent}${entry.model ? `/${entry.model}` : ""}`;
  return `${teamTitle(team as never)} (${preset.id}) · ${modeWord(team.mode as TeamMode)} · foreman ${runtime(team.lead)} · ${team.roles.length} roles · ${team.candidates.length ? `candidates ${team.candidates.map(runtime).join(", ")}` : "no candidates"}`;
};

/** The commission a foreman's id (or a unique prefix of one) names. */
function pickLead(leads: LeadView[], given: string | undefined): LeadView | string {
  if (!given) return leads.filter((lead) => !lead.ended).length === 1 ? leads.find((lead) => !lead.ended)! : "Name the commission: its foreman's id, from `atelier commissions`.";
  const exact = leads.find((lead) => lead.terminalId === given);
  if (exact) return exact;
  const matches = leads.filter((lead) => lead.terminalId.startsWith(given) || lead.terminalId.includes(given));
  if (matches.length === 1) return matches[0]!;
  return matches.length ? `"${given}" matches ${matches.length} commissions: ${matches.map((lead) => lead.terminalId).join(", ")}.` : `No commission "${given}". \`atelier commissions\` lists them.`;
}

const normalized = (path: string) => path.replace(/\/+$/, "");
const realOr = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
const home = () => process.env.HOME ?? "";
const expand = (path: string) => (path.startsWith("~/") ? `${home()}${path.slice(1)}` : path);

/**
 * Where to start: the project a path is in (or names), and the checkout to run in: the workspace the path is in (a
 * worktree may sit outside its project's folder), else the project's own folder.
 */
function placeOf(projects: ProjectView[], workspaces: { path: string; projectId?: string | null }[], given: string): { project: ProjectView; path: string } | null {
  // Orca keeps real paths (/private/tmp, not /tmp): follow links in what was given.
  const path = normalized(realOr(expand(given)));
  const inside = (root: string) => path === normalized(root) || path.startsWith(`${normalized(root)}/`);
  const workspace = workspaces.filter((row) => inside(row.path)).sort((a, b) => b.path.length - a.path.length)[0];
  const project =
    (workspace?.projectId ? projects.find((entry) => entry.id === workspace.projectId) : undefined) ??
    projects.filter((entry) => inside(entry.path)).sort((a, b) => b.path.length - a.path.length)[0] ??
    projects.find((entry) => entry.name === given);
  if (!project) return null;
  return { project, path: workspace ? normalized(workspace.path) : project.path };
}

const minutesText = (minutes: number) => (minutes < 90 ? `${Math.round(minutes)} min` : minutes < 48 * 60 ? `${(minutes / 60).toFixed(1)} h` : `${(minutes / 1440).toFixed(1)} days`);

/** The counter as text: what waits on you first, then who works, the lanes, and the measures of the last 28 days. */
export function boardLines(view: BoardView): string[] {
  const { waiting, hands, lanes, metrics } = view;
  const lines = [waiting.length ? `Waiting on you (${waiting.length}):` : "Nothing waits on you."];
  for (const item of waiting.slice(0, DECIDE_NOW)) {
    lines.push(`- ${waitTitle(item, "en")} · ${item.project} · ${item.commission}${item.url ? ` · ${item.url}` : ""}`);
  }
  if (waiting.length > DECIDE_NOW) lines.push(`  and ${waiting.length - DECIDE_NOW} more`);
  lines.push("", `Hands working: ${hands.working} of ${hands.cap}${hands.byModel.length ? ` (${hands.byModel.map(({ model, count }) => `${count} ${model}`).join(", ")})` : ""}`);
  lines.push("", lanes.length ? "Commissions:" : "No open commissions.");
  for (const lane of lanes) {
    lines.push(`${lane.project}:`);
    for (const commission of lane.commissions) {
      const total = commission.tasks.todo + commission.tasks.doing + commission.tasks.done;
      const prs = commission.prs.map((pr) => `#${pr.number} ${pr.state === "open" ? pr.verdict : pr.state}`).join(", ");
      lines.push(`- ${commission.title} · ${commission.state} · ${commission.tasks.done}/${total} pieces${prs ? ` · PRs ${prs}` : ""}${commission.waiting ? ` · ${commission.waiting} waiting on you` : ""} · foreman ${commission.leadId}`);
    }
  }
  const { accepted, readyToMerge, ci, reverts } = metrics;
  lines.push(
    "",
    `Measures (last 28 days${metrics.since ? `, counted since ${metrics.since.slice(0, 10)} when the ledger started` : ""}):`,
    `- Accepted changes: ${accepted.week} this week, ${accepted.month} in 28 days`,
    `- Per accepted change: ${metrics.costPerAccepted === null ? "no data" : `$${metrics.costPerAccepted.toFixed(2)} at API prices, ${(metrics.tokensPerAccepted ?? 0).toLocaleString("en-US")} fresh tokens (cache reads left out)`}`,
    `- From ready to merged: ${readyToMerge.medianMinutes === null ? "no data" : `median ${minutesText(readyToMerge.medianMinutes)} over ${readyToMerge.samples} PRs`}`,
    `- CI: ${ci.failed} of ${ci.finished} finished heads failed${ci.infra ? `, ${ci.infra} on infrastructure` : ""}${ci.topSteps.length ? `; most failed: ${ci.topSteps.map(({ step, count }) => `${step} (${count})`).join(", ")}` : ""}`,
    `- Reverts: ${reverts === null ? "GitHub could not be asked" : reverts.count ? `${reverts.count} (${reverts.prs.join(", ")})` : "none"}`,
  );
  return lines;
}

function sessionLines(lead: LeadView): string[] {
  const run = lead.run;
  return [
    `${lead.terminalId}  ${lead.teamTitle} · ${modeWord(lead.effective)}${lead.locked ? " (locked)" : ""} · ${lead.ended ? "ended" : lead.state} · ${lead.path}`,
    run ? `  commission ${run.id}: ${run.title} · ${modeWord(run.mode)} · ${run.status} · round ${run.round}/${run.rounds}` : "  no work started yet",
    lead.pendingBrief && !lead.pendingBrief.confirmed ? `  a brief waits for confirmation: ${lead.pendingBrief.brief.title}` : null,
  ].filter((line): line is string => !!line);
}

function briefLines(lead: LeadView): string[] {
  const pending = lead.pendingBrief;
  if (!pending) return [];
  const { brief } = pending;
  const list = (title: string, items: string[]) => (items.length ? [title, ...items.map((item) => `  - ${item}`)] : []);
  return [
    `Brief${pending.confirmed ? " (confirmed)" : " (waiting for confirmation: `atelier confirm`, or `say` what to change)"}: ${brief.title}`,
    `Goal: ${brief.goal}`,
    ...list("Requirements:", brief.requirements),
    ...list("Acceptance:", brief.acceptance),
    ...list("Constraints:", brief.constraints),
    ...list("Out of scope:", brief.outOfScope),
    ...list("Piece plan:", pending.tasks.map((task) => `${task.title}${task.role ? ` (${task.role})` : ""}${task.after.length ? ` after ${task.after.join(", ")}` : ""}`)),
    `Roles: ${pending.roles.join(", ") || "-"} · rounds: ${pending.rounds}${pending.planApproval ? " · plans need approval" : ""}`,
  ];
}

function statusLines(lead: LeadView, reply: string | null): string[] {
  return [
    ...sessionLines(lead),
    lead.members.length ? `Hands: ${lead.members.map((member) => `${member.title} (${member.agent}${member.model ? `/${member.model}` : ""}, ${member.state})`).join("; ")}` : "Hands: none started yet",
    ...briefLines(lead),
    reply ? `\nThe foreman's last reply:\n${reply}` : null,
  ].filter((line): line is string => typeof line === "string");
}

function reportLines(run: RunDetail): string[] {
  const lines = [`Commission ${run.id}: ${run.title} · ${modeWord(run.mode)} · ${run.status} · round ${run.round}/${run.rounds}`];
  if (run.reason) lines.push(`Why this mode: ${run.reason}`);
  if (run.brief) lines.push(`Brief: ${run.brief.goal}`, ...run.brief.acceptance.map((item) => `  ✓ ${item}`));
  for (const batch of run.batches) if (batch.summary) lines.push(`Summary (batch ${batch.round}): ${batch.summary}`);
  if (run.tasks.length) {
    lines.push("Pieces:");
    for (const task of run.tasks) lines.push(`  ${task.id} [${task.state}] ${task.title}${task.ownerTitle ? ` — ${task.ownerTitle}` : task.role ? ` (${task.role})` : ""}${task.result ? `: ${task.result}` : ""}`);
  }
  lines.push("Hands:");
  for (const member of run.members) {
    lines.push(`  ${member.title} (${member.role}, ${member.agent ?? "?"}${member.model ? `/${member.model}` : ""}) ${member.state}${member.result ? `\n    ${member.result.replace(/\n/g, "\n    ")}` : ""}`);
    if (member.pr) lines.push(`    PR ${prText(member.pr, false)}`);
    if (member.ciError) lines.push(`    CI can't be followed: ${member.ciError}`);
  }
  return lines;
}

/** The message for a mode word renamed in 1.0 (`team`, `delegation`), else null. */
function renamedMode(word: string | undefined): string | null {
  const now = word ? renamedName(RENAMED_MODE_WORDS, word.toLowerCase()) : null;
  return now ? `"${word}" was renamed to "${now}" in 1.0.` : null;
}

/** Runs one `atelier` command. */
export async function handleClient(request: ShimRequest, deps: ClientDeps): Promise<ShimResponse> {
  const { api } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? Date.now;
  // Three commands renamed in 1.0: an old name fails with a message naming the new one, without running.
  const RENAMED: Readonly<Record<string, string>> = { sessions: "commissions", board: "counter", report: "ticket" };
  const typed = request.command.trim().toLowerCase();
  const renamed = renamedName(RENAMED, typed);
  if (renamed) return fail(`"${typed}" was renamed to "${renamed}" in 1.0.`);
  const command = typed;
  const { words, flags } = parseArgs(request.input);
  if (flags.team !== undefined) return fail('"--team" was renamed to "--preset" in 1.0.');

  const leads = async () => (await api.state()).leads;
  const lead = async (given: string | undefined) => pickLead(await leads(), given);

  /** Waits until the foreman stops working: it replied, a brief waits, or it is blocked; or the time runs out. */
  const waitFor = async (terminalId: string, seconds: number) => {
    const deadline = now() + seconds * 1000;
    const started = now();
    let sawWork = false;
    let idleSince: number | null = null;
    for (;;) {
      const view = await api.session({ terminalId });
      if (!view) return fail(`The commission ${terminalId} is gone.`);
      const state = deps.state(terminalId) ?? view.state;
      const leadWorking = state === "working";
      // The foreman doesn't wait for its hands: it ends its turn while they work and is woken when they report. So the
      // commission is still busy while a hand works, and while results wait for the foreman's next turn.
      const detail = !leadWorking && view.run?.status === "active" ? await api.runDetail({ runId: view.run.id }).catch(() => null) : null;
      const members = (detail?.members ?? []).filter((member) => !member.retired);
      const membersWorking = members.filter((member) => member.state === "working").length;
      const membersBlocked = members.filter((member) => member.state === "attention");
      const uncollected = members.filter((member) => !member.collected && member.state !== "working" && member.state !== "attention").length;
      const working = leadWorking || membersWorking > 0;
      if (working) {
        sawWork = true;
        idleSince = null;
      } else if (idleSince === null) idleSince = now();
      const briefWaits = !!view.pendingBrief && !view.pendingBrief.confirmed;
      const idleFor = idleSince === null ? 0 : now() - idleSince;
      // Results the foreman hasn't collected: give it time to start its integration turn.
      const settle = uncollected > 0 ? 90_000 : 4000;
      const outcome =
        view.ended ? "ended"
        : state === "blocked" ? "blocked"
        : membersBlocked.length ? "member"
        : briefWaits && !working ? "brief"
        // An agent reports idle while it starts: idle counts once it worked, or after a while without working.
        : !working && ((sawWork && idleFor >= settle) || (!sawWork && now() - started >= 30_000 && idleFor >= settle)) ? "replied"
        : now() >= deadline ? "timeout"
        : null;
      if (outcome) {
        const reply = await deps.lastReply(terminalId).catch(() => null);
        const head = {
          ended: "The commission has ended.",
          blocked: "The foreman is waiting for a permission in Orca: allow or deny it there, then wait again.",
          member: `A hand waits for a person in Orca (a permission prompt in its terminal or chat): ${membersBlocked.map((member) => member.title).join(", ")}. Answer it there, then wait again.`,
          brief: "The foreman recorded a brief and waits for confirmation: `confirm` it, or `say` what to change.",
          replied: "The foreman finished its turn.",
          timeout: `Still working after ${seconds} s (the foreman or its hands): wait again.`,
        }[outcome];
        return ok([head, "", ...statusLines(view, reply)], { outcome, session: view, lastReply: reply });
      }
      await sleep(2000);
    }
  };

  /** `presets save`: a project preset, checked as the Presets screen checks it, kept as a stored preset; the preset of its name is updated. */
  const savePresetFile = async (given: string) => {
    if (!given) return fail(`Usage: ${CLIENT_BIN} presets save <project preset> [--name <name>] [--no-roles]`);
    if (flags.name !== undefined && !text(flags.name)) return fail("--name takes the preset's name.");
    // Read by the worker, relative to the folder the command ran in.
    const file = resolve(request.cwd, expand(given));
    let source: string;
    try {
      source = await readFile(file, "utf8");
    } catch (error) {
      return fail(`Can't read the project preset ${file}: ${(error as Error).message}`);
    }
    const parsed = parseTeam(source);
    if (!parsed.ok) return fail([`${file} is not a valid project preset:`, ...parsed.errors.map((error) => `  - ${error}`)].join("\n"));
    // As "Save as preset" in Atelier: without the preset the file was made from.
    const { preset: _origin, ...team } = parsed.team;
    const name = text(flags.name) ?? teamTitle(parsed.team, file);
    const dropped = flags["no-roles"] ? team.roles.length : 0;
    const kept = { ...team, name, roles: dropped ? [] : team.roles };
    const existing = (await api.presets()).find((entry) => teamTitle(entry.team).toLowerCase() === name.toLowerCase());
    const saved = await api.savePreset({ preset: { ...(existing ? { id: existing.id } : {}), team: kept } });
    if (!saved.ok) return fail([`The preset "${name}" was not saved:`, ...saved.errors.map((error) => `  - ${error}`)].join("\n"));
    return ok(
      [
        `${existing ? "Updated" : "Saved"} the preset "${name}" (${saved.id})${dropped ? `, without its ${dropped} fixed role${dropped === 1 ? "" : "s"}` : ""}.`,
        `Start it in any project: \`${CLIENT_BIN} start <path> --preset "${name}" <request>\``,
      ],
      { preset: { id: saved.id, name, updated: !!existing, roles: kept.roles.length, candidates: kept.candidates.length } },
    );
  };

  /** `presets rm`: deletes the preset named in full or by id; commissions started from it keep their copy of it. */
  const removePreset = async (given: string) => {
    if (!given) return fail(`Usage: ${CLIENT_BIN} presets rm <name|id>`);
    const presets = await api.presets();
    const found = presets.find((entry) => entry.id === given) ?? presets.find((entry) => teamTitle(entry.team).toLowerCase() === given.toLowerCase());
    if (!found) {
      // A stored entry this version can't read is not listed, but the Presets screen shows its id: delete by that id.
      const gone = await api.deletePreset({ id: given });
      if (gone.ok) return ok([`Deleted the stored preset ${given}, which this version of Atelier could not read.`], { deleted: { id: given, name: null } });
      return fail(`No preset "${given}" (name it in full, or by id). Presets: ${presets.map((entry) => `"${teamTitle(entry.team)}" (${entry.id})`).join(", ") || "none"}.`);
    }
    const removed = await api.deletePreset({ id: found.id });
    if (!removed.ok) return fail(`The preset "${teamTitle(found.team)}" (${found.id}) was already deleted.`);
    const name = teamTitle(found.team);
    return ok([`Deleted the preset "${name}" (${found.id}). Commissions started from it keep their copy of it.`], { deleted: { id: found.id, name } });
  };

  switch (command) {
    case "":
    case "help":
    case "--help":
    case "-h":
      return ok([CLIENT_HELP], { help: CLIENT_HELP });

    case "projects": {
      const state = await api.state();
      const lines: string[] = [];
      for (const project of state.projects) {
        lines.push(`${project.name}  ${project.path}`);
        for (const team of project.teams) lines.push(`  project preset ${team.title} (${team.file})${team.mode ? ` · ${modeWord(team.mode as TeamMode)}` : ""}${team.errors.length ? ` · problems: ${team.errors.join("; ")}` : ""}`);
        if (!project.teams.length) lines.push("  no project preset yet");
      }
      if (state.presets.length) lines.push("", "Presets:", ...state.presets.map((preset) => `  ${teamTitle(preset.team)} (${preset.id}) · ${modeWord(preset.team.mode)}`));
      if (state.pluginReady.problems.length) lines.push("", "Problems:", ...state.pluginReady.problems.map((problem) => `  ${problem}`));
      return ok(lines.length ? lines : ["Orca has no projects yet."], { projects: state.projects, presets: state.presets.map((preset) => ({ id: preset.id, name: teamTitle(preset.team), mode: modeWord(preset.team.mode) })), presetsProblem: state.presetsProblem, problems: state.pluginReady.problems });
    }

    case "presets": {
      const [action, ...rest] = words;
      if (action === "save") return savePresetFile(rest.join(" ").trim());
      if (action === "rm") return removePreset(rest.join(" ").trim());
      if (action) return fail(`Unknown presets command "${action}": use \`${CLIENT_BIN} presets\`, \`presets save <project preset>\` or \`presets rm <name|id>\`.`);
      const { presets, presetsProblem, unreadablePresets } = await api.state();
      if (presetsProblem) return fail(presetsProblem);
      const unreadableLines = unreadablePresets.map((entry) => `${entry.name ?? "unnamed"}${entry.id ? ` (${entry.id})` : ""} · this version of Atelier can't read it (${entry.why})${entry.id ? `; remove it with \`${CLIENT_BIN} presets rm ${entry.id}\`` : ""}`);
      return ok(presets.length || unreadableLines.length ? [...presets.map(presetLine), ...unreadableLines] : [`No presets yet. Save one from the Presets screen, or with \`${CLIENT_BIN} presets save <project preset>\`.`], {
        unreadable: unreadablePresets,
        presets: presets.map((preset) => ({ id: preset.id, name: teamTitle(preset.team), mode: modeWord(preset.team.mode), lead: preset.team.lead, roles: preset.team.roles.map((role) => ({ name: role.name, agent: role.agent, model: role.model })), candidates: preset.team.candidates.map((entry) => ({ name: entry.name, agent: entry.agent, model: entry.model })) })),
      });
    }

    case "commissions": {
      const list = await leads();
      const shown = flags.all ? list : list.filter((entry) => !entry.ended);
      const lines = shown.length ? shown.flatMap(sessionLines) : ["No commissions. Start one with `atelier start <path> <request>`."];
      if (flags.browser) {
        const opened = await api.openInBrowser({});
        if (!opened.ok) return fail(opened.error ?? "The counter could not be opened in the browser.");
        return ok([...lines, "", `Opened in the browser: ${opened.url}`], { sessions: shown, url: opened.url });
      }
      return ok(lines, { sessions: shown });
    }

    case "counter": {
      const view = await api.board();
      const lines = boardLines(view);
      if (flags.browser) {
        const opened = await api.openInBrowser({});
        if (!opened.ok) return fail(opened.error ?? "The counter could not be opened in the browser.");
        return ok([...lines, "", `Opened in the browser: ${opened.url}`], { board: view, url: opened.url });
      }
      return ok(lines, { board: view });
    }

    case "start": {
      const [where, ...rest] = words;
      const requestText = rest.join(" ").trim();
      if (!where || !requestText) return fail(`Usage: ${CLIENT_BIN} start <project or workspace path> [--preset <name>] [--mode <mode>] <request>`);
      const state = await api.state();
      const place = placeOf(state.projects, await deps.workspaces().catch(() => []), where);
      if (!place) return fail(`Orca has no project at ${where}. Add the folder to Orca first; \`atelier projects\` lists them.`);
      const { project, path } = place;
      // A flag given without its value (`--mode --wait`) is a mistake, not a default: a bare --worktree would start in
      // the checkout itself.
      const bare = ["preset", "mode", "language", "worktree"].find((name) => flags[name] === true);
      if (bare) return fail(`--${bare} takes a value.`);
      const mode = text(flags.mode);
      const chosenMode = mode ? modeOfWord(mode) : null;
      if (mode && !chosenMode) return fail(renamedMode(mode) ?? "--mode takes auto, shared, solo or none.");
      const language = text(flags.language);
      if (language && !isPromptLanguage(language)) return fail("--language takes zh or en.");
      const given = flags.preset;
      const wanted = text(given);
      if (given !== undefined && !wanted) return fail("--preset takes a preset's name or id (`atelier projects` and `atelier presets` list them).");
      // The preset, in this order: a project preset of the project (by name or path), a stored preset (by id, name or
      // a name only it starts with), else the project's only project preset, else the "Default preset" setting. For a
      // new bench (worktree) the worker resolves it once the worktree exists, so a project preset merged on the remote
      // but not pulled into the project's checkout is found there.
      const worktree = text(flags.worktree);
      let file: ProjectView["teams"][number] | undefined;
      let preset: (typeof state.presets)[number] | undefined;
      let team: StartInput["team"];
      if (worktree) {
        const named = wanted ?? null;
        const fallback = named ?? (state.settings.defaultTeam || null);
        const picked = fallback ? pickPreset(state.presets, fallback) : undefined;
        // A name that matches several stored presets says which, rather than "not found" once the worktree exists.
        if (named && typeof picked === "string" && picked.includes(" matches ")) return fail(picked);
        team = { kind: "named", name: named, root: project.path, ...(picked && typeof picked !== "string" ? { presetId: picked.id } : {}) };
      } else {
        const chosen = wanted ?? (project.teams.length === 1 ? project.teams[0]!.file : state.settings.defaultTeam || undefined);
        const storedNames = state.presetsProblem ? `could not be read (${state.presetsProblem})` : state.presets.map((entry) => teamTitle(entry.team)).join(", ") || "none";
        if (!chosen) return fail(`${project.name} has ${project.teams.length ? `${project.teams.length} project presets` : "no project preset"}: name one with --preset (project presets: ${project.teams.map((team) => team.title).join(", ") || "none"}; presets: ${storedNames}).`);
        const key = chosen.toLowerCase();
        file = project.teams.find((team) => team.file === chosen || team.title.toLowerCase() === key || team.file.toLowerCase().endsWith(`/${key}.team.json`));
        // Before 1.0, --preset named a stored preset only: a --preset name that is also an unrelated stored preset is
        // asked again, not decided by the order. A project preset copied from that stored preset is the project's
        // version of it.
        const twin = file && text(flags.preset) && !chosen.includes("/") ? state.presets.find((entry) => entry.id === chosen || teamTitle(entry.team).toLowerCase() === key) : undefined;
        if (file && twin && file.presetId !== twin.id) return fail(`"${chosen}" is both a project preset (${file.file}) and a stored preset (${twin.id}): name the project preset by its file, or the stored one by its id.`);
        let picked: (typeof state.presets)[number] | string | undefined;
        // The stored presets could not be read, or this one can't be by this version: say why, not that it does not exist.
        if (!file && state.presetsProblem) return fail(state.presetsProblem);
        const stuck = file ? undefined : state.unreadablePresets.find((entry) => entry.id === chosen || entry.name?.toLowerCase() === key);
        if (stuck) return fail(`This version of Atelier can't read the stored preset "${stuck.name ?? stuck.id}" (${stuck.why}).`);
        if (!file) {
          picked = pickPreset(state.presets, chosen);
          preset = typeof picked === "string" ? undefined : picked;
        }
        // An ambiguous name says which presets it matches; no match at all says where it looked.
        if (!file && !preset) return fail(typeof picked === "string" && picked.includes(" matches ") ? picked : `No preset "${chosen}" for ${project.name}. Project presets: ${project.teams.map((team) => team.title).join(", ") || "none"}; presets: ${storedNames}.`);
        if (file?.errors.length) return fail(`The project preset ${file.file} has problems: ${file.errors.join("; ")}`);
        team = file ? { kind: "file", file: file.file, root: project.path } : { kind: "preset", presetId: preset!.id };
      }
      const input: StartInput = {
        ...(worktree ? { projectPath: project.path, newWorkspace: { name: worktree } } : { workspacePath: path }),
        team,
        request: requestText,
        ...(chosenMode ? { mode: chosenMode as TeamMode } : {}),
        ...(language ? { language: language as "zh" | "en" } : {}),
      };
      const started = await api.start(input);
      const head = [`Started ${file ? `the project preset ${file.title}` : preset ? `the preset ${teamTitle(preset.team)}` : started.team} in ${started.path}.`, `Foreman: ${started.terminalId}`];
      if (flags.wait) {
        const waited = await waitFor(started.terminalId, Number(text(flags.wait) ?? 540) || 540);
        return { ...waited, text: [...head, "", waited.text].join("\n"), data: { started, ...(waited.data as object) } };
      }
      return ok([...head, `Next: \`${CLIENT_BIN} wait ${started.terminalId}\``], { started });
    }

    case "status": {
      const found = await lead(words[0]);
      if (typeof found === "string") return fail(found);
      const reply = await deps.lastReply(found.terminalId).catch(() => null);
      return ok(statusLines(found, reply), { session: found, lastReply: reply });
    }

    case "wait": {
      const found = await lead(words[0]);
      if (typeof found === "string") return fail(found);
      const seconds = Math.min(Math.max(Number(text(flags.timeout) ?? 540) || 540, 5), 3600);
      return waitFor(found.terminalId, seconds);
    }

    case "say": {
      const [given, ...rest] = words;
      const message = rest.join(" ").trim();
      const found = await lead(given);
      if (typeof found === "string") return fail(found);
      if (!message) return fail(`Usage: ${CLIENT_BIN} say <foreman> <message>`);
      if (found.ended) return fail("That commission has ended.");
      const sent = await deps.send(found.terminalId, message);
      return sent ? ok([`Sent to ${found.terminalId}. \`${CLIENT_BIN} wait ${found.terminalId}\` waits for its answer.`], { sent: true }) : fail("Orca did not take the message: the foreman's terminal may be gone.");
    }

    case "confirm": {
      const found = await lead(words[0]);
      if (typeof found === "string") return fail(found);
      if (!found.pendingBrief || found.pendingBrief.confirmed) return fail("No brief waits for confirmation in that commission.");
      const result = await api.confirmBrief({ terminalId: found.terminalId });
      return result.ok ? ok([`Confirmed "${found.pendingBrief.brief.title}". The foreman starts the hands now.`], result) : fail(result.error ?? "The brief could not be confirmed.");
    }

    case "mode": {
      const [given, mode] = words;
      const found = await lead(given);
      if (typeof found === "string") return fail(found);
      const chosen = modeOfWord(mode);
      if (!chosen) return fail(renamedMode(mode) ?? `Usage: ${CLIENT_BIN} mode <foreman> <auto|shared|solo|none>`);
      const result = await api.setMode({ terminalId: found.terminalId, mode: chosen });
      return result.ok ? ok([`The commission runs in ${modeWord(chosen)} mode now.`], result) : fail(result.error ?? "The mode could not be changed.");
    }

    case "ticket": {
      const given = words[0];
      const list = await leads();
      const found = given ? pickLead(list, given) : pickLead(list, undefined);
      // --open shows the commission's ticket, which a commission still at its brief has too.
      if (flags.open && typeof found !== "string" && !found.run) {
        const opened = await api.openTicket({ leadId: found.terminalId });
        return opened.ok ? ok(["Opened the commission's ticket in Orca."], opened) : fail(opened.error ?? "The ticket could not be opened.");
      }
      const runId = typeof found === "string" ? given : found.run?.id;
      if (!runId) return fail(typeof found === "string" ? found : "That commission has no work started yet.");
      const run = await api.runDetail({ runId });
      if (!run) return fail(typeof found === "string" ? found : `No commission ${runId}.`);
      if (flags.open) {
        const opened = await api.openTicket({ leadId: run.leadAgentId });
        if (!opened.ok) return fail(opened.error ?? "The ticket could not be opened.");
      }
      if (flags.browser) {
        const opened = await api.openInBrowser({ runId: run.id });
        if (!opened.ok) return fail(opened.error ?? "The ticket could not be opened in the browser.");
        return ok([...reportLines(run), "", `Opened in the browser: ${opened.url}`], { run, url: opened.url });
      }
      return ok(reportLines(run), { run });
    }

    case "end": {
      const found = await lead(words[0]);
      if (typeof found === "string") return fail(found);
      const ended = await api.endSession({ terminalId: found.terminalId });
      if (!ended.ok) return fail(ended.error ?? "The commission could not be ended.");
      return ok([`Ended the commission ${found.terminalId}. Its agents stay open in Orca.`], { ended: true });
    }

    default:
      return fail(`Unknown command "${request.command}".\n\n${CLIENT_HELP}`);
  }
}
