import { chmodSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTailnetCounter, inTailscaleRange, loadTailnetToken, tailnetAddress, tailnetPortOf, type Interfaces, type TailnetCounterDeps } from "../src/worker/tailnet";

const v4 = (address: string, internal = false) => ({ address, family: "IPv4" as const, internal });
const v6 = (address: string) => ({ address, family: "IPv6" as const, internal: false });

describe("the Tailscale address", () => {
  it("is the IPv4 address in 100.64.0.0/10 among several interfaces", () => {
    expect(tailnetAddress({ lo0: [v4("127.0.0.1", true), v6("::1")], en0: [v6("fe80::1"), v4("192.168.1.20")], utun4: [v6("fd7a:115c:a1e0::1"), v4("100.101.102.103")], bridge0: undefined })).toBe("100.101.102.103");
  });

  it("skips a WARP or carrier-grade NAT address and picks the one on Tailscale's own interface", () => {
    const tailscale = [v6("fd7a:115c:a1e0::1"), v4("100.101.102.103")];
    // WARP's 100.96.0.0/12 and a 100.64.x address on a plain interface sit in the same /10 but have no Tailscale IPv6.
    expect(tailnetAddress({ warp0: [v6("2606:4700:110:8a36::1"), v4("100.96.0.2")], en0: [v4("100.64.3.4")], utun4: tailscale })).toBe("100.101.102.103");
    expect(tailnetAddress({ warp0: [v6("2606:4700:110:8a36::1"), v4("100.96.0.2")], en0: [v4("100.64.3.4")] })).toBeNull();
    // Tailscale's IPv6 prefix with no IPv4 of its own, and an IPv4 with another fd7a prefix, are not it either.
    expect(tailnetAddress({ utun4: [v6("fd7a:115c:a1e0::1")], utun5: [v6("fd7a:115c:a1e1::1"), v4("100.100.1.1")] })).toBeNull();
  });

  it("is null when there is none, and ignores IPv6, internal entries and neighbours of the range", () => {
    expect(tailnetAddress({})).toBeNull();
    expect(tailnetAddress({ en0: [v4("192.168.1.20")], utun4: [v6("100.100.100.100")], lo0: [v4("100.100.100.100", true)] })).toBeNull();
    expect(tailnetAddress({ a: [v4("100.63.255.255")], b: [v4("100.128.0.0")], c: [v4("10.64.0.1")] })).toBeNull();
  });

  it("takes the whole range and nothing around it", () => {
    for (const inside of ["100.64.0.0", "100.100.1.1", "100.127.255.255"]) expect(inTailscaleRange(inside), inside).toBe(true);
    for (const outside of ["100.63.255.255", "100.128.0.0", "99.100.0.1", "101.100.0.1", "100.100.0.256", "100.100.0", "100.100.0.1.1", "100.x.0.1", ""]) expect(inTailscaleRange(outside), outside).toBe(false);
  });

  it("reads the port setting as a whole number from 1024 to 65535, else 47700", () => {
    expect([47701, 1024, 65535].map(tailnetPortOf)).toEqual([47701, 1024, 65535]);
    expect([1023, 65536, 8080.5, "9000", null, undefined].map(tailnetPortOf)).toEqual([47700, 47700, 47700, 47700, 47700, 47700]);
  });
});

describe("the tailnet link's token", () => {
  it("is made once, private to the user, and read back on the next start", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "oat-token-")), "data");
    const token = loadTailnetToken(dir);
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(loadTailnetToken(dir)).toBe(token);
    if (process.platform !== "win32") expect(statSync(join(dir, "tailnet-token")).mode & 0o777).toBe(0o600);
  });

  it("is made again when the file holds something else, so deleting or damaging the file rotates the link", () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-token-"));
    const old = loadTailnetToken(dir);
    writeFileSync(join(dir, "tailnet-token"), "short");
    const fresh = loadTailnetToken(dir);
    expect(fresh).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(fresh).not.toBe(old);
    expect(loadTailnetToken(dir)).toBe(fresh);
  });
});

describe("the tailnet link's token file", () => {
  const posix = process.platform !== "win32";
  const root = process.platform !== "win32" && process.getuid?.() === 0;

  it.skipIf(!posix)("keeps a valid token from a looser file and makes the file 0600", () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-token-"));
    const file = join(dir, "tailnet-token");
    const token = "A".repeat(31) + "-";
    writeFileSync(file, `${token}\n`, { mode: 0o644 });
    chmodSync(file, 0o644);
    expect(loadTailnetToken(dir)).toBe(token);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it.skipIf(!posix || root)("does not overwrite a file it cannot read", () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-token-"));
    const file = join(dir, "tailnet-token");
    writeFileSync(file, `${"B".repeat(32)}\n`);
    chmodSync(file, 0o000);
    try {
      expect(() => loadTailnetToken(dir)).toThrow(/EACCES/);
    } finally {
      chmodSync(file, 0o600);
    }
    expect(readFileSync(file, "utf8")).toBe(`${"B".repeat(32)}\n`);
  });

  it("logs when it replaces a file that holds no token, and leaves no temp file behind", () => {
    const dir = mkdtempSync(join(tmpdir(), "oat-token-"));
    writeFileSync(join(dir, "tailnet-token"), "not a token");
    const logs: string[] = [];
    const token = loadTailnetToken(dir, (message) => logs.push(message));
    expect(logs.join("\n")).toContain("does not hold a token");
    expect(readFileSync(join(dir, "tailnet-token"), "utf8").trim()).toBe(token);
    expect(readdirSync(dir)).toEqual(["tailnet-token"]);
  });
});

describe("the tailnet counter", () => {
  /** A counter on fake servers: `busy` ports refuse to listen, `settings` is what Orca answers. */
  function harness(options: { watch?: TailnetCounterDeps["watch"] } = {}) {
    const settings: { value: Record<string, unknown>; fail: boolean } = { value: { tailnetCounter: true, tailnetPort: 47701 }, fail: false };
    const busy = new Set<number>();
    const starts: Array<{ port: number; token: string; closed: boolean }> = [];
    const logs: string[] = [];
    const interfaces: Interfaces = { utun4: [v6("fd7a:115c:a1e0::1"), v4("100.101.102.103")] };
    const state = { token: "T".repeat(32), changes: 0, interfaces };
    const counter = createTailnetCounter({
      readSettings: async () => {
        if (settings.fail) throw new Error("host down");
        return settings.value;
      },
      interfaces: () => state.interfaces,
      loadToken: () => state.token,
      start: ({ host, port, token }) => {
        const fake = { port, token, closed: false };
        starts.push(fake);
        const clash = busy.has(port);
        return {
          // A real server needs a moment to listen; two refreshes at once overlap in it.
          ready: new Promise<void>((resolve) => setTimeout(resolve, 5)),
          url: () => (clash ? null : `http://${host}:${port}/${token}/counter`),
          failed: () => clash,
          error: () => (clash ? "listen EADDRINUSE: address already in use" : null),
          post: () => undefined,
          close: () => {
            fake.closed = true;
          },
        };
      },
      ...(options.watch ? { watch: options.watch } : {}),
      log: (message) => logs.push(message),
      changed: () => {
        state.changes++;
      },
    });
    return { counter, settings, busy, starts, logs, state };
  }

  it("follows the setting: off, on, off closes the server, and each change of the answer is announced", async () => {
    const h = harness();
    h.settings.value = { tailnetCounter: false };
    expect(await h.counter.refresh()).toEqual({ url: null, reason: "off" });
    expect(h.starts).toHaveLength(0);
    h.settings.value = { tailnetCounter: true, tailnetPort: 47701 };
    expect(await h.counter.refresh()).toEqual({ url: `http://100.101.102.103:47701/${"T".repeat(32)}/counter` });
    expect(h.counter.current().url).not.toBeNull();
    h.settings.value = { tailnetCounter: false };
    expect(await h.counter.refresh()).toEqual({ url: null, reason: "off" });
    expect(h.starts.map((start) => start.closed)).toEqual([true]);
    expect(h.state.changes).toBe(2);
  });

  it("starts one server when two refreshes run at once", async () => {
    const h = harness();
    const [a, b] = await Promise.all([h.counter.refresh(), h.counter.refresh()]);
    expect(h.starts).toHaveLength(1);
    expect(a.url).not.toBeNull();
    expect(b).toEqual(a);
  });

  it("restarts on another port, and on a new token after the token file is deleted", async () => {
    const h = harness();
    const first = await h.counter.refresh();
    h.settings.value = { tailnetCounter: true, tailnetPort: 47702 };
    const moved = await h.counter.refresh();
    expect(moved.url).toContain(":47702/");
    expect(h.starts.map((start) => start.closed)).toEqual([true, false]);
    // A deleted file makes loadToken return a new token: the old link must stop working.
    h.state.token = "N".repeat(32);
    const rotated = await h.counter.refresh();
    expect(rotated.url).toContain(`/${"N".repeat(32)}/`);
    expect(rotated.url).not.toBe(first.url);
    expect(h.starts.map((start) => start.closed)).toEqual([true, true, false]);
  });

  it("keeps nothing from a failed start, says so once, and succeeds when the port frees", async () => {
    const h = harness();
    h.busy.add(47701);
    const failed = await h.counter.refresh();
    expect(failed.reason).toBe("failed");
    expect(failed.url).toBeNull();
    expect(failed.error).toContain("EADDRINUSE");
    expect(h.starts[0]!.closed).toBe(true);
    const logged = h.logs.length;
    expect((await h.counter.refresh()).reason).toBe("failed");
    expect(h.logs).toHaveLength(logged);
    h.busy.delete(47701);
    expect((await h.counter.refresh()).url).toContain(":47701/");
    expect(h.starts).toHaveLength(3);
    expect(h.starts[2]!.closed).toBe(false);
  });

  it("keeps the running server when the settings cannot be read, and does not read that as off", async () => {
    const h = harness();
    const before = await h.counter.refresh();
    h.settings.fail = true;
    const answer = await h.counter.refresh();
    expect(answer).toMatchObject({ url: null, reason: "failed", error: "host down" });
    expect(h.starts.map((start) => start.closed)).toEqual([false]);
    expect(h.counter.current()).toEqual(before);
    expect(h.logs.join("\n")).toContain("host down");
    h.settings.fail = false;
    expect(await h.counter.refresh()).toEqual(before);
    expect(h.starts).toHaveLength(1);
  });

  it("says once that there is no Tailscale address, and starts when one appears", async () => {
    const h = harness();
    h.state.interfaces = {};
    expect((await h.counter.refresh()).reason).toBe("no-tailnet");
    await h.counter.refresh();
    expect(h.logs.filter((line) => line.includes("no Tailscale address"))).toHaveLength(1);
    h.state.interfaces = { utun4: [v6("fd7a:115c:a1e0::1"), v4("100.101.102.103")] };
    expect((await h.counter.refresh()).url).not.toBeNull();
  });

  it("closes the server and the settings subscription on dispose, even for a start still in flight", async () => {
    let released = 0;
    let onChange: () => void = () => undefined;
    const h = harness({ watch: (handler) => ((onChange = handler), { dispose: () => void released++ }) });
    const pending = h.counter.refresh();
    // Long enough for the server to start, not for it to listen.
    await new Promise((resolve) => setTimeout(resolve, 1));
    h.counter.dispose();
    await pending;
    expect(h.starts.map((start) => start.closed)).toEqual([true]);
    expect(released).toBe(1);
    onChange();
    await h.counter.refresh();
    expect(h.starts).toHaveLength(1);
  });

  it("refreshes when Orca announces a settings change, and says changes wait for the timer when it has no such event", async () => {
    let onChange: () => void = () => undefined;
    const watched = harness({ watch: (handler) => ((onChange = handler), { dispose: () => undefined }) });
    expect(watched.logs).toEqual([]);
    onChange();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(watched.starts).toHaveLength(1);
    expect(harness().logs).toEqual(["Counter on your tailnet: setting changes take effect within two minutes"]);
    expect(harness({ watch: () => { throw new Error("no such event"); } }).logs).toHaveLength(1);
  });
});
