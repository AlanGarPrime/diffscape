import { isChanged } from "./queries.js";
import type { PrIntent, PrMap, ReviewGroup } from "./types.js";

export interface IntentCheck {
  /**
   * The intent as it should be written: groups sorted by `order`, paths normalized and
   * `headSha` set to the commit it was checked against.
   */
  intent: PrIntent;
  /** Problems that make the intent wrong for this PR (unknown files, duplicate ids). */
  errors: string[];
  /** Problems a reviewer would notice but that do not block writing it. */
  warnings: string[];
  /** Changed files of the PR that no group mentions. */
  uncovered: string[];
}

const MAX_TITLE = 80;
const LISTED = 10;
const MAX_CHECKS = 5;
const MAX_NOTE = 300;
/** Notes on more than a third of the changed files (but at least this many) stop standing out. */
const FEW_NOTES = 5;

/**
 * Checks review groups against the map of the PR they describe: every path must be on the
 * map, ids must be unique, and every changed file should belong to a group. Groups may also
 * name unchanged (impacted) files the reviewer needs to look at.
 */
export function checkIntent(intent: PrIntent, map: PrMap): IntentCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const onMap = new Map(map.files.map((file) => [file.path, file]));
  const owners = new Map<string, string[]>();
  const ids = new Set<string>();
  const orders = new Map<number, string>();

  const groups: ReviewGroup[] = [...intent.groups]
    .sort((a, b) => a.order - b.order)
    .map((group) => ({ ...group, files: [...new Set(group.files.map(normalizePath))] }));

  for (const group of groups) {
    const label = `Group "${group.id}"`;
    if (ids.has(group.id)) errors.push(`${label} is defined twice; ids must be unique`);
    ids.add(group.id);
    if (group.title.trim() === "") errors.push(`${label} has an empty title`);
    else if (group.title.length > MAX_TITLE) warnings.push(`${label}: the title is longer than ${MAX_TITLE} characters`);
    const sameOrder = orders.get(group.order);
    if (sameOrder !== undefined) warnings.push(`${label} has the same order (${group.order}) as "${sameOrder}"`);
    else orders.set(group.order, group.id);

    if ((group.checks?.length ?? 0) > MAX_CHECKS) warnings.push(`${label} has more than ${MAX_CHECKS} checks; keep the ones that matter`);

    if (group.files.length === 0) errors.push(`${label} has no files`);
    const unknown = group.files.filter((path) => !onMap.has(path));
    if (unknown.length > 0) {
      errors.push(`${label}: not part of this pull request's map: ${list(unknown)}`);
    }
    for (const path of group.files) {
      if (isChanged(onMap.get(path)?.status ?? "context")) owners.set(path, [...(owners.get(path) ?? []), group.id]);
    }
  }

  for (const [path, groupIds] of owners) {
    if (groupIds.length > 1) warnings.push(`${path} is in several groups (${groupIds.join(", ")}); a file is easier to review once`);
  }
  const uncovered = map.files.filter((file) => isChanged(file.status) && !owners.has(file.path)).map((file) => file.path);
  if (uncovered.length > 0 && groups.length > 0) {
    warnings.push(`${uncovered.length} changed ${uncovered.length === 1 ? "file is" : "files are"} in no group: ${list(uncovered)}`);
  }

  const notes = (intent.notes ?? []).map((note) => ({ ...note, file: normalizePath(note.file) }));
  const noted = new Set<string>();
  for (const { file, text } of notes) {
    if (!onMap.has(file)) errors.push(`Note on ${file}: not part of this pull request's map`);
    if (noted.has(file)) errors.push(`${file} has two notes; write one`);
    noted.add(file);
    if (text.length > MAX_NOTE) warnings.push(`Note on ${file}: longer than ${MAX_NOTE} characters`);
  }
  const changedCount = map.files.filter((file) => isChanged(file.status)).length;
  if (notes.length > Math.max(FEW_NOTES, changedCount / 3)) {
    warnings.push(`${notes.length} notes for ${changedCount} changed files; keep them for files whose diff does not explain itself`);
  }

  if (intent.headSha && !map.head.sha.startsWith(intent.headSha)) {
    warnings.push(`The intent was written for commit ${intent.headSha.slice(0, 7)}; it now describes ${map.head.sha.slice(0, 7)}`);
  }

  // Key order is the order in the block: the summary reads best before the groups.
  const summary = intent.summary?.trim();
  const checked: PrIntent = { schema: intent.schema, headSha: map.head.sha, ...(summary ? { summary } : {}), groups, ...(notes.length > 0 ? { notes } : {}) };
  return { intent: checked, errors, warnings, uncovered };
}

/** Paths as the map writes them: forward slashes, no leading `./`. */
function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
}

function list(paths: readonly string[]): string {
  const shown = paths.slice(0, LISTED).join(", ");
  return paths.length > LISTED ? `${shown} and ${paths.length - LISTED} more` : shown;
}
