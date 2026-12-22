import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { ChangeStatus } from "@diffscape/schema";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  override name = "GitError";
}

/** One changed file between two commits. */
export interface DiffEntry {
  status: ChangeStatus;
  /** Path at head; for deleted files, the path at base. */
  path: string;
  /** Path at base, for renamed files. */
  previousPath?: string;
  /** Undefined for binary files. */
  additions?: number;
  deletions?: number;
}

/** Thin wrapper over the git CLI. Reads everything from commits, never from the working tree. */
export class Git {
  constructor(readonly cwd: string) {}

  async run(args: readonly string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync("git", args, {
        cwd: this.cwd,
        encoding: "utf8",
        maxBuffer: 512 * 1024 * 1024,
      });
      return stdout;
    } catch (error) {
      const details = error as { stderr?: string; message: string };
      const message = (details.stderr || details.message).trim();
      throw new GitError(`git ${args.join(" ")} failed: ${message}`);
    }
  }

  async topLevel(): Promise<string> {
    return (await this.run(["rev-parse", "--show-toplevel"])).trim();
  }

  async refExists(ref: string): Promise<boolean> {
    try {
      await this.run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  }

  /** Full SHA of the commit a ref points to. */
  async resolve(ref: string): Promise<string> {
    try {
      return (await this.run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])).trim();
    } catch {
      throw new GitError(`Unknown git ref: ${ref}`);
    }
  }

  async mergeBase(a: string, b: string): Promise<string> {
    try {
      return (await this.run(["merge-base", a, b])).trim();
    } catch {
      throw new GitError(`${a} and ${b} have no common history`);
    }
  }

  /** All file paths in a commit. */
  async listFiles(sha: string): Promise<string[]> {
    const out = await this.run(["ls-tree", "-r", "-z", "--name-only", sha]);
    return out.split("\0").filter(Boolean);
  }

  /** Files changed from `from` to `to`, with rename detection and line counts. */
  async diff(from: string, to: string): Promise<DiffEntry[]> {
    const common = ["-c", "core.quotePath=false", "diff", "-z", "-M", "--no-color", "--no-ext-diff", "--no-textconv"];
    const [nameStatus, numstat] = await Promise.all([
      this.run([...common, "--name-status", from, to]),
      this.run([...common, "--numstat", from, to]),
    ]);

    const entries = parseNameStatus(nameStatus);
    const counts = parseNumstat(numstat);
    for (const entry of entries) {
      const count = counts.get(entry.path);
      if (count) {
        if (count.additions !== undefined) entry.additions = count.additions;
        if (count.deletions !== undefined) entry.deletions = count.deletions;
      }
    }
    return entries;
  }

  /**
   * Unified diff from `from` to `to`, with the same rename detection as {@link diff}, so its
   * per-file sections come in the same order as the entries `diff` returns.
   */
  async patch(from: string, to: string, context = 3): Promise<string> {
    return this.run([
      "-c", "core.quotePath=false",
      "diff", "-M", "--no-color", "--no-ext-diff", "--no-textconv", `-U${context}`,
      from, to,
    ]);
  }

  /**
   * Reads many files of one commit with a single `git cat-file --batch` process.
   * Paths that are missing or not regular files are left out of the result.
   */
  async readFiles(sha: string, paths: readonly string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const wanted = paths.filter((path) => !path.includes("\n"));
    if (wanted.length === 0) return result;

    const child = spawn("git", ["cat-file", "--batch"], { cwd: this.cwd });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    const exit = new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    child.stdin.end(wanted.map((path) => `${sha}:${path}\n`).join(""));
    const code = await exit;
    if (code !== 0) {
      throw new GitError(`git cat-file --batch failed: ${Buffer.concat(err).toString("utf8").trim()}`);
    }

    const data = Buffer.concat(out);
    let offset = 0;
    for (const path of wanted) {
      const lineEnd = data.indexOf(0x0a, offset);
      if (lineEnd < 0) break;
      const header = data.toString("utf8", offset, lineEnd);
      offset = lineEnd + 1;
      if (header.endsWith(" missing") || header.endsWith(" ambiguous")) continue;
      const [, type, sizeText] = header.split(" ");
      const size = Number(sizeText);
      if (type === "blob") result.set(path, data.toString("utf8", offset, offset + size));
      offset += size + 1;
    }
    return result;
  }

  async remoteUrl(name = "origin"): Promise<string | undefined> {
    try {
      return (await this.run(["remote", "get-url", name])).trim() || undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Short name of a symbolic ref: the checked-out branch for `HEAD`, the remote's default
   * branch for `refs/remotes/origin/HEAD`. Undefined for a detached HEAD or a missing ref.
   */
  async symbolicRef(ref = "HEAD"): Promise<string | undefined> {
    try {
      return (await this.run(["symbolic-ref", "--quiet", "--short", ref])).trim() || undefined;
    } catch {
      return undefined;
    }
  }
}

/** Parses `git diff --name-status -z` output. */
export function parseNameStatus(out: string): DiffEntry[] {
  const fields = out.split("\0");
  const entries: DiffEntry[] = [];
  for (let i = 0; i < fields.length; ) {
    const code = fields[i++];
    if (!code) continue;
    const letter = code[0];
    if (letter === "R" || letter === "C") {
      const previousPath = fields[i++] ?? "";
      const path = fields[i++] ?? "";
      entries.push(
        letter === "R" ? { status: "renamed", path, previousPath } : { status: "added", path },
      );
      continue;
    }
    const path = fields[i++] ?? "";
    const status: ChangeStatus = letter === "A" ? "added" : letter === "D" ? "deleted" : "modified";
    entries.push({ status, path });
  }
  return entries;
}

/** Parses `git diff --numstat -z` output into counts keyed by the head path. */
export function parseNumstat(out: string): Map<string, { additions?: number; deletions?: number }> {
  const counts = new Map<string, { additions?: number; deletions?: number }>();
  const fields = out.split("\0");
  for (let i = 0; i < fields.length; ) {
    const record = fields[i++];
    if (!record) continue;
    const [added, deleted, inlinePath] = record.split("\t");
    let path = inlinePath ?? "";
    if (path === "") {
      // Renames: "added\tdeleted\t" followed by the old and the new path as separate fields.
      i++;
      path = fields[i++] ?? "";
    }
    const count: { additions?: number; deletions?: number } = {};
    if (added !== "-" && added !== undefined) count.additions = Number(added);
    if (deleted !== "-" && deleted !== undefined) count.deletions = Number(deleted);
    counts.set(path, count);
  }
  return counts;
}
