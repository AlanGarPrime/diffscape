import { mapStats, statsLine, type PrMap } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { renderSummaryMarkdown } from "./summary.js";

const map: PrMap = {
  schema: 1,
  tool: { name: "diffscape", version: "test" },
  repo: { provider: "github", owner: "acme", name: "app" },
  base: { sha: "b" },
  head: { sha: "a" },
  generatedAt: "2026-12-21T00:00:00.000Z",
  files: [
    { path: "src/lib/math.ts", status: "modified", symbols: [{ name: "clamp", kind: "function", status: "modified" }] },
    { path: "src/lib/old.ts", status: "deleted", symbols: [{ name: "legacy", kind: "function", status: "removed" }] },
    { path: "src/ui/View.tsx", status: "added" },
    {
      path: "src/ui/Use.tsx",
      status: "impacted",
      usages: [{ from: "src/lib/math.ts", symbol: "clamp", lines: [{ line: 4, text: "clamp(1)" }] }],
    },
  ],
  edges: [
    { from: "src/ui/View.tsx", to: "src/lib/math.ts", kind: "import" },
    { from: "src/ui/Use.tsx", to: "src/lib/old.ts", kind: "import", change: "removed" },
  ],
  groups: [
    { id: "b", title: "UI <b>", files: ["src/ui/View.tsx"], order: 2 },
    { id: "a", title: "Math", rationale: "Start here:\nclamp changed", files: ["src/lib/math.ts", "src/lib/old.ts"], order: 1 },
  ],
};

describe("summary", () => {
  it("counts the map", () => {
    expect(mapStats(map)).toEqual({
      added: 1,
      modified: 1,
      renamed: 0,
      deleted: 1,
      changed: 3,
      impacted: 1,
      newDependencies: 0,
      removedDependencies: 1,
      apiChanges: 2,
    });
    expect(statsLine(mapStats(map))).toBe("3 changed files · 1 impacted · 1 removed dependency · API changed in 2 files");
  });

  it("renders the numbers, review order, API changes and a collapsed preview", () => {
    const text = renderSummaryMarkdown({ ...map, intentStale: true }, { mapUrl: "https://example.com/map" });
    expect(text).toContain("**diffscape** · 3 changed files");
    expect(text).toContain("[Open the interactive change map](https://example.com/map)");
    expect(text).toContain("> The review order was written for an earlier commit");
    expect(text.indexOf("1. **Math**")).toBeLessThan(text.indexOf("2. **UI &lt;b&gt;**"));
    expect(text).toContain("1. **Math** (`math.ts`, `old.ts`) — Start here: clamp changed");
    expect(text).toContain("- `src/lib/math.ts`: `clamp` modified, used in 1 file");
    expect(text).toContain("- `src/lib/old.ts`: `legacy` removed");
    expect(text).toContain("<details><summary>Map preview</summary>\n\n```mermaid\nflowchart LR");
    expect(text).not.toContain("<b>");
  });

  it("tells files of one name apart in a group", () => {
    const files = ["skills/pr/SKILL.md", "skills/init/SKILL.md", "README.md"];
    const text = renderSummaryMarkdown({ ...map, groups: [{ id: "s", title: "Skills", files, order: 1 }] }, { preview: false });
    expect(text).toContain("(`pr/SKILL.md`, `init/SKILL.md`, `README.md`)");
  });

  it("can leave out the preview", () => {
    expect(renderSummaryMarkdown(map, { preview: false })).not.toContain("mermaid");
  });
});
