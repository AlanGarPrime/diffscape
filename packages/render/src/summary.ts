import { changedExports, mapStats, plural, reviewOrder, reviewSignals, statsLine, touchedModules, usersOf, type PrMap } from "@diffscape/schema";
import { renderMermaidMarkdown } from "./mermaid.js";

export interface SummaryOptions {
  /** Link to the interactive map. */
  mapUrl?: string;
  /** Files drawn in the Mermaid preview. Default 30. */
  maxFiles?: number;
  /** Leave out the Mermaid preview (e.g. where Mermaid does not render). */
  preview?: boolean;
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
  const signals = reviewSignals(map);
  if (signals.length > 0) {
    lines.push("", "**Where to look** (found in the code)", "");
    for (const signal of signals.slice(0, 10)) {
      lines.push(`- ${signal.level === "risk" ? "⚠️ " : ""}\`${inline(signal.path)}\`: ${inline(signal.text)}`);
    }
    if (signals.length > 10) lines.push(`- …and ${signals.length - 10} more on the map`);
  }

  if (map.groups.length > 0) {
    if (map.intentStale) {
      lines.push("", "> [!NOTE]", "> The review order was written for an earlier commit; newer changes may be missing from it.");
    }
    lines.push("", "**Review order**", "");
    for (const group of reviewOrder(map)) {
      const files = shortNames(group.files).slice(0, 5).map((name) => `\`${inline(name)}\``).join(", ");
      const more = group.files.length > 5 ? ` and ${group.files.length - 5} more` : "";
      const why = group.rationale ? ` — ${inline(group.rationale)}` : "";
      const risk = group.risk === "high" || group.risk === "medium" ? ` · ${group.risk} risk` : "";
      lines.push(`${group.order}. **${inline(group.title)}**${risk} (${files}${more})${why}`);
      for (const check of group.checks ?? []) lines.push(`   - ${inline(check)}`);
    }
  }

  const noted = map.files.filter((file) => file.note);
  if (noted.length > 0) {
    lines.push("", "**Files to read closely**", "");
    for (const file of noted.slice(0, 10)) lines.push(`- \`${inline(file.path)}\`: ${inline(file.note!)}`);
    if (noted.length > 10) lines.push(`- …and ${noted.length - 10} more on the map`);
  }

  const api = map.files.filter((file) => changedExports(file).length > 0);
  if (api.length > 0) {
    lines.push("", "**Exported API changes**", "");
    for (const file of api.slice(0, 10)) {
      const symbols = changedExports(file)
        .map((symbol) => {
          const users = usersOf(map, file.path, symbol.name).length;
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

/** Text from other people's code or descriptions, kept on one line and without backticks or HTML. */
function inline(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/`/g, "'").replace(/</g, "&lt;").replace(/>/g, "&gt;").trim();
}

/** File names, with as many parent folders as it takes to tell files of one name apart. */
function shortNames(paths: readonly string[]): string[] {
  const tail = (path: string, parts: number): string => path.split("/").slice(-parts).join("/");
  return paths.map((path) => {
    let parts = 1;
    while (parts < path.split("/").length && paths.some((other) => other !== path && tail(other, parts) === tail(path, parts))) parts++;
    return tail(path, parts);
  });
}
