// The models pi and omp list themselves, when Orca has no list for them: OMP 19 answers `omp models --json`, an older
// OMP (which shares pi's command line) and pi answer `--list-models` with a table. A fake login shell stands in for them.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listModelsCommand, OrcaAdapter, type OrcaWorker } from "../src/worker/adapter";

const worker: OrcaWorker = {
  api: { major: 1, minor: 9 },
  host: { call: async <T,>() => ({}) as T, has: () => true },
  commands: { register: () => ({ dispose() {} }) },
  events: { on: () => ({ dispose() {} }) },
  hooks: { on: () => ({ dispose() {} }) },
  panels: { handle: () => ({ dispose() {} }), post() {} },
  storage: { get: async () => null, set: async () => undefined },
  settings: { get: async () => null },
  log() {},
};

// Run as `<shell> -lc '<command line>'`: answers like OMP 19 (FAKE_OMP=19) or an older OMP, and like pi; logs each line.
const SHELL = `#!/bin/sh
echo "$2" >> "$FAKE_LOG"
case "$2" in
  "omp models --json")
    if [ "$FAKE_OMP" = 19 ]; then echo '{"models":[{"provider":"magpie","id":"codex/gpt-6","selector":"magpie/codex/gpt-6"},{"provider":"anthropic","id":"haiku","selector":"anthropic/haiku"}]}'; exit 0; fi
    echo "Error: Unknown option: --json" >&2; exit 1 ;;
  "omp --list-models")
    if [ "$FAKE_OMP" = 19 ]; then echo "Error: unknown flag: --list-models" >&2; exit 1; fi
    printf 'provider  model  context\\nanthropic  sonnet  200K\\n' ;;
  "pi --list-models")
    printf 'provider  model  context\\nmagpie  deepseek/flash  1.0M\\n' ;;
  *) exit 127 ;;
esac
`;

describe.skipIf(process.platform === "win32")("the models pi and omp list themselves", () => {
  let dir: string;
  let log: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "oat-models-"));
    log = join(dir, "calls.log");
    writeFileSync(join(dir, "shell"), SHELL);
    chmodSync(join(dir, "shell"), 0o755);
    writeFileSync(log, "");
    vi.stubEnv("SHELL", join(dir, "shell"));
    vi.stubEnv("FAKE_LOG", log);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean);

  it("reads OMP 19's JSON catalog, keeping a model id's own slashes", async () => {
    vi.stubEnv("FAKE_OMP", "19");
    expect(await new OrcaAdapter(worker).agentModels("omp")).toEqual(["magpie/codex/gpt-6", "anthropic/haiku"]);
    expect(calls()).toEqual(["omp models --json"]);
  });

  it("falls back to the table on an OMP before 19", async () => {
    vi.stubEnv("FAKE_OMP", "18");
    expect(await new OrcaAdapter(worker).agentModels("omp")).toEqual(["anthropic/sonnet"]);
    expect(calls()).toEqual(["omp models --json", "omp --list-models"]);
  });

  it("asks pi for its table only, and keeps a list for five minutes", async () => {
    const adapter = new OrcaAdapter(worker);
    expect(await adapter.agentModels("pi")).toEqual(["magpie/deepseek/flash"]);
    expect(await adapter.agentModels("pi")).toEqual(["magpie/deepseek/flash"]);
    expect(calls()).toEqual(["pi --list-models"]);
  });
});

describe("the command lines that list models", () => {
  it("run OMP 19's JSON command through cmd on Windows and a login shell elsewhere", () => {
    expect(listModelsCommand("omp", "win32", {}, "omp models --json")).toEqual({ file: "cmd.exe", args: ["/d", "/s", "/c", "omp models --json"] });
    expect(listModelsCommand("omp", "darwin", {}, "omp models --json")).toEqual({ file: "/bin/zsh", args: ["-lc", "omp models --json"] });
  });
});
