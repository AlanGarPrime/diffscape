import type { Edge, FileNode, FileStatus, PrMap } from "@diffscape/core";

export interface MermaidOptions {
  /** Most files drawn; the rest are summarised in one note. Default 30. */
  maxFiles?: number;
}

const CLASS_DEFS = [
  "classDef added fill:#dafbe1,stroke:#1a7f37,color:#1f2328",
  "classDef modified fill:#ddf4ff,stroke:#0969da,color:#1f2328",
  "classDef renamed fill:#fbefff,stroke:#8250df,color:#1f2328",
  "classDef deleted fill:#ffebe9,stroke:#cf222e,color:#1f2328,stroke-dasharray:4 2",
  "classDef impacted fill:#f6f8fa,stroke:#8c959f,color:#59636e,stroke-dasharray:4 3",
  "classDef context fill:#ffffff,stroke:#b7bfc7,color:#59636e,stroke-dasharray:2 3",
  "classDef note fill:none,stroke:none,color:#59636e",
];

/**
 * A compact Mermaid flowchart of the map for a PR comment: changed files grouped by folder,
 * the dependencies between them (new ones bold, removed ones dotted) and — when they fit —
 * the impacted files. GitHub and GitLab render it inline.
 */
export function renderMermaid(map: PrMap, options: MermaidOptions = {}): string {
  const max = options.maxFiles ?? 30;
  const changed = map.files.filter((file) => isChange(file.status));
  const others = map.files.filter((file) => !isChange(file.status));
  const showOthers = changed.length + others.length <= max;
  const shown = showOthers ? [...changed, ...others] : changed.slice(0, max);

  const ids = new Map(shown.map((file, index) => [file.path, `f${index}`]));
  const lines = ["flowchart LR"];

  const byFolder = new Map<string, FileNode[]>();
  for (const file of shown) {
    const folder = dirname(file.path);
    const list = byFolder.get(folder);
    if (list) list.push(file);
    else byFolder.set(folder, [file]);
  }
  let folderIndex = 0;
  for (const folder of [...byFolder.keys()].sort()) {
    lines.push(`  subgraph d${folderIndex++}["${escape(folder === "" ? "/" : `${folder}/`)}"]`);
    for (const file of byFolder.get(folder)!) {
      lines.push(`    ${ids.get(file.path)}["${escape(label(file))}"]:::${file.status}`);
    }
    lines.push("  end");
  }

  const pairs = new Map<string, Edge[]>();
  for (const edge of map.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue;
    const key = `${edge.from}\0${edge.to}`;
    const list = pairs.get(key);
    if (list) list.push(edge);
    else pairs.set(key, [edge]);
  }
  for (const edges of pairs.values()) {
    const from = ids.get(edges[0]!.from);
    const to = ids.get(edges[0]!.to);
    if (edges.every((edge) => edge.change === "added")) lines.push(`  ${from} ==>|new| ${to}`);
    else if (edges.every((edge) => edge.change === "removed")) lines.push(`  ${from} -.->|removed| ${to}`);
    else lines.push(`  ${from} --> ${to}`);
  }

  const notShown: string[] = [];
  if (changed.length > shown.length && !showOthers) notShown.push(`${changed.length - shown.length} more changed files`);
  if (!showOthers && others.length > 0) notShown.push(`${others.length} impacted or context files`);
  if (notShown.length > 0) lines.push(`  more["…and ${escape(notShown.join(", "))} in the full map"]:::note`);

  lines.push(...CLASS_DEFS.map((def) => `  ${def}`));
  return lines.join("\n");
}

/** {@link renderMermaid} wrapped in a fenced code block for Markdown. */
export function renderMermaidMarkdown(map: PrMap, options: MermaidOptions = {}): string {
  return `\`\`\`mermaid\n${renderMermaid(map, options)}\n\`\`\`\n`;
}

function label(file: FileNode): string {
  const name = basename(file.path);
  if (file.previousPath && basename(file.previousPath) !== name) return `${name} ← ${basename(file.previousPath)}`;
  return name;
}

/** Mermaid entity codes for characters that would break a quoted label. */
function escape(text: string): string {
  return text.replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;");
}

function dirname(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function isChange(status: FileStatus): boolean {
  return status === "added" || status === "modified" || status === "deleted" || status === "renamed";
}
