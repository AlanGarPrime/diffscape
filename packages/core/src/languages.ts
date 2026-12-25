import { posix } from "node:path";
import type { FileAnalysis, LanguageAdapter } from "./language.js";
import type { Snapshot } from "./snapshot.js";
import { typescript } from "./typescript/adapter.js";

/** Every supported language. A new one needs its adapter here and nothing else in the analysis. */
const ADAPTERS: readonly LanguageAdapter[] = [typescript];

const BY_EXTENSION = new Map<string, { adapter: LanguageAdapter; language: string }>(
  ADAPTERS.flatMap((adapter) => Object.entries(adapter.extensions).map(([ext, language]) => [ext, { adapter, language }] as const)),
);

function entryOf(path: string): { adapter: LanguageAdapter; language: string } | undefined {
  return BY_EXTENSION.get(posix.extname(path).toLowerCase());
}

/** The adapter for a source file; undefined for files outside dependency analysis. */
export function adapterFor(path: string): LanguageAdapter | undefined {
  return entryOf(path)?.adapter;
}

/** Language id of a source file, e.g. `typescript`; undefined for files outside dependency analysis. */
export function languageOf(path: string): string | undefined {
  return entryOf(path)?.language;
}

/** Files whose contents the analysis needs: sources and the configs that steer it. */
export function needsContent(path: string): boolean {
  return entryOf(path) !== undefined || ADAPTERS.some((adapter) => adapter.isConfig(path));
}

export function isTestFile(path: string): boolean {
  return adapterFor(path)?.isTest(path) ?? false;
}

/** Imports and exports of every source file of a commit, whatever its language. */
export function analyzeSnapshot(snapshot: Snapshot): Map<string, FileAnalysis> {
  return new Map(ADAPTERS.flatMap((adapter) => [...adapter.analyze(snapshot)]));
}
