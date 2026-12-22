import { describe, expect, it } from "vitest";
import { parseNameStatus, parseNumstat } from "./git.js";
import { parseRemote } from "./remote.js";

describe("git output parsing", () => {
  it("reads name-status records, including renames", () => {
    const out = ["M", "src/a.ts", "A", "src/new file.ts", "D", "old.ts", "R087", "src/x.ts", "src/y.ts", "T", "link", ""].join("\0");
    expect(parseNameStatus(out)).toEqual([
      { status: "modified", path: "src/a.ts" },
      { status: "added", path: "src/new file.ts" },
      { status: "deleted", path: "old.ts" },
      { status: "renamed", path: "src/y.ts", previousPath: "src/x.ts" },
      { status: "modified", path: "link" },
    ]);
  });

  it("reads numstat records, including renames and binary files", () => {
    const out = ["3\t1\tsrc/a.ts", "0\t0\t", "src/x.ts", "src/y.ts", "-\t-\tlogo.png", ""].join("\0");
    const counts = parseNumstat(out);
    expect(counts.get("src/a.ts")).toEqual({ additions: 3, deletions: 1 });
    expect(counts.get("src/y.ts")).toEqual({ additions: 0, deletions: 0 });
    expect(counts.get("logo.png")).toEqual({});
  });
});

describe("parseRemote", () => {
  it.each([
    ["git@github.com:AlanGarPrime/diffscape.git", { provider: "github", owner: "AlanGarPrime", name: "diffscape" }],
    ["https://github.com/AlanGarPrime/diffscape", { provider: "github", owner: "AlanGarPrime", name: "diffscape" }],
    ["https://user@bitbucket.org/team/app.git", { provider: "bitbucket", owner: "team", name: "app" }],
    ["ssh://git@gitlab.example.com:2222/group/sub/app.git", { provider: "gitlab", owner: "group/sub", name: "app", webUrl: "https://gitlab.example.com" }],
      ["https://gitlab.example.com:8443/g/app.git", { provider: "gitlab", owner: "g", name: "app", webUrl: "https://gitlab.example.com:8443" }],
      ["https://bitbucket.corp.example/scm/PROJ/app.git", { provider: "bitbucket", owner: "PROJ", name: "app", webUrl: "https://bitbucket.corp.example" }],
      ["git@github-work:acme/app.git", { provider: "github", owner: "acme", name: "app" }],
      ["ssh://git@ssh.github.com:443/acme/app.git", { provider: "github", owner: "acme", name: "app" }],
    ["https://git.internal.example/acme/app.git", { provider: "local", owner: "acme", name: "app" }],
    ["C:\\Users\\me\\projects\\app", { provider: "local" }],
    ["/home/me/projects/app.git", { provider: "local" }],
    ["file:///home/me/app", { provider: "local" }],
    [undefined, { provider: "local" }],
  ])("parses %s", (url, expected) => {
    expect(parseRemote(url)).toEqual(expected);
  });
});
