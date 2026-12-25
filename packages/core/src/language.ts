import type { EdgeKind, SymbolKind, SymbolUsage } from "@diffscape/schema";
import type { Snapshot } from "./snapshot.js";

/**
 * What the analysis has to know about a programming language. An adapter answers two questions
 * about the files of one commit: what does a file depend on, and what does it offer to others.
 * Comparing commits, impact, signals and viewers work on the answers and know no language.
 *
 * An adapter that is not sure leaves a dependency out: a missing edge is a gap, a wrong one
 * teaches reviewers to distrust the map.
 */
export interface LanguageAdapter {
  /** Language id by file extension (lower case, with the dot), e.g. `{ ".ts": "typescript" }`. */
  readonly extensions: Readonly<Record<string, string>>;
  /** Files that are not sources but steer the analysis: `tsconfig.json`, `*.csproj`. */
  isConfig(path: string): boolean;
  /** Whether a source file holds tests, by the language's conventions. */
  isTest(path: string): boolean;
  /** Tests that belong to a file by their name alone, such as `engine.test.ts` next to `engine.ts`. */
  testsOf(path: string, files: ReadonlySet<string>): string[];
  /** Imports and exports of every source file of this language in the snapshot. */
  analyze(snapshot: Snapshot): Map<string, FileAnalysis>;
  /** Lines of a file that use the wanted symbols, without the import statements themselves. */
  findUsages(path: string, text: string, wanted: readonly WantedSymbol[]): SymbolUsage[];
}

export interface FileAnalysis {
  path: string;
  language: string;
  imports: ImportRef[];
  exports: ExportedSymbol[];
}

export interface ImportRef {
  /** Repository path of the imported file. */
  to: string;
  kind: EdgeKind;
  names: string[];
  /** Local names the import binds: `import { a as b }` → { imported: "a", local: "b" }; namespaces use "*". */
  bindings: ImportBinding[];
  /**
   * What this file passes on from there: `export { a as b } from` → { imported: "a", exported:
   * "b" }; `export * from` → "*", "*"; `export * as ns from` → "*", "ns".
   */
  reExports?: ReExport[];
}

export interface ReExport {
  imported: string;
  exported: string;
}

export interface ImportBinding {
  imported: string;
  local: string;
}

export interface ExportedSymbol {
  name: string;
  kind: SymbolKind;
  /** Fingerprint of the declaration's tokens; ignores comments and formatting. */
  hash: string;
  /** Source of the definition: the declaration, then the private helpers it uses. */
  text: string;
}

/** A symbol to look for in a file, under the local name the file imported it as. */
export interface WantedSymbol {
  /** File that exports the symbol. */
  from: string;
  /** Exported name. */
  symbol: string;
  /** Local name in this file: the binding, or the namespace for `import * as ns`. */
  local: string;
  /** `local` is a namespace: look for `local.<member>`. */
  namespace: boolean;
  /** The symbol's name in the namespace, when a re-export renamed it. Default: `symbol`. */
  member?: string;
}
