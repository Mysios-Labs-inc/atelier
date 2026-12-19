import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { OrcaWorker } from "../src/worker/adapter";
import { readPresets, seedPresets, writePresets } from "../src/worker/teams";
import { checkTeam, parseTeam, teamTitle } from "../src/shared/team";

const SHIPPED = join(__dirname, "..", "presets");

const orcaWith = () => {
  const storage = new Map<string, unknown>();
  return { storage: { get: async (key: string) => storage.get(key) ?? null, set: async (key: string, value: unknown) => void storage.set(key, value) } } as unknown as OrcaWorker;
};

const folderWith = (...names: string[]) => {
  const folder = mkdtempSync(join(tmpdir(), "atelier-presets-"));
  for (const name of names) writeFileSync(join(folder, `${name}.team.json`), JSON.stringify({ version: 1, name, mode: "delegation", lead: { agent: "omp", model: "@plan" }, candidates: [{ name: "builder", agent: "omp", model: "@task", notes: "" }] }));
  return folder;
};

const titles = async (orca: OrcaWorker) => (await readPresets(orca)).map((preset) => teamTitle(preset.team)).sort();

describe("the presets the plugin ships", () => {
  it("are all valid team files that name roles, not models", () => {
    const files = readdirSync(SHIPPED).filter((name) => name.endsWith(".team.json"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const parsed = parseTeam(readFileSync(join(SHIPPED, file), "utf8"));
      expect(parsed.ok, `${file}: ${parsed.ok ? "" : parsed.errors.join("; ")}`).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.team.lead.model, file).toMatch(/^@/);
      for (const member of [...parsed.team.roles, ...parsed.team.candidates]) expect(member.model, `${file}: ${member.name}`).toMatch(/^@/);
    }
  });

  it("are added once, and one the user deletes stays deleted", async () => {
    const orca = orcaWith();
    const folder = folderWith("fix", "chore");
    expect(await seedPresets(orca, folder)).toEqual({ added: ["chore", "fix"], skipped: [] });
    expect(await titles(orca)).toEqual(["chore", "fix"]);

    expect(await seedPresets(orca, folder)).toEqual({ added: [], skipped: [] });
    expect(await titles(orca)).toEqual(["chore", "fix"]);

    await writePresets(orca, (await readPresets(orca)).filter((preset) => teamTitle(preset.team) !== "fix"));
    await seedPresets(orca, folder);
    expect(await titles(orca)).toEqual(["chore"]);
  });

  it("never replace the user's own preset of the same name", async () => {
    const orca = orcaWith();
    const own = checkTeam({ version: 1, name: "review", mode: "team", lead: { agent: "claude", model: "opus" }, candidates: [{ name: "mine", agent: "claude", model: "sonnet", notes: "" }] });
    if (!own.ok) throw new Error(own.errors.join("\n"));
    await writePresets(orca, [{ id: "p-own", team: own.team, updatedAt: "" }]);
    expect(await seedPresets(orca, folderWith("review", "debug"))).toEqual({ added: ["debug"], skipped: ["review"] });
    const review = (await readPresets(orca)).find((preset) => teamTitle(preset.team) === "review")!;
    expect(review.id).toBe("p-own");
    expect(review.team.candidates[0]!.name).toBe("mine");
  });

  it("seeds nothing from a folder that does not exist", async () => {
    expect(await seedPresets(orcaWith(), join(tmpdir(), "atelier-no-such-folder"))).toEqual({ added: [], skipped: [] });
  });
});
