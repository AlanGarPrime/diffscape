import { afterEach, describe, expect, it } from "vitest";
import { buildPrMap } from "../pr-map.js";
import { snapshotFromFiles } from "../snapshot.js";
import { GitFixture } from "../test-utils/git-fixture.js";
import { WorkspacePackages } from "./workspace.js";

const json = (value: unknown): string => JSON.stringify(value);

describe("WorkspacePackages", () => {
  const packages = new WorkspacePackages(
    snapshotFromFiles({
      "package.json": json({ name: "root", private: true }),
      "packages/a/package.json": json({
        name: "@x/a",
        exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" }, "./viewer": "./dist/viewer/mount.js", "./parts/*": "./dist/parts/*.js" },
      }),
      "packages/a/src/index.ts": "",
      "packages/a/src/viewer/mount.tsx": "",
      "packages/a/src/parts/one.ts": "",
      "packages/plain/package.json": json({ name: "plain", main: "lib/main.js" }),
      "packages/plain/lib/main.js": "",
      "packages/plain/src/main.ts": "",
      "packages/js/package.json": json({ name: "js", main: "./index.js" }),
      "packages/js/index.js": "",
      "packages/nested/package.json": json({ name: "nested", module: "dist/esm/index.mjs" }),
      "packages/nested/src/index.ts": "",
      "packages/bare/package.json": json({ name: "bare" }),
      "packages/bare/src/index.ts": "",
      "packages/bare/src/util/index.ts": "",
      "packages/a/fixtures/copy/package.json": json({ name: "bare" }),
      "broken/package.json": "{",
    }),
  );

  it.each([
    ["@x/a", "packages/a/src/index.ts"],
    ["@x/a/viewer", "packages/a/src/viewer/mount.tsx"],
    ["@x/a/parts/one", "packages/a/src/parts/one.ts"],
    ["@x/a/secret", undefined],
    ["plain", "packages/plain/src/main.ts"],
    ["js", "packages/js/index.js"],
    ["nested", "packages/nested/src/index.ts"],
    ["bare", "packages/bare/src/index.ts"],
    ["bare/util", "packages/bare/src/util/index.ts"],
    ["react", undefined],
    ["./index", undefined],
    ["node:fs", undefined],
  ])("%s -> %s", (specifier, expected) => {
    expect(packages.resolve(specifier)).toBe(expected);
  });
});

let fixture: GitFixture | undefined;
afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

describe("maps of a monorepo", () => {
  const files = {
    "packages/lib/package.json": json({ name: "@x/lib", main: "./dist/index.js" }),
    "packages/lib/src/index.ts": 'export * from "./math";\n',
    "packages/lib/src/math.ts": "export const clamp = (v: number) => v;\n",
    "apps/web/package.json": json({ name: "web" }),
    "apps/web/src/page.ts": 'import { clamp } from "@x/lib";\nexport const page = clamp(1);\n',
  };

  it("shows users in other packages", async () => {
    fixture = new GitFixture();
    fixture.write(files).commit();
    fixture.branch("feature").write({ "packages/lib/src/math.ts": "export const clamp = (v: number) => v + 1;\n" }).commit();
    const map = await buildPrMap({ cwd: fixture.dir, base: "main", head: "feature", toolVersion: "test" });
    expect(map.files.map((file) => `${file.path} ${file.status}`)).toEqual([
      "apps/web/src/page.ts impacted",
      "packages/lib/src/index.ts impacted",
      "packages/lib/src/math.ts modified",
    ]);
    expect(map.files[0]!.usages).toEqual([{ from: "packages/lib/src/math.ts", symbol: "clamp", lines: [{ line: 2, text: "export const page = clamp(1);" }] }]);
  });

  it("does not call an export removed or added when only the way it is passed on changed", async () => {
    fixture = new GitFixture();
    const named = { ...files, "packages/lib/src/index.ts": 'export { clamp } from "./math";\nexport const gone = 1;\n' };
    fixture.write(named).commit();
    fixture.branch("feature").write({ "packages/lib/src/index.ts": files["packages/lib/src/index.ts"] }).commit();
    const symbolsAt = async (base: string, head: string): Promise<unknown> =>
      (await buildPrMap({ cwd: fixture!.dir, base, head, toolVersion: "test" })).files.find((file) => file.path.endsWith("index.ts"))?.symbols;
    expect(await symbolsAt("main", "feature")).toEqual([{ name: "gone", kind: "variable", status: "removed" }]);

    // And back: `clamp` was exported before, `gone` is new.
    fixture.switch("main").git("merge", "-q", "feature");
    fixture.branch("back").write({ "packages/lib/src/index.ts": named["packages/lib/src/index.ts"] }).commit();
    expect(await symbolsAt("main", "back")).toEqual([{ name: "gone", kind: "variable", status: "added" }]);
  });
});
