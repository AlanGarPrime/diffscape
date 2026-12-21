import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { upsertIntentBlock } from "@pr-atlas/core";
import { COMMENT_MARKER } from "@pr-atlas/github";
import { afterEach, describe, expect, it } from "vitest";
import { GitFixture } from "../../core/src/test-utils/git-fixture.js";
import { FakeGitHub } from "../../github/src/test-utils/fake-github.js";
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
    expect(io.stdout).toMatch(/intent .*stage 4, not implemented yet/);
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

  it("builds a map from a GitHub pull_request event and publishes it", async () => {
    fixture = new GitFixture();
    fixture.write({ "src/a.ts": 'import { b } from "./b";\nexport const a = b;\n', "src/b.ts": "export const b = 1;\n" }).commit();
    const baseSha = fixture.git("rev-parse", "HEAD").trim();
    fixture.branch("feature").write({ "src/b.ts": "export const b = 2;\n" }).commit();
    const headSha = fixture.git("rev-parse", "HEAD").trim();

    const body = upsertIntentBlock("Changes b.", {
      schema: 1,
      headSha,
      groups: [{ id: "b", title: "The value of b", files: ["src/b.ts"], order: 1 }],
    });
    const event = (headRepo: string) => ({
      pull_request: {
        number: 5,
        title: "Change b",
        html_url: "https://github.com/acme/app/pull/5",
        body,
        base: { ref: "main", sha: baseSha, repo: { name: "app", full_name: "acme/app", owner: { login: "acme" } } },
        head: { ref: "feature", sha: headSha, repo: { full_name: headRepo } },
      },
    });
    const eventFile = join(fixture.dir, "event.json");
    const forkEventFile = join(fixture.dir, "fork-event.json");
    writeFileSync(eventFile, JSON.stringify(event("acme/app")));
    writeFileSync(forkEventFile, JSON.stringify(event("someone/app")));
    const mapFile = join(fixture.dir, "map.json");

    const built = capture();
    expect(await run(["pr", "--repo", fixture.dir, "--event", eventFile, "--out", mapFile], built)).toBe(0);
    const map = JSON.parse(readFileSync(mapFile, "utf8"));
    expect(map).toMatchObject({
      pr: { number: 5, title: "Change b", url: "https://github.com/acme/app/pull/5" },
      base: { ref: "main" },
      head: { ref: "feature", sha: headSha },
      groups: [{ id: "b", order: 1 }],
    });
    expect(map.intentStale).toBeUndefined();

    // Even with $GITHUB_REPOSITORY set (as in GitHub Actions), the event decides the repository.
    const dry = capture();
    dry.env = { GITHUB_REPOSITORY: "someone/else" };
    expect(await run(["publish", mapFile, "--event", eventFile, "--dry-run"], dry)).toBe(0);
    expect(dry.stdout).toContain(`Target: acme/app#5 at ${headSha.slice(0, 7)}`);
    expect(dry.stdout).toContain(COMMENT_MARKER);
    expect(dry.stdout).toContain("1. **The value of b**");

    const github = new FakeGitHub();
    const outputs = join(fixture.dir, "outputs.txt");
    const summary = join(fixture.dir, "summary.md");
    const published = capture();
    published.env = { GITHUB_TOKEN: "test-token", GITHUB_OUTPUT: outputs, GITHUB_STEP_SUMMARY: summary };
    published.fetch = github.fetch;
    expect(await run(["publish", mapFile, "--event", eventFile, "--map-url", "https://example.com/map"], published)).toBe(0);
    expect(published.stderr).toContain("created comment https://github.example/comment/");
    expect(github.files.has("prs/5.json")).toBe(true);
    expect(github.checkRuns).toHaveLength(1);
    expect(readFileSync(outputs, "utf8")).toMatch(/^comment-url=https:\/\/github\.example\/comment\/\d+\ncheck-url=/);
    expect(readFileSync(summary, "utf8")).toContain("[Open the interactive change map](https://example.com/map)");

    const fork = capture();
    fork.env = { GITHUB_TOKEN: "test-token" };
    fork.fetch = github.fetch;
    const callsBefore = github.calls.length;
    expect(await run(["publish", mapFile, "--event", forkEventFile], fork)).toBe(0);
    expect(fork.stderr).toContain("from a fork");
    expect(github.calls.length).toBe(callsBefore);

    const noToken = capture();
    noToken.env = {};
    expect(await run(["publish", mapFile, "--event", eventFile], noToken)).toBe(1);
    expect(noToken.stderr).toContain("GITHUB_TOKEN is not set");

    // Without an event: --repository, then $GITHUB_REPOSITORY.
    const fromEnv = capture();
    fromEnv.env = { GITHUB_REPOSITORY: "octo/repo" };
    expect(await run(["publish", mapFile, "--dry-run"], fromEnv)).toBe(0);
    expect(fromEnv.stdout).toContain("Target: octo/repo#5");
    const fromFlag = capture();
    fromFlag.env = { GITHUB_REPOSITORY: "octo/repo" };
    expect(await run(["publish", mapFile, "--dry-run", "--repository", "flag/wins"], fromFlag)).toBe(0);
    expect(fromFlag.stdout).toContain("Target: flag/wins#5");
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
    expect(await run(["intent"], later)).toBe(2);
    expect(later.stderr).toContain("stage 4");
  });
});
