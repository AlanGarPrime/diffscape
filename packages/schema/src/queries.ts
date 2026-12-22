// Answers about a map that every viewer needs. Viewers draw them; the rules live here once.
import type { ChangeStatus, FileNode, FileStatus, ModuleSummary, PrMap, ReviewGroup, SymbolChange } from "./types.js";

/** Whether the pull request changed a file with this status (the others are only shown). */
export function isChanged(status: FileStatus): status is ChangeStatus {
  return status !== "impacted" && status !== "context";
}

export function changedFiles(map: PrMap): FileNode[] {
  return map.files.filter((file) => isChanged(file.status));
}

/** Exports that existed before and were modified or removed: what dependants may notice. */
export function changedExports(file: FileNode): SymbolChange[] {
  if (file.status === "added") return [];
  return file.symbols?.filter((symbol) => symbol.status !== "added") ?? [];
}

/** Files on the map that use a changed file's exports, or only the given one. */
export function usersOf(map: PrMap, path: string, symbol?: string): FileNode[] {
  return map.files.filter((file) =>
    file.usages?.some((usage) => usage.from === path && (symbol === undefined || usage.symbol === symbol)),
  );
}

/** Review groups, first to read first. */
export function reviewOrder(map: PrMap): ReviewGroup[] {
  return [...map.groups].sort((a, b) => a.order - b.order);
}

export function moduleOf(map: PrMap, file: FileNode): ModuleSummary | undefined {
  return file.module === undefined ? undefined : map.modules?.find((module) => module.id === file.module);
}

/** `acme/app · PR #7 · Add a band`. */
export function mapTitle(map: PrMap): string {
  const repo = map.repo.owner && map.repo.name ? `${map.repo.owner}/${map.repo.name}` : map.repo.name;
  const what = map.pr
    ? `PR #${map.pr.number}${map.pr.title ? ` · ${map.pr.title}` : ""}`
    : `${map.head.ref ?? map.head.sha.slice(0, 7)} → ${map.base.ref ?? map.base.sha.slice(0, 7)}`;
  return repo ? `${repo} · ${what}` : what;
}

export interface MapStats {
  added: number;
  modified: number;
  renamed: number;
  deleted: number;
  changed: number;
  impacted: number;
  newDependencies: number;
  removedDependencies: number;
  /** Changed files whose exported API was modified or removed. */
  apiChanges: number;
}

export function mapStats(map: PrMap): MapStats {
  const count = (status: FileStatus): number => map.files.filter((file) => file.status === status).length;
  return {
    added: count("added"),
    modified: count("modified"),
    renamed: count("renamed"),
    deleted: count("deleted"),
    changed: changedFiles(map).length,
    impacted: count("impacted"),
    newDependencies: map.edges.filter((edge) => edge.change === "added").length,
    removedDependencies: map.edges.filter((edge) => edge.change === "removed").length,
    apiChanges: map.files.filter((file) => changedExports(file).length > 0).length,
  };
}

/** One line: "5 changed files · 9 impacted · 1 new dependency · API changed in 1 file". */
export function statsLine(stats: MapStats): string {
  const parts = [plural(stats.changed, "changed file")];
  if (stats.impacted) parts.push(`${stats.impacted} impacted`);
  if (stats.newDependencies) parts.push(plural(stats.newDependencies, "new dependency", "new dependencies"));
  if (stats.removedDependencies) {
    parts.push(plural(stats.removedDependencies, "removed dependency", "removed dependencies"));
  }
  if (stats.apiChanges) parts.push(`API changed in ${plural(stats.apiChanges, "file")}`);
  return parts.join(" · ");
}

export interface ModuleTouch {
  module: ModuleSummary;
  /** Changed files of the PR in this module. */
  changed: number;
  /** Unchanged files on the map in this module (impacted or context). */
  other: number;
}

/** The modules a PR touches, most changed files first. */
export function touchedModules(map: PrMap): ModuleTouch[] {
  const byId = new Map((map.modules ?? []).map((module) => [module.id, { module, changed: 0, other: 0 }]));
  for (const file of map.files) {
    const touch = file.module === undefined ? undefined : byId.get(file.module);
    if (!touch) continue;
    if (isChanged(file.status)) touch.changed += 1;
    else touch.other += 1;
  }
  return [...byId.values()]
    .filter((touch) => touch.changed + touch.other > 0)
    .sort((a, b) => b.changed - a.changed || b.other - a.other || a.module.title.localeCompare(b.module.title));
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
