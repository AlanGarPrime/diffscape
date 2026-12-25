import type { SymbolUsage } from "@diffscape/schema";
import type { WantedSymbol } from "./language.js";

const MAX_LINES_PER_SYMBOL = 20;
const MAX_LINE_LENGTH = 200;

/** The map's form of "this file uses the symbol on these lines"; undefined when there are none. */
export function usageAt(entry: WantedSymbol, lines: Iterable<number>, text: string): SymbolUsage | undefined {
  const sorted = [...lines].sort((a, b) => a - b);
  if (sorted.length === 0) return undefined;
  const source = text.split(/\r?\n/);
  const usage: SymbolUsage = {
    from: entry.from,
    symbol: entry.symbol,
    lines: sorted.slice(0, MAX_LINES_PER_SYMBOL).map((line) => ({ line, text: clip((source[line - 1] ?? "").trim()) })),
  };
  if (sorted.length > MAX_LINES_PER_SYMBOL) usage.more = sorted.length - MAX_LINES_PER_SYMBOL;
  return usage;
}

function clip(text: string): string {
  return text.length <= MAX_LINE_LENGTH ? text : `${text.slice(0, MAX_LINE_LENGTH - 1)}…`;
}
