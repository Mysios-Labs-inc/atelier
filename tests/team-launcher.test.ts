import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { installTeamLauncher } from "../src/worker/team-launcher";

/** A version's own `atelier-team`, in a folder named like Orca's ("Application Support" has a space): it says which. */
function version(root: string, name: string): string {
  const dir = join(root, "Application Support", name, "bin");
  mkdirSync(dir, { recursive: true });
  const bin = join(dir, "atelier-team");
  writeFileSync(bin, `#!/bin/sh\nprintf '%s|' "${name}" "$@"\n`, { mode: 0o755 });
  return bin;
}

describe.skipIf(process.platform === "win32")("the atelier-team launcher", () => {
  it("runs the command of the version Orca runs now, after an update deletes the folder the agent started from", () => {
    const root = mkdtempSync(join(tmpdir(), "team-launcher-"));
    const dir = join(root, "data", "bin");
    const launcher = installTeamLauncher(dir, version(root, "v1"));
    expect(execFileSync(launcher, ["status", "two words"]).toString()).toBe("v1|status|two words|");
    // An update installs v2 and Orca deletes v1's folder; the launcher the agent has on its PATH stays.
    installTeamLauncher(dir, version(root, "v2"));
    rmSync(join(root, "Application Support", "v1"), { recursive: true });
    expect(execFileSync(launcher, ["release", '{"member":"impl"}']).toString()).toBe('v2|release|{"member":"impl"}|');
    // A command that lost its exec bit is named, not taken for a plugin that isn't running.
    const v2 = join(root, "Application Support", "v2", "bin", "atelier-team");
    chmodSync(v2, 0o644);
    const stuck = spawnSync(launcher, ["status"]);
    expect(stuck.status).toBe(2);
    expect(stuck.stderr.toString()).toContain(`${v2} cannot be run (it is not executable)`);
    // No version left: a clear message, not a shell's "No such file".
    rmSync(join(root, "Application Support", "v2"), { recursive: true });
    const gone = spawnSync(launcher, ["status"]);
    expect(gone.status).toBe(2);
    expect(gone.stderr.toString()).toContain("the Atelier plugin is not running in Orca");
  });
});
