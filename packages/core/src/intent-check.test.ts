import { describe, expect, it } from "vitest";
import { applyIntentData } from "./intent-block.js";
import { checkIntent } from "./intent-check.js";
import type { PrIntent, PrMap } from "./schema.js";

const head = "1911357abcdef".padEnd(40, "0");
const map: PrMap = {
  schema: 1,
  tool: { name: "diffscape", version: "test" },
  repo: { provider: "local" },
  base: { sha: "b".repeat(40) },
  head: { sha: head },
  generatedAt: "2026-12-21T00:00:00.000Z",
  files: [
    { path: "src/engine.ts", status: "modified" },
    { path: "src/engine.test.ts", status: "added" },
    { path: "src/Panel.tsx", status: "modified" },
    { path: "pnpm-lock.yaml", status: "modified" },
    { path: "src/App.tsx", status: "impacted", impactDepth: 1 },
  ],
  edges: [],
  groups: [],
};

const intent: PrIntent = {
  schema: 1,
  summary: "  Adds per-band gain.  ",
  groups: [
    { id: "ui", title: "Panel controls", files: ["src/Panel.tsx", "src/App.tsx"], order: 2 },
    { id: "engine", title: "Engine API", rationale: "Start here.", files: ["./src/engine.ts", "src\\engine.test.ts"], order: 1 },
    { id: "lock", title: "Lockfile", files: ["pnpm-lock.yaml"], order: 3 },
  ],
};

describe("checkIntent", () => {
  it("accepts groups that cover the PR, normalizing paths and order", () => {
    const check = checkIntent(intent, map);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([]);
    expect(check.uncovered).toEqual([]);
    expect(check.intent.headSha).toBe(head);
    expect(check.intent.summary).toBe("Adds per-band gain.");
    expect(check.intent.groups.map((group) => group.id)).toEqual(["engine", "ui", "lock"]);
    expect(check.intent.groups[0]!.files).toEqual(["src/engine.ts", "src/engine.test.ts"]);
  });

  it("rejects files that are not on the map, empty groups and duplicate ids", () => {
    const check = checkIntent(
      {
        schema: 1,
        groups: [
          { id: "a", title: "A", files: ["src/engine.ts", "src/nope.ts"], order: 1 },
          { id: "a", title: "Again", files: [], order: 2 },
        ],
      },
      map,
    );
    expect(check.errors).toEqual([
      'Group "a": not part of this pull request\'s map: src/nope.ts',
      'Group "a" is defined twice; ids must be unique',
      'Group "a" has no files',
    ]);
  });

  it("warns about uncovered changed files, files in two groups, shared orders and an old commit", () => {
    const check = checkIntent(
      {
        schema: 1,
        headSha: "deadbee",
        groups: [
          { id: "a", title: "A", files: ["src/engine.ts"], order: 1 },
          { id: "b", title: "B".repeat(81), files: ["src/engine.ts", "src/App.tsx"], order: 1 },
        ],
      },
      map,
    );
    expect(check.errors).toEqual([]);
    expect(check.uncovered).toEqual(["src/engine.test.ts", "src/Panel.tsx", "pnpm-lock.yaml"]);
    expect(check.warnings).toEqual([
      'Group "b": the title is longer than 80 characters',
      'Group "b" has the same order (1) as "a"',
      "src/engine.ts is in several groups (a, b); a file is easier to review once",
      "3 changed files are in no group: src/engine.test.ts, src/Panel.tsx, pnpm-lock.yaml",
      "The intent was written for commit deadbee; it now describes 1911357",
    ]);
    expect(check.intent.headSha).toBe(head);
  });

  it("copies the summary and groups into a map", () => {
    const result = applyIntentData({ ...map, summary: "old", intentStale: true }, checkIntent(intent, map).intent);
    expect(result.summary).toBe("Adds per-band gain.");
    expect(result.intentStale).toBeUndefined();
    expect(result.groups.map((group) => group.order)).toEqual([1, 2, 3]);
  });
});
