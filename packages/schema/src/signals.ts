import { plural } from "./queries.js";
import type { PrMap, ReviewSignal } from "./types.js";

/** A signal ready to show. Plain text: paths and names come from other people's code. */
export interface SignalText {
  kind: ReviewSignal["kind"];
  /** `risk`: likely a mistake. `note`: worth knowing where to look. */
  level: "risk" | "note";
  /** The file it is about. */
  path: string;
  title: string;
  text: string;
}

const LISTED = 5;

/** The map's review signals in words, risks first. Skips kinds this version does not know. */
export function reviewSignals(map: PrMap): SignalText[] {
  const titleOf = (id: string): string => map.modules?.find((module) => module.id === id)?.title ?? id;
  const texts = (map.signals ?? []).flatMap((signal): SignalText[] => {
    const { kind, path } = signal;
    switch (kind) {
      case "removed-export-used": {
        const { symbol, users } = signal;
        const uses = users.length === 1 ? "1 file still uses it" : `${users.length} files still use it`;
        return [{ kind, path, level: "risk", title: "Removed, but still used", text: `${symbol} was removed, but ${uses}: ${list(users)}` }];
      }
      case "tests-unchanged":
        return [{ kind, path, level: "note", title: "Tests did not change", text: `Exported code changed, its tests did not: ${list(signal.tests)}` }];
      case "widely-used":
        return [
          { kind, path, level: "note", title: "Widely used", text: `${plural(signal.dependents, "file")} import this one; changed here: ${list(signal.symbols)}` },
        ];
      case "module-dependency":
        return [
          {
            kind,
            path,
            level: "note",
            title: "New dependency between modules",
            text: `${titleOf(signal.from)} now depends on ${titleOf(signal.to)}: imports ${signal.target}`,
          },
        ];
      default:
        return [];
    }
  });
  return texts.sort((a, b) => Number(a.level === "note") - Number(b.level === "note"));
}

function list(items: readonly string[]): string {
  const shown = items.slice(0, LISTED).join(", ");
  return items.length > LISTED ? `${shown} and ${items.length - LISTED} more` : shown;
}
