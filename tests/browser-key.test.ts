import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBrowserKey, saveBrowserKey } from "../src/worker/browser-key";

const dir = () => mkdtempSync(join(tmpdir(), "oat-browser-key-"));

describe("the browser key", () => {
  it("is kept across worker restarts under the same Orca, with its port, in a file private to this user", () => {
    const at = dir();
    const first = loadBrowserKey(at, 4242, () => undefined);
    expect(first.port).toBeNull();
    saveBrowserKey(at, { token: first.token, port: 54151 }, 4242, () => undefined);
    expect(loadBrowserKey(at, 4242, () => undefined)).toEqual({ token: first.token, port: 54151 });
    expect(statSync(join(at, "browser-key.json")).mode & 0o777).toBe(0o600);
  });

  it("is new under another Orca: restarting Orca still changes the key", () => {
    const at = dir();
    const first = loadBrowserKey(at, 4242, () => undefined);
    saveBrowserKey(at, { token: first.token, port: 54151 }, 4242, () => undefined);
    const next = loadBrowserKey(at, 5151, () => undefined);
    expect(next.token).not.toBe(first.token);
    expect(next.port).toBeNull();
  });

  it("is new when the file holds something else, and says so", () => {
    const at = dir();
    const logs: string[] = [];
    writeFileSync(join(at, "browser-key.json"), "{ not json");
    expect(loadBrowserKey(at, 4242, (message) => logs.push(message)).port).toBeNull();
    expect(logs[0]).toContain("could not be read");
    writeFileSync(join(at, "browser-key.json"), JSON.stringify({ token: "short", port: 54151, orca: 4242 }));
    expect(loadBrowserKey(at, 4242, (message) => logs.push(message)).port).toBeNull();
    expect(logs[1]).toContain("does not hold a key");
  });

  it("is always new for a worker with no Orca parent: every orphan has parent 1", () => {
    const at = dir();
    const first = loadBrowserKey(at, 1, () => undefined);
    saveBrowserKey(at, { token: first.token, port: 54151 }, 1, () => undefined);
    expect(loadBrowserKey(at, 1, () => undefined).token).not.toBe(first.token);
  });
});
