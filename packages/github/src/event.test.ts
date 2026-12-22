import { describe, expect, it } from "vitest";
import { EventError, readPullRequestEvent } from "./event.js";

function event(overrides: { headRepo?: unknown; body?: unknown } = {}) {
  return {
    action: "synchronize",
    pull_request: {
      number: 12,
      title: "Add WAV export",
      html_url: "https://github.com/acme/app/pull/12",
      body: "body" in overrides ? overrides.body : "Description",
      base: { ref: "main", sha: "b".repeat(40), repo: { name: "app", full_name: "acme/app", owner: { login: "acme" } } },
      head: {
        ref: "feature",
        sha: "a".repeat(40),
        repo: "headRepo" in overrides ? overrides.headRepo : { full_name: "acme/app" },
      },
    },
  };
}

describe("readPullRequestEvent", () => {
  it("reads what diffscape needs", () => {
    expect(readPullRequestEvent(event())).toEqual({
      owner: "acme",
      repo: "app",
      number: 12,
      title: "Add WAV export",
      url: "https://github.com/acme/app/pull/12",
      body: "Description",
      baseRef: "main",
      baseSha: "b".repeat(40),
      headRef: "feature",
      headSha: "a".repeat(40),
      fromFork: false,
    });
  });

  it("recognises pull requests from forks, including deleted ones", () => {
    expect(readPullRequestEvent(event({ headRepo: { full_name: "someone/app" } })).fromFork).toBe(true);
    expect(readPullRequestEvent(event({ headRepo: null })).fromFork).toBe(true);
  });

  it("accepts an empty description", () => {
    expect(readPullRequestEvent(event({ body: null })).body).toBeUndefined();
  });

  it("rejects other events", () => {
    expect(() => readPullRequestEvent({ ref: "refs/heads/main", commits: [] })).toThrow(EventError);
    expect(() => readPullRequestEvent({ pull_request: { number: 1 } })).toThrow(/`base` is missing/);
  });
});
