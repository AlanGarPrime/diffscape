import type { Git } from "./git.js";

/** Files above this size are listed but not analysed (minified bundles, generated code). */
const MAX_ANALYSED_BYTES = 1024 * 1024;

/** The files of one commit, with the contents of those an analyser needs. */
export interface Snapshot {
  sha: string;
  /** Every file path in the commit. */
  files: ReadonlySet<string>;
  /** Contents of the files selected for loading. */
  contents: ReadonlyMap<string, string>;
}

export async function loadSnapshot(
  git: Git,
  sha: string,
  shouldLoad: (path: string) => boolean,
): Promise<Snapshot> {
  const paths = await git.listFiles(sha);
  const loaded = await git.readFiles(sha, paths.filter(shouldLoad));
  for (const [path, text] of loaded) {
    if (text.length > MAX_ANALYSED_BYTES) loaded.delete(path);
  }
  return { sha, files: new Set(paths), contents: loaded };
}

/** Builds a snapshot from plain objects — for tests and for in-memory analysis. */
export function snapshotFromFiles(files: Record<string, string>, sha = "memory"): Snapshot {
  return { sha, files: new Set(Object.keys(files)), contents: new Map(Object.entries(files)) };
}
