import { describe, expect, it } from "vitest";
import {
  IntentBlockError,
  applyIntent,
  countIntentBlocks,
  encodeIntentBlock,
  extractIntentBlock,
  upsertIntentBlock,
} from "./intent-block.js";
import type { PrIntent, PrMap } from "./schema.js";

const intent: PrIntent = {
  schema: 1,
  headSha: "1911357",
  summary: "Reworks token refresh.",
  groups: [
    {
      id: "token",
      title: "Token refresh",
      rationale: "Read token.ts first.",
      files: ["src/auth/token.ts", "src/auth/session.ts"],
      order: 1,
    },
    { id: "routes", title: "API routes", files: ["src/api/routes.ts"], order: 2 },
  ],
};

describe("intent block", () => {
  it("round-trips through a PR description", () => {
    const body = upsertIntentBlock("## Summary\n\nSome text.", intent);
    expect(body.startsWith("## Summary\n\nSome text.\n\n<!-- diffscape:intent\n")).toBe(true);
    expect(extractIntentBlock(body)).toEqual(intent);
  });

  it("returns undefined when the description has no block", () => {
    expect(extractIntentBlock("Just a description")).toBeUndefined();
    expect(extractIntentBlock(null)).toBeUndefined();
  });

  it("cannot be closed early by `-->` inside the content", () => {
    const tricky: PrIntent = {
      schema: 1,
      groups: [{ id: "x", title: "a --> b --- c", files: ["a.ts"], order: 1 }],
    };
    const block = encodeIntentBlock(tricky);
    expect(block.indexOf("-->")).toBe(block.length - 3);
    expect(extractIntentBlock(`before\n${block}\nafter`)).toEqual(tricky);
  });

  it("replaces an existing block and keeps the rest of the description", () => {
    const first = upsertIntentBlock("Intro", intent);
    const updated: PrIntent = { ...intent, summary: "Second run $& $1" };
    const second = upsertIntentBlock(`${first}\nFooter`, updated);
    expect(second.match(/diffscape:intent/g)).toHaveLength(1);
    expect(second.startsWith("Intro\n\n")).toBe(true);
    expect(second.endsWith("Footer")).toBe(true);
    expect(extractIntentBlock(second)?.summary).toBe("Second run $& $1");
  });

  it("takes the last of several blocks and writes back only one", () => {
    const old: PrIntent = { ...intent, summary: "Old" };
    const pasted = `Intro\n\n${encodeIntentBlock(old)}\n\nMiddle\n\n${encodeIntentBlock(intent)}\n`;
    expect(countIntentBlocks(pasted)).toBe(2);
    expect(extractIntentBlock(pasted)?.summary).toBe("Reworks token refresh.");

    const rewritten = upsertIntentBlock(pasted, { ...intent, summary: "Third" });
    expect(countIntentBlocks(rewritten)).toBe(1);
    expect(rewritten.startsWith("Intro\n\n")).toBe(true);
    expect(rewritten).toContain("Middle");
    expect(extractIntentBlock(rewritten)?.summary).toBe("Third");
    // The pattern is global: reading twice must not depend on an earlier match.
    expect(extractIntentBlock(rewritten)?.summary).toBe("Third");
  });

  it("writes the JSON on one line when asked", () => {
    const block = encodeIntentBlock(intent, { compact: true });
    expect(block.split("\n")).toHaveLength(3);
    expect(extractIntentBlock(block)).toEqual(intent);
  });

  it("reads descriptions saved with Windows line endings", () => {
    const body = upsertIntentBlock("Intro", intent).replace(/\n/g, "\r\n");
    expect(extractIntentBlock(body)).toEqual(intent);
  });

  it("reports a damaged block instead of ignoring it", () => {
    expect(() => extractIntentBlock("<!-- diffscape:intent\n{ not json\n-->")).toThrow(IntentBlockError);
    expect(() =>
      extractIntentBlock('<!-- diffscape:intent\n{"schema": 2, "groups": []}\n-->'),
    ).toThrow(/Unsupported intent schema/);
    expect(() =>
      extractIntentBlock('<!-- diffscape:intent\n{"schema": 1, "groups": [{"id": "a", "title": "A", "files": [], "order": 0}]}\n-->'),
    ).toThrow(/order/);
  });
});

describe("applyIntent", () => {
  const map: PrMap = {
    schema: 1,
    tool: { name: "diffscape", version: "test" },
    repo: { provider: "local" },
    base: { sha: "b".repeat(40) },
    head: { sha: "1911357abcdef".padEnd(40, "0") },
    generatedAt: "2026-12-21T00:00:00.000Z",
    files: [],
    edges: [],
    groups: [],
  };

  it("copies the groups in review order", () => {
    const body = upsertIntentBlock("Text", { ...intent, groups: [...intent.groups].reverse() });
    const { map: result, warning } = applyIntent(map, body);
    expect(warning).toBeUndefined();
    expect(result.groups.map((group) => group.id)).toEqual(["token", "routes"]);
    expect(result.intentStale).toBeUndefined();
  });

  it("flags groups written for another commit", () => {
    const { map: result } = applyIntent(map, upsertIntentBlock("", { ...intent, headSha: "deadbee" }));
    expect(result.intentStale).toBe(true);
  });

  it("leaves the map alone without a block and warns about a damaged one", () => {
    expect(applyIntent(map, "No block here")).toEqual({ map });
    const damaged = applyIntent(map, "<!-- diffscape:intent\n{ nope\n-->");
    expect(damaged.map).toBe(map);
    expect(damaged.warning).toMatch(/^Ignored the diffscape intent block: Intent block is not valid JSON/);
  });
});
