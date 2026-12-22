import { createHash } from "node:crypto";
import type { PrMap } from "@diffscape/core";
import { describe, expect, it } from "vitest";
import { renderHtml } from "./html.js";
import { computeLinks } from "./links.js";

function sampleMap(overrides: Partial<PrMap> = {}): PrMap {
  return {
    schema: 1,
    tool: { name: "diffscape", version: "test" },
    repo: { provider: "github", owner: "acme", name: "app" },
    pr: { number: 12 },
    base: { ref: "main", sha: "b".repeat(40) },
    head: { ref: "feature", sha: "a".repeat(40) },
    generatedAt: "2026-12-21T00:00:00.000Z",
    files: [
      { path: "src/a b.ts", status: "modified" },
      { path: "src/gone.ts", status: "deleted" },
      { path: "src/user.ts", status: "impacted", impactDepth: 1 },
    ],
    edges: [],
    groups: [],
    ...overrides,
  };
}

function embeddedData(html: string): unknown {
  const match = /<script type="application\/json" id="diffscape-data">([\s\S]*?)<\/script>/.exec(html);
  return JSON.parse(match![1]!);
}

describe("renderHtml", () => {
  it("inlines the data and the viewer into one page", async () => {
    const map = sampleMap();
    const html = await renderHtml(map, { viewerScript: "window.viewerLoaded = true;" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>PR #12 · app · change map</title>");
    expect(html).toContain("<script>window.viewerLoaded = true;</script>");
    expect(embeddedData(html)).toMatchObject({ map, links: computeLinks(map) });
  });

  it("cannot be broken out of by file names or titles", async () => {
    const map = sampleMap({ files: [{ path: "src/</script><script>alert(1)</script>.ts", status: "added" }] });
    const html = await renderHtml(map, { title: '<img src=x onerror="alert(1)">', viewerScript: "" });
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain("<title>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</title>");
    expect((embeddedData(html) as { map: PrMap }).map.files[0]!.path).toBe(map.files[0]!.path);
  });

  it("escapes the viewer script's own closing tags", async () => {
    const html = await renderHtml(sampleMap(), { viewerScript: 'const s = "</script>";' });
    expect(html).toContain('const s = "<\\/script>";');
  });

  it("uses the bundled viewer by default", async () => {
    const html = await renderHtml(sampleMap());
    expect(html).toContain("diffscape-data");
    expect(html.length).toBeGreaterThan(5_000);
  });
});

describe("computeLinks", () => {
  it("links GitHub files to the PR diff and to the compared commit", () => {
    const links = computeLinks(sampleMap());
    const anchor = createHash("sha256").update("src/a b.ts").digest("hex");
    expect(links["src/a b.ts"]).toEqual({
      file: `https://github.com/acme/app/blob/${"a".repeat(40)}/src/a%20b.ts`,
      diff: `https://github.com/acme/app/pull/12/files#diff-${anchor}`,
    });
    expect(links["src/gone.ts"]?.file).toContain(`/blob/${"b".repeat(40)}/`);
    expect(links["src/user.ts"]).toEqual({ file: `https://github.com/acme/app/blob/${"a".repeat(40)}/src/user.ts` });
  });

  it("gives no links when the host is unknown", () => {
    expect(computeLinks(sampleMap({ repo: { provider: "local" } }))).toEqual({});
  });

  it("links files on GitLab and Bitbucket", () => {
    const { pr: _pr, ...withoutPr } = sampleMap();
    expect(computeLinks({ ...withoutPr, repo: { provider: "gitlab", owner: "g/sub", name: "app" } })["src/user.ts"]).toEqual({
      file: `https://gitlab.com/g/sub/app/-/blob/${"a".repeat(40)}/src/user.ts`,
    });
    expect(computeLinks(sampleMap({ repo: { provider: "bitbucket", owner: "team", name: "app" } }))["src/a b.ts"]?.diff).toBe(
      "https://bitbucket.org/team/app/pull-requests/12/diff#chg-src/a%20b.ts",
    );
  });

  it("links to self-hosted servers", () => {
    const at = (provider: PrMap["repo"]["provider"]): PrMap =>
      sampleMap({ repo: { provider, owner: "PROJ", name: "app", webUrl: "https://git.example" } });
    expect(computeLinks(at("github"))["src/user.ts"]?.file).toBe(`https://git.example/PROJ/app/blob/${"a".repeat(40)}/src/user.ts`);
    expect(computeLinks(at("bitbucket"))["src/a b.ts"]).toEqual({
      file: `https://git.example/projects/PROJ/repos/app/browse/src/a%20b.ts?at=${"a".repeat(40)}`,
      diff: "https://git.example/projects/PROJ/repos/app/pull-requests/12/diff#src/a%20b.ts",
    });
  });
});
