import type { Edge, FileNode } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { DEFAULT_METRICS, layoutTree } from "./layout.js";
import { buildTree } from "./tree.js";

const files: FileNode[] = [
  { path: "src/app/main.ts", status: "modified" },
  { path: "src/app/view.ts", status: "impacted" },
  { path: "src/lib/util.ts", status: "added" },
  { path: "src/lib/deep/helper.ts", status: "context" },
];
const edges: Edge[] = [
  { from: "src/app/main.ts", to: "src/lib/util.ts", kind: "import", change: "added" },
  { from: "src/app/view.ts", to: "src/app/main.ts", kind: "type-import" },
  { from: "src/lib/util.ts", to: "src/lib/deep/helper.ts", kind: "import" },
  { from: "src/app/view.ts", to: "src/lib/util.ts", kind: "import" },
];

describe("layoutTree", () => {
  it("puts every leaf in one column, one row each, and centres folders on their children", () => {
    const layout = layoutTree(buildTree(files), edges);
    const leaves = layout.nodes.filter((node) => node.leaf);
    expect(leaves.map((node) => node.id)).toEqual([
      "src/app/main.ts",
      "src/app/view.ts",
      "src/lib/deep/helper.ts",
      "src/lib/util.ts",
    ]);
    expect(new Set(leaves.map((node) => node.x)).size).toBe(1);
    const rows = leaves.map((node) => node.cy);
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    expect(rows[1]! - rows[0]!).toBe(DEFAULT_METRICS.rowHeight);

    const app = layout.byId.get("src/app")!;
    expect(app.cy).toBe((rows[0]! + rows[1]!) / 2);
    expect(app.x).toBeLessThan(leaves[0]!.x);
    expect(layout.connectors).toContainEqual(expect.objectContaining({ from: "src/app", to: "src/app/main.ts" }));
    expect(layout.width).toBeGreaterThan(leaves[0]!.x + DEFAULT_METRICS.fileWidth);
  });

  it("draws arcs from the importing file to the imported one", () => {
    const layout = layoutTree(buildTree(files), edges);
    const arc = layout.arcs.find((candidate) => candidate.from === "src/app/main.ts")!;
    const source = layout.byId.get("src/app/main.ts")!;
    const target = layout.byId.get("src/lib/util.ts")!;
    expect(arc.d.startsWith(`M${source.x + source.width} ${source.cy - 3}`)).toBe(true);
    expect(arc.d.endsWith(` ${target.cy + 3}`)).toBe(true);
    expect(arc.change).toBe("added");
    expect(layout.arcs.find((candidate) => candidate.from === "src/app/view.ts" && candidate.to === "src/app/main.ts")?.typeOnly).toBe(true);
  });

  it("merges edges into collapsed folders and drops edges inside them", () => {
    const layout = layoutTree(buildTree(files, { collapsed: new Set(["src/lib"]) }), edges);
    expect(layout.nodes.filter((node) => node.leaf).map((node) => node.id)).toEqual([
      "src/app/main.ts",
      "src/app/view.ts",
      "src/lib",
    ]);
    const intoLib = layout.arcs.filter((arc) => arc.to === "src/lib");
    expect(intoLib.map((arc) => [arc.from, arc.edges.length, arc.change])).toEqual(
      expect.arrayContaining([
        ["src/app/main.ts", 1, "added"],
        ["src/app/view.ts", 1, undefined],
      ]),
    );
    expect(layout.arcs.some((arc) => arc.from === "src/lib" && arc.to === "src/lib")).toBe(false);
  });

  it("marks arcs that mix new and existing dependencies", () => {
    const layout = layoutTree(buildTree(files, { collapsed: new Set(["src/app"]) }), [
      { from: "src/app/main.ts", to: "src/lib/util.ts", kind: "import", change: "added" },
      { from: "src/app/view.ts", to: "src/lib/util.ts", kind: "import" },
    ]);
    expect(layout.arcs).toHaveLength(1);
    expect(layout.arcs[0]).toMatchObject({ from: "src/app", to: "src/lib/util.ts", change: "mixed" });
  });
});
