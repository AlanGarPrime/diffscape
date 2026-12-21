import { Git, GitError, type DiffEntry } from "./git.js";
import { loadGraph, type ProjectGraph } from "./graph.js";
import { parseRemote } from "./remote.js";
import {
  PR_MAP_SCHEMA_VERSION,
  type ChangeStatus,
  type Edge,
  type FileNode,
  type FileStatus,
  type PrMap,
  type SymbolChange,
} from "./schema.js";
import { languageOf, type ExportedSymbol } from "./typescript/analyze.js";

export interface BuildPrMapOptions {
  /** Any directory inside the repository. */
  cwd: string;
  /** Target branch of the PR. Default: the first of origin/HEAD, origin/main, main, origin/master, master. */
  base?: string;
  /** Default: HEAD. */
  head?: string;
  /** How many hops of unchanged importers to show as impacted. Default 1; 0 turns it off. */
  impactDepth?: number;
  /** Also show unchanged files that changed files depend on. Default false. */
  includeDependencies?: boolean;
  pr?: PrMap["pr"];
  /** Version of the tool that produced the map. */
  toolVersion: string;
  now?: Date;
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

  const [diff, baseGraph, headGraph, remote] = await Promise.all([
    git.diff(mergeBase, headSha),
    loadGraph(git, mergeBase),
    loadGraph(git, headSha),
    git.remoteUrl(),
  ]);
  const { files, edges } = computeChangeMap(diff, baseGraph, headGraph, {
    impactDepth: options.impactDepth ?? 1,
    includeDependencies: options.includeDependencies ?? false,
  });

  const map: PrMap = {
    schema: PR_MAP_SCHEMA_VERSION,
    tool: { name: "pr-atlas", version: options.toolVersion },
    repo: parseRemote(remote),
    base: { ref: baseRef, sha: mergeBase },
    head: { ref: headRef, sha: headSha },
    generatedAt: (options.now ?? new Date()).toISOString(),
    files,
    edges,
    groups: [],
  };
  if (options.pr) map.pr = options.pr;
  return map;
}

async function findDefaultBase(git: Git): Promise<string> {
  for (const candidate of DEFAULT_BASES) {
    if (await git.refExists(candidate)) return candidate;
  }
  throw new GitError(`No base branch found (tried ${DEFAULT_BASES.join(", ")}); pass one explicitly`);
}

export interface ChangeMapOptions {
  impactDepth: number;
  includeDependencies: boolean;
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
      const symbols = diffSymbols(before?.exports ?? [], after?.exports ?? []);
      if (symbols.length > 0) node.symbols = symbols;
    }
  }

  // Unchanged files that depend on changed ones, hop by hop.
  const importersOf = (path: string): string[] => {
    const importers = new Set<string>();
    for (const edge of headGraph.incoming.get(path) ?? []) importers.add(edge.from);
    if (deleted.has(path)) {
      for (const edge of baseGraph.incoming.get(path) ?? []) {
        const from = toHead(edge.from);
        if (headGraph.files.has(from)) importers.add(from);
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
      if (!source || source.status === "deleted") continue;
      addEdge({ ...edge, from });
    }
  }

  return {
    files: [...nodes.values()].sort((a, b) => a.path.localeCompare(b.path)),
    edges: [...edges.values()].sort(
      (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.kind.localeCompare(b.kind),
    ),
  };
}

function isChange(status: FileStatus): status is ChangeStatus {
  return status === "added" || status === "modified" || status === "deleted" || status === "renamed";
}

function keepEdge(from: FileNode, to: FileNode): boolean {
  if (isChange(from.status) || isChange(to.status)) return true;
  // Chains of impact: a file two hops away points at the one a hop away.
  return (
    from.status === "impacted" && to.status === "impacted" && (to.impactDepth ?? 0) < (from.impactDepth ?? 0)
  );
}

function diffSymbols(before: readonly ExportedSymbol[], after: readonly ExportedSymbol[]): SymbolChange[] {
  const previous = new Map(before.map((symbol) => [symbol.name, symbol]));
  const current = new Set(after.map((symbol) => symbol.name));
  const changes: SymbolChange[] = [];
  for (const symbol of after) {
    const old = previous.get(symbol.name);
    if (!old) changes.push({ name: symbol.name, kind: symbol.kind, status: "added" });
    else if (old.hash !== symbol.hash) changes.push({ name: symbol.name, kind: symbol.kind, status: "modified" });
  }
  for (const symbol of before) {
    if (!current.has(symbol.name)) changes.push({ name: symbol.name, kind: symbol.kind, status: "removed" });
  }
  return changes.sort((a, b) => a.name.localeCompare(b.name));
}
