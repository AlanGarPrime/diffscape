import type { PrMap } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { GitHubClient } from "./client.js";
import { annotations, COMMENT_MARKER, publishMap, type PublishTarget } from "./publish.js";
import { FakeGitHub } from "./test-utils/fake-github.js";

const target: PublishTarget = { owner: "acme", repo: "app", number: 7, headSha: "a".repeat(40) };

const map: PrMap = {
  schema: 1,
  tool: { name: "diffscape", version: "test" },
  repo: { provider: "github", owner: "acme", name: "app" },
  pr: { number: 7 },
  base: { ref: "main", sha: "b".repeat(40) },
  head: { ref: "feature", sha: "a".repeat(40) },
  generatedAt: "2026-12-21T00:00:00.000Z",
  files: [
    { path: "src/engine.ts", status: "modified", symbols: [{ name: "engine", kind: "variable", status: "modified" }] },
    { path: "src/export.ts", status: "added", symbols: [{ name: "exportWav", kind: "function", status: "added" }] },
    { path: "src/Panel.tsx", status: "modified" },
    {
      path: "src/Graph.tsx",
      status: "impacted",
      impactDepth: 1,
      usages: [{ from: "src/engine.ts", symbol: "engine", lines: [{ line: 3, text: "engine.start()" }] }],
    },
  ],
  edges: [
    { from: "src/Panel.tsx", to: "src/export.ts", kind: "import", change: "added" },
    { from: "src/Graph.tsx", to: "src/engine.ts", kind: "import" },
  ],
  groups: [],
};

function setup(): { github: FakeGitHub; client: GitHubClient } {
  const github = new FakeGitHub();
  return { github, client: new GitHubClient({ token: "test-token", fetch: github.fetch }) };
}

it("annotates likely mistakes and the author's notes first, but not deleted files", () => {
  const notes = annotations({
    ...map,
    files: [
      { path: "a.ts", status: "modified", note: "Read the loop." },
      { path: "gone.ts", status: "deleted", note: "x" },
    ],
    edges: [],
    signals: [
      { kind: "removed-export-used", path: "a.ts", symbol: "x", users: ["b.ts"] },
      { kind: "removed-export-used", path: "gone.ts", symbol: "y", users: ["b.ts"] },
      { kind: "tests-unchanged", path: "a.ts", tests: ["a.test.ts"] },
    ],
  });
  expect(notes.map((note) => [note.path, note.annotation_level, note.title])).toEqual([
    ["a.ts", "warning", "Removed, but still used"],
    ["a.ts", "notice", "Read closely"],
  ]);
});

describe("publishMap", () => {
  it("creates the data branch, the check run and the comment on the first run", async () => {
    const { github, client } = setup();
    const report = await publishMap(client, map, target, { mapUrl: "https://github.com/acme/app/actions/runs/1/artifacts/2", toolVersion: "1.2.3" });

    expect(report.errors).toEqual([]);
    expect(report.data).toEqual({ branch: "diffscape-data", path: "prs/7.json", createdBranch: true });
    expect(JSON.parse(github.files.get("prs/7.json")!.content)).toEqual(map);
    expect(github.branches.has("diffscape-data")).toBe(true);

    expect(github.checkRuns).toHaveLength(1);
    expect(github.checkRuns[0]!.payload).toMatchObject({
      name: "diffscape",
      head_sha: target.headSha,
      conclusion: "neutral",
      details_url: "https://github.com/acme/app/actions/runs/1/artifacts/2",
      output: { title: "3 changed files · 1 impacted · 1 new dependency · API changed in 1 file" },
    });

    expect(report.comment?.action).toBe("created");
    const body = github.comments[0]!.body;
    expect(body.startsWith(COMMENT_MARKER)).toBe(true);
    expect(body).toContain("[Open the interactive change map](https://github.com/acme/app/actions/runs/1/artifacts/2)");
    expect(body).toContain("`engine` modified, used in 1 file");
    expect(body).toContain("```mermaid");
    expect(body).toContain("Updated for aaaaaaa by diffscape 1.2.3.");
  });

  it("updates the same comment, check run and file on later runs", async () => {
    const { github, client } = setup();
    await publishMap(client, map, target, { toolVersion: "1" });
    github.comments.unshift({ id: 999, body: "a human comment" });
    const report = await publishMap(client, { ...map, files: map.files.slice(0, 1), edges: [] }, target, { toolVersion: "2" });

    expect(report.errors).toEqual([]);
    expect(report.data?.createdBranch).toBe(false);
    expect(report.comment?.action).toBe("updated");
    expect(github.comments).toHaveLength(2);
    expect(github.comments[1]!.body).toContain("diffscape 2");
    expect(github.checkRuns).toHaveLength(1);
    expect((github.checkRuns[0]!.payload["output"] as { title: string }).title).toBe("1 changed file · API changed in 1 file");
    expect(JSON.parse(github.files.get("prs/7.json")!.content).files).toHaveLength(1);
  });

  it("skips what is turned off", async () => {
    const { github, client } = setup();
    const report = await publishMap(client, map, target, { toolVersion: "1", comment: false, check: false, dataBranch: false });
    expect(report).toEqual({ warnings: [], errors: [] });
    expect(github.calls).toEqual([]);
  });

  it("keeps going when one step fails and explains permission errors", async () => {
    const { github, client } = setup();
    github.failures.set("POST /repos/acme/app/check-runs", 403);
    const report = await publishMap(client, map, target, { toolVersion: "1" });

    expect(report.data).toBeDefined();
    expect(report.comment).toBeDefined();
    expect(report.check).toBeUndefined();
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(/^check run: POST \/repos\/acme\/app\/check-runs failed with 403: simulated failure \(the token lacks access: in a workflow, contents, pull-requests and checks need `write`/);
  });

  it("sends the token and no secrets in URLs", async () => {
    const requests: { url: string; auth: string | null }[] = [];
    const client = new GitHubClient({
      token: "secret-token",
      apiUrl: "https://ghe.example/api/v3/",
      fetch: async (input, init) => {
        requests.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
        return new Response("{}", { status: 404 });
      },
    });
    await client.request("GET", "/repos/acme/app", undefined, [404]);
    expect(requests).toEqual([{ url: "https://ghe.example/api/v3/repos/acme/app", auth: "Bearer secret-token" }]);
  });
});

describe("annotations", () => {
  it("notes exported API changes and new dependencies, not added files", () => {
    expect(annotations(map)).toEqual([
      {
        path: "src/engine.ts",
        start_line: 1,
        end_line: 1,
        annotation_level: "notice",
        title: "Exported API changed",
        message: "engine (modified). 1 file on the map uses it — review them too.",
      },
      {
        path: "src/Panel.tsx",
        start_line: 1,
        end_line: 1,
        annotation_level: "notice",
        title: "New dependency",
        message: "Now imports src/export.ts.",
      },
    ]);
  });
});
