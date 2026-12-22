import type { ModuleReport } from "@diffscape/schema";

const LISTED_FOLDERS = 60;
const LISTED_DEPENDENCIES = 40;
const NAMES_PER_FOLDER = 6;

/** `diffscape modules` output: plain text for people and agents. */
export function renderModuleReport(report: ModuleReport, options: { files?: boolean; source?: string } = {}): string {
  const lines: string[] = [];
  const total = report.unassigned.length + report.modules.reduce((sum, entry) => sum + entry.files.length, 0);
  lines.push("# diffscape modules");
  lines.push(`files at ${report.sha.slice(0, 7)}${options.source ? `, module descriptions from ${options.source}` : ""}`);
  lines.push(
    `${report.modules.length} ${report.modules.length === 1 ? "module" : "modules"} · ` +
      `${total - report.unassigned.length} of ${total} files assigned`,
  );

  if (report.problems.length > 0) {
    lines.push("", "## Problems (these module files are ignored)");
    for (const problem of report.problems) lines.push(`! ${problem}`);
  }

  if (report.modules.length > 0) {
    lines.push("", "## Modules");
    for (const { module, files, unmatched } of report.modules) {
      lines.push(`${module.id}: ${module.title} (${files.length} ${files.length === 1 ? "file" : "files"}) ${module.paths.join(", ")}`);
      for (const pattern of unmatched) lines.push(`    ! pattern matches no file: ${pattern}`);
      if (options.files) for (const path of files) lines.push(`    ${path}`);
    }
  }

  if (report.overlaps.length > 0) {
    lines.push("", "## Files several modules match (the most specific pattern decides)");
    for (const overlap of report.overlaps.slice(0, LISTED_FOLDERS)) {
      lines.push(`${overlap.path}: ${overlap.module} (${overlap.pattern}) over ${overlap.others.join(", ")}`);
    }
    if (report.overlaps.length > LISTED_FOLDERS) lines.push(`…and ${report.overlaps.length - LISTED_FOLDERS} more`);
  }

  if (report.unassigned.length > 0) {
    lines.push("", `## Files no module claims (${report.unassigned.length}), by folder`);
    const folders = new Map<string, string[]>();
    for (const path of report.unassigned) {
      const slash = path.lastIndexOf("/");
      const folder = slash < 0 ? "./" : path.slice(0, slash + 1);
      folders.set(folder, [...(folders.get(folder) ?? []), path.slice(slash + 1)]);
    }
    const sorted = [...folders].sort(([a], [b]) => a.localeCompare(b));
    for (const [folder, names] of sorted.slice(0, LISTED_FOLDERS)) {
      const shown = options.files ? names : names.slice(0, NAMES_PER_FOLDER);
      const more = names.length > shown.length ? `, +${names.length - shown.length}` : "";
      lines.push(`${folder} (${names.length}): ${shown.join(", ")}${more}`);
    }
    if (sorted.length > LISTED_FOLDERS) lines.push(`…and ${sorted.length - LISTED_FOLDERS} more folders`);
  }

  if (report.dependencies.length > 0) {
    lines.push("", "## Imports between parts (modules; folders for files no module claims)");
    for (const dependency of report.dependencies.slice(0, LISTED_DEPENDENCIES)) {
      lines.push(`${dependency.from} -> ${dependency.to} (${dependency.count})`);
    }
    if (report.dependencies.length > LISTED_DEPENDENCIES) {
      lines.push(`…and ${report.dependencies.length - LISTED_DEPENDENCIES} more`);
    }
  }
  return `${lines.join("\n")}\n`;
}
