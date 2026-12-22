import { describe, expect, it } from "vitest";
import { removeOldMaps } from "./cleanup.js";
import { GitHubClient } from "./client.js";
import { FakeGitHub } from "./test-utils/fake-github.js";

const options = { owner: "acme", repo: "app", branch: "diffscape-data", keepDays: 90, now: new Date("2026-12-22T00:00:00Z") };

function setup(): { github: FakeGitHub; client: GitHubClient } {
  const github = new FakeGitHub();
  return { github, client: new GitHubClient({ token: "t", fetch: github.fetch }) };
}

describe("removeOldMaps", () => {
  it("removes maps of pull requests closed long ago and leaves everything else", async () => {
    const { github, client } = setup();
    const pull = { title: "x", body: null, headSha: "a", headRef: "b", baseRef: "main" };
    github.pulls.set(1, { ...pull, closedAt: "2026-01-05T10:00:00Z" });
    github.pulls.set(2, pull);
    github.pulls.set(3, { ...pull, closedAt: "2026-12-01T00:00:00Z" });
    for (const file of ["README.md", "prs/1.json", "prs/2.json", "prs/3.json", "prs/notes.txt"]) github.files.set(file, { sha: `sha-${file}`, content: "" });

    expect(await removeOldMaps(client, options)).toEqual([1]);
    expect([...github.files.keys()]).toEqual(["README.md", "prs/2.json", "prs/3.json", "prs/notes.txt"]);
    // Open pull requests are known from the list, not looked up one by one.
    expect(github.calls).not.toContain("GET /repos/acme/app/pulls/2");
  });

  it("does nothing without a data branch", async () => {
    const { client } = setup();
    expect(await removeOldMaps(client, options)).toEqual([]);
  });
});
