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
    expect(io.stdout).toMatch(/render .*stage 2, not implemented yet/);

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
    expect(await run(["render"], later)).toBe(2);
    expect(later.stderr).toContain("stage 2");
  });
});
