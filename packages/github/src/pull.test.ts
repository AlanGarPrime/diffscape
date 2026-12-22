import { extractIntentBlock, type PrIntent } from "@diffscape/schema";
import { describe, expect, it } from "vitest";
import { GitHubClient } from "./client.js";
import { compareUrl, findOpenPullRequest, getPullRequest, writeIntent } from "./pull.js";
import { FakeGitHub } from "./test-utils/fake-github.js";

const intent: PrIntent = {
  schema: 1,
  headSha: "abc",
  groups: [{ id: "engine", title: "Engine", files: ["src/engine.ts"], order: 1 }],
};

function setup(token?: string): { github: FakeGitHub; client: GitHubClient } {
  const github = new FakeGitHub();
  github.pulls.set(7, { title: "Gain", body: "Adds gain.\r\n\r\nCloses #3", headSha: "abc", headRef: "feature/gain", baseRef: "main" });
  return { github, client: new GitHubClient({ ...(token ? { token } : {}), fetch: github.fetch }) };
}

describe("pull requests", () => {
  it("writes the intent block into the description, keeping the text", async () => {
    const { github, client } = setup("t");
    const ref = { owner: "acme", repo: "app", number: 7 };
    const first = await writeIntent(client, ref, intent);
    expect(first.changed).toBe(true);
    const body = github.pulls.get(7)!.body!;
    expect(body.startsWith("Adds gain.\r\n\r\nCloses #3\n\n<!-- diffscape:intent\n")).toBe(true);
    expect(extractIntentBlock(body)).toEqual(intent);

    const again = await writeIntent(client, ref, intent);
    expect(again.changed).toBe(false);
    expect(github.calls.filter((call) => call.startsWith("PATCH"))).toHaveLength(1);
    expect(github.authorizations.every((header) => header === "Bearer t")).toBe(true);
  });

  it("finds the open pull request of a branch, without a token for public repositories", async () => {
    const { github, client } = setup();
    expect((await findOpenPullRequest(client, { owner: "acme", repo: "app" }, "feature/gain"))?.number).toBe(7);
    expect(await findOpenPullRequest(client, { owner: "acme", repo: "app" }, "other")).toBeUndefined();
    expect(github.calls[0]).toBe("GET /repos/acme/app/pulls?state=open&head=acme%3Afeature%2Fgain&per_page=1");
    expect(github.authorizations).toEqual([null, null]);
    await expect(getPullRequest(client, { owner: "acme", repo: "app", number: 9 })).rejects.toThrow(/failed with 404/);
  });

  it("links to a prefilled new pull request", () => {
    const url = compareUrl({ owner: "acme", repo: "app", base: "main", head: "feature/gain", body: "Text & <!-- x -->" });
    expect(url).toBe(
      "https://github.com/acme/app/compare/main...feature/gain?expand=1&body=Text%20%26%20%3C!--%20x%20--%3E",
    );
    expect(compareUrl({ owner: "a", repo: "b", base: "main", head: "x", serverUrl: "https://ghe.example/" })).toBe(
      "https://ghe.example/a/b/compare/main...x?expand=1",
    );
  });
});
