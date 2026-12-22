import type { FileNode, PrMap } from "@diffscape/core";
import { renderMermaidMarkdown } from "./mermaid.js";
import { crossModuleChanges, touchedModules } from "./modules.js";

export interface SummaryOptions {
  /** Link to the interactive map. */
  mapUrl?: string;
  /** Files drawn in the Mermaid preview. Default 30. */
  maxFiles?: number;
  /** Leave out the Mermaid preview (e.g. where Mermaid does not render). */
  preview?: boolean;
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
  const count = (status: FileNode["status"]): number => map.files.filter((file) => file.status === status).length;
  const added = count("added");
  const modified = count("modified");
  const renamed = count("renamed");
  const deleted = count("deleted");
  return {
    added,
    modified,
    renamed,
    deleted,
    changed: added + modified + renamed + deleted,
    impacted: count("impacted"),
    newDependencies: map.edges.filter((edge) => edge.change === "added").length,
    removedDependencies: map.edges.filter((edge) => edge.change === "removed").length,
    apiChanges: map.files.filter((file) => apiSymbols(file).length > 0).length,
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

/**
 * Markdown summary of a map for a PR comment or a check run: the numbers, the review order,
 * exported API changes with how many files use them, and a collapsed Mermaid preview.
 */
export function renderSummaryMarkdown(map: PrMap, options: SummaryOptions = {}): string {
  const lines: string[] = [];
  lines.push(`**diffscape** · ${statsLine(mapStats(map))}`);
  if (map.summary) lines.push("", inline(map.summary));
  if (options.mapUrl) lines.push("", `[Open the interactive change map](${options.mapUrl})`);

  const touched = touchedModules(map).filter((touch) => touch.changed > 0);
  if (touched.length > 0) {
    const listed = touched.slice(0, 8).map((touch) => `${inline(touch.module.title)} (${touch.changed})`);
    const more = touched.length > 8 ? `, +${touched.length - 8} more` : "";
    lines.push("", `**Modules changed:** ${listed.join(", ")}${more}`);
  }
  const crossing = crossModuleChanges(map, "added");
  if (crossing.length > 0) {
    const pairs = crossing.slice(0, 8).map(({ from, to }) => `${inline(from.title)} → ${inline(to.title)}`);
    lines.push("", `**New dependencies between modules:** ${pairs.join("; ")}`);
  }

  if (map.groups.length > 0) {
    if (map.intentStale) {
      lines.push("", "> [!NOTE]", "> The review order was written for an earlier commit; newer changes may be missing from it.");
    }
    lines.push("", "**Review order**", "");
    for (const group of [...map.groups].sort((a, b) => a.order - b.order)) {
      const files = group.files.slice(0, 5).map((path) => `\`${basename(path)}\``).join(", ");
      const more = group.files.length > 5 ? ` and ${group.files.length - 5} more` : "";
      const why = group.rationale ? ` — ${inline(group.rationale)}` : "";
      lines.push(`${group.order}. **${inline(group.title)}** (${files}${more})${why}`);
    }
  }

  const api = map.files.filter((file) => apiSymbols(file).length > 0);
  if (api.length > 0) {
    lines.push("", "**Exported API changes**", "");
    for (const file of api.slice(0, 10)) {
      const symbols = apiSymbols(file)
        .map((symbol) => {
          const users = map.files.filter((other) =>
            other.usages?.some((usage) => usage.from === file.path && usage.symbol === symbol.name),
          ).length;
          const used = users ? `, used in ${plural(users, "file")}` : "";
          return `\`${inline(symbol.name)}\` ${symbol.status}${used}`;
        })
        .join("; ");
      lines.push(`- \`${inline(file.path)}\`: ${symbols}`);
    }
    if (api.length > 10) lines.push(`- …and ${api.length - 10} more files`);
  }

  if (options.preview !== false && map.files.length > 0) {
    lines.push(
      "",
      "<details><summary>Map preview</summary>",
      "",
      renderMermaidMarkdown(map, options.maxFiles ? { maxFiles: options.maxFiles } : {}).trimEnd(),
      "",
      "</details>",
    );
  }
  return `${lines.join("\n")}\n`;
}

function apiSymbols(file: FileNode): NonNullable<FileNode["symbols"]> {
  if (file.status === "added") return [];
  return file.symbols?.filter((symbol) => symbol.status !== "added") ?? [];
}

/** Text from other people's code or descriptions, kept on one line and without backticks or HTML. */
function inline(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/`/g, "'").replace(/</g, "&lt;").replace(/>/g, "&gt;").trim();
}

function basename(path: string): string {
  return inline(path.slice(path.lastIndexOf("/") + 1));
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
