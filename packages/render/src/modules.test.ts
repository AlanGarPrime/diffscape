import { touchedModules, type ModuleReport, type PrMap } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { renderBrief } from "./brief.js";
import { renderModuleReport } from "./modules.js";
import { renderSummaryMarkdown } from "./summary.js";

const map: PrMap = {
  schema: 1,
  tool: { name: "diffscape", version: "test" },
  repo: { provider: "github", owner: "acme", name: "app" },
  base: { ref: "origin/main", sha: "b".repeat(40) },
  head: { ref: "HEAD", sha: "a".repeat(40) },
  generatedAt: "2026-12-21T00:00:00.000Z",
  files: [
    { path: "src/lib/audio/engine.ts", status: "modified", module: "engine", additions: 4, deletions: 0 },
    { path: "src/panels/Recorder.tsx", status: "modified", module: "panels", additions: 3, deletions: 1 },
    { path: "src/panels/Player.tsx", status: "impacted", module: "panels", impactDepth: 1 },
    { path: "vite.config.ts", status: "modified", additions: 1, deletions: 1 },
  ],
  edges: [
    { from: "src/panels/Recorder.tsx", to: "src/lib/audio/engine.ts", kind: "import", change: "added" },
    { from: "src/panels/Player.tsx", to: "src/lib/audio/engine.ts", kind: "import" },
  ],
  groups: [{ id: "g", title: "Engine", files: ["src/lib/audio/engine.ts"], order: 1, risk: "high", checks: ["Check `it`"] }],
  signals: [{ kind: "module-dependency", path: "src/panels/Recorder.tsx", from: "panels", to: "engine", target: "src/lib/audio/engine.ts" }],
  modules: [
    { id: "engine", title: "Audio engine", description: "Owns the AudioContext.", checks: ["One context only"] },
    { id: "panels", title: "Panels <ui>" },
  ],
};

describe("modules in maps", () => {
  it("counts the modules a PR touches", () => {
    // Most changed files first, then most files on the map.
    expect(touchedModules(map).map((touch) => [touch.module.id, touch.changed, touch.other])).toEqual([
      ["panels", 1, 1],
      ["engine", 1, 0],
    ]);
  });

  it("tags paths in the brief and lists the modules", () => {
    const brief = renderBrief(map);
    expect(brief).toContain("M src/lib/audio/engine.ts +4 -0 [engine]\n");
    expect(brief).toContain("M vite.config.ts +1 -1\n");
    expect(brief).toContain("I src/panels/Player.tsx [panels]\n");
    expect(brief).toContain("[engine] Audio engine, 1 changed, 0 unchanged on the map: Owns the AudioContext.\n    check: One context only\n");
    expect(brief).toContain("1 changed file belongs to no module\n");
    expect(brief).toContain("- src/panels/Recorder.tsx: Panels <ui> now depends on Audio engine: imports src/lib/audio/engine.ts\n");
  });

  it("names the changed modules, signals, risk and checks in the PR comment", () => {
    const text = renderSummaryMarkdown(map, { preview: false });
    expect(text).toContain("**Modules changed:** Panels &lt;ui&gt; (1), Audio engine (1)\n");
    expect(text).toContain("- `src/panels/Recorder.tsx`: Panels &lt;ui&gt; now depends on Audio engine: imports src/lib/audio/engine.ts\n");
    expect(text).toContain("1. **Engine** · high risk (`engine.ts`)\n   - Check 'it'\n");
    expect(renderSummaryMarkdown({ ...map, modules: undefined }, { preview: false })).not.toContain("Modules");
  });

  it("renders the module report", () => {
    const report: ModuleReport = {
      sha: "c".repeat(40),
      modules: [
        {
          module: { id: "engine", title: "Audio engine", paths: ["src/lib/audio/**", "src/old/**"], description: "", source: ".diffscape/modules/engine.md" },
          files: ["src/lib/audio/engine.ts"],
          unmatched: ["src/old/**"],
        },
      ],
      unassigned: ["README.md", "src/a.ts", "src/b.ts"],
      overlaps: [],
      dependencies: [{ from: "src/", to: "engine", count: 3 }],
      problems: [".diffscape/modules/x.md: title is required"],
    };
    expect(renderModuleReport(report, { source: "the working tree" })).toBe(
      [
        "# diffscape modules",
        "files at ccccccc, module descriptions from the working tree",
        "1 module · 1 of 4 files assigned",
        "",
        "## Problems (these module files are ignored)",
        "! .diffscape/modules/x.md: title is required",
        "",
        "## Modules",
        "engine: Audio engine (1 file) src/lib/audio/**, src/old/**",
        "    ! pattern matches no file: src/old/**",
        "",
        "## Files no module claims (3), by folder",
        "./ (1): README.md",
        "src/ (2): a.ts, b.ts",
        "",
        "## Imports between parts (modules; folders for files no module claims)",
        "src/ -> engine (3)",
        "",
      ].join("\n"),
    );
    expect(renderModuleReport(report, { files: true })).toContain("engine: Audio engine (1 file) src/lib/audio/**, src/old/**\n    ! pattern matches no file: src/old/**\n    src/lib/audio/engine.ts\n");
  });
});
