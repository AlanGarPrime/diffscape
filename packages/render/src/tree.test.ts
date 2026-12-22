import type { FileNode, FileStatus } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { buildTree, folderChain, unchangedFolders, type TreeFolder, type TreeItem } from "./tree.js";

const file = (path: string, status: FileStatus = "modified"): FileNode => ({ path, status });

/** "label" for files, "label[...children]" for folders, "+" marks collapsed folders. */
function outline(item: TreeItem): string {
  if (item.kind === "file") return item.label;
  return `${item.label}${item.collapsed ? "+" : ""}[${item.children.map(outline).join(" ")}]`;
}

describe("buildTree", () => {
  it("compacts single-folder chains and lists folders before files", () => {
    const { root } = buildTree([
      file("src/lib/audio/engine.ts"),
      file("src/lib/audio/wav.ts", "impacted"),
      file("src/components/panels/Recorder.tsx"),
      file("src/App.tsx"),
      file("src/main.tsx", "added"),
    ]);
    expect(outline(root)).toBe("src/[components/panels/[Recorder.tsx] lib/audio/[engine.ts wav.ts] App.tsx main.tsx]");
    expect(root.depth).toBe(0);
    const components = root.children[0] as TreeFolder;
    expect(components).toMatchObject({ id: "src/components/panels", depth: 1 });
    expect(components.children[0]).toMatchObject({ kind: "file", id: "src/components/panels/Recorder.tsx", depth: 2 });
  });

  it("names the root after the repository when files sit in several top-level folders", () => {
    const { root } = buildTree([file("src/a.ts"), file("test/a.test.ts"), file("README.md")], { rootLabel: "repo" });
    expect(outline(root)).toBe("repo[src/[a.ts] test/[a.test.ts] README.md]");
  });

  it("hides statuses and maps files to the leaves that show them", () => {
    const tree = buildTree(
      [file("src/a/one.ts"), file("src/a/two.ts", "impacted"), file("src/b/three.ts"), file("src/b/four.ts", "context")],
      { hidden: new Set(["context"]), collapsed: new Set(["src/a"]) },
    );
    expect(outline(tree.root)).toBe("src/[a/+[one.ts two.ts] b/[three.ts]]");
    expect(tree.leafOf.get("src/a/one.ts")).toBe("src/a");
    expect(tree.leafOf.get("src/a/two.ts")).toBe("src/a");
    expect(tree.leafOf.get("src/b/three.ts")).toBe("src/b/three.ts");
    expect(tree.leafOf.has("src/b/four.ts")).toBe(false);
  });

  it("never collapses the root", () => {
    const { root } = buildTree([file("src/a.ts"), file("src/b.ts")], { collapsed: new Set(["src"]) });
    expect(root.collapsed).toBe(false);
  });

  it("sorts names naturally and case-insensitively", () => {
    const { root } = buildTree([file("x/file10.ts"), file("x/File2.ts"), file("x/file1.ts")]);
    expect(outline(root)).toBe("x/[file1.ts File2.ts file10.ts]");
  });
});

describe("tree helpers", () => {
  const { root } = buildTree([
    file("src/ui/a.tsx"),
    file("src/ui/b.tsx", "impacted"),
    file("src/viz/c.tsx", "impacted"),
    file("src/viz/deep/d.tsx", "context"),
    file("src/lib/e.ts", "impacted"),
    file("src/lib/f.ts", "added"),
  ]);

  it("finds folders without changed files", () => {
    expect(unchangedFolders(root)).toEqual(["src/viz"]);
  });

  it("lists the folders above a path, outermost first", () => {
    expect(folderChain(root, "src/viz/deep/d.tsx")).toEqual(["src/viz", "src/viz/deep"]);
    expect(folderChain(root, "src/lib/e.ts")).toEqual(["src/lib"]);
  });
});
