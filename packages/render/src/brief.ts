import type { Edge, FileNode, FileStatus, PrMap } from "@diffscape/core";
import { crossModuleChanges, touchedModules } from "./modules.js";
import { mapStats, statsLine } from "./summary.js";

const MARK: Record<FileStatus, string> = {
  added: "A",
  modified: "M",
  renamed: "R",
  deleted: "D",
  impacted: "I",
  context: "C",
};

/**
 * The map as compact plain text for an agent (the `diffscape:pr` skill): every changed file
 * with its exported API changes, the dependencies the PR added or dropped, and the unchanged
 * files that use changed code. Much smaller than the JSON; diffs are left out — the agent
 * reads them with git when it needs them.
 */
export function renderBrief(map: PrMap): string {
  const lines: string[] = [];
  const short = (sha: string): string => sha.slice(0, 7);
  lines.push(`# diffscape brief`);
  lines.push(`base ${map.base.ref ?? "?"} @ ${short(map.base.sha)} (merge base) -> head ${map.head.ref ?? "?"} @ ${map.head.sha}`);
  if (map.pr) lines.push(`pull request #${map.pr.number}${map.pr.title ? `: ${map.pr.title}` : ""}`);
  lines.push(statsLine(mapStats(map)));

  const changed = map.files.filter((file) => isChange(file.status));
  lines.push("", `## Changed files (${changed.length})`, "A added, M modified, R renamed, D deleted; +/- lines");
  for (const file of changed) {
    const counts = file.additions !== undefined || file.deletions !== undefined ? ` +${file.additions ?? 0} -${file.deletions ?? 0}` : "";
    const renamed = file.previousPath ? ` (from ${file.previousPath})` : "";
    const binary = file.diff?.binary ? " binary" : "";
    lines.push(`${MARK[file.status]} ${file.path}${renamed}${counts}${binary}${moduleTag(file)}`);
    for (const symbol of file.symbols ?? []) lines.push(`    export ${symbol.status}: ${symbol.kind} ${symbol.name}`);
  }

  const touched = touchedModules(map);
  if (touched.length > 0) {
    lines.push("", "## Modules (from .diffscape/modules; [id] after a path)");
    for (const touch of touched) {
      const description = touch.module.description ? `: ${touch.module.description}` : "";
      lines.push(`[${touch.module.id}] ${touch.module.title}, ${touch.changed} changed, ${touch.other} unchanged on the map${description}`);
    }
    const unassigned = changed.filter((file) => file.module === undefined).length;
    if (unassigned > 0) lines.push(`${unassigned} changed ${unassigned === 1 ? "file belongs" : "files belong"} to no module`);
  }

  const added = map.edges.filter((edge) => edge.change === "added");
  const removed = map.edges.filter((edge) => edge.change === "removed");
  if (added.length > 0 || removed.length > 0) {
    lines.push("", "## Dependencies the PR changed (in files that existed before)");
    for (const edge of added) lines.push(`+ ${edgeText(edge)}`);
    for (const edge of removed) lines.push(`- ${edgeText(edge)}`);
    for (const { from, to } of crossModuleChanges(map, "added")) lines.push(`new between modules: ${from.id} -> ${to.id}`);
    for (const { from, to } of crossModuleChanges(map, "removed")) lines.push(`dropped between modules: ${from.id} -> ${to.id}`);
  }

  const impacted = map.files.filter((file) => file.status === "impacted");
  if (impacted.length > 0) {
    lines.push("", `## Impacted files (${impacted.length}): unchanged, depend on changed files`);
    for (const file of impacted) {
      const depth = file.impactDepth !== undefined && file.impactDepth > 1 ? ` (${file.impactDepth} hops)` : "";
      lines.push(`I ${file.path}${moduleTag(file)}${depth}${uses(file)}`);
    }
  }

  const changedUsers = changed.filter((file) => (file.usages?.length ?? 0) > 0);
  if (changedUsers.length > 0) {
    lines.push("", "## Changed files that also use changed exports");
    for (const file of changedUsers) lines.push(`${MARK[file.status]} ${file.path}${uses(file)}`);
  }

  if (map.groups.length > 0) {
    lines.push("", `## Current review groups${map.intentStale ? " (written for an older commit)" : ""}`);
    for (const group of [...map.groups].sort((a, b) => a.order - b.order)) {
      lines.push(`${group.order}. [${group.id}] ${group.title}: ${group.files.join(", ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function moduleTag(file: FileNode): string {
  return file.module === undefined ? "" : ` [${file.module}]`;
}

function uses(file: FileNode): string {
  if (!file.usages?.length) return "";
  const parts = file.usages.map((usage) => {
    const count = usage.lines.length + (usage.more ?? 0);
    return `${usage.symbol} from ${usage.from} (${count} ${count === 1 ? "line" : "lines"})`;
  });
  return ` uses ${parts.join("; ")}`;
}

function edgeText(edge: Edge): string {
  const names = edge.names?.length ? ` {${edge.names.join(", ")}}` : "";
  const kind = edge.kind === "import" ? "" : ` [${edge.kind}]`;
  return `${edge.from} -> ${edge.to}${names}${kind}`;
}

function isChange(status: FileStatus): boolean {
  return status !== "impacted" && status !== "context";
}
