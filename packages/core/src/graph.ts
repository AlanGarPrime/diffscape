import { Git } from "./git.js";
import type { Edge, ProjectIndex } from "@diffscape/schema";
import type { FileAnalysis } from "./language.js";
import { analyzeSnapshot, languageOf, loadLanguages, needsContent } from "./languages.js";
import { loadSnapshot, type Snapshot } from "./snapshot.js";

/** Dependency graph of one commit. */
export interface ProjectGraph {
  sha: string;
  files: ReadonlySet<string>;
  /** Loaded file contents (sources and project configs). */
  contents: ReadonlyMap<string, string>;
  analyses: ReadonlyMap<string, FileAnalysis>;
  /** Edges by the importing file. */
  outgoing: ReadonlyMap<string, readonly Edge[]>;
  /** Edges by the imported file. */
  incoming: ReadonlyMap<string, readonly Edge[]>;
}

export function graphFromSnapshot(snapshot: Snapshot): ProjectGraph {
  const analyses = analyzeSnapshot(snapshot);
  const outgoing = new Map<string, Edge[]>();
  const incoming = new Map<string, Edge[]>();
  for (const analysis of analyses.values()) {
    for (const ref of analysis.imports) {
      const edge: Edge = { from: analysis.path, to: ref.to, kind: ref.kind };
      if (ref.names.length > 0) edge.names = ref.names;
      push(outgoing, edge.from, edge);
      push(incoming, edge.to, edge);
    }
  }
  return { sha: snapshot.sha, files: snapshot.files, contents: snapshot.contents, analyses, outgoing, incoming };
}

export async function loadGraph(git: Git, sha: string): Promise<ProjectGraph> {
  const snapshot = await loadSnapshot(git, sha, needsContent);
  await loadLanguages(snapshot.contents.keys());
  return graphFromSnapshot(snapshot);
}

export function toProjectIndex(graph: ProjectGraph): ProjectIndex {
  const files = [...graph.files].sort().map((path) => {
    const analysis = graph.analyses.get(path);
    const entry: ProjectIndex["files"][number] = { path };
    const language = analysis?.language ?? languageOf(path);
    if (language) entry.language = language;
    if (analysis) entry.exports = analysis.exports.map(({ name, kind }) => ({ name, kind }));
    return entry;
  });
  return { sha: graph.sha, files, edges: [...graph.outgoing.values()].flat() };
}

export interface BuildProjectIndexOptions {
  /** Any directory inside the repository. */
  cwd: string;
  /** Commit to index. Default: HEAD. */
  ref?: string;
}

export async function buildProjectIndex(options: BuildProjectIndexOptions): Promise<ProjectIndex> {
  const git = new Git(await new Git(options.cwd).topLevel());
  const sha = await git.resolve(options.ref ?? "HEAD");
  return toProjectIndex(await loadGraph(git, sha));
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
