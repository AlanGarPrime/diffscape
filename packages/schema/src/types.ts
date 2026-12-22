/**
 * Data contracts of diffscape.
 *
 * These types describe JSON that leaves this repository: it is written by CI in other
 * projects and read by the renderer, the browser extension and embedded components.
 * Adding optional fields is safe; anything else needs a new schema version
 * (see CLAUDE.md, "Contracts").
 */

/** Version of the PR map document ({@link PrMap}). */
export const PR_MAP_SCHEMA_VERSION = 1;

/** Version of the intent block written into PR descriptions ({@link PrIntent}). */
export const INTENT_SCHEMA_VERSION = 1;

/** How a file changed in the pull request. */
export type ChangeStatus = "added" | "modified" | "deleted" | "renamed";

/**
 * Status of a file on the map.
 * - a {@link ChangeStatus}: the file changed in the PR;
 * - `impacted`: unchanged, but depends on a changed file;
 * - `context`: unchanged, shown only to connect the picture.
 */
export type FileStatus = ChangeStatus | "impacted" | "context";

export type SymbolKind =
  | "function"
  | "class"
  | "component"
  | "hook"
  | "type"
  | "interface"
  | "enum"
  | "variable"
  | "other";

/** An exported symbol whose declaration changed between base and head. */
export interface SymbolChange {
  name: string;
  kind: SymbolKind;
  status: "added" | "modified" | "removed";
  /**
   * For modified symbols: how the definition changed — the declaration plus the private
   * helpers it uses, so a change that only touched a helper is visible too.
   */
  diff?: TextDiff;
}

/** One hunk of a unified diff. */
export interface DiffHunk {
  /** First line and line count on the old side (as in `@@ -oldStart,oldLines`). */
  oldStart: number;
  oldLines: number;
  /** First line and line count on the new side. */
  newStart: number;
  newLines: number;
  /** Text after the `@@` header, usually the enclosing function. */
  section?: string;
  /** Lines prefixed with " " (context), "+" (added), "-" (removed) or "\" (no newline at end). */
  lines: string[];
}

export interface TextDiff {
  hunks: DiffHunk[];
  /** Some hunks or lines were left out to keep the map small. */
  truncated?: boolean;
}

/** The changes of one file, as in the pull request's diff. */
export interface FileDiff extends TextDiff {
  /** Binary file: no text diff. */
  binary?: boolean;
}

/** Where a file uses a symbol that this pull request modified or removed. */
export interface SymbolUsage {
  /** The changed file that exports the symbol. */
  from: string;
  /** Exported name (`default` for default exports). */
  symbol: string;
  /** Lines of this file that reference the symbol, 1-based, with their text. */
  lines: { line: number; text: string }[];
  /** How many more lines reference it but were left out. */
  more?: number;
}

export interface FileNode {
  /** Repository-relative path with forward slashes, e.g. `src/lib/audio/engine.ts`. */
  path: string;
  status: FileStatus;
  /** Path at base, for renamed files. */
  previousPath?: string;
  /** Language id, e.g. `typescript`. Absent for files outside dependency analysis. */
  language?: string;
  /** Id of the module from `.diffscape/modules/` that owns this file. */
  module?: string;
  /** Lines added / removed; only for changed files. */
  additions?: number;
  deletions?: number;
  /** Changed exported symbols; only for changed files of analysed languages. */
  symbols?: SymbolChange[];
  /** For `impacted` files: number of dependency hops to the nearest changed file. */
  impactDepth?: number;
  /** The file's changes; only for changed files, unless diffs were turned off. */
  diff?: FileDiff;
  /** Places where this file uses symbols the PR modified or removed. */
  usages?: SymbolUsage[];
  /** What the diff does not make obvious, from the intent block; only for the few files that need it. */
  note?: string;
}

export type EdgeKind = "import" | "type-import" | "re-export" | "dynamic-import";

/** `from` depends on `to`. Only edges with at least one changed end are kept. */
export interface Edge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** Imported names, when known. `default` and `*` stand for default and namespace imports. */
  names?: string[];
  /**
   * Set when the pull request introduced (`added`) or dropped (`removed`) this dependency
   * in a file that existed before. Absent for unchanged dependencies and for new files.
   */
  change?: "added" | "removed";
}

/** A module of the project, as described in `.diffscape/modules/<id>.md`. */
export interface ModuleSummary {
  id: string;
  title: string;
  /** The first paragraph of the module's description, shortened. */
  description?: string;
  /** What a reviewer of a change in this module must check, from its description. */
  checks?: string[];
}

/**
 * Something the code alone says about where to look, found by CI without an agent. Kinds may
 * be added: readers skip the ones they do not know (`reviewSignals` turns them into words).
 */
export type ReviewSignal =
  /** An export is gone, but these files still use it. */
  | { kind: "removed-export-used"; path: string; symbol: string; users: string[] }
  /** Exported code changed, and none of the tests that cover the file did. */
  | { kind: "tests-unchanged"; path: string; tests: string[] }
  /** Many files import this one directly. */
  | { kind: "widely-used"; path: string; symbols: string[]; dependents: number }
  /** The first import between two modules: `path` in `from` imports `target` in `to`. */
  | { kind: "module-dependency"; path: string; from: string; to: string; target: string };

export type RiskLevel = "low" | "medium" | "high";

/** A group of related changes, reviewed together. Produced by an agent skill. */
export interface ReviewGroup {
  id: string;
  title: string;
  /** Why these changes belong together / what to look for. */
  rationale?: string;
  /** Paths of the files in this group. */
  files: string[];
  /** Suggested review order, starting at 1. */
  order: number;
  /** How much could go wrong here, in the agent's judgement. */
  risk?: RiskLevel;
  /** Concrete things to verify, one per entry. */
  checks?: string[];
}

export interface CommitRef {
  /** Branch or ref name, when known. */
  ref?: string;
  sha: string;
}

/** The change map of one pull request at one head commit. */
export interface PrMap {
  schema: typeof PR_MAP_SCHEMA_VERSION;
  tool: { name: "diffscape"; version: string };
  repo: {
    provider: "github" | "gitlab" | "bitbucket" | "local";
    owner?: string;
    name?: string;
    /** Web address of a self-hosted server, e.g. `https://git.example.com`; absent for the public hosts. */
    webUrl?: string;
  };
  pr?: { number: number; title?: string; url?: string };
  /** Compared like a PR diff: changes on `head` since its merge base with `base`. */
  base: CommitRef;
  head: CommitRef;
  /** ISO 8601 timestamp. */
  generatedAt: string;
  files: FileNode[];
  edges: Edge[];
  /** Review groups from the intent block; empty when the PR has none. */
  groups: ReviewGroup[];
  /** What the PR does, in a few sentences, from the intent block. */
  summary?: string;
  /**
   * The modules files on the map belong to (`FileNode.module`), from `.diffscape/modules/` at
   * the head commit. Absent when the repository describes no modules.
   */
  modules?: ModuleSummary[];
  /** Where to look, found by CI. Absent in maps made before diffscape 0.5. */
  signals?: ReviewSignal[];
  /** Set when the intent block was written for an older head commit. */
  intentStale?: boolean;
}

/**
 * Dependency graph of a whole project at one commit (`diffscape index`).
 * Debugging and skill aid — NOT a versioned contract yet; its shape may change.
 */
export interface ProjectIndex {
  sha: string;
  files: { path: string; language?: string; exports?: { name: string; kind: SymbolKind }[] }[];
  edges: Edge[];
}

/** A module file, `.diffscape/modules/<id>.md`. */
export interface ModuleDefinition {
  id: string;
  title: string;
  /** Glob patterns, repository-relative. */
  paths: string[];
  /** The Markdown after the front matter. */
  description: string;
  /** The file it came from. */
  source: string;
}

/**
 * How the files of a commit fall into modules (`diffscape modules --json`).
 * Like {@link ProjectIndex}, NOT a versioned contract yet.
 */
export interface ModuleReport {
  /** Commit whose files were assigned. */
  sha: string;
  modules: {
    module: ModuleDefinition;
    files: string[];
    /** Patterns that match no file of the commit: usually a typo or a moved folder. */
    unmatched: string[];
  }[];
  /** Files no module claims. */
  unassigned: string[];
  /** Files several modules match; the most specific pattern decided. */
  overlaps: { path: string; module: string; pattern: string; others: string[] }[];
  /**
   * Imports between parts of the project, counted: a part is a module id, or for files no
   * module claims, their folder (`src/components/`, `./` for the root).
   */
  dependencies: { from: string; to: string; count: number }[];
  problems: string[];
}

/** Semantic layer written by the `diffscape:pr` skill into the PR description. */
export interface PrIntent {
  schema: typeof INTENT_SCHEMA_VERSION;
  /** Head commit the intent was computed for. */
  headSha?: string;
  /** One-paragraph summary of what the PR does. */
  summary?: string;
  groups: ReviewGroup[];
  /** Notes on the few files whose diff does not explain itself; become `FileNode.note`. */
  notes?: { file: string; text: string }[];
}
