import { describe, expect, it } from "vitest";
import { findUsages } from "./usages.js";

const SOURCE = [
  'import { clamp as fit, other } from "./math";', // 1
  'import * as engine from "./engine";', //            2
  'import Button from "./Button";', //                 3
  "", //                                               4
  "export function View() {", //                       5
  "  const value = fit(2, 0, 1);", //                  6
  "  const config = { fit: true, other };", //         7
  "  engine.start(); engine.stop();", //               8
  "  const meta = engine.version;", //                 9
  "  return <Button label={String(value)} />;", //     10
  "}", //                                              11
  "type T = typeof fit;", //                           12
].join("\n");

describe("findUsages", () => {
  it("finds references under local names, namespaces and JSX, but not the imports or member names", () => {
    const usages = findUsages("src/View.tsx", SOURCE, [
      { from: "src/math.ts", symbol: "clamp", local: "fit", namespace: false },
      { from: "src/engine.ts", symbol: "start", local: "engine", namespace: true },
      { from: "src/engine.ts", symbol: "version", local: "engine", namespace: true },
      { from: "src/Button.tsx", symbol: "default", local: "Button", namespace: false },
      { from: "src/math.ts", symbol: "unused", local: "nothing", namespace: false },
    ]);
    expect(usages).toEqual([
      {
        from: "src/math.ts",
        symbol: "clamp",
        lines: [
          { line: 6, text: "const value = fit(2, 0, 1);" },
          { line: 12, text: "type T = typeof fit;" },
        ],
      },
      { from: "src/engine.ts", symbol: "start", lines: [{ line: 8, text: "engine.start(); engine.stop();" }] },
      { from: "src/engine.ts", symbol: "version", lines: [{ line: 9, text: "const meta = engine.version;" }] },
      { from: "src/Button.tsx", symbol: "default", lines: [{ line: 10, text: "return <Button label={String(value)} />;" }] },
    ]);
  });

  it("caps long lists", () => {
    const text = ['import { a } from "./a";', ...Array.from({ length: 25 }, (_, index) => `a(${index});`)].join("\n");
    const [usage] = findUsages("x.ts", text, [{ from: "a.ts", symbol: "a", local: "a", namespace: false }]);
    expect(usage!.lines).toHaveLength(20);
    expect(usage!.more).toBe(5);
  });
});
