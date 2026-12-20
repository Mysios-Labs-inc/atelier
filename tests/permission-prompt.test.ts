import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { OrcaAdapter } from "../src/worker/adapter";
import { createApi } from "../src/worker/api";
import { initCollaboration } from "../src/worker/collab";
import { answerKeys, maskSecrets, recognizePrompt } from "../src/worker/permission-prompt";
import { Store, type LeadSession } from "../src/worker/store";
import { checkTeam } from "../src/shared/team";
import type { Question } from "../src/shared/ticket";
import afterAllow from "./fixtures/omp-after-allow.json";
import bashPrompt from "./fixtures/omp-allow-tool-bash.json";
import writePrompt from "./fixtures/omp-allow-tool-write.json";

// The fixtures are screens read from omp 19.8.4 started with `--approval-mode=always-ask` (`orca terminal read --screen`),
// in a sandbox repo: the prompt for bash, the prompt for write, and the screen after the bash call was allowed.

const bash = bashPrompt as string[];

describe("recognizing omp's permission prompt", () => {
  it("returns the header, the tool's details and the options of a prompt on screen, without the frame", () => {
    expect(recognizePrompt("omp", bash)).toEqual({ lines: ["Allow tool: bash", "Command: git log -1 --oneline", "❯ Approve", "  Approve bash for this session", "  Deny"], truncated: false, options: 3 });
    expect(recognizePrompt("omp", writePrompt as string[])).toEqual({ lines: ["Allow tool: write", "Path: /tmp/atelier-prompt-check.txt · Content: hi", "❯ Approve", "  Approve write for this session", "  Deny"], truncated: false, options: 3 });
  });

  it("finds nothing once the agent moved on", () => {
    expect(recognizePrompt("omp", afterAllow as string[])).toBeNull();
  });

  it("finds nothing when the prompt is not the last thing on screen", () => {
    expect(recognizePrompt("omp", [...bash, "", "The agent printed more.", "And more.", "And more.", "And more."])).toBeNull();
    expect(recognizePrompt("omp", [...bash, "╭─ Allow tool: write ──╮"])).toBeNull();
  });

  it("finds nothing for an agent it does not know, or a prompt it cannot read whole", () => {
    expect(recognizePrompt("claude", bash)).toBeNull();
    expect(recognizePrompt("codex", bash)).toBeNull();
    expect(recognizePrompt("omp", [])).toBeNull();
    // The frame is cut: no option rows, no hint row.
    const cut = bash.slice(0, bash.findIndex((line) => line.startsWith("├")));
    expect(recognizePrompt("omp", cut)).toBeNull();
    // A hint row that does not name Esc as deny: its keys are not the ones this module sends.
    expect(recognizePrompt("omp", bash.map((line) => line.replace("⎋ deny", "⎋ close")))).toBeNull();
  });

  it("finds nothing when Enter would not be a one-call approval", () => {
    const moved = bash.map((line) => (line.includes("❯ Approve ") ? line.replace("❯ Approve ", "  Approve ") : line.replace("  Approve bash for", "❯ Approve bash for")));
    expect(recognizePrompt("omp", moved)).toBeNull();
    const onDeny = bash.map((line) => (line.includes("❯ Approve ") ? line.replace("❯ Approve ", "  Approve ") : line.replace("  Deny ", "❯ Deny ")));
    expect(recognizePrompt("omp", onDeny)).toBeNull();
  });

  it("accepts \"Approve Once\", the label beside grants that remember more", () => {
    const once = bash.map((line) => line.replace("❯ Approve  ", "❯ Approve Once"));
    expect(recognizePrompt("omp", once)!.lines).toContain("❯ Approve Once");
  });

  it("redacts home paths, and keeps the first rows and the options with a count of the rest when the details are long", () => {
    const detail = (text: string) => `│ ${text.padEnd(90)} │`;
    const screen = bash.flatMap((line) => (line.startsWith("│ Command:") ? [detail("Command: cat /Users/someone/app/a.txt"), ...Array.from({ length: 8 }, (_, index) => detail(`Reason: line ${index}`))] : [line]));
    const found = recognizePrompt("omp", screen)!;
    expect(found.truncated).toBe(true);
    expect(found.lines).toEqual(["Allow tool: bash", "Command: cat ~/app/a.txt", "Reason: line 0", "Reason: line 1", "… 6 more rows", "❯ Approve", "  Approve bash for this session", "  Deny"]);
    // The card leaves out exactly the menu: a count one too high would hide the "… 6 more rows" line.
    expect(found.lines.slice(0, found.lines.length - found.options)).toEqual(["Allow tool: bash", "Command: cat ~/app/a.txt", "Reason: line 0", "Reason: line 1", "… 6 more rows"]);
    expect(JSON.stringify(found)).not.toContain("/Users/");
  });

  it("is not truncated when the details fit", () => {
    expect(recognizePrompt("omp", bash)!.truncated).toBe(false);
  });
});

describe("the keys that answer it", () => {
  it("is Enter for allow and Esc for deny in omp, nothing for another agent", () => {
    expect(answerKeys("omp", "allow")).toBe("\r");
    expect(answerKeys("omp", "deny")).toBe("\x1b");
    expect(answerKeys("claude", "allow")).toBeNull();
    expect(answerKeys("claude", "deny")).toBeNull();
  });
});

const lead = (): LeadSession => {
  const checked = checkTeam({ version: 1, name: "notes", mode: "delegation", lead: { agent: "omp", model: "haiku", surface: "terminal" }, roles: [{ name: "api", agent: "omp", model: "haiku", folders: ["src"], instructions: "Writes.", surface: "terminal" }] });
  if (!checked.ok) throw new Error(checked.errors.join("\n"));
  return { terminalId: "lead1", workspaceId: "w", path: "/repo", projectId: null, projectName: "proj", source: { kind: "inline" }, team: checked.team, language: "en", mode: null, locked: null, roles: [], brief: null, agentSessionId: null, createdAt: new Date().toISOString(), endedAt: null };
};

let screens: Map<string, string[]>;
let sentKeys: { terminalId: string; keys: string }[];
let said: { terminalId: string; text: string }[];
let states: Map<string, string>;
let agents: Map<string, { agent: string | null }>;
let accept: boolean;
/** Whether the agent takes a key Orca accepted: the prompt then leaves its screen. */
let takesKey: boolean;
/** Runs on every screen read, before it answers: a test can change the screen between reads, or hold a read open. */
let onRead: ((terminalId: string) => void | Promise<void>) | null;
let readError: string | null;
let sendError: string | null;
let focusable: boolean;
let logged: string[];
let store: Store;

function api() {
  const adapter = {
    agents,
    stateOf: (terminalId: string) => states.get(terminalId) ?? null,
    readScreen: async (terminalId: string) => {
      await onRead?.(terminalId);
      return readError ? { error: readError } : { rows: screens.get(terminalId) ?? [] };
    },
    sendKeys: async (terminalId: string, keys: string) => {
      sentKeys.push({ terminalId, keys });
      if (sendError) return { ok: false as const, error: sendError };
      if (!accept) return { ok: false as const, error: "Orca did not accept the keys." };
      if (takesKey) screens.set(terminalId, afterAllow as string[]);
      return { ok: true as const };
    },
    send: async (terminalId: string, text: string) => {
      said.push({ terminalId, text });
      return accept;
    },
    focusTerminal: async () => focusable,
    listWorkspaces: async () => [],
    probeState: async () => null,
    noteWorking: (terminalId: string) => states.set(terminalId, "working"),
    orca: { log: () => undefined, host: { call: async () => { throw new Error("no host"); } } },
  } as unknown as OrcaAdapter;
  initCollaboration(adapter, store, async (session) => ({ team: session.team, source: "the test team" }));
  return createApi({ adapter, store, settings: async () => ({ language: "en", directive: true, defaultTeam: "", maxHands: 4 }), locale: () => "en", problems: () => [], log: (message) => logged.push(message), answerSettleMs: [0, 0, 0] });
}

beforeEach(async () => {
  screens = new Map([["lead1", bash], ["m1", bash], ["m2", afterAllow as string[]]]);
  sentKeys = [];
  said = [];
  states = new Map([["lead1", "blocked"], ["m1", "waiting"], ["m2", "blocked"], ["m3", "working"]]);
  agents = new Map([["lead1", { agent: "omp" }], ["m1", { agent: "omp" }], ["m2", { agent: "omp" }], ["m3", { agent: "omp" }]]);
  accept = true;
  takesKey = true;
  onRead = null;
  readError = null;
  sendError = null;
  focusable = true;
  logged = [];
  store = new Store(mkdtempSync(join(tmpdir(), "atelier-answer-")));
  await store.setLead(lead());
  for (const terminalId of ["m1", "m2", "m3"]) await store.setMember({ terminalId, leadTerminalId: "lead1", role: "api", agent: "omp", surface: "terminal", title: terminalId, createdAt: new Date().toISOString() });
});

/** The rows the counter shows for a prompt, which `answer` must be given back. */
const shown = (screen: string[] = bash) => recognizePrompt("omp", screen)!.lines;
/** A prompt whose details do not fit the counter's 8 rows. */
const longPrompt = () => {
  const detail = (text: string) => `│ ${text.padEnd(90)} │`;
  return bash.flatMap((line) => (line.startsWith("│ Command:") ? [detail("Command: cat a.txt"), ...Array.from({ length: 8 }, (_, index) => detail(`Reason: line ${index}`))] : [line]));
};

describe("answering a permission prompt from the counter", () => {
  it("sends Esc to deny and Enter to allow, to the foreman and to a hand, when the screen shows the prompt", async () => {
    const worker = api();
    expect(await worker.answer({ terminalId: "lead1", choice: "deny", expect: shown() })).toEqual({ ok: true });
    expect(await worker.answer({ terminalId: "m1", choice: "allow", expect: shown() })).toEqual({ ok: true });
    expect(sentKeys).toEqual([{ terminalId: "lead1", keys: "\x1b" }, { terminalId: "m1", keys: "\r" }]);
    expect(states.get("m1")).toBe("working");
  });

  it("refuses a terminal that is not waiting, is not in an open commission, or is gone", async () => {
    const worker = api();
    expect(await worker.answer({ terminalId: "m3", choice: "allow", expect: shown() })).toEqual({ ok: false, reason: "not-waiting" });
    expect(await worker.answer({ terminalId: "nobody", choice: "allow", expect: shown() })).toEqual({ ok: false, reason: "not-waiting" });
    await store.patchLead("lead1", { endedAt: new Date().toISOString() });
    expect(await worker.answer({ terminalId: "lead1", choice: "deny", expect: shown() })).toEqual({ ok: false, reason: "not-waiting" });
    expect(await worker.answer({ terminalId: "m1", choice: "deny", expect: shown() })).toEqual({ ok: false, reason: "not-waiting" });
    expect(sentKeys).toEqual([]);
  });

  it("does not count a hand whose foreman has no record as being in an open commission", async () => {
    await store.setMember({ terminalId: "orphan", leadTerminalId: "ghost", role: "api", agent: "omp", surface: "terminal", title: "orphan", createdAt: new Date().toISOString() });
    states.set("orphan", "blocked");
    agents.set("orphan", { agent: "omp" });
    screens.set("orphan", bash);
    expect(await api().answer({ terminalId: "orphan", choice: "deny", expect: shown() })).toEqual({ ok: false, reason: "not-waiting" });
    expect(sentKeys).toEqual([]);
  });

  it("sends nothing when the screen no longer shows the prompt, or the agent is not one whose keys are known", async () => {
    const worker = api();
    expect(await worker.answer({ terminalId: "m2", choice: "allow", expect: shown() })).toEqual({ ok: false, reason: "not-recognized" });
    agents.set("m1", { agent: "claude" });
    expect(await worker.answer({ terminalId: "m1", choice: "deny", expect: shown() })).toEqual({ ok: false, reason: "not-recognized" });
    expect(sentKeys).toEqual([]);
  });

  it("sends nothing when the screen shows another prompt than the one the master saw", async () => {
    const seen = shown();
    screens.set("m1", writePrompt as string[]);
    expect(await api().answer({ terminalId: "m1", choice: "allow", expect: seen })).toEqual({ ok: false, reason: "not-recognized" });
    expect(await api().answer({ terminalId: "m1", choice: "deny", expect: seen })).toEqual({ ok: false, reason: "not-recognized" });
    // A prompt that is the same up to a row the master did not get, or nothing at all, does not match either.
    screens.set("m1", bash);
    expect(await api().answer({ terminalId: "m1", choice: "allow", expect: seen.slice(0, -1) })).toEqual({ ok: false, reason: "not-recognized" });
    expect(await api().answer({ terminalId: "m1", choice: "allow", expect: [] })).toEqual({ ok: false, reason: "not-recognized" });
    expect(sentKeys).toEqual([]);
  });

  it("denies a prompt cut to fit the counter but never allows it", async () => {
    screens.set("m1", longPrompt());
    screens.set("lead1", longPrompt());
    const cut = recognizePrompt("omp", longPrompt())!;
    expect(cut.truncated).toBe(true);
    const worker = api();
    expect(await worker.answer({ terminalId: "m1", choice: "allow", expect: cut.lines })).toEqual({ ok: false, reason: "not-recognized" });
    expect(sentKeys).toEqual([]);
    expect(await worker.answer({ terminalId: "lead1", choice: "deny", expect: cut.lines })).toEqual({ ok: true });
    expect(sentKeys).toEqual([{ terminalId: "lead1", keys: "\x1b" }]);
  });

  it("says when Orca did not take the keys, with its reason", async () => {
    accept = false;
    expect(await api().answer({ terminalId: "lead1", choice: "deny", expect: shown() })).toEqual({ ok: false, reason: "not-sent", error: "Orca did not accept the keys." });
    accept = true;
    sendError = "terminal not found";
    expect(await api().answer({ terminalId: "lead1", choice: "deny", expect: shown() })).toEqual({ ok: false, reason: "not-sent", error: "terminal not found" });
  });

  it("is not ok until the prompt is gone from the screen after the keys", async () => {
    takesKey = false;
    const worker = api();
    expect(await worker.answer({ terminalId: "lead1", choice: "allow", expect: shown() })).toEqual({ ok: false, reason: "not-sent", error: "The agent did not take the key; it may have just opened the prompt. Try again." });
    expect(states.get("lead1")).toBe("blocked");
    takesKey = true;
    expect(await worker.answer({ terminalId: "lead1", choice: "allow", expect: shown() })).toEqual({ ok: true });
    expect(states.get("lead1")).toBe("working");
  });

  it("waits out a slow repaint: the prompt still on screen at the first look is not a lost key", async () => {
    // Seen live with omp: 300 ms after Esc the prompt was still drawn, and the agent had taken the key.
    takesKey = false;
    // Reads: one before the key, then the first look after it still shows the prompt; the agent repaints by the second.
    let reads = 0;
    onRead = (terminalId) => {
      reads += 1;
      if (reads === 3) screens.set(terminalId, afterAllow as string[]);
    };
    expect(await api().answer({ terminalId: "lead1", choice: "deny", expect: shown() })).toEqual({ ok: true });
    expect(reads).toBe(3);
    expect(sentKeys).toEqual([{ terminalId: "lead1", keys: "\x1b" }]);
  });

  it("says the screen could not be read, with the cause, and sends nothing", async () => {
    readError = "Orca returned no rendered screen";
    expect(await api().answer({ terminalId: "lead1", choice: "deny", expect: shown() })).toEqual({ ok: false, reason: "read-failed", error: "Orca returned no rendered screen" });
    expect(sentKeys).toEqual([]);
  });

  it("answers busy to a second answer while the first is in flight, and sends one key", async () => {
    const worker = api();
    const first = worker.answer({ terminalId: "lead1", choice: "deny", expect: shown() });
    const second = worker.answer({ terminalId: "lead1", choice: "deny", expect: shown() });
    expect(await second).toEqual({ ok: false, reason: "busy" });
    expect(await first).toEqual({ ok: true });
    expect(sentKeys).toHaveLength(1);
  });
});

describe("saying something to a foreman from the counter", () => {
  // The foreman works: its state says so and its screen shows no prompt.
  beforeEach(() => {
    states.set("lead1", "working");
    screens.set("lead1", afterAllow as string[]);
  });

  it("sends the words to a foreman of an open commission", async () => {
    expect(await api().say({ terminalId: "lead1", text: "  ship it  " })).toEqual({ ok: true });
    expect(said).toEqual([{ terminalId: "lead1", text: "ship it" }]);
  });

  it("refuses a hand, an empty message, one over 4000 characters, and an ended session", async () => {
    const worker = api();
    expect(await worker.say({ terminalId: "m1", text: "hi" })).toMatchObject({ ok: false });
    expect(await worker.say({ terminalId: "lead1", text: "   " })).toMatchObject({ ok: false });
    expect(await worker.say({ terminalId: "lead1", text: "x".repeat(4001) })).toMatchObject({ ok: false });
    expect(await worker.say({ terminalId: "lead1", text: "x".repeat(4000) })).toEqual({ ok: true });
    await store.patchLead("lead1", { endedAt: new Date().toISOString() });
    expect(await worker.say({ terminalId: "lead1", text: "hi" })).toMatchObject({ ok: false });
    expect(said).toHaveLength(1);
  });

  it("reports a message Orca did not take", async () => {
    accept = false;
    expect(await api().say({ terminalId: "lead1", text: "hi" })).toMatchObject({ ok: false });
  });

  it("refuses while the foreman waits on a permission: typing there would deny the call", async () => {
    const waits = { ok: false, error: "The foreman waits on a permission; answer it first." };
    states.set("lead1", "blocked");
    expect(await api().say({ terminalId: "lead1", text: "hi" })).toEqual(waits);
    // A state that has not caught up: the screen itself shows the prompt.
    states.set("lead1", "working");
    screens.set("lead1", bash);
    expect(await api().say({ terminalId: "lead1", text: "hi" })).toEqual(waits);
    expect(said).toEqual([]);
  });

  it("refuses while an answer to the foreman's prompt is still being verified", async () => {
    states.set("lead1", "blocked");
    screens.set("lead1", bash);
    const worker = api();
    // Hold the answer's first look after the key open: the key is out, the answer still checks that the prompt left.
    let reads = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let checking!: () => void;
    const keyOut = new Promise<void>((resolve) => (checking = resolve));
    onRead = (terminalId) => {
      reads += 1;
      if (reads !== 2 || terminalId !== "lead1") return;
      checking();
      return held;
    };
    const answering = worker.answer({ terminalId: "lead1", choice: "deny", expect: shown() });
    await keyOut;
    states.set("lead1", "working");
    onRead = null;
    expect(await worker.say({ terminalId: "lead1", text: "hi" })).toEqual({ ok: false, error: "The foreman waits on a permission; answer it first." });
    release();
    expect(await answering).toEqual({ ok: true });
    expect(said).toEqual([]);
  });

  it("turns line breaks and tabs into single spaces and refuses other control characters", async () => {
    const worker = api();
    expect(await worker.say({ terminalId: "lead1", text: "first\nsecond\t\tthird \r\n" })).toMatchObject({ ok: false });
    expect(await worker.say({ terminalId: "lead1", text: "first\nsecond\n\n  third\tfourth" })).toEqual({ ok: true });
    expect(await worker.say({ terminalId: "lead1", text: "bell\x07" })).toMatchObject({ ok: false });
    expect(await worker.say({ terminalId: "lead1", text: "esc\x1b[A" })).toMatchObject({ ok: false });
    expect(said).toEqual([{ terminalId: "lead1", text: "first second third fourth" }]);
  });

  it("sends to a foreman in a chat: a chat has no screen prompt, so a screen read that can only fail does not stop it", async () => {
    const chat = "structured-agent-session-abc";
    await store.setLead({ ...lead(), terminalId: chat });
    agents.set(chat, { agent: "omp" });
    readError = "A chat has no screen to read.";
    expect(await api().say({ terminalId: chat, text: "go on" })).toEqual({ ok: true });
    expect(said).toEqual([{ terminalId: chat, text: "go on" }]);
  });

  it("types nothing into a screen it could not read while Orca knows no state, says why, and logs the failure once", async () => {
    // The screen might hold a permission prompt, which typed words would answer (deny) and lose.
    readError = "Orca returned no rendered screen";
    states.delete("lead1");
    const worker = api();
    const refused = { ok: false, error: "The foreman's screen could not be read; open its terminal and try again." };
    expect(await worker.say({ terminalId: "lead1", text: "one" })).toEqual(refused);
    expect(await worker.say({ terminalId: "lead1", text: "two" })).toEqual(refused);
    expect(said).toEqual([]);
    expect(logged).toHaveLength(1);
    // Orca knowing the foreman is not on a permission (blocked is refused before) is enough to type.
    states.set("lead1", "done");
    expect(await worker.say({ terminalId: "lead1", text: "three" })).toEqual({ ok: true });
    expect(logged[0]).toContain("lead1");
    expect(logged[0]).toContain("Orca returned no rendered screen");
  });
});

describe("confirming a brief from the counter", () => {
  const withBrief = async (patch: Partial<LeadSession> = {}) => {
    const brief = { brief: { title: "Dark mode", goal: "g", requirements: [], acceptance: [], constraints: [], outOfScope: [] }, roles: [], rounds: 1, reason: "", tasks: [], planApproval: false, seq: 1, at: new Date().toISOString() } as unknown as LeadSession["brief"];
    await store.patchLead("lead1", { brief, ...patch });
  };

  it("confirms once: a second confirm sends no second kickoff", async () => {
    await withBrief();
    const worker = api();
    expect(await worker.confirmBrief({ terminalId: "lead1" })).toEqual({ ok: true, notified: true });
    expect(await worker.confirmBrief({ terminalId: "lead1" })).toMatchObject({ ok: false });
    expect(said).toHaveLength(1);
  });

  it("sends nothing for a commission that is gone, has ended, or has no brief waiting", async () => {
    const worker = api();
    expect(await worker.confirmBrief({ terminalId: "lead1" })).toMatchObject({ ok: false, error: "No brief waits for confirmation in that commission." });
    expect(await worker.confirmBrief({ terminalId: "nobody" })).toMatchObject({ ok: false, error: "That commission is gone." });
    await withBrief({ endedAt: new Date().toISOString() });
    expect(await worker.confirmBrief({ terminalId: "lead1" })).toMatchObject({ ok: false, error: "That commission has ended." });
    expect(said).toEqual([]);
  });

  it("says when the foreman's terminal did not take the kickoff", async () => {
    await withBrief();
    accept = false;
    expect(await api().confirmBrief({ terminalId: "lead1" })).toEqual({ ok: false, notified: false, error: "Confirmed, but the foreman's terminal did not take the kickoff message: open it and tell it to start." });
  });
});

describe("ending a commission and showing a terminal from the counter", () => {
  it("ends only the lead of an open commission", async () => {
    const worker = api();
    expect(await worker.endSession({ terminalId: "m1" })).toEqual({ ok: false, error: "That commission is gone." });
    expect(await worker.endSession({ terminalId: "nobody" })).toMatchObject({ ok: false });
    expect(await worker.endSession({ terminalId: "lead1" })).toEqual({ ok: true });
    expect(store.lead("lead1")?.endedAt).toBeTruthy();
    expect(await worker.endSession({ terminalId: "lead1" })).toEqual({ ok: false, error: "That commission has already ended." });
  });

  it("says when Orca could not show the terminal", async () => {
    const worker = api();
    expect(await worker.focus({ terminalId: "lead1" })).toEqual({ ok: true });
    focusable = false;
    expect(await worker.focus({ terminalId: "lead1" })).toEqual({ ok: false, error: "Orca could not show that terminal: it may be closed." });
  });
});

describe("masking secrets in a prompt shown on the counter", () => {
  it("masks tokens, auth headers and key=value secrets a command carries", () => {
    expect(maskSecrets("curl -H 'Authorization: Bearer abc.def.ghi' https://api.example.com")).toBe("curl -H 'Authorization: Bearer ‹secret›' https://api.example.com");
    expect(maskSecrets("gh auth login --with-token ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe("gh auth login --with-token ‹secret›");
    expect(maskSecrets("STRIPE_API_KEY=sk_live_123 npm run seed")).toBe("STRIPE_API_KEY=‹secret› npm run seed");
    expect(maskSecrets('export DB_PASSWORD="hunter two"')).toBe("export DB_PASSWORD=‹secret›");
  });

  it("leaves an ordinary command alone", () => {
    expect(maskSecrets("Command: npm install express-rate-limit@7")).toBe("Command: npm install express-rate-limit@7");
  });

  it("masks a secret inside a recognized prompt", () => {
    const withToken = bash.map((line) => line.replace("git log -1 --oneline", "gh api -H 'Authorization: token ghp_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' /user"));
    expect(recognizePrompt("omp", withToken)?.lines.join("\n")).not.toContain("ghp_");
  });
});


describe("answering a foreman's question from the counter", () => {
  const question = (patch: Partial<Question> = {}): Question => ({
    id: "q1", text: "Ship the migration with the release or after it?", options: [{ label: "With the release", detail: "One deploy" }, { label: "After it", detail: null }, { label: "Skip: it is not needed", detail: null }], recommended: 0, at: new Date().toISOString(), ...patch,
  });
  const ask = async (patch: Partial<Question> = {}) => {
    await store.patchLead("lead1", { question: question(patch) });
    // The foreman has ended its turn: it is not on a permission.
    states.set("lead1", "done");
    screens.set("lead1", []);
  };

  it("sends the option's label word for word, with the question cut to 120 characters, and closes the question", async () => {
    await ask({ text: `${"Which way?  ".repeat(8)}\nAnd then what?`.padEnd(200, "x") });
    const worker = api();
    expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 2 })).toEqual({ ok: true });
    expect(said).toHaveLength(1);
    const text = said[0]!.text;
    expect(said[0]!.terminalId).toBe("lead1");
    expect(text).toMatch(/^\[atelier\] The master answered your question "Which way\? Which way\?/);
    expect(text).not.toMatch(/[\n\t]/);
    expect(text.endsWith('…": Skip: it is not needed')).toBe(true);
    const echoed = text.slice(text.indexOf('"') + 1, text.indexOf('…": ') + 1);
    expect(echoed.length).toBe(120);
    expect(store.lead("lead1")!.question).toBeNull();
  });

  it("sends nothing and keeps the question open when the foreman's screen can't be read", async () => {
    // Typed into a permission prompt the screen could not show, the label would deny the tool call and be lost.
    await ask();
    readError = "terminal gone";
    // Nor does Orca know its state: nothing tells a pending permission prompt apart.
    states.delete("lead1");
    expect(await api().answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 })).toEqual({ ok: false, error: "The foreman's screen could not be read; open its terminal and try again." });
    expect(said).toEqual([]);
    expect(store.lead("lead1")!.question?.id).toBe("q1");
  });

  it("keeps a short question whole and double spaces in a label as they are", async () => {
    await ask({ options: [{ label: "Yes,  both", detail: null }, { label: "No", detail: null }] });
    expect(await api().answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 })).toEqual({ ok: true });
    expect(said[0]!.text).toBe('[atelier] The master answered your question "Ship the migration with the release or after it?": Yes,  both');
  });

  it("refuses a second answer, an answer to a replaced question, and an option out of range, and sends nothing for them", async () => {
    await ask();
    const worker = api();
    expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q0", option: 0 })).toEqual({ ok: false, error: "That question was already answered or replaced." });
    for (const option of [3, -1, 1.5, Number.NaN]) expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option })).toMatchObject({ ok: false });
    expect(said).toEqual([]);
    expect(store.lead("lead1")!.question?.id).toBe("q1");
    expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 1 })).toEqual({ ok: true });
    expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 })).toEqual({ ok: false, error: "That question was already answered or replaced." });
    expect(said).toHaveLength(1);
  });

  it("delivers one answer when two clicks arrive together", async () => {
    await ask();
    const worker = api();
    const [first, second] = await Promise.all([
      worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 }),
      worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 1 }),
    ]);
    expect([first.ok, second.ok]).toEqual([true, false]);
    expect(said.map((entry) => entry.text.endsWith(": With the release"))).toEqual([true]);
  });

  it("refuses a lead that is unknown or ended", async () => {
    await ask();
    const worker = api();
    expect(await worker.answerQuestion({ terminalId: "nobody", questionId: "q1", option: 0 })).toEqual({ ok: false, error: "That commission is gone." });
    await store.patchLead("lead1", { endedAt: new Date().toISOString() });
    expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 })).toEqual({ ok: false, error: "That commission is gone." });
    expect(said).toEqual([]);
  });

  it("keeps the question open and says why when the terminal did not take the message, then answers on the next try", async () => {
    await ask();
    const worker = api();
    accept = false;
    expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 })).toMatchObject({ ok: false, error: expect.stringContaining("Orca did not take the message") });
    expect(store.lead("lead1")!.question?.id).toBe("q1");
    accept = true;
    expect(await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 })).toEqual({ ok: true });
    expect(store.lead("lead1")!.question).toBeNull();
  });

  it("does not type into a foreman that waits on a permission, and keeps the question", async () => {
    await ask();
    states.set("lead1", "blocked");
    expect(await api().answerQuestion({ terminalId: "lead1", questionId: "q1", option: 0 })).toEqual({ ok: false, error: "The foreman waits on a permission; answer it first." });
    expect(said).toEqual([]);
    expect(store.lead("lead1")!.question?.id).toBe("q1");
  });

  it("puts the question on the board masked of secrets, and drops it once answered", async () => {
    await ask({ text: "Use token sk-abcdefghijklmnopqrstuvwxyz123456 for the deploy?", options: [{ label: "Yes: Authorization: Bearer abcdefghijklmnop1234", detail: "api_key=hunter2hunter2" }, { label: "No", detail: null }] });
    for (const row of agents.values()) Object.assign(row, { stateStartedAt: Date.now() });
    const worker = api();
    const waiting = (await worker.board()).waiting.filter((item) => item.kind === "question");
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ leadId: "lead1", terminalId: "lead1" });
    const shown = JSON.stringify(waiting[0]!.question);
    for (const secret of ["sk-abcdefghijklmnopqrstuvwxyz123456", "abcdefghijklmnop1234", "hunter2hunter2"]) expect(shown).not.toContain(secret);
    expect(waiting[0]!.question!.options).toHaveLength(2);
    expect(store.lead("lead1")!.question!.text).toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
    await worker.answerQuestion({ terminalId: "lead1", questionId: "q1", option: 1 });
    expect((await worker.board()).waiting.filter((item) => item.kind === "question")).toEqual([]);
  });
});
