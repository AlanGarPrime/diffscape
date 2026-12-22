import { changedExports, isChanged, usersOf, type Edge, type PrMap, type ReviewSignal } from "@diffscape/schema";
import type { ProjectGraph } from "./graph.js";
import type { ModuleIndex } from "./modules.js";

/** From this many importing files on, a changed file counts as widely used. */
const WIDELY_USED = 10;
const MAX_SIGNALS = 50;
const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/**
 * What the code alone says about where to look, without an agent. Each signal must be rare
 * and precise: a reviewer who learns to skip them loses the one that matters.
 */
export function findSignals(
  map: PrMap,
  baseGraph: ProjectGraph,
  headGraph: ProjectGraph,
  modules: ModuleIndex | undefined,
): ReviewSignal[] {
  const signals: ReviewSignal[] = [];
  const changed = new Set(map.files.filter((file) => isChanged(file.status)).map((file) => file.path));

  for (const file of map.files) {
    const exports = changedExports(file);
    if (exports.length === 0) continue;

    for (const symbol of exports) {
      if (symbol.status !== "removed") continue;
      const users = usersOf(map, file.path, symbol.name).filter((user) => user.status !== "deleted");
      if (users.length > 0) {
        signals.push({ kind: "removed-export-used", path: file.path, symbol: symbol.name, users: users.map((user) => user.path) });
      }
    }
    if (file.status === "deleted" || TEST_FILE.test(file.path)) continue;

    const importers = [...new Set((headGraph.incoming.get(file.path) ?? []).map((edge) => edge.from))];
    // Only files that have tests: "no tests at all" is the project's choice, not this PR's news.
    const tests = [...new Set([...importers.filter((path) => TEST_FILE.test(path)), ...siblingTests(file.path, headGraph)])].sort();
    const runs = exports.some((symbol) => symbol.kind !== "interface" && symbol.kind !== "type");
    if (runs && tests.length > 0 && !tests.some((path) => changed.has(path))) {
      signals.push({ kind: "tests-unchanged", path: file.path, tests });
    }
    if (importers.length >= WIDELY_USED) {
      signals.push({ kind: "widely-used", path: file.path, symbols: exports.map((symbol) => symbol.name), dependents: importers.length });
    }
  }

  if (modules) signals.push(...newModuleDependencies(baseGraph, headGraph, modules));
  return signals.slice(0, MAX_SIGNALS);
}

/** Pairs of modules with no import between them at base and at least one at head. */
function newModuleDependencies(baseGraph: ProjectGraph, headGraph: ProjectGraph, modules: ModuleIndex): ReviewSignal[] {
  const pairs = (graph: ProjectGraph): Map<string, { from: string; to: string; edge: Edge }> => {
    const found = new Map<string, { from: string; to: string; edge: Edge }>();
    for (const edge of [...graph.outgoing.values()].flat()) {
      const from = modules.moduleOf(edge.from)?.id;
      const to = modules.moduleOf(edge.to)?.id;
      if (from && to && from !== to && !found.has(`${from}\0${to}`)) found.set(`${from}\0${to}`, { from, to, edge });
    }
    return found;
  };
  const before = pairs(baseGraph);
  return [...pairs(headGraph)]
    .filter(([key]) => !before.has(key))
    .map(([, { from, to, edge }]) => ({ kind: "module-dependency", path: edge.from, from, to, target: edge.to }));
}

/** `engine.test.ts` next to `engine.ts`. */
function siblingTests(path: string, graph: ProjectGraph): string[] {
  const match = /^(.*)\.([cm]?[jt]sx?)$/.exec(path);
  if (!match) return [];
  return ["test", "spec"].flatMap((kind) => ["ts", "tsx", "js", "jsx"].map((ext) => `${match[1]}.${kind}.${ext}`)).filter((name) => graph.files.has(name));
}
