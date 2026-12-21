import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { VERSION } from "./run.js";

// The Claude Code plugin lives at the repository root; these checks catch a forgotten version
// sync or a skill that points at a script that moved.
const root = new URL("../../../", import.meta.url);
const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(path, root), "utf8"));

describe("Claude Code plugin", () => {
  it("has the packages' version and is listed in the marketplace under its own name", () => {
    const plugin = readJson(".claude-plugin/plugin.json");
    const marketplace = readJson(".claude-plugin/marketplace.json") as { plugins: { name: string; source: string }[] };
    expect(plugin["version"]).toBe(VERSION);
    expect(marketplace.plugins).toEqual([expect.objectContaining({ name: plugin["name"], source: "./" })]);
  });

  it.each(["pr", "init", "describe"])("has the %s skill, and the scripts it runs exist", (name) => {
    const skill = readFileSync(new URL(`skills/${name}/SKILL.md`, root), "utf8");
    expect(skill).toMatch(new RegExp(`^---\\r?\\nname: ${name}\\r?\\ndescription: .{50,1500}\\r?\\n`));
    const scripts = [...skill.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)].map((match) => match[1]!);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(existsSync(fileURLToPath(new URL(script, root))), script).toBe(true);
  });
});
