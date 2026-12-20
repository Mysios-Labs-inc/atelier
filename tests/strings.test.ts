// A missing string shows its key to the master (t() falls back to the key), and no type check sees it: every key the
// screens name literally, and every page's nav label, must be in both languages.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCREENS } from "../src/shared/pages";
import { STRINGS } from "../src/ui/strings";

function lookup(tree: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" && part in node ? Reflect.get(node, part) : undefined), tree);
}
/** A key resolves when it, or its plural forms, is a string. */
const has = (tree: unknown, key: string) => typeof lookup(tree, key) === "string" || (typeof lookup(tree, `${key}_one`) === "string" && typeof lookup(tree, `${key}_other`) === "string");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) && name !== "strings.ts" ? [path] : [];
  });
}

describe("the UI strings", () => {
  it("has every key the screens name literally, in English and in Chinese", () => {
    const keys = new Set(sources(join(__dirname, "../src/ui")).flatMap((file) => [...readFileSync(file, "utf8").matchAll(/\bt\("([\w.]+)"/g)].map((match) => match[1]!)));
    expect(keys.size).toBeGreaterThan(100);
    expect([...keys].filter((key) => !has(STRINGS.en, key))).toEqual([]);
    expect([...keys].filter((key) => !has(STRINGS.zh, key))).toEqual([]);
  });

  it("names every page of the nav in both languages", () => {
    for (const screen of SCREENS) {
      expect(has(STRINGS.en, `shop.screen.${screen}`)).toBe(true);
      expect(has(STRINGS.zh, `shop.screen.${screen}`)).toBe(true);
    }
  });
});
