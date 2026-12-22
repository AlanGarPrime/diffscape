import { afterEach, describe, expect, it } from "vitest";
import { graphFromSnapshot } from "../graph.js";
import { buildPrMap } from "../pr-map.js";
import type { PrMap } from "@diffscape/schema";
import { snapshotFromFiles } from "../snapshot.js";
import { GitFixture } from "../test-utils/git-fixture.js";
import { ReExports } from "./reexports.js";

let fixture: GitFixture | undefined;
afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

async function mapOf(base: Record<string, string>, head: Record<string, string>, impactDepth = 1): Promise<PrMap> {
  fixture = new GitFixture();
  fixture.write(base).commit();
  fixture.branch("feature").write(head).commit();
  return buildPrMap({ cwd: fixture.dir, base: "main", head: "feature", impactDepth, toolVersion: "test" });
}

describe("ReExports", () => {
  it("follows named, star, namespace and import-then-export passes, also in circles", () => {
    const graph = graphFromSnapshot(
      snapshotFromFiles({
        "a.ts": "export const one = 1;\nexport const two = 2;\nexport default 3;\n",
        "b.ts": 'export { one as uno } from "./a";\nexport * from "./c";\n',
        "c.ts": 'import { two } from "./a";\nexport { two as dos };\nexport * from "./b";\nexport const own = 1;\n',
        "index.ts": 'export * from "./b";\nexport * as all from "./a";\nexport const own = 2;\n',
      }),
    );
    const table = Object.fromEntries([...new ReExports(graph).exportsOf("index.ts")].map(([name, origin]) => [name, `${origin.from}#${origin.symbol} via ${origin.via.join(">")}`]));
    expect(table).toEqual({
      own: "index.ts#own via ",
      all: "a.ts#* via index.ts",
      uno: "a.ts#one via index.ts>b.ts",
      dos: "a.ts#two via index.ts>b.ts>c.ts",
    });
  });
});

describe("changes behind index.ts", () => {
  const base = {
    "lib/math.ts": "export const clamp = (v: number) => v;\nexport const PI = 3;\n",
    "lib/index.ts": 'export { clamp as limit, PI } from "./math";\n',
    "index.ts": 'export * from "./lib/index";\n',
    "uses.ts": 'import { limit as l } from "./index";\nexport const x = l(1);\n',
    "ns.ts": 'import * as lib from "./index";\nexport const y = lib.limit(2) + lib.PI;\n',
    "other.ts": 'import { PI } from "./index";\nexport const z = PI;\n',
  };

  it("shows the files that use the changed symbol, with the files in between, and nobody else", async () => {
    const map = await mapOf(base, { "lib/math.ts": "export const clamp = (v: number) => v + 1;\nexport const PI = 3;\n" });
    expect(map.files.map((file) => `${file.path} ${file.status} ${file.impactDepth ?? ""}`)).toEqual([
      "index.ts impacted 2",
      "lib/index.ts impacted 1",
      "lib/math.ts modified ",
      "ns.ts impacted 3",
      "uses.ts impacted 3",
    ]);
    const usages = Object.fromEntries(map.files.filter((file) => file.usages).map((file) => [file.path, file.usages]));
    expect(usages).toEqual({
      "uses.ts": [{ from: "lib/math.ts", symbol: "clamp", lines: [{ line: 2, text: "export const x = l(1);" }] }],
      "ns.ts": [{ from: "lib/math.ts", symbol: "clamp", lines: [{ line: 2, text: "export const y = lib.limit(2) + lib.PI;" }] }],
    });
    // The chain is connected on the map.
    expect(map.edges.map((edge) => `${edge.from}>${edge.to}`)).toEqual([
      "index.ts>lib/index.ts",
      "lib/index.ts>lib/math.ts",
      "ns.ts>index.ts",
      "uses.ts>index.ts",
    ]);
  });

  it("finds uses of a symbol the pull request removed, and none with impact turned off", async () => {
    const change = { "lib/math.ts": "export const PI = 3;\n" };
    const removed = await mapOf(base, change);
    expect(removed.files.find((file) => file.path === "uses.ts")?.usages?.[0]?.symbol).toBe("clamp");
    fixture?.cleanup();
    expect((await mapOf(base, change, 0)).files.map((file) => file.path)).toEqual(["lib/math.ts"]);
  });
});
