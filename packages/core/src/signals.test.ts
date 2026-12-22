import { reviewSignals, type PrMap } from "@diffscape/schema";
import { afterEach, describe, expect, it } from "vitest";
import { loadModules, moduleSummary } from "./modules.js";
import { buildPrMap } from "./pr-map.js";
import { GitFixture } from "./test-utils/git-fixture.js";

let fixture: GitFixture | undefined;
afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

async function mapOf(base: Record<string, string>, change: (repo: GitFixture) => void): Promise<PrMap> {
  fixture = new GitFixture();
  fixture.write(base).commit();
  fixture.branch("feature");
  change(fixture);
  fixture.commit();
  return buildPrMap({ cwd: fixture.dir, base: "main", head: "feature", toolVersion: "test" });
}

describe("signals", () => {
  const base = {
    "a.ts": "export const one = 1;\nexport const two = 2;\n",
    "a.test.ts": 'import { one } from "./a";\none;\n',
    "use.ts": 'import { two } from "./a";\nexport const u = two;\n',
  };

  it("reports a removed export that is still used, and tests that did not move", async () => {
    const map = await mapOf(base, (repo) => repo.write({ "a.ts": "export const one = 1;\n" }));
    expect(map.signals).toEqual([
      { kind: "removed-export-used", path: "a.ts", symbol: "two", users: ["use.ts"] },
      { kind: "tests-unchanged", path: "a.ts", tests: ["a.test.ts"] },
    ]);
    expect(reviewSignals(map)[0]).toMatchObject({ level: "risk", text: "two was removed, but 1 file still uses it: use.ts" });
  });

  it("does not take a symbol that moved behind the same index.ts for a removed one", async () => {
    const map = await mapOf(
      { "a.ts": "export const x = 1;\n", "b.ts": "export const other = 1;\n", "index.ts": 'export { x } from "./a";\n', "use.ts": 'import { x } from "./index";\nexport const u = x;\n' },
      (repo) => repo.write({ "a.ts": "export const left = 1;\n", "b.ts": "export const other = 1;\nexport const x = 1;\n", "index.ts": 'export { x } from "./b";\n' }),
    );
    expect(map.signals).toEqual([]);
    // Removed for real: index.ts still names it, but nobody defines it.
    fixture?.cleanup();
    const gone = await mapOf(
      { "a.ts": "export const x = 1;\n", "index.ts": 'export { x } from "./a";\n', "use.ts": 'import { x } from "./index";\nexport const u = x;\n' },
      (repo) => repo.write({ "a.ts": "export const left = 1;\n" }),
    );
    expect(gone.signals).toEqual([{ kind: "removed-export-used", path: "a.ts", symbol: "x", users: ["use.ts"] }]);
  });

  it("stays quiet when users and tests changed too, and for changes no export shows", async () => {
    const all = await mapOf(base, (repo) =>
      repo.write({ "a.ts": "export const one = 11;\n", "a.test.ts": 'import { one } from "./a";\none + 1;\n', "use.ts": "export const u = 2;\n" }),
    );
    expect(all.signals).toEqual([]);
    fixture?.cleanup();
    const comment = await mapOf(base, (repo) => repo.write({ "a.ts": `// hi\n${base["a.ts"]}` }));
    expect(comment.signals).toEqual([]);
    fixture?.cleanup();
    // Types have no behaviour to test.
    const types = { "t.ts": "export interface T { a: 1 }\n", "t.test.ts": 'import type { T } from "./t";\nexport const t: T = { a: 1 };\n' };
    expect((await mapOf(types, (repo) => repo.write({ "t.ts": "export interface T { a: 1; b?: 2 }\n" }))).signals).toEqual([]);
  });

  it("counts the importers of a widely used file", async () => {
    const users = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`u${i}.ts`, 'import { one } from "./a";\nexport const x = one;\n']));
    const map = await mapOf({ "a.ts": base["a.ts"], ...users }, (repo) => repo.write({ "a.ts": "export const one = 5;\nexport const two = 2;\n" }));
    expect(map.signals).toEqual([{ kind: "widely-used", path: "a.ts", symbols: ["one"], dependents: 10 }]);
  });

  it("reports the first import between two modules only, also from a new file", async () => {
    const module = (title: string, path: string): string => `---\ntitle: ${title}\npaths: [${path}/**]\n---\n`;
    const files = {
      ".diffscape/modules/ui.md": module("UI", "ui"),
      ".diffscape/modules/billing.md": module("Billing", "billing"),
      ".diffscape/modules/lib.md": module("Lib", "lib"),
      "billing/pay.ts": "export const pay = 1;\n",
      "lib/x.ts": "export const x = 1;\n",
      "ui/a.ts": 'import { x } from "../lib/x";\nexport const a = x;\n',
    };
    const map = await mapOf(files, (repo) =>
      repo.write({ "ui/new.ts": 'import { pay } from "../billing/pay";\nimport { x } from "../lib/x";\nexport const n = pay + x;\n' }),
    );
    expect(map.signals).toEqual([{ kind: "module-dependency", path: "ui/new.ts", from: "ui", to: "billing", target: "billing/pay.ts" }]);
    // The target is not on the map, its module's title is.
    expect(map.modules?.map((entry) => entry.title)).toEqual(["Billing", "UI"]);
    expect(reviewSignals(map)[0]?.text).toBe("UI now depends on Billing: imports billing/pay.ts");
  });

  it("skips kinds a newer version added", () => {
    expect(reviewSignals({ files: [], signals: [{ kind: "from-the-future", path: "a" }] } as unknown as PrMap)).toEqual([]);
  });
});

describe("review checks of a module", () => {
  const checksOf = (body: string): string[] | undefined =>
    moduleSummary(loadModules(new Map([[".diffscape/modules/x.md", `---\ntitle: X\npaths: [x]\n---\n${body}`]])).modules[0]!).checks;

  it("reads the list under the heading, joining wrapped lines and stopping at other text", () => {
    expect(checksOf("Does X.\n\n## Review checks\n\n- One thing\n  that wraps.\n* Two\n\nSomething else.\n- not a check\n")).toEqual(["One thing that wraps.", "Two"]);
    expect(checksOf("What a reviewer must check:\n- A\n- B\n\n## More\n- C\n")).toEqual(["A", "B"]);
  });

  it("takes the text after the colon when there is no list, and nothing without the heading", () => {
    expect(checksOf("Does X.\n\nWhat a reviewer must check: it degrades\nto an alert.\n\nNew probes belong here.\n")).toEqual(["it degrades to an alert."]);
    expect(checksOf("Does X.\n- a list\n")).toBeUndefined();
  });
});
