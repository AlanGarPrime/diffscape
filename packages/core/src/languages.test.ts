import { describe, expect, it } from "vitest";
import { adapterFor, analyzeSnapshot, isTestFile, languageOf, needsContent } from "./languages.js";
import { snapshotFromFiles } from "./snapshot.js";

describe("languages", () => {
  it("finds the language of a source file by its extension, in any case", () => {
    expect(["a.ts", "b.TSX", "c.mjs", "d.cts"].map(languageOf)).toEqual(["typescript", "typescript", "javascript", "typescript"]);
    expect(["README.md", "Makefile", "tsconfig.json", ".gitignore"].some((path) => languageOf(path) !== undefined)).toBe(false);
    expect(adapterFor("README.md")).toBeUndefined();
  });

  it("loads sources and configs, nothing else", () => {
    expect(["a.ts", "b.tsx", "c.mjs", "tsconfig.json", "tsconfig.app.json", "jsconfig.json", "package.json", "pkg/package.json"].every(needsContent)).toBe(true);
    expect(["README.md", "logo.svg", "styles.css", "data.json", "my-package.json"].some(needsContent)).toBe(false);
  });

  it("tells tests by the language's conventions", () => {
    expect(["a.test.ts", "b.spec.jsx", "src/__tests__/c.ts", "tests/d.ts"].every(isTestFile)).toBe(true);
    expect(["a.ts", "contest/b.ts", "tests/notes.md"].some(isTestFile)).toBe(false);
  });

  it("analyses the files of a commit and leaves the others alone", () => {
    const analyses = analyzeSnapshot(snapshotFromFiles({ "a.ts": "export const a = 1;", "notes.md": "# a" }));
    expect([...analyses.keys()]).toEqual(["a.ts"]);
  });
});
