import type { FileNode, PrMap } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { renderMermaid, renderMermaidMarkdown } from "./mermaid.js";

function map(files: FileNode[], edges: PrMap["edges"] = []): PrMap {
  return {
    schema: 1,
    tool: { name: "diffscape", version: "test" },
    repo: { provider: "local" },
    base: { sha: "b" },
    head: { sha: "a" },
    generatedAt: "2026-12-21T00:00:00.000Z",
    files,
    edges,
    groups: [],
  };
}

describe("renderMermaid", () => {
  it("groups files by folder and styles them and their dependencies", () => {
    const text = renderMermaid(
      map(
        [
          { path: "src/ui/Panel.tsx", status: "modified" },
          { path: "src/lib/new.ts", status: "added" },
          { path: "src/lib/old.ts", status: "impacted" },
          { path: "src/files/download.ts", previousPath: "src/download.ts", status: "renamed" },
          { path: "main.ts", status: "modified" },
        ],
        [
          { from: "src/ui/Panel.tsx", to: "src/lib/new.ts", kind: "import", change: "added" },
          { from: "src/ui/Panel.tsx", to: "src/lib/old.ts", kind: "import", change: "removed" },
          { from: "src/lib/old.ts", to: "src/files/download.ts", kind: "import" },
        ],
      ),
    );
    // Ids: changed files first (Panel f0, new f1, download f2, main f3), then the rest (old f4).
    const lines = text.split("\n");
    expect(lines[0]).toBe("flowchart LR");
    expect(lines).toContain('  subgraph d0["/"]');
    expect(lines).toContain('    f3["main.ts"]:::modified');
    expect(lines).toContain('  subgraph d2["src/lib/"]');
    expect(lines).toContain('    f1["new.ts"]:::added');
    expect(lines).toContain('    f4["old.ts"]:::impacted');
    expect(lines).toContain('    f2["download.ts"]:::renamed');
    expect(lines).toContain("  f0 ==>|new| f1");
    expect(lines).toContain("  f0 -.->|removed| f4");
    expect(lines).toContain("  f4 --> f2");
    expect(lines.some((line) => line.startsWith("  classDef impacted"))).toBe(true);
  });

  it("escapes characters that would break labels", () => {
    expect(renderMermaid(map([{ path: 'src/we"ird<name>.ts', status: "added" }]))).toContain(
      '["we#quot;ird#lt;name#gt;.ts"]',
    );
  });

  it("summarises what does not fit", () => {
    const files: FileNode[] = [
      ...Array.from({ length: 5 }, (_, index) => ({ path: `src/f${index}.ts`, status: "modified" as const })),
      ...Array.from({ length: 4 }, (_, index) => ({ path: `src/i${index}.ts`, status: "impacted" as const })),
    ];
    const text = renderMermaid(map(files), { maxFiles: 3 });
    expect(text.match(/:::modified/g)).toHaveLength(3);
    expect(text).not.toContain(":::impacted");
    expect(text).toContain('more["…and 2 more changed files, 4 impacted or context files in the full map"]:::note');
  });

  it("wraps the chart in a Markdown code block", () => {
    expect(renderMermaidMarkdown(map([]))).toMatch(/^```mermaid\nflowchart LR\n[\s\S]*\n```\n$/);
  });
});
