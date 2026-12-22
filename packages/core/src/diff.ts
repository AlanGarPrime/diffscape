import type { DiffHunk, FileDiff, TextDiff } from "@diffscape/schema";

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/**
 * Splits the output of `git diff` (unified format) into one section per file, in the order
 * git printed them — the same order as `git diff --name-status` with the same options.
 */
export function parsePatch(patch: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | undefined;
  let hunk: DiffHunk | undefined;

  for (const raw of patch.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith("diff --git ")) {
      file = { hunks: [] };
      hunk = undefined;
      files.push(file);
      continue;
    }
    if (!file) continue;
    const header = HUNK_HEADER.exec(line);
    if (header) {
      hunk = {
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      if (header[5]) hunk.section = header[5];
      file.hunks.push(hunk);
      continue;
    }
    if (hunk) {
      const marker = line[0];
      if (marker === " " || marker === "+" || marker === "-" || marker === "\\") hunk.lines.push(line);
      continue;
    }
    if (line.startsWith("Binary files ") || line === "GIT binary patch") file.binary = true;
  }
  return files;
}

/** Cuts a diff to at most `maxLines` lines; marks it truncated when something was left out. */
export function limitDiff<T extends TextDiff>(diff: T, maxLines: number): T {
  let budget = maxLines;
  const hunks: DiffHunk[] = [];
  for (const hunk of diff.hunks) {
    if (budget <= 0) break;
    if (hunk.lines.length <= budget) {
      hunks.push(hunk);
      budget -= hunk.lines.length;
    } else {
      hunks.push({ ...hunk, lines: hunk.lines.slice(0, budget) });
      budget = 0;
    }
  }
  const cut = hunks.length < diff.hunks.length || hunks.some((hunk, index) => hunk.lines.length < diff.hunks[index]!.lines.length);
  const limited: T = { ...diff, hunks };
  if (cut) limited.truncated = true;
  return limited;
}

export function diffLineCount(diff: TextDiff): number {
  return diff.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
}

/** Above this many cells the line diff gives up on alignment and replaces the block whole. */
const MAX_LCS_CELLS = 4_000_000;

/** Unified line diff of two texts with `context` lines around each change. */
export function diffLines(before: string, after: string, context = 3): DiffHunk[] {
  const a = splitLines(before);
  const b = splitLines(after);

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  type Op = { kind: " " | "-" | "+"; text: string; oldLine: number; newLine: number };
  const ops: Op[] = [];
  for (let i = 0; i < start; i++) ops.push({ kind: " ", text: a[i]!, oldLine: i + 1, newLine: i + 1 });

  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  for (const step of alignMiddle(middleA, middleB)) {
    ops.push({ ...step, oldLine: start + step.oldIndex + 1, newLine: start + step.newIndex + 1 });
  }
  for (let i = 0; endA + i < a.length; i++) {
    ops.push({ kind: " ", text: a[endA + i]!, oldLine: endA + i + 1, newLine: endB + i + 1 });
  }

  // Group changes into hunks with surrounding context.
  const hunks: DiffHunk[] = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i]!.kind === " ") {
      i++;
      continue;
    }
    const first = Math.max(0, i - context);
    let last = i;
    // Extend while the next change is within 2 × context lines.
    for (let j = i; j < ops.length; j++) {
      if (ops[j]!.kind !== " ") last = j;
      else if (j - last > context * 2) break;
    }
    const end = Math.min(ops.length - 1, last + context);
    const slice = ops.slice(first, end + 1);
    const oldSide = slice.filter((op) => op.kind !== "+");
    const newSide = slice.filter((op) => op.kind !== "-");
    // As in git: a side with no lines starts at the line before the change.
    hunks.push({
      oldStart: oldSide[0]?.oldLine ?? slice[0]!.oldLine - 1,
      oldLines: oldSide.length,
      newStart: newSide[0]?.newLine ?? slice[0]!.newLine - 1,
      newLines: newSide.length,
      lines: slice.map((op) => `${op.kind}${op.text}`),
    });
    i = end + 1;
  }
  return hunks;
}

interface Step {
  kind: " " | "-" | "+";
  text: string;
  /** Index in the old / new middle block of the line this step is at (or before). */
  oldIndex: number;
  newIndex: number;
}

/** Longest-common-subsequence alignment of the differing middle blocks. */
function alignMiddle(a: readonly string[], b: readonly string[]): Step[] {
  if (a.length * b.length > MAX_LCS_CELLS) {
    return [
      ...a.map((text, index) => ({ kind: "-" as const, text, oldIndex: index, newIndex: 0 })),
      ...b.map((text, index) => ({ kind: "+" as const, text, oldIndex: a.length, newIndex: index })),
    ];
  }
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[i] === b[j]
          ? lengths[(i + 1) * width + j + 1]! + 1
          : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!);
    }
  }
  const steps: Step[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      steps.push({ kind: " ", text: a[i]!, oldIndex: i, newIndex: j });
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!)) {
      // Removals before additions, as git prints a replaced line.
      steps.push({ kind: "-", text: a[i]!, oldIndex: i, newIndex: j });
      i++;
    } else {
      steps.push({ kind: "+", text: b[j]!, oldIndex: i, newIndex: j });
      j++;
    }
  }
  return steps;
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}
