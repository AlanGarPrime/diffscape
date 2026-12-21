import { describe, expect, it } from "vitest";
import {
  IntentBlockError,
  encodeIntentBlock,
  extractIntentBlock,
  upsertIntentBlock,
} from "./intent-block.js";
import type { PrIntent } from "./schema.js";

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
    expect(body.startsWith("## Summary\n\nSome text.\n\n<!-- pr-atlas:intent\n")).toBe(true);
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
    expect(second.match(/pr-atlas:intent/g)).toHaveLength(1);
    expect(second.startsWith("Intro\n\n")).toBe(true);
    expect(second.endsWith("Footer")).toBe(true);
    expect(extractIntentBlock(second)?.summary).toBe("Second run $& $1");
  });

  it("reads descriptions saved with Windows line endings", () => {
    const body = upsertIntentBlock("Intro", intent).replace(/\n/g, "\r\n");
    expect(extractIntentBlock(body)).toEqual(intent);
  });

  it("reports a damaged block instead of ignoring it", () => {
    expect(() => extractIntentBlock("<!-- pr-atlas:intent\n{ not json\n-->")).toThrow(IntentBlockError);
    expect(() =>
      extractIntentBlock('<!-- pr-atlas:intent\n{"schema": 2, "groups": []}\n-->'),
    ).toThrow(/Unsupported intent schema/);
    expect(() =>
      extractIntentBlock('<!-- pr-atlas:intent\n{"schema": 1, "groups": [{"id": "a", "title": "A", "files": [], "order": 0}]}\n-->'),
    ).toThrow(/order/);
  });
});
