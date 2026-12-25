import { diffLineCount, diffLines, limitDiff, parsePatch } from "./diff.js";
import { Git, GitError, type DiffEntry } from "./git.js";
import { loadGraph, type ProjectGraph } from "./graph.js";
import { ModuleIndex, moduleSummary, readModulesAt } from "./modules.js";
import { parseRemote } from "./remote.js";
import {
  PR_MAP_SCHEMA_VERSION,
  isChanged,
  type Edge,
  type FileDiff,
  type FileNode,
  type FileStatus,
  type PrMap,
  type SymbolChange,
} from "@diffscape/schema";
import type { ExportedSymbol, ImportRef, WantedSymbol } from "./language.js";
import { adapterFor, languageOf } from "./languages.js";
import { ReExports, type ExportOrigin } from "./reexports.js";
import { findSignals } from "./signals.js";

/** Most diff lines kept for one file; the rest is on the code host. */
export const MAX_FILE_DIFF_LINES = 400;
/** Default for {@link BuildPrMapOptions.maxDiffLines}. */
export const DEFAULT_MAX_DIFF_LINES = 6000;
/** Most lines of one symbol's definition diff. */
const MAX_SYMBOL_DIFF_LINES = 120;
const LOCKFILES = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb"]);

export interface BuildPrMapOptions {
  /** Any directory inside the repository. */
  cwd: string;
  /** Target branch of the PR. Default: the first of origin/HEAD, origin/main, main, origin/master, master. */
  base?: string;
  /** Default: HEAD. */
  head?: string;
  /**
   * How many hops of unchanged importers to show as impacted. Default 1; 0 turns it off.
   * Files that get a changed symbol through re-exporting files (`index.ts`) are shown even when
   * they are further away, together with the files in between.
   */
  impactDepth?: number;
  /** Also show unchanged files that changed files depend on. Default false. */
  includeDependencies?: boolean;
  /**
   * Include the changes themselves: file diffs, symbol diffs, usages of changed symbols.
   * Default true. Without them the map is smaller but the viewer can only link to the host.
   */
  diffs?: boolean;
  /** Most diff lines in the whole map (sources first, lockfiles last). Default 6000. */
  maxDiffLines?: number;
  pr?: PrMap["pr"];
  /** Version of the tool that produced the map. */
  toolVersion: string;
  now?: Date;
  /** Problems that do not stop the map, such as an unreadable module file. */
  onWarning?: (message: string) => void;
}

const DEFAULT_BASES = ["origin/HEAD", "origin/main", "main", "origin/master", "master"];

/**
 * Builds the change map of a pull request: what changed from the merge base of `base` and
 * `head` to `head`, like the diff a PR shows.
 */
export async function buildPrMap(options: BuildPrMapOptions): Promise<PrMap> {
  const git = new Git(await new Git(options.cwd).topLevel());
  const baseRef = options.base ?? (await findDefaultBase(git));
  const headRef = options.head ?? "HEAD";
  // One at a time: a failed lookup must not leave a sibling git process running.
  const baseTip = await git.resolve(baseRef);
  const headSha = await git.resolve(headRef);
  const mergeBase = await git.mergeBase(baseTip, headSha);

  const withDiffs = options.diffs ?? true;
  const [diff, patch, baseGraph, headGraph, remote] = await Promise.all([
    git.diff(mergeBase, headSha),
    withDiffs ? git.patch(mergeBase, headSha) : Promise.resolve(undefined),
    loadGraph(git, mergeBase),
    loadGraph(git, headSha),
    git.remoteUrl(),
  ]);
  const { files, edges } = computeChangeMap(diff, baseGraph, headGraph, {
    impactDepth: options.impactDepth ?? 1,
    includeDependencies: options.includeDependencies ?? false,
    ...(patch === undefined
      ? { details: false }
      : { details: true, fileDiffs: fileDiffs(diff, patch, options.maxDiffLines ?? DEFAULT_MAX_DIFF_LINES) }),
  });

  const map: PrMap = {
    schema: PR_MAP_SCHEMA_VERSION,
    tool: { name: "diffscape", version: options.toolVersion },
    repo: parseRemote(remote),
    base: { ref: baseRef, sha: mergeBase },
    head: { ref: headRef, sha: headSha },
    generatedAt: (options.now ?? new Date()).toISOString(),
    files,
    edges,
    groups: [],
  };
  if (options.pr) map.pr = options.pr;

  // Modules as the head commit describes them.
  const { modules, problems } = await readModulesAt(git, headSha, headGraph.files);
  for (const problem of problems) options.onWarning?.(`module description ignored: ${problem}`);
  const index = modules.length > 0 ? new ModuleIndex(modules) : undefined;
  map.signals = findSignals(map, baseGraph, headGraph, index);
  if (index) {
    const used = new Set<string>();
    for (const file of files) {
      const module = index.moduleOf(file.path);
      if (!module) continue;
      file.module = module.id;
      used.add(module.id);
    }
    // Both ends of a new dependency need their titles, even when one is not on the map.
    for (const signal of map.signals) if (signal.kind === "module-dependency") used.add(signal.from).add(signal.to);
    map.modules = modules.filter((module) => used.has(module.id)).map(moduleSummary);
  }
  return map;
}

async function findDefaultBase(git: Git): Promise<string> {
  for (const candidate of DEFAULT_BASES) {
    if (await git.refExists(candidate)) return candidate;
  }
  throw new GitError(`No base branch found (tried ${DEFAULT_BASES.join(", ")}); pass one explicitly`);
}

/**
 * Diffs of the changed files by path, within the line budget: analysed sources first, other
 * files next, lockfiles last; each file capped at {@link MAX_FILE_DIFF_LINES}.
 */
function fileDiffs(entries: readonly DiffEntry[], patch: string, maxLines: number): Map<string, FileDiff> {
  const sections = parsePatch(patch);
  const result = new Map<string, FileDiff>();
  // git prints the patch in the same order as --name-status; if that ever differs, skip diffs
  // rather than attach them to the wrong files.
  if (sections.length !== entries.length) return result;

  const rank = (path: string): number =>
    languageOf(path) ? 0 : LOCKFILES.has(path.slice(path.lastIndexOf("/") + 1)) ? 2 : 1;
  const order = entries
    .map((entry, index) => ({ entry, section: sections[index]! }))
    .sort((a, b) => rank(a.entry.path) - rank(b.entry.path) || a.entry.path.localeCompare(b.entry.path));

  let budget = maxLines;
  for (const { entry, section } of order) {
    if (section.binary) {
      result.set(entry.path, { hunks: [], binary: true });
      continue;
    }
    const limited = limitDiff(section, Math.min(MAX_FILE_DIFF_LINES, Math.max(0, budget)));
    budget -= diffLineCount(limited);
    result.set(entry.path, limited);
  }
  return result;
}

export interface ChangeMapOptions {
  impactDepth: number;
  includeDependencies: boolean;
  /** Add symbol diffs and usages of changed symbols. */
  details?: boolean;
  /** File diffs by path (already limited). */
  fileDiffs?: ReadonlyMap<string, FileDiff>;
}

/** The file and edge part of a PR map, from a diff and the graphs of both sides. */
export function computeChangeMap(
  diff: readonly DiffEntry[],
  baseGraph: ProjectGraph,
  headGraph: ProjectGraph,
  options: ChangeMapOptions,
): { files: FileNode[]; edges: Edge[] } {
  const nodes = new Map<string, FileNode>();
  const deleted = new Set<string>();
  const renamedTo = new Map<string, string>();
  for (const entry of diff) {
    if (entry.status === "deleted") deleted.add(entry.path);
    if (entry.status === "renamed" && entry.previousPath) renamedTo.set(entry.previousPath, entry.path);
  }
  /** Where a base path lives at head. */
  const toHead = (path: string): string => renamedTo.get(path) ?? path;

  const addNode = (path: string, status: FileStatus, extra: Partial<FileNode> = {}): FileNode => {
    const node: FileNode = { path, status, ...extra };
    const language = languageOf(path);
    if (language && node.language === undefined) node.language = language;
    nodes.set(path, node);
    return node;
  };

  const lost = new LostImports(baseGraph, headGraph, toHead);
  const baseExports = new ReExports(baseGraph);
  const headExports = new ReExports(headGraph);

  // Changed files, with their changed exported symbols.
  for (const entry of diff) {
    const node = addNode(entry.path, entry.status);
    if (entry.previousPath) node.previousPath = entry.previousPath;
    if (entry.additions !== undefined) node.additions = entry.additions;
    if (entry.deletions !== undefined) node.deletions = entry.deletions;
    const basePath = entry.status === "added" ? undefined : (entry.previousPath ?? entry.path);
    const before = basePath === undefined ? undefined : baseGraph.analyses.get(basePath);
    const after = entry.status === "deleted" ? undefined : headGraph.analyses.get(entry.path);
    if (before || after) {
      const symbols = diffSymbols(before?.exports ?? [], after?.exports ?? [], options.details ?? false).filter(
        // `export { a } from` that became `export * from` (or back) still exports `a`.
        ({ name, status }) =>
          !(status === "removed" && after && headExports.exportsOf(entry.path).has(name)) &&
          !(status === "added" && basePath !== undefined && baseExports.exportsOf(basePath).has(name)),
      );
      if (symbols.length > 0) node.symbols = symbols;
    }
    const fileDiff = options.fileDiffs?.get(entry.path);
    if (fileDiff) node.diff = fileDiff;
  }

  // Unchanged files that depend on changed ones, hop by hop.
  const importersOf = (path: string): string[] => {
    const importers = new Set<string>();
    for (const edge of headGraph.incoming.get(path) ?? []) importers.add(edge.from);
    if (deleted.has(path)) {
      for (const edge of baseGraph.incoming.get(path) ?? []) {
        const from = toHead(edge.from);
        if (headGraph.files.has(from) && lost.isBroken(edge)) importers.add(from);
      }
    }
    return [...importers].sort();
  };
  let frontier = diff.map((entry) => entry.path);
  for (let depth = 1; depth <= options.impactDepth; depth++) {
    const next: string[] = [];
    for (const path of frontier) {
      for (const importer of importersOf(path)) {
        if (nodes.has(importer)) continue;
        addNode(importer, "impacted", { impactDepth: depth });
        next.push(importer);
      }
    }
    frontier = next;
  }

  const changed = new ChangedSymbols(nodes, baseExports, headExports, headGraph.analyses, toHead);
  if (options.impactDepth > 0) {
    for (const [path, analysis] of headGraph.analyses) {
      if (nodes.has(path)) continue;
      let chain: string[] | undefined;
      for (const ref of analysis.imports) {
        for (const { via } of changed.boundBy(ref)) if (via.length > 0 && (!chain || via.length < chain.length)) chain = via;
      }
      if (!chain && lost.of(path).some((ref) => changed.boundBy(ref).length > 0)) addNode(path, "impacted", { impactDepth: 1 });
      if (!chain) continue;
      // The re-exporting files, nearest to the change first, then the file itself.
      for (const [index, step] of [...chain.toReversed(), path].entries()) {
        if (!nodes.has(step) && headGraph.files.has(step)) addNode(step, "impacted", { impactDepth: index + 1 });
      }
    }
  }

  const edges = new Map<string, Edge>();
  const addEdge = (edge: Edge): void => {
    const key = `${edge.from}\0${edge.to}\0${edge.kind}`;
    if (!edges.has(key)) edges.set(key, edge);
  };
  const ensureContext = (path: string): void => {
    if (!nodes.has(path)) addNode(path, "context");
  };

  // Dependencies a pre-existing file gained or lost in this PR.
  for (const entry of diff) {
    if (entry.status !== "modified" && entry.status !== "renamed") continue;
    const before = new Map<string, Edge>();
    for (const edge of baseGraph.outgoing.get(entry.previousPath ?? entry.path) ?? []) {
      const moved: Edge = { ...edge, from: entry.path, to: toHead(edge.to) };
      before.set(`${moved.to}\0${moved.kind}`, moved);
    }
    const after = new Map<string, Edge>();
    for (const edge of headGraph.outgoing.get(entry.path) ?? []) after.set(`${edge.to}\0${edge.kind}`, edge);

    for (const [key, edge] of after) {
      if (before.has(key)) continue;
      ensureContext(edge.to);
      addEdge({ ...edge, change: "added" });
    }
    for (const [key, edge] of before) {
      if (after.has(key)) continue;
      if (!nodes.has(edge.to) && !headGraph.files.has(edge.to)) continue;
      ensureContext(edge.to);
      addEdge({ ...edge, change: "removed" });
    }
  }

  if (options.includeDependencies) {
    for (const entry of diff) {
      if (entry.status === "deleted") continue;
      for (const edge of headGraph.outgoing.get(entry.path) ?? []) ensureContext(edge.to);
    }
  }

  // Current dependencies between files on the map.
  for (const node of [...nodes.values()]) {
    if (node.status === "deleted") continue;
    for (const edge of headGraph.outgoing.get(node.path) ?? []) {
      const target = nodes.get(edge.to);
      if (target && keepEdge(node, target)) addEdge(edge);
    }
  }

  // Files that still pointed at a deleted file before the PR.
  for (const path of deleted) {
    for (const edge of baseGraph.incoming.get(path) ?? []) {
      const from = toHead(edge.from);
      const source = nodes.get(from);
      if (!source || source.status === "deleted" || !lost.isBroken(edge)) continue;
      addEdge({ ...edge, from });
    }
  }
  // Unchanged files that use something a changed file no longer has.
  for (const node of nodes.values()) {
    if (isChanged(node.status)) continue;
    for (const ref of lost.of(node.path)) {
      if (changed.boundBy(ref).length > 0) addEdge({ from: node.path, to: ref.to, kind: ref.kind, names: ref.names });
    }
  }

  if (options.details) addUsages(nodes, deleted, baseGraph, headGraph, changed, lost);

  return {
    files: [...nodes.values()].sort((a, b) => a.path.localeCompare(b.path)),
    edges: [...edges.values()].sort(
      (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.kind.localeCompare(b.kind),
    ),
  };
}

function keepEdge(from: FileNode, to: FileNode): boolean {
  if (isChanged(from.status) || isChanged(to.status)) return true;
  // Chains of impact: a file two hops away points at the one a hop away.
  return (
    from.status === "impacted" && to.status === "impacted" && (to.impactDepth ?? 0) < (from.impactDepth ?? 0)
  );
}

/**
 * Imports that worked at base and lead nowhere at head, though the importing file is the same.
 *
 * Where the import statement names the file (TypeScript), an import of a deleted file is
 * broken as it stands. Where the analysis derived the import from the uses (bindings with
 * lines), a use may simply resolve to another file now: a class that moved is not a class that
 * is gone. So a use counts as lost only if nothing at head answers to its name on its line.
 */
class LostImports {
  private readonly known = new Map<string, readonly ImportRef[]>();

  constructor(
    private readonly base: ProjectGraph,
    private readonly head: ProjectGraph,
    /** Where a base path lives at head. */
    private readonly toHead: (path: string) => string,
  ) {}

  /** Lost uses of a file (by its path at head), as imports of the files that had the symbols. */
  of(path: string): readonly ImportRef[] {
    let result = this.known.get(path);
    if (!result) this.known.set(path, (result = this.find(path)));
    return result;
  }

  /** Whether an edge of the base graph to a deleted file still has a use behind it. */
  isBroken(edge: Edge): boolean {
    const derived = this.base.analyses
      .get(edge.from)
      ?.imports.some((ref) => ref.to === edge.to && ref.bindings.some(({ lines }) => lines !== undefined));
    return !derived || this.of(edge.from).some((ref) => ref.to === this.toHead(edge.to));
  }

  private find(path: string): ImportRef[] {
    const before = this.base.analyses.get(path)?.imports.filter((ref) => ref.bindings.some(({ lines }) => lines !== undefined));
    if (!before?.length || this.base.contents.get(path) !== this.head.contents.get(path)) return [];
    const key = (name: string, line: number): string => `${name.slice(name.lastIndexOf(".") + 1)}:${line}`;
    const now = new Set<string>();
    for (const { bindings } of this.head.analyses.get(path)?.imports ?? []) {
      for (const { imported, lines = [] } of bindings) for (const line of lines) now.add(key(imported, line));
    }
    return before.flatMap((ref) => {
      const bindings = ref.bindings.flatMap((binding) => {
        const lines = (binding.lines ?? []).filter((line) => !now.has(key(binding.imported, line)));
        return lines.length > 0 ? [{ ...binding, lines }] : [];
      });
      return bindings.length > 0 ? [{ ...ref, to: this.toHead(ref.to), names: bindings.map(({ imported }) => imported), bindings }] : [];
    });
  }
}

/** The symbols changed files modified or removed, and which of them an import binds. */
class ChangedSymbols {
  private readonly names = new Map<string, Set<string>>();

  constructor(
    nodes: ReadonlyMap<string, FileNode>,
    private readonly base: ReExports,
    private readonly head: ReExports,
    private readonly analyses: ProjectGraph["analyses"],
    /** Where a base path lives at head. */
    private readonly toHead: (path: string) => string,
  ) {
    for (const node of nodes.values()) {
      const names = node.symbols?.filter((symbol) => symbol.status !== "added").map((symbol) => symbol.name);
      if (names?.length) this.names.set(node.path, new Set(names));
    }
  }

  /**
   * Changed symbols an import makes available: directly, through re-exporting files, or through
   * a symbol they stand in for (a method called by way of its interface).
   */
  boundBy(ref: ImportRef): (WantedSymbol & { via: string[] })[] {
    if (this.names.size === 0) return [];
    const found: (WantedSymbol & { via: string[] })[] = [];
    for (const { imported, local, lines, exactLines } of ref.bindings) {
      const at = lines ? { lines } : {};
      const exports = this.exportsOf(ref.to);
      if (imported === "*") {
        for (const [member, origin] of exports) {
          if (!this.names.get(origin.from)?.has(origin.symbol)) continue;
          found.push({ from: origin.from, symbol: origin.symbol, local, namespace: true, member, via: origin.via });
        }
        continue;
      }
      const origin = exports.get(imported);
      if (!origin) {
        // Removed from a renamed file: neither side knows the name under the new path.
        if (this.names.get(ref.to)?.has(imported)) found.push({ from: ref.to, symbol: imported, local, namespace: false, via: [], ...at });
        continue;
      }
      if (origin.symbol === "*") {
        for (const symbol of this.names.get(origin.from) ?? []) {
          found.push({ from: origin.from, symbol, local, namespace: true, via: origin.via });
        }
      } else if (this.names.get(origin.from)?.has(origin.symbol)) {
        found.push({ from: origin.from, symbol: origin.symbol, local, namespace: false, via: origin.via, ...at });
      }
      // Only what stands in at head: an implementation that is gone was replaced by another.
      const loose = lines?.filter((line) => !exactLines?.includes(line));
      if (loose?.length === 0) continue;
      for (const { file, symbol } of this.analyses.get(origin.from)?.standIns?.get(origin.symbol) ?? []) {
        if (!this.names.get(file)?.has(symbol)) continue;
        const via = file === origin.from ? origin.via : [...origin.via, origin.from];
        found.push({ from: file, symbol, local, namespace: false, via, ...(loose ? { lines: loose } : {}) });
      }
    }
    return found;
  }

  /**
   * Exports at head. Where head has no definition for a name, base tells where it was: that
   * is a removed symbol somebody may still import. A name that merely moved keeps its new
   * origin, so its users do not count as users of something removed.
   */
  private exportsOf(path: string): Map<string, ExportOrigin> {
    const result = new Map(this.head.exportsOf(path));
    for (const [name, origin] of this.base.exportsOf(path)) {
      const now = result.get(name);
      if (now && !now.dangling) continue;
      result.set(name, { ...origin, from: this.toHead(origin.from), via: origin.via.map(this.toHead) });
    }
    return result;
  }
}

/**
 * For every file on the map, the lines where it uses a symbol that a changed file modified
 * or removed — so a reviewer sees what to check in files the PR did not touch.
 */
function addUsages(
  nodes: ReadonlyMap<string, FileNode>,
  deleted: ReadonlySet<string>,
  baseGraph: ProjectGraph,
  headGraph: ProjectGraph,
  changed: ChangedSymbols,
  lost: LostImports,
): void {
  for (const node of nodes.values()) {
    if (node.status === "deleted") continue;
    const text = headGraph.contents.get(node.path);
    const adapter = adapterFor(node.path);
    if (text === undefined || !adapter) continue;

    const refs = [...(headGraph.analyses.get(node.path)?.imports ?? [])];
    // An unchanged file importing a deleted one: its import only resolves at base.
    if (!isChanged(node.status)) {
      const named = (ref: ImportRef): boolean => ref.bindings.every(({ lines }) => lines === undefined);
      refs.push(...(baseGraph.analyses.get(node.path)?.imports ?? []).filter((ref) => deleted.has(ref.to) && named(ref)), ...lost.of(node.path));
    }
    const wanted = new Map<string, WantedSymbol>();
    for (const entry of refs.flatMap((ref) => changed.boundBy(ref))) {
      wanted.set(`${entry.from}\0${entry.symbol}\0${entry.local}\0${entry.member ?? ""}`, entry);
    }

    const usages = adapter.findUsages(node.path, text, [...wanted.values()]);
    if (usages.length > 0) node.usages = usages;
  }
}

function diffSymbols(
  before: readonly ExportedSymbol[],
  after: readonly ExportedSymbol[],
  withDiffs: boolean,
): SymbolChange[] {
  const previous = new Map(before.map((symbol) => [symbol.name, symbol]));
  const current = new Set(after.map((symbol) => symbol.name));
  const changes: SymbolChange[] = [];
  for (const symbol of after) {
    const old = previous.get(symbol.name);
    if (!old) {
      changes.push({ name: symbol.name, kind: symbol.kind, status: "added" });
    } else if (old.hash !== symbol.hash) {
      const change: SymbolChange = { name: symbol.name, kind: symbol.kind, status: "modified" };
      if (withDiffs) change.diff = limitDiff({ hunks: diffLines(old.text, symbol.text, 2) }, MAX_SYMBOL_DIFF_LINES);
      changes.push(change);
    }
  }
  for (const symbol of before) {
    if (!current.has(symbol.name)) changes.push({ name: symbol.name, kind: symbol.kind, status: "removed" });
  }
  return changes.sort((a, b) => a.name.localeCompare(b.name));
}
