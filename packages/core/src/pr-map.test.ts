import { afterEach, describe, expect, it } from "vitest";
import { buildProjectIndex } from "./graph.js";
import { buildPrMap, type BuildPrMapOptions } from "./pr-map.js";
import type { PrMap } from "@diffscape/schema";
import { GitFixture } from "./test-utils/git-fixture.js";

/** A small React-like project with a solution-style tsconfig and an `@/` alias, like Vite templates. */
const PROJECT: Record<string, string> = {
  "tsconfig.json": JSON.stringify({
    files: [],
    references: [{ path: "./tsconfig.app.json" }],
    compilerOptions: { paths: { "@/*": ["./src/*"] } },
  }),
  "tsconfig.app.json": JSON.stringify({
    compilerOptions: { module: "esnext", moduleResolution: "bundler", jsx: "react-jsx", paths: { "@/*": ["./src/*"] } },
    include: ["src"],
  }),
  "README.md": "# demo\n",
  "src/main.tsx": 'import "./index.css";\nimport { App } from "@/App";\nexport function render() { return App; }\n',
  "src/index.css": "body { margin: 0 }\n",
  "src/App.tsx": [
    'import { useCounter } from "@/hooks/useCounter";',
    'import type { Settings } from "@/types";',
    "export function App(settings: Settings) { return useCounter() + settings.volume; }",
    "",
  ].join("\n"),
  "src/hooks/useCounter.ts": [
    'import { clamp } from "@/lib/math";',
    "export function useCounter(): number { return clamp(1, 0, 10); }",
    "",
  ].join("\n"),
  "src/lib/math.ts": [
    "export function clamp(value: number, min: number, max: number) {",
    "  return Math.min(max, Math.max(min, value));",
    "}",
    "export const PI = 3.14;",
    "",
  ].join("\n"),
  "src/lib/format.ts": "export function format(value: number) { return String(value); }\n",
  "src/lib/index.ts": 'export * from "./math";\nexport { format } from "./format";\n',
  "src/lazy.ts": 'export async function load() { return import("./lib/format"); }\n',
  "src/types.ts": "export interface Settings { volume: number }\n",
};

let fixture: GitFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

/** Commits PROJECT on main, then applies `change` on branch `feature`. */
function setup(change: (repo: GitFixture) => void): GitFixture {
  fixture = new GitFixture();
  fixture.write(PROJECT).commit("base");
  fixture.branch("feature");
  change(fixture);
  fixture.commit("feature");
  return fixture;
}

async function map(repo: GitFixture, options: Partial<BuildPrMapOptions> = {}): Promise<PrMap> {
  return buildPrMap({ cwd: repo.dir, base: "main", head: "feature", toolVersion: "test", ...options });
}

const file = (result: PrMap, path: string) => result.files.find((node) => node.path === path);
const edge = (result: PrMap, from: string, to: string) =>
  result.edges.find((candidate) => candidate.from === from && candidate.to === to);

describe("buildPrMap", () => {
  it("reports changed exported symbols and unchanged files that depend on them", async () => {
    const repo = setup((r) =>
      r.write({
        "src/lib/math.ts": [
          "export function clamp(value: number, min: number, max: number) {",
          "  return value < min ? min : value > max ? max : value;",
          "}",
          "export const PI = 3.14;",
          "export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;",
          "",
        ].join("\n"),
      }),
    );
    const result = await map(repo);

    expect(result.schema).toBe(1);
    expect(result.base.ref).toBe("main");
    expect(file(result, "src/lib/math.ts")).toMatchObject({
      status: "modified",
      language: "typescript",
      additions: 2,
      deletions: 1,
      symbols: [
        { name: "clamp", kind: "function", status: "modified" },
        { name: "lerp", kind: "function", status: "added" },
      ],
    });
    expect(file(result, "src/hooks/useCounter.ts")).toMatchObject({ status: "impacted", impactDepth: 1 });
    expect(file(result, "src/lib/index.ts")).toMatchObject({ status: "impacted", impactDepth: 1 });
    expect(file(result, "src/App.tsx")).toBeUndefined();
    expect(edge(result, "src/hooks/useCounter.ts", "src/lib/math.ts")).toMatchObject({ kind: "import", names: ["clamp"] });
    expect(edge(result, "src/lib/index.ts", "src/lib/math.ts")).toMatchObject({ kind: "re-export", names: ["*"] });
    expect(result.files.map((node) => node.path)).not.toContain("README.md");
  });

  it("follows impact further with a larger depth", async () => {
    const repo = setup((r) => r.write({ "src/lib/math.ts": `${PROJECT["src/lib/math.ts"]}export const E = 2.71;\n` }));
    const result = await map(repo, { impactDepth: 2 });

    expect(file(result, "src/App.tsx")).toMatchObject({ status: "impacted", impactDepth: 2 });
    expect(edge(result, "src/App.tsx", "src/hooks/useCounter.ts")).toBeDefined();

    const none = await map(repo, { impactDepth: 0 });
    expect(none.files.map((node) => node.path)).toEqual(["src/lib/math.ts"]);
  });

  it("ignores comment and formatting changes when comparing symbols", async () => {
    const repo = setup((r) =>
      r.write({
        "src/lib/math.ts": [
          "/** Clamps a value. */",
          "export function clamp(value: number, min: number, max: number) {",
          "  // keep it simple",
          "  return Math.min(",
          "    max,",
          "    Math.max(min, value),",
          "  )",
          "}",
          "export const PI = 3.14",
          "",
        ].join("\n"),
      }),
    );
    const math = file(await map(repo), "src/lib/math.ts");
    expect(math?.status).toBe("modified");
    expect(math?.symbols).toBeUndefined();
  });

  it("keeps renamed files connected without reporting a changed dependency", async () => {
    const repo = setup((r) => {
      r.move("src/lib/format.ts", "src/lib/text.ts");
      r.write({
        "src/lib/index.ts": 'export * from "./math";\nexport { format } from "./text";\n',
        "src/lazy.ts": 'export async function load() { return import("./lib/text"); }\n',
      });
    });
    const result = await map(repo);

    expect(file(result, "src/lib/text.ts")).toMatchObject({ status: "renamed", previousPath: "src/lib/format.ts" });
    expect(file(result, "src/lib/format.ts")).toBeUndefined();
    expect(edge(result, "src/lib/index.ts", "src/lib/text.ts")).toEqual({
      from: "src/lib/index.ts",
      to: "src/lib/text.ts",
      kind: "re-export",
      names: ["format"],
    });
    expect(edge(result, "src/lazy.ts", "src/lib/text.ts")?.kind).toBe("dynamic-import");
  });

  it("marks files that still import a deleted file as impacted", async () => {
    const repo = setup((r) => r.remove("src/lib/format.ts"));
    const result = await map(repo);

    expect(file(result, "src/lib/format.ts")).toMatchObject({
      status: "deleted",
      symbols: [{ name: "format", kind: "function", status: "removed" }],
    });
    expect(file(result, "src/lib/index.ts")).toMatchObject({ status: "impacted", impactDepth: 1 });
    expect(file(result, "src/lazy.ts")).toMatchObject({ status: "impacted", impactDepth: 1 });
    expect(edge(result, "src/lib/index.ts", "src/lib/format.ts")?.kind).toBe("re-export");
  });

  it("flags dependencies a pull request adds and removes", async () => {
    const repo = setup((r) =>
      r.write({
        "src/App.tsx": [
          'import { useCounter } from "@/hooks/useCounter";',
          'import type { Settings } from "@/types";',
          'import { PI } from "@/lib/math";',
          "export function App(settings: Settings) { return useCounter() + settings.volume + PI; }",
          "",
        ].join("\n"),
        "src/hooks/useCounter.ts": "export function useCounter(): number { return 1; }\n",
      }),
    );
    const result = await map(repo, { impactDepth: 0 });

    expect(edge(result, "src/App.tsx", "src/lib/math.ts")).toMatchObject({ kind: "import", change: "added", names: ["PI"] });
    expect(edge(result, "src/hooks/useCounter.ts", "src/lib/math.ts")).toMatchObject({ change: "removed" });
    expect(edge(result, "src/App.tsx", "src/hooks/useCounter.ts")?.change).toBeUndefined();
    expect(file(result, "src/lib/math.ts")).toMatchObject({ status: "context" });
    expect(file(result, "src/types.ts")).toBeUndefined();

    const withDeps = await map(repo, { impactDepth: 0, includeDependencies: true });
    expect(file(withDeps, "src/types.ts")).toMatchObject({ status: "context" });
    expect(edge(withDeps, "src/App.tsx", "src/types.ts")?.kind).toBe("type-import");
  });

  it("links non-code imports and classifies hooks and components", async () => {
    const repo = setup((r) =>
      r.write({
        "src/index.css": "body { margin: 1px }\n",
        "src/hooks/useCounter.ts": "export function useCounter(): number { return 2; }\n",
        "src/App.tsx": PROJECT["src/App.tsx"]!.replace("useCounter() +", "useCounter() * 2 +"),
      }),
    );
    const result = await map(repo, { impactDepth: 1 });

    expect(file(result, "src/index.css")).toMatchObject({ status: "modified" });
    expect(file(result, "src/index.css")?.language).toBeUndefined();
    expect(edge(result, "src/main.tsx", "src/index.css")).toMatchObject({ kind: "import" });
    expect(file(result, "src/hooks/useCounter.ts")?.symbols).toMatchObject([
      { name: "useCounter", kind: "hook", status: "modified" },
    ]);
    expect(file(result, "src/App.tsx")?.symbols).toMatchObject([{ name: "App", kind: "component", status: "modified" }]);
  });

  it("compares against the merge base, like a pull request", async () => {
    const repo = setup((r) => r.write({ "src/types.ts": "export interface Settings { volume: number; muted: boolean }\n" }));
    repo.switch("main").write({ "README.md": "# changed on main\n" }).commit("main moves on");
    const result = await map(repo);

    expect(result.files.filter((node) => node.status !== "impacted").map((node) => node.path)).toEqual(["src/types.ts"]);
    expect(result.base.sha).toBe(repo.git("merge-base", "main", "feature").trim());
    expect(result.head.sha).toBe(repo.git("rev-parse", "feature").trim());
  });

  it("explains unknown refs", async () => {
    const repo = setup(() => {});
    await expect(map(repo, { base: "does-not-exist" })).rejects.toThrow(/Unknown git ref: does-not-exist/);
  });
});

describe("buildPrMap changes", () => {
  const CLAMP_V2 = [
    "export function clamp(value: number, min: number, max: number) {",
    "  return value < min ? min : value > max ? max : value;",
    "}",
    "export const PI = 3.14;",
    "",
  ].join("\n");

  it("attaches file diffs, symbol diffs and where unchanged files use the changed symbols", async () => {
    const repo = setup((r) => r.write({ "src/lib/math.ts": CLAMP_V2 }));
    const result = await map(repo);
    const math = file(result, "src/lib/math.ts")!;

    expect(math.diff).toEqual({
      hunks: [
        {
          oldStart: 1,
          oldLines: 4,
          newStart: 1,
          newLines: 4,
          lines: [
            " export function clamp(value: number, min: number, max: number) {",
            "-  return Math.min(max, Math.max(min, value));",
            "+  return value < min ? min : value > max ? max : value;",
            " }",
            " export const PI = 3.14;",
          ],
        },
      ],
    });
    expect(math.symbols?.[0]?.diff?.hunks[0]?.lines).toContain("+  return value < min ? min : value > max ? max : value;");
    expect(file(result, "src/hooks/useCounter.ts")?.usages).toEqual([
      {
        from: "src/lib/math.ts",
        symbol: "clamp",
        lines: [{ line: 2, text: "export function useCounter(): number { return clamp(1, 0, 10); }" }],
      },
    ]);
    // Re-exports bind no local names, so there is nothing to point at.
    expect(file(result, "src/lib/index.ts")?.usages).toBeUndefined();
  });

  it("points at uses of a deleted file's exports", async () => {
    fixture = new GitFixture();
    fixture
      .write({
        "src/format.ts": "export function format(value: number) { return String(value); }\n",
        "src/use.ts": 'import { format as show } from "./format";\nexport const label = show(1);\n',
      })
      .commit("base");
    fixture.branch("feature").remove("src/format.ts").commit("feature");
    const result = await map(fixture);

    expect(file(result, "src/format.ts")?.diff?.hunks[0]?.lines).toEqual([
      "-export function format(value: number) { return String(value); }",
    ]);
    expect(file(result, "src/use.ts")).toMatchObject({
      status: "impacted",
      usages: [{ from: "src/format.ts", symbol: "format", lines: [{ line: 2, text: "export const label = show(1);" }] }],
    });
  });

  it("keeps the diff budget, sources first", async () => {
    const repo = setup((r) => r.write({ "src/lib/math.ts": CLAMP_V2, "README.md": "# demo\n\nMore text.\n" }));
    const result = await map(repo, { maxDiffLines: 5 });

    expect(file(result, "src/lib/math.ts")?.diff?.truncated).toBeUndefined();
    expect(file(result, "README.md")?.diff).toEqual({ hunks: [], truncated: true });
  });

  it("marks binary files", async () => {
    const repo = setup((r) => r.write({ "assets/logo.bin": "\u0000\u0001binary\u0000" }));
    expect(file(await map(repo), "assets/logo.bin")?.diff).toEqual({ hunks: [], binary: true });
  });

  it("leaves the changes out when asked", async () => {
    const repo = setup((r) => r.write({ "src/lib/math.ts": CLAMP_V2 }));
    const result = await map(repo, { diffs: false });

    expect(result.files.some((node) => node.diff !== undefined || node.usages !== undefined)).toBe(false);
    expect(file(result, "src/lib/math.ts")?.symbols).toEqual([{ name: "clamp", kind: "function", status: "modified" }]);
  });
});

describe("buildProjectIndex", () => {
  it("lists files, exports and resolved edges of one commit", async () => {
    const repo = setup(() => {});
    const index = await buildProjectIndex({ cwd: repo.dir, ref: "main" });

    expect(index.files.find((entry) => entry.path === "src/hooks/useCounter.ts")).toEqual({
      path: "src/hooks/useCounter.ts",
      language: "typescript",
      exports: [{ name: "useCounter", kind: "hook" }],
    });
    expect(index.files.find((entry) => entry.path === "README.md")).toEqual({ path: "README.md" });
    expect(index.edges).toContainEqual({ from: "src/main.tsx", to: "src/App.tsx", kind: "import", names: ["App"] });
    expect(index.edges).toContainEqual({ from: "src/App.tsx", to: "src/types.ts", kind: "type-import", names: ["Settings"] });
  });
});
