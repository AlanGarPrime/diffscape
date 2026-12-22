import { afterEach, describe, expect, it } from "vitest";
import { buildModuleReport } from "./module-report.js";
import { ModuleFileError, ModuleIndex, globToRegExp, isModuleFile, loadModules, moduleSummary, parseModuleFile } from "./modules.js";
import { buildPrMap } from "./pr-map.js";
import { GitFixture } from "./test-utils/git-fixture.js";

const engine = [
  "---",
  "id: audio-engine",
  "title: Audio engine # a comment",
  "paths:",
  "  - src/lib/audio/**",
  "  - './src/hooks/useEngine.ts'",
  "---",
  "Owns the AudioContext",
  "and every node.",
  "",
  "Second paragraph.",
].join("\n");

describe("module files", () => {
  it("parses the front matter and the description", () => {
    expect(parseModuleFile(".diffscape/modules/audio-engine.md", engine)).toEqual({
      id: "audio-engine",
      title: "Audio engine",
      paths: ["src/lib/audio/**", "src/hooks/useEngine.ts"],
      description: "Owns the AudioContext\nand every node.\n\nSecond paragraph.",
      source: ".diffscape/modules/audio-engine.md",
    });
    const inline = parseModuleFile(".diffscape/modules/ui.md", '---\r\ntitle: "UI #1"\r\npaths: [src/components/**, "src/App.tsx"]\r\n---\r\n');
    expect(inline).toMatchObject({ id: "ui", title: "UI #1", paths: ["src/components/**", "src/App.tsx"], description: "" });
  });

  it("names the problem in a broken file", () => {
    const parse = (text: string) => () => parseModuleFile(".diffscape/modules/x.md", text);
    expect(parse("title: X")).toThrow(/must start with a front matter line/);
    expect(parse("---\ntitle: X\npaths:\n  - a")).toThrow(/no closing/);
    expect(parse("---\npaths:\n  - a\n---")).toThrow(/title is required/);
    expect(parse("---\ntitle: X\n---")).toThrow(/paths must be a list/);
    expect(parse("---\nid: Bad Id\ntitle: X\npaths: [a]\n---")).toThrow(/id must be lowercase/);
    expect(parse("---\ntitle: X\n  - a\n---")).toThrow(ModuleFileError);
    expect(parse("---\ntitle X\n---")).toThrow(/:2: expected "key: value"/);
  });

  it("collects problems across files", () => {
    const set = loadModules(
      new Map([
        [".diffscape/modules/b.md", "---\nid: a\ntitle: B\npaths: [b/**]\n---"],
        [".diffscape/modules/a.md", "---\ntitle: A\npaths: [a/**]\n---"],
        [".diffscape/modules/c.md", "no front matter"],
        [".diffscape/modules/d.md", "---\nid: e\ntitle: D\npaths: [d/**]\n---"],
      ]),
    );
    expect(set.modules.map((module) => module.id)).toEqual(["a", "e"]);
    expect(set.problems).toEqual([
      '.diffscape/modules/b.md: id "a" is already used by .diffscape/modules/a.md',
      ".diffscape/modules/c.md: must start with a front matter line \"---\"",
      '.diffscape/modules/d.md: id "e" differs from the file name; name the file e.md',
    ]);
    expect(isModuleFile(".diffscape/modules/a.md")).toBe(true);
    expect(isModuleFile(".diffscape/modules/sub/a.md")).toBe(false);
    expect(isModuleFile(".diffscape/README.md")).toBe(false);
  });

  it("keeps the first paragraph, shortened, for maps", () => {
    const module = parseModuleFile(".diffscape/modules/audio-engine.md", engine);
    expect(moduleSummary(module)).toEqual({ id: "audio-engine", title: "Audio engine", description: "Owns the AudioContext and every node." });
    const long = moduleSummary({ ...module, description: "x ".repeat(300) });
    expect(long.description).toHaveLength(400);
    expect(long.description?.endsWith("…")).toBe(true);
  });
});

describe("glob patterns", () => {
  const matches = (pattern: string, path: string): boolean => globToRegExp(pattern).test(path);

  it("matches like gitignore-style globs", () => {
    expect(matches("src/lib/audio/**", "src/lib/audio/engine.ts")).toBe(true);
    expect(matches("src/lib/audio/**", "src/lib/audio/deep/x.ts")).toBe(true);
    expect(matches("src/lib/audio/**", "src/lib/audiox/a.ts")).toBe(false);
    expect(matches("src/*.ts", "src/a.ts")).toBe(true);
    expect(matches("src/*.ts", "src/x/a.ts")).toBe(false);
    expect(matches("**/*.test.ts", "a.test.ts")).toBe(true);
    expect(matches("**/*.test.ts", "src/x/a.test.ts")).toBe(true);
    expect(matches("src/**/index.ts", "src/index.ts")).toBe(true);
    expect(matches("src/**/index.ts", "src/a/b/index.ts")).toBe(true);
    expect(matches("src/{a,b}.ts", "src/b.ts")).toBe(true);
    expect(matches("src/?.ts", "src/ab.ts")).toBe(false);
    expect(matches("src/a+b.ts", "src/a+b.ts")).toBe(true);
  });

  it("treats a pattern without wildcards as a file or a whole folder", () => {
    expect(matches("src/lib", "src/lib/x.ts")).toBe(true);
    expect(matches("src/lib/", "src/lib/x/y.ts")).toBe(true);
    expect(matches("src/lib", "src/library.ts")).toBe(false);
    expect(matches("package.json", "package.json")).toBe(true);
  });

  it("gives a file to the most specific pattern", () => {
    const { modules } = loadModules(
      new Map([
        [".diffscape/modules/lib.md", "---\ntitle: Lib\npaths: [src/lib/**]\n---"],
        [".diffscape/modules/audio.md", "---\ntitle: Audio\npaths: [src/lib/audio/**]\n---"],
        [".diffscape/modules/engine.md", "---\ntitle: Engine\npaths: [src/lib/audio/engine.ts]\n---"],
      ]),
    );
    const index = new ModuleIndex(modules);
    expect(index.moduleOf("src/lib/format.ts")?.id).toBe("lib");
    expect(index.moduleOf("src/lib/audio/mp3.ts")?.id).toBe("audio");
    const match = index.match("src/lib/audio/engine.ts");
    expect(match?.module.id).toBe("engine");
    expect(match?.others.map((module) => module.id).sort()).toEqual(["audio", "lib"]);
    expect(index.moduleOf("README.md")).toBeUndefined();
  });
});

let fixture: GitFixture | undefined;
afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

describe("modules on a map", () => {
  it("tags files with the modules of the head commit and lists the ones used", async () => {
    fixture = new GitFixture();
    fixture.write({ "src/lib/a.ts": "export const a = 1;\n", "src/ui/b.ts": 'import { a } from "../lib/a";\nexport const b = a;\n' }).commit();
    fixture
      .branch("feature")
      .write({
        "src/lib/a.ts": "export const a = 2;\n",
        "src/ui/c.ts": 'import { a } from "../lib/a";\nexport const c = a;\n',
        ".diffscape/modules/lib.md": "---\ntitle: Library\npaths: [src/lib/**]\n---\nShared helpers.\n",
        ".diffscape/modules/ui.md": "---\ntitle: UI\npaths: [src/ui/**]\n---\n",
        ".diffscape/modules/unused.md": "---\ntitle: Unused\npaths: [docs/**]\n---\n",
        ".diffscape/modules/broken.md": "not a module\n",
      })
      .commit();

    const warnings: string[] = [];
    const map = await buildPrMap({ cwd: fixture.dir, base: "main", head: "feature", toolVersion: "test", onWarning: (w) => warnings.push(w) });
    const moduleOf = Object.fromEntries(map.files.map((file) => [file.path, file.module]));
    expect(moduleOf).toMatchObject({ "src/lib/a.ts": "lib", "src/ui/b.ts": "ui", "src/ui/c.ts": "ui" });
    expect(moduleOf[".diffscape/modules/lib.md"]).toBeUndefined();
    expect(map.modules).toEqual([
      { id: "lib", title: "Library", description: "Shared helpers." },
      { id: "ui", title: "UI" },
    ]);
    expect(warnings).toEqual(['module description ignored: .diffscape/modules/broken.md: must start with a front matter line "---"']);

    // At main there are no module files yet: no modules on the map.
    const before = await buildPrMap({ cwd: fixture.dir, base: "main", head: "main", toolVersion: "test" });
    expect(before.modules).toBeUndefined();
  });

  it("reports how the files of a commit fall into modules", async () => {
    fixture = new GitFixture();
    fixture
      .write({
        "src/lib/a.ts": "export const a = 1;\n",
        "src/ui/b.ts": 'import { a } from "../lib/a";\nexport const b = a;\n',
        "src/ui/special.ts": 'import { a } from "../lib/a";\nexport const s = a;\n',
        "scripts/x.ts": 'import { b } from "../src/ui/b";\nexport const x = b;\n',
        "README.md": "# demo\n",
      })
      .commit();
    const definitions = new Map([
      [".diffscape/modules/lib.md", "---\ntitle: Library\npaths: [src/lib/**, src/gone/**]\n---\n"],
      [".diffscape/modules/ui.md", "---\ntitle: UI\npaths: [src/ui/**]\n---\n"],
      [".diffscape/modules/special.md", "---\ntitle: Special\npaths: [src/ui/special.ts]\n---\n"],
    ]);
    const report = await buildModuleReport({ cwd: fixture.dir, definitions });
    expect(report.modules.map((entry) => [entry.module.id, entry.files, entry.unmatched])).toEqual([
      ["lib", ["src/lib/a.ts"], ["src/gone/**"]],
      ["special", ["src/ui/special.ts"], []],
      ["ui", ["src/ui/b.ts"], []],
    ]);
    expect(report.unassigned).toEqual(["README.md", "scripts/x.ts"]);
    expect(report.overlaps).toEqual([{ path: "src/ui/special.ts", module: "special", pattern: "src/ui/special.ts", others: ["ui"] }]);
    expect(report.dependencies).toEqual([
      { from: "scripts/", to: "ui", count: 1 },
      { from: "special", to: "lib", count: 1 },
      { from: "ui", to: "lib", count: 1 },
    ]);
    expect(report.problems).toEqual([]);

    // Without definitions it reads the commit, which has none.
    expect((await buildModuleReport({ cwd: fixture.dir })).modules).toEqual([]);
  });
});
