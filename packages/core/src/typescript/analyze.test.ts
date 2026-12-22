import { describe, expect, it } from "vitest";
import { snapshotFromFiles } from "../snapshot.js";
import { analyzeTypeScript, fingerprint, needsContent } from "./analyze.js";

function analyze(files: Record<string, string>) {
  return analyzeTypeScript(snapshotFromFiles(files));
}

describe("fingerprint", () => {
  it("ignores comments, whitespace, semicolons and trailing commas", () => {
    const a = "function f(a, b) { return g(a, b); }";
    const b = "function f(\n  a,\n  b,\n) {\n  // note\n  return g(a, b) /* inline */\n}";
    expect(fingerprint(a)).toBe(fingerprint(b));
  });

  it("changes when the code changes", () => {
    expect(fingerprint("const x = 1")).not.toBe(fingerprint("const x = 2"));
    expect(fingerprint('const s = "a b"')).not.toBe(fingerprint('const s = "a  b"'));
  });

  it("reads template literals as whole tokens", () => {
    const a = "const s = `hello ${name} and   ${other}!`; const t = 1";
    const b = "const s = `hello ${name} and   ${other}!`;\nconst t = 1";
    const c = "const s = `hello ${name} and ${other}!`; const t = 1";
    expect(fingerprint(a)).toBe(fingerprint(b));
    expect(fingerprint(a)).not.toBe(fingerprint(c));
  });
});

describe("analyzeTypeScript exports", () => {
  it("classifies exported declarations", () => {
    const result = analyze({
      "src/ui.tsx": [
        'import { forwardRef, memo } from "react";',
        "export function Button() { return null; }",
        "export const Card = () => null;",
        "export const Input = forwardRef(() => null);",
        "export const Memo = memo(function Inner() { return null; });",
        "export function useThing() { return 1; }",
        "export const useOther = () => 2;",
        "export function helper() { return 3; }",
        "export const LIMIT = 10, { a, b: renamed } = { a: 1, b: 2 };",
        "export class Store {}",
        "export interface Props { x: number }",
        "export type Size = 'sm' | 'lg';",
        "export enum Mode { A, B }",
        "export default function App() { return null; }",
      ].join("\n"),
    });
    const exports = result.get("src/ui.tsx")?.exports.map(({ name, kind }) => `${name}:${kind}`);
    expect(exports).toEqual([
      "a:variable",
      "Button:component",
      "Card:component",
      "default:component",
      "helper:function",
      "Input:component",
      "LIMIT:variable",
      "Memo:component",
      "Mode:enum",
      "Props:interface",
      "renamed:variable",
      "Size:type",
      "Store:class",
      "useOther:hook",
      "useThing:hook",
    ]);
  });

  it("does not call PascalCase functions components outside JSX files", () => {
    const result = analyze({ "src/factory.ts": "export function Create() { return 1; }" });
    expect(result.get("src/factory.ts")?.exports).toMatchObject([{ name: "Create", kind: "function" }]);
  });

  it("resolves export lists to their local declarations", () => {
    const before = analyze({
      "a.ts": "function inner() { return 1; }\nconst value = 2;\nexport { inner as run, value };\nexport default value;",
    }).get("a.ts")!.exports;
    const after = analyze({
      "a.ts": "function inner() { return 42; }\nconst value = 2;\nexport { inner as run, value };\nexport default value;",
    }).get("a.ts")!.exports;

    expect(before.map(({ name, kind }) => `${name}:${kind}`)).toEqual(["default:variable", "run:function", "value:variable"]);
    const hash = (list: typeof before, name: string) => list.find((symbol) => symbol.name === name)?.hash;
    expect(hash(after, "run")).not.toBe(hash(before, "run"));
    expect(hash(after, "value")).toBe(hash(before, "value"));
  });
});

describe("export fingerprints follow private code", () => {
  const hashes = (text: string) =>
    Object.fromEntries(analyze({ "a.ts": text }).get("a.ts")!.exports.map((symbol) => [symbol.name, symbol.hash]));

  it("marks an export modified when a private helper it uses changes", () => {
    const before = hashes("function helper() { return 1; }\nexport function run() { return helper(); }\nexport const other = 1;");
    const after = hashes("function helper() { return 2; }\nexport function run() { return helper(); }\nexport const other = 1;");
    expect(after["run"]).not.toBe(before["run"]);
    expect(after["other"]).toBe(before["other"]);
  });

  it("sees changes in the class behind an exported instance", () => {
    const before = hashes("class Engine { start() { return 1; } }\nexport const engine = new Engine();");
    const after = hashes("class Engine { start() { return 1; } stop() {} }\nexport const engine = new Engine();");
    expect(after["engine"]).not.toBe(before["engine"]);
  });

  it("does not blame callers when another export changes", () => {
    const before = hashes("export function b() { return 1; }\nexport function a() { return b(); }");
    const after = hashes("export function b() { return 2; }\nexport function a() { return b(); }");
    expect(after["b"]).not.toBe(before["b"]);
    expect(after["a"]).toBe(before["a"]);
  });
});

describe("analyzeTypeScript imports", () => {
  it("records kinds and imported names", () => {
    const result = analyze({
      "src/a.ts": [
        'import def, { one, two as alias } from "./b";',
        'import * as all from "./c";',
        'import type { T } from "./d";',
        'import { type U, type V } from "./e";',
        'import { type W, x } from "./f";',
        'export { y } from "./g";',
        'import "./style.css";',
        'const lazy = () => import("./h");',
        'const cjs = require("./i");',
        'type Q = typeof import("./j");',
        'import { useState } from "react";',
        'import missing from "./nowhere";',
      ].join("\n"),
      "src/b.ts": "",
      "src/c.ts": "",
      "src/d.ts": "",
      "src/e.ts": "",
      "src/f.ts": "",
      "src/g.ts": "",
      "src/style.css": "",
      "src/h.ts": "",
      "src/i.js": "",
      "src/j.ts": "",
    });
    const binding = (imported: string, local = imported) => ({ imported, local });
    expect(result.get("src/a.ts")?.imports).toEqual([
      {
        to: "src/b.ts",
        kind: "import",
        names: ["default", "one", "two"],
        bindings: [binding("default", "def"), binding("one"), binding("two", "alias")],
      },
      { to: "src/c.ts", kind: "import", names: ["*"], bindings: [binding("*", "all")] },
      { to: "src/d.ts", kind: "type-import", names: ["T"], bindings: [binding("T")] },
      { to: "src/e.ts", kind: "type-import", names: ["U", "V"], bindings: [binding("U"), binding("V")] },
      { to: "src/f.ts", kind: "import", names: ["W", "x"], bindings: [binding("W"), binding("x")] },
      { to: "src/g.ts", kind: "re-export", names: ["y"], bindings: [], reExports: [{ imported: "y", exported: "y" }] },
      { to: "src/h.ts", kind: "dynamic-import", names: [], bindings: [] },
      { to: "src/i.js", kind: "import", names: [], bindings: [] },
      { to: "src/j.ts", kind: "type-import", names: [], bindings: [] },
      { to: "src/style.css", kind: "import", names: [], bindings: [] },
    ]);
  });

  it("uses the tsconfig closest to each file", () => {
    const result = analyze({
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } }, include: ["src"] }),
      "src/a.ts": 'import { b } from "@/b";',
      "src/b.ts": "export const b = 1;",
      "packages/ui/tsconfig.json": JSON.stringify({
        compilerOptions: { paths: { "~/*": ["./lib/*"] } },
        include: ["lib"],
      }),
      "packages/ui/lib/button.ts": 'import { theme } from "~/theme";',
      "packages/ui/lib/theme.ts": "export const theme = {};",
    });
    expect(result.get("src/a.ts")?.imports.map((item) => item.to)).toEqual(["src/b.ts"]);
    expect(result.get("packages/ui/lib/button.ts")?.imports.map((item) => item.to)).toEqual([
      "packages/ui/lib/theme.ts",
    ]);
  });

  it("understands extension-mapped ESM imports and index files", () => {
    const result = analyze({
      "tsconfig.json": JSON.stringify({ compilerOptions: { module: "nodenext", moduleResolution: "nodenext" } }),
      "package.json": JSON.stringify({ type: "module" }),
      "src/a.ts": 'import { b } from "./b.js";\nimport { c } from "./lib/index.js";',
      "src/b.ts": "export const b = 1;",
      "src/lib/index.ts": "export const c = 1;",
    });
    expect(result.get("src/a.ts")?.imports.map((item) => item.to)).toEqual(["src/b.ts", "src/lib/index.ts"]);
  });
});

describe("needsContent", () => {
  it("selects sources and project configs only", () => {
    expect(["a.ts", "b.tsx", "c.mjs", "tsconfig.json", "tsconfig.app.json", "pkg/package.json"].every(needsContent)).toBe(true);
    expect(["README.md", "logo.svg", "styles.css", "data.json"].some(needsContent)).toBe(false);
  });
});
