import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extractIntentBlock, upsertIntentBlock } from "@diffscape/core";
import { COMMENT_MARKER } from "@diffscape/github";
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

describe("diffscape CLI", () => {
  it("prints help and version", async () => {
    const io = capture();
    expect(await run([], io)).toBe(0);
    expect(io.stdout).toContain("Usage: diffscape <command>");
    expect(io.stdout).toMatch(/^ {2}init {4}/m);
    expect(io.stdout).toMatch(/^ {2}modules /m);
    expect(io.stdout).not.toContain("not implemented");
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
    expect(readFileSync(pageFile, "utf8")).toContain('id="diffscape-data"');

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
      // The fixture has no remote: the event names the repository.
      repo: { provider: "github", owner: "acme", name: "app" },
    });
    expect(map.repo.webUrl).toBeUndefined();
    expect(map.intentStale).toBeUndefined();

    // Even with $GITHUB_REPOSITORY set (as in GitHub Actions), the event decides the repository.
    const dry = capture();
    dry.env = { GITHUB_REPOSITORY: "someone/else" };
    expect(await run(["publish", mapFile, "--event", eventFile, "--dry-run"], dry)).toBe(0);
    expect(dry.stdout).toContain(`Target: acme/app#5 at ${headSha.slice(0, 7)}`);
    expect(dry.stdout).toContain(COMMENT_MARKER);
    expect(dry.stdout).toContain("1. **The value of b**");

    const github = new FakeGitHub();
    github.branches.add("diffscape-data");
    github.files.set("prs/1.json", { sha: "old", content: "{}" });
    github.pulls.set(1, { title: "Old", body: null, headSha: "x", headRef: "x", baseRef: "main", closedAt: "2020-01-01T00:00:00Z" });
    const outputs = join(fixture.dir, "outputs.txt");
    const summary = join(fixture.dir, "summary.md");
    const published = capture();
    published.env = { GITHUB_TOKEN: "test-token", GITHUB_OUTPUT: outputs, GITHUB_STEP_SUMMARY: summary };
    published.fetch = github.fetch;
    expect(await run(["publish", mapFile, "--event", eventFile, "--map-url", "https://example.com/map", "--keep-days", "90"], published)).toBe(0);
    expect(published.stderr).toContain("removed old maps of #1\n");
    expect(github.files.has("prs/1.json")).toBe(false);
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
    expect(io.stderr).toContain("is not a diffscape map");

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

    const noAction = capture();
    expect(await run(["intent"], noAction)).toBe(1);
    expect(noAction.stderr).toContain("expects an action: check, block, write or read");
  });

  it("checks review groups and turns them into a block, a description or a new-PR link", async () => {
    const { dir, headSha, intentFile } = intentFixture();

    const check = capture();
    expect(await run(["intent", "check", intentFile, "--repo", dir], check)).toBe(0);
    expect(check.stdout).toMatch(/^OK: 1 group covers 1 of 2 changed files \(origin\/HEAD @ \w{7} -> HEAD @ \w{7}\)\n$/);
    expect(check.stderr).toBe("diffscape: warning: 1 changed file is in no group: src/c.ts\n");

    const badFile = join(dir, "bad-intent.json");
    writeFileSync(badFile, JSON.stringify({ groups: [{ id: "x", title: "X", files: ["nope.ts"], order: 1 }] }));
    const bad = capture();
    expect(await run(["intent", "check", badFile, "--repo", dir], bad)).toBe(1);
    expect(bad.stderr).toContain(`diffscape: error: Group "x": not part of this pull request's map: nope.ts`);

    const block = capture();
    block.stdin = async () => readFileSync(intentFile, "utf8");
    expect(await run(["intent", "block", "-", "--repo", dir], block)).toBe(0);
    expect(extractIntentBlock(block.stdout)).toEqual({
      schema: 1,
      headSha,
      summary: "Changes b.",
      groups: [{ id: "b", title: "The value of b", files: ["src/b.ts"], order: 1 }],
    });

    const bodyFile = join(dir, "body.md");
    writeFileSync(bodyFile, "Changes b and adds c.\n");
    const described = capture();
    expect(await run(["intent", "block", intentFile, "--repo", dir, "--body-file", bodyFile], described)).toBe(0);
    expect(described.stdout.startsWith("Changes b and adds c.\n\n<!-- diffscape:intent\n")).toBe(true);

    const unpushed = capture();
    expect(await run(["intent", "block", intentFile, "--repo", dir, "--compare-url"], unpushed)).toBe(0);
    expect(unpushed.stderr).toContain("push the branch first (git push -u origin feature)");
    const url = new URL(unpushed.stdout.trim());
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/acme/app/compare/main...feature");
    expect(url.searchParams.get("body")).toMatch(/^<!-- diffscape:intent\n\{"schema":1,"headSha":"\w{40}","summary":/);
    expect(extractIntentBlock(url.searchParams.get("body"))?.groups[0]?.id).toBe("b");

    // GitHub fails on links much over 6500 characters: refuse instead of printing one.
    const longFile = join(dir, "long-intent.json");
    writeFileSync(longFile, JSON.stringify({ groups: [{ id: "b", title: "B", rationale: "x".repeat(6500), files: ["src/b.ts"], order: 1 }] }));
    const long = capture();
    expect(await run(["intent", "block", longFile, "--repo", dir, "--compare-url"], long)).toBe(1);
    expect(long.stdout).toBe("");
    expect(long.stderr).toMatch(/the link would be \d+ characters, and GitHub fails on links much over 6500/);

    fixture!.git("update-ref", "refs/remotes/origin/feature", "feature");
    const pushed = capture();
    expect(await run(["intent", "block", intentFile, "--repo", dir, "--compare-url"], pushed)).toBe(0);
    expect(pushed.stderr).not.toContain("push the branch first");

    const brief = capture();
    expect(await run(["pr", "--repo", dir, "--brief", "--intent", intentFile], brief)).toBe(0);
    expect(brief.stdout).toContain("# diffscape brief\n");
    expect(brief.stdout).toContain("M src/b.ts +1 -1\n    export modified: variable b\n");
    expect(brief.stdout).toContain("1. [b] The value of b: src/b.ts\n");
    expect(brief.stderr).toContain("1 changed file is in no group: src/c.ts");
  });

  it("writes the block into the pull request of the branch and reads it back", async () => {
    const { dir, headSha, intentFile } = intentFixture();
    const github = new FakeGitHub();
    github.pulls.set(12, { title: "Change b", body: "Changes b.", headSha, headRef: "feature", baseRef: "main" });

    const noToken = capture();
    noToken.env = {};
    expect(await run(["intent", "write", intentFile, "--repo", dir], noToken)).toBe(1);
    expect(noToken.stderr).toContain("needs a GitHub token");

    const write = capture();
    write.env = { GH_TOKEN: "env-token" };
    write.fetch = github.fetch;
    expect(await run(["intent", "write", intentFile, "--repo", dir], write)).toBe(0);
    expect(write.stderr).toContain('pull request #12 "Change b" (main <- feature) https://github.example/acme/app/pull/12');
    expect(write.stderr).toContain("wrote the intent block into https://github.example/acme/app/pull/12");
    expect(write.stdout).toBe("https://github.example/acme/app/pull/12\n");
    const body = github.pulls.get(12)!.body!;
    expect(body.startsWith("Changes b.\n\n<!-- diffscape:intent")).toBe(true);
    expect(extractIntentBlock(body)).toMatchObject({ headSha, groups: [{ id: "b" }] });

    // The signed-in GitHub CLI is the last resort; a PR at another commit gets a warning.
    github.pulls.get(12)!.headSha = "f".repeat(40);
    const viaGh = capture();
    viaGh.env = {};
    viaGh.ghToken = () => "gh-token";
    viaGh.fetch = github.fetch;
    expect(await run(["intent", "write", intentFile, "--repo", dir, "--pr", "12"], viaGh)).toBe(0);
    expect(viaGh.stderr).toContain("the intent block is already up to date");
    expect(viaGh.stderr).toContain("the pull request is at fffffff");
    expect(github.authorizations.at(-1)).toBe("Bearer gh-token");

    // Without a token: the whole description with the block replaced, to paste over the old one.
    const pasteFile = join(dir, "paste-intent.json");
    writeFileSync(pasteFile, JSON.stringify({ summary: "Second run.", groups: [{ id: "b", title: "B again", files: ["src/b.ts"], order: 1 }] }));
    const paste = capture();
    paste.env = {};
    paste.fetch = github.fetch;
    expect(await run(["intent", "block", pasteFile, "--repo", dir, "--pr", "12"], paste)).toBe(0);
    expect(paste.stderr).toContain("this is the whole new description of https://github.example/acme/app/pull/12");
    expect(paste.stdout.startsWith("Changes b.\n\n<!-- diffscape:intent\n")).toBe(true);
    expect(paste.stdout.match(/diffscape:intent/g)).toHaveLength(1);
    expect(extractIntentBlock(paste.stdout)?.summary).toBe("Second run.");
    expect(github.calls.some((call) => call.startsWith("PATCH") && call.endsWith("/pulls/12"))).toBe(true);
    const patches = github.calls.filter((call) => call.startsWith("PATCH")).length;
    expect(patches).toBe(1);

    const both = capture();
    expect(await run(["intent", "block", pasteFile, "--repo", dir, "--pr", "12", "--compare-url"], both)).toBe(1);
    expect(both.stderr).toContain("--pr and --compare-url do not go together");

    // A block pasted below the old one: the last one counts, and read says there are two.
    github.pulls.get(12)!.body = `${body}\n\n${extractBlock(paste.stdout)}\n`;
    const read = capture();
    read.env = {};
    read.fetch = github.fetch;
    expect(await run(["intent", "read", "--repo", dir], read)).toBe(0);
    expect(read.stderr).toContain("the description holds 2 intent blocks; the last one counts");
    expect(JSON.parse(read.stdout)).toMatchObject({ schema: 1, summary: "Second run.", groups: [{ id: "b", order: 1 }] });

    fixture!.branch("other");
    const none = capture();
    none.env = {};
    none.fetch = github.fetch;
    expect(await run(["intent", "read", "--repo", dir], none)).toBe(0);
    expect(none.stdout).toBe("");
    expect(none.stderr).toBe("diffscape: no open pull request for branch other in acme/app\n");
  });
});

function extractBlock(text: string): string {
  return /<!-- diffscape:intent[\s\S]*?\n-->/.exec(text)![0];
}

/** A repository with a GitHub origin, a `feature` branch that changes b and adds c, and an intent for b. */
function intentFixture(): { dir: string; headSha: string; intentFile: string } {
  fixture = new GitFixture();
  fixture.write({ "src/a.ts": 'import { b } from "./b";\nexport const a = b;\n', "src/b.ts": "export const b = 1;\n" }).commit();
  fixture.branch("feature").write({ "src/b.ts": "export const b = 2;\n", "src/c.ts": "export const c = 3;\n" }).commit();
  const headSha = fixture.git("rev-parse", "HEAD").trim();
  fixture.git("remote", "add", "origin", "git@github.com:acme/app.git");
  fixture.git("update-ref", "refs/remotes/origin/main", "main");
  fixture.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  // Outside the commits the map reads, so it does not count as a change.
  const intentFile = join(fixture.dir, "intent.json");
  writeFileSync(
    intentFile,
    JSON.stringify({ summary: "Changes b.", groups: [{ id: "b", title: "The value of b", files: ["src/b.ts"], order: 1 }] }),
  );
  return { dir: fixture.dir, headSha, intentFile };
}
