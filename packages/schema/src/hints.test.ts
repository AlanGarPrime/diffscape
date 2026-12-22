import { describe, expect, it } from "vitest";
import { applyIntentData, encodeIntentBlock, extractIntentBlock, parseIntent } from "./intent-block.js";
import { checkIntent } from "./intent-check.js";
import type { PrIntent, PrMap } from "./types.js";

const map: PrMap = {
  schema: 1,
  tool: { name: "diffscape", version: "test" },
  repo: { provider: "local" },
  base: { sha: "b".repeat(40) },
  head: { sha: "a".repeat(40) },
  generatedAt: "2026-12-22T00:00:00.000Z",
  files: [
    { path: "a.ts", status: "modified", note: "old note" },
    { path: "b.ts", status: "modified" },
  ],
  edges: [],
  groups: [],
};
const group = { id: "g", title: "G", files: ["a.ts", "b.ts"], order: 1 };
const intent: PrIntent = {
  schema: 1,
  groups: [{ ...group, risk: "high", checks: ["The cache is cleared"] }],
  notes: [{ file: "./b.ts", text: "The order of the two calls matters." }],
};

describe("review hints in the intent", () => {
  it("travel through the block into the map, replacing earlier notes", () => {
    const { intent: checked, errors, warnings } = checkIntent(intent, map);
    expect([errors, warnings]).toEqual([[], []]);
    const result = applyIntentData(map, extractIntentBlock(encodeIntentBlock(checked))!);
    expect(result.groups[0]).toMatchObject({ risk: "high", checks: ["The cache is cleared"] });
    expect(result.files.map((file) => file.note)).toEqual([undefined, "The order of the two calls matters."]);
    expect(map.files[0]!.note).toBe("old note");
  });

  it("are checked", () => {
    expect(() => parseIntent({ schema: 1, groups: [{ ...group, risk: "huge" }] })).toThrow(/`risk` must be low, medium, high/);
    expect(() => parseIntent({ schema: 1, groups: [{ ...group, checks: "x" }] })).toThrow(/`checks` must be an array/);
    expect(() => parseIntent({ schema: 1, groups: [group], notes: [{ file: "a.ts" }] })).toThrow(/note #1/);
    const bad = checkIntent({ ...intent, notes: [{ file: "c.ts", text: "x" }, { file: "a.ts", text: "x" }, { file: "a.ts", text: "y" }] }, map);
    expect(bad.errors).toEqual(["Note on c.ts: not part of this pull request's map", "a.ts has two notes; write one"]);
    const many = Array.from({ length: 6 }, (_, i) => ({ path: `f${i}.ts`, status: "modified" as const }));
    const noisy = checkIntent({ ...intent, notes: many.map((file) => ({ file: file.path, text: "x" })) }, { ...map, files: [...map.files, ...many] });
    expect(noisy.warnings).toContain("6 notes for 8 changed files; keep them for files whose diff does not explain itself");
  });
});
