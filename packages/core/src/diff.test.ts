import { describe, expect, it } from "vitest";
import { diffLineCount, diffLines, limitDiff, parsePatch } from "./diff.js";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,3 +1,3 @@ export function run() {",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  " const c = 4;",
  "@@ -10 +10,2 @@",
  " last",
  "+added",
  "\\ No newline at end of file",
  "diff --git a/logo.png b/logo.png",
  "index 3333333..4444444 100644",
  "Binary files a/logo.png and b/logo.png differ",
  "diff --git a/old.ts b/new.ts",
  "similarity index 100%",
  "rename from old.ts",
  "rename to new.ts",
  "diff --git a/win.ts b/win.ts",
  "--- a/win.ts\r",
  "+++ b/win.ts\r",
  "@@ -1 +1 @@\r",
  "-x\r",
  "+y\r",
  "",
].join("\n");

describe("parsePatch", () => {
  it("splits a patch into files with hunks, in order", () => {
    const files = parsePatch(PATCH);
    expect(files).toHaveLength(4);
    expect(files[0]).toEqual({
      hunks: [
        {
          oldStart: 1,
          oldLines: 3,
          newStart: 1,
          newLines: 3,
          section: "export function run() {",
          lines: [" const a = 1;", "-const b = 2;", "+const b = 3;", " const c = 4;"],
        },
        { oldStart: 10, oldLines: 1, newStart: 10, newLines: 2, lines: [" last", "+added", "\\ No newline at end of file"] },
      ],
    });
    expect(files[1]).toEqual({ hunks: [], binary: true });
    expect(files[2]).toEqual({ hunks: [] });
    expect(files[3]!.hunks[0]!.lines).toEqual(["-x", "+y"]);
  });
});

describe("limitDiff", () => {
  it("keeps whole hunks while they fit and marks the cut", () => {
    const [file] = parsePatch(PATCH);
    expect(limitDiff(file!, 100)).toEqual(file);
    const cut = limitDiff(file!, 5);
    expect(cut.truncated).toBe(true);
    expect(diffLineCount(cut)).toBe(5);
    expect(cut.hunks[1]!.lines).toEqual([" last"]);
    expect(limitDiff(file!, 0)).toEqual({ hunks: [], truncated: true });
  });
});

describe("diffLines", () => {
  it("produces git-style hunks with context", () => {
    const before = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].join("\n");
    const after = ["a", "b", "c", "D", "e", "f", "g", "h", "i", "j", "k"].join("\n");
    expect(diffLines(before, after, 1)).toEqual([
      { oldStart: 3, oldLines: 3, newStart: 3, newLines: 3, lines: [" c", "-d", "+D", " e"] },
      { oldStart: 10, oldLines: 1, newStart: 10, newLines: 2, lines: [" j", "+k"] },
    ]);
  });

  it("merges changes that are close together", () => {
    const hunks = diffLines("1\n2\n3\n4\n5\n6", "1\nX\n3\n4\nY\n6", 1);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]!.lines).toEqual([" 1", "-2", "+X", " 3", " 4", "-5", "+Y", " 6"]);
  });

  it("starts an empty side at the line before the change, like git", () => {
    expect(diffLines("", "new\nlines")).toEqual([{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ["+new", "+lines"] }]);
    expect(diffLines("keep\ngone", "keep", 0)).toEqual([{ oldStart: 2, oldLines: 1, newStart: 1, newLines: 0, lines: ["-gone"] }]);
  });

  it("returns nothing for equal texts and ignores line-ending style", () => {
    expect(diffLines("a\r\nb\r\n", "a\nb\n")).toEqual([]);
  });
});
