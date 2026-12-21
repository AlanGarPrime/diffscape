import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GitFixture } from "../../core/src/test-utils/git-fixture.js";
import { run, type Io } from "./run.js";

function capture(): Io & { stdout: string; stderr: string } {
  const io = {
    stdout: "",
    stderr: "",
    out(text: string) {
      io.stdout += text;
    },
    err(text: string) {
      io.stderr += text;
    },
  };
  return io;
}

let fixture: GitFixture | undefined;
afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

describe("pr-atlas CLI", () => {
  it("prints help and version", async () => {
    const io = capture();
    expect(await run([], io)).toBe(0);
    expect(io.stdout).toContain("Usage: pr-atlas <command>");
    expect(io.stdout).toMatch(/publish .*stage 3, not implemented yet/);
    expect(io.stdout).not.toMatch(/render .*not implemented/);

    const version = capture();
    expect(await run(["--version"], version)).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("writes a PR map as JSON", async () => {
    fixture = new GitFixture();
    fixture.write({ "src/a.ts": 'import { b } from "./b";\nexport const a = b;\n', "src/b.ts": "export const b = 1;\n" }).commit();
    fixture.branch("feature").write({ "src/b.ts": "export const b = 2;\n" }).commit();

    const io = capture();
    const code = await run(["pr", "--repo", fixture.dir, "--base", "main", "--head", "feature", "--pr", "7", "--compact"], io);
    expect(io.stderr).toBe("");
    expect(code).toBe(0);
    const map = JSON.parse(io.stdout);
    expect(map).toMatchObject({ schema: 1, pr: { number: 7 }, repo: { provider: "local" } });
    expect(map.files.map((node: { path: string; status: string }) => `${node.path}:${node.status}`)).toEqual([
      "src/a.ts:impacted",
      "src/b.ts:modified",
    ]);
    expect(map.files[1].diff.hunks).toHaveLength(1);

    const slim = capture();
    expect(await run(["pr", "--repo", fixture.dir, "--base", "main", "--head", "feature", "--no-diffs", "--compact"], slim)).toBe(0);
    expect(slim.stdout).not.toContain('"diff"');
  });

  it("renders a map file as an HTML page and a Mermaid preview", async () => {
    fixture = new GitFixture();
    fixture.write({ "src/a.ts": 'import { b } from "./b";\nexport const a = b;\n', "src/b.ts": "export const b = 1;\n" }).commit();
    fixture.branch("feature").write({ "src/b.ts": "export const b = 2;\n" }).commit();
    const mapFile = join(fixture.dir, "map.json");
    const pageFile = join(fixture.dir, "map.html");
    const previewFile = join(fixture.dir, "preview.md");

    const io = capture();
    expect(await run(["pr", "--repo", fixture.dir, "--base", "main", "--head", "feature", "--out", mapFile, "--html", pageFile], io)).toBe(0);
    expect(readFileSync(pageFile, "utf8")).toContain('id="pr-atlas-data"');

    const rendered = capture();
    expect(await run(["render", mapFile, "--mermaid", previewFile, "--title", "Demo"], rendered)).toBe(0);
    expect(rendered.stdout).toContain("<title>Demo</title>");
    expect(rendered.stdout).toContain("src/b.ts");
    expect(readFileSync(previewFile, "utf8")).toMatch(/^```mermaid\nflowchart LR\n/);

    const piped = capture();
    piped.stdin = async () => readFileSync(mapFile, "utf8");
    expect(await run(["render", "-"], piped)).toBe(0);
    expect(piped.stdout).toContain("<!doctype html>");
  });

  it("refuses files that are not change maps", async () => {
    fixture = new GitFixture();
    const bogus = join(fixture.dir, "bogus.json");
    writeFileSync(bogus, '{"hello": "world"}');
    const io = capture();
    expect(await run(["render", bogus], io)).toBe(1);
    expect(io.stderr).toContain("is not a pr-atlas map");

    const missing = capture();
    expect(await run(["render"], missing)).toBe(1);
    expect(missing.stderr).toContain("expects one map file");
  });

  it("reports bad input with a non-zero exit code", async () => {
    const unknown = capture();
    expect(await run(["nope"], unknown)).toBe(1);
    expect(unknown.stderr).toContain("Unknown command: nope");

    const badFlag = capture();
    expect(await run(["pr", "--bogus"], badFlag)).toBe(1);
    expect(badFlag.stderr).toContain("--bogus");

    const badNumber = capture();
    expect(await run(["pr", "--pr", "x"], badNumber)).toBe(1);
    expect(badNumber.stderr).toContain("--pr must be a positive integer");

    const later = capture();
    expect(await run(["publish"], later)).toBe(2);
    expect(later.stderr).toContain("stage 3");
  });
});
