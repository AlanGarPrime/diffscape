import type { ProjectGraph } from "../graph.js";

/** Where an export of a file is really defined. */
export interface ExportOrigin {
  /** The defining file. */
  from: string;
  /** Its name there; `*` when the export is the whole module (`export * as ns from`). */
  symbol: string;
  /** Files that pass it on, from the asked file inwards; empty when it defines the export itself. */
  via: string[];
  /** Passed on from a file that does not export it (any more). */
  dangling?: true;
}

/** Follows re-exports (`export { a } from`, `export * from`, import-then-export) to their origin. */
export class ReExports {
  private readonly tables = new Map<string, ReadonlyMap<string, ExportOrigin>>();
  private readonly open = new Set<string>();

  constructor(private readonly graph: ProjectGraph) {}

  /** Every export of a file by name, with its origin. */
  exportsOf(path: string): ReadonlyMap<string, ExportOrigin> {
    const known = this.tables.get(path);
    if (known) return known;
    const table = new Map<string, ExportOrigin>();
    const analysis = this.graph.analyses.get(path);
    // Files that re-export each other in a circle: the inner visit sees nothing new.
    if (!analysis || this.open.has(path)) return table;
    this.open.add(path);

    for (const symbol of analysis.exports) table.set(symbol.name, { from: path, symbol: symbol.name, via: [] });
    const passes = analysis.imports.flatMap((ref) => (ref.reExports ?? []).map((pass) => ({ to: ref.to, ...pass })));
    for (const { to, imported, exported } of passes) {
      if (exported === "*") continue;
      if (imported === "*") {
        table.set(exported, { from: to, symbol: "*", via: [path] });
        continue;
      }
      const origin = this.exportsOf(to).get(imported);
      // Unknown there (gone, or not analysed): the file itself stays the best answer.
      if (origin) table.set(exported, { ...origin, via: [path, ...origin.via] });
      else table.set(exported, { from: path, symbol: exported, via: [], dangling: true });
    }
    // Named exports win over `export *`, which never passes the default export on.
    for (const { to, exported } of passes) {
      if (exported !== "*") continue;
      for (const [name, origin] of this.exportsOf(to)) {
        if (name !== "default" && !table.has(name)) table.set(name, { ...origin, via: [path, ...origin.via] });
      }
    }

    this.open.delete(path);
    this.tables.set(path, table);
    return table;
  }
}
