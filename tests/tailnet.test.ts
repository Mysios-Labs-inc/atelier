import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inTailscaleRange, loadTailnetToken, tailnetAddress, tailnetPortOf } from "../src/worker/tailnet";

const v4 = (address: string, internal = false) => ({ address, family: "IPv4" as const, internal });
const v6 = (address: string) => ({ address, family: "IPv6" as const, internal: false });

describe("the Tailscale address", () => {
  it("is the IPv4 address in 100.64.0.0/10 among several interfaces", () => {
    expect(tailnetAddress({ lo0: [v4("127.0.0.1", true), v6("::1")], en0: [v6("fe80::1"), v4("192.168.1.20")], utun4: [v6("fd7a:115c:a1e0::1"), v4("100.101.102.103")], bridge0: undefined })).toBe("100.101.102.103");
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
