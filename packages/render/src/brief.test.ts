import type { PrMap } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { renderBrief } from "./brief.js";
import { renderSummaryMarkdown } from "./summary.js";

const map: PrMap = {
  schema: 1,
  tool: { name: "diffscape", version: "test" },
  repo: { provider: "github", owner: "acme", name: "app" },
  pr: { number: 7, title: "Per-band gain" },
  base: { ref: "origin/main", sha: "b".repeat(40) },
  head: { ref: "HEAD", sha: "a".repeat(40) },
  generatedAt: "2026-12-21T00:00:00.000Z",
  files: [
    {
      path: "src/engine.ts",
      status: "modified",
      additions: 12,
      deletions: 3,
      symbols: [{ name: "applyGraph", kind: "function", status: "modified" }],
    },
    { path: "src/Panel.tsx", status: "renamed", previousPath: "src/OldPanel.tsx", additions: 2, deletions: 1 },
    { path: "logo.png", status: "added", diff: { hunks: [], binary: true } },
    {
      path: "src/App.tsx",
      status: "impacted",
      impactDepth: 1,
      usages: [{ from: "src/engine.ts", symbol: "applyGraph", lines: [{ line: 3, text: "applyGraph()" }], more: 2 }],
    },
    { path: "src/main.tsx", status: "impacted", impactDepth: 2 },
  ],
  edges: [
    { from: "src/Panel.tsx", to: "src/engine.ts", kind: "import", names: ["applyGraph"], change: "added" },
    { from: "src/Panel.tsx", to: "src/types.ts", kind: "type-import", change: "removed" },
  ],
  groups: [{ id: "engine", title: "Engine", files: ["src/engine.ts"], order: 1 }],
  intentStale: true,
};

describe("renderBrief", () => {
  it("lists changed files, changed dependencies, impacted files and groups as plain text", () => {
    expect(renderBrief(map)).toBe(
      [
        "# diffscape brief",
        `base origin/main @ bbbbbbb (merge base) -> head HEAD @ ${"a".repeat(40)}`,
        "pull request #7: Per-band gain",
        "3 changed files · 2 impacted · 1 new dependency · 1 removed dependency · API changed in 1 file",
        "",
        "## Changed files (3)",
        "A added, M modified, R renamed, D deleted; +/- lines",
        "M src/engine.ts +12 -3",
        "    export modified: function applyGraph",
        "R src/Panel.tsx (from src/OldPanel.tsx) +2 -1",
        "A logo.png binary",
        "",
        "## Dependencies the PR changed (in files that existed before)",
        "+ src/Panel.tsx -> src/engine.ts {applyGraph}",
        "- src/Panel.tsx -> src/types.ts [type-import]",
        "",
        "## Impacted files (2): unchanged, depend on changed files",
        "I src/App.tsx uses applyGraph from src/engine.ts (3 lines)",
        "I src/main.tsx (2 hops)",
        "",
        "## Current review groups (written for an older commit)",
        "1. [engine] Engine: src/engine.ts",
        "",
      ].join("\n"),
    );
  });

  it("puts the intent summary into the PR comment", () => {
    const text = renderSummaryMarkdown({ ...map, summary: "Adds per-band\ngain <b>now</b>." }, { preview: false });
    expect(text).toContain("\n\nAdds per-band gain &lt;b&gt;now&lt;/b&gt;.\n");
  });
});
