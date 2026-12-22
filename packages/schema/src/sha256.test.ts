import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { sha256 } from "./sha256.js";

it("matches node:crypto, at block boundaries and beyond ASCII", () => {
  for (const text of ["", "src/a.ts", "a".repeat(55), "a".repeat(56), "a".repeat(63), "a".repeat(64), "a".repeat(200), "src/тест/файл 🎧.ts"]) {
    expect(sha256(text)).toBe(createHash("sha256").update(text).digest("hex"));
  }
});
