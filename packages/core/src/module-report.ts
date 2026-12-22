import { Git } from "./git.js";
import { loadGraph } from "./graph.js";
import { ModuleIndex, globToRegExp, loadModules, readModulesAt, type ModuleDefinition, type ModuleSet } from "./modules.js";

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

export interface BuildModuleReportOptions {
  cwd: string;
  /** Commit whose files to assign. Default HEAD. */
  ref?: string;
  /**
   * Module files by repository path, e.g. as they are in the working tree while being
   * written. Default: the ones in the commit.
   */
  definitions?: ReadonlyMap<string, string>;
}

/** How the files of a commit fall into modules: for `diffscape modules` and the skills. */
export async function buildModuleReport(options: BuildModuleReportOptions): Promise<ModuleReport> {
  const git = new Git(await new Git(options.cwd).topLevel());
  const sha = await git.resolve(options.ref ?? "HEAD");
  const graph = await loadGraph(git, sha);
  const set: ModuleSet = options.definitions ? loadModules(options.definitions) : await readModulesAt(git, sha, graph.files);
  const index = new ModuleIndex(set.modules);

  const files = [...graph.files].sort();
  const byModule = new Map<string, string[]>(set.modules.map((module) => [module.id, []]));
  const unassigned: string[] = [];
  const overlaps: ModuleReport["overlaps"] = [];
  const partOf = new Map<string, string>();
  for (const path of files) {
    const match = index.match(path);
    if (!match) {
      unassigned.push(path);
      partOf.set(path, folderOf(path));
      continue;
    }
    byModule.get(match.module.id)!.push(path);
    partOf.set(path, match.module.id);
    if (match.others.length > 0) {
      overlaps.push({ path, module: match.module.id, pattern: match.pattern, others: match.others.map((module) => module.id) });
    }
  }

  const counts = new Map<string, number>();
  for (const edges of graph.outgoing.values()) {
    for (const edge of edges) {
      const from = partOf.get(edge.from);
      const to = partOf.get(edge.to);
      if (!from || !to || from === to) continue;
      const key = `${from}\0${to}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const dependencies = [...counts]
    .map(([key, count]) => {
      const [from = "", to = ""] = key.split("\0");
      return { from, to, count };
    })
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  return {
    sha,
    modules: set.modules.map((module) => ({
      module,
      files: byModule.get(module.id) ?? [],
      unmatched: module.paths.filter((pattern) => {
        const regex = globToRegExp(pattern);
        return !files.some((path) => regex.test(path));
      }),
    })),
    unassigned,
    overlaps,
    dependencies,
    problems: set.problems,
  };
}

function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "./" : path.slice(0, slash + 1);
}
