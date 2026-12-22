import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** A throwaway git repository in the temp folder, for tests. */
export class GitFixture {
  readonly dir = mkdtempSync(join(tmpdir(), "diffscape-test-"));

  constructor() {
    this.git("init", "-q", "-b", "main");
  }

  git(...args: string[]): string {
    return execFileSync(
      "git",
      [
        "-c", "core.autocrlf=false",
        "-c", "user.name=Test",
        "-c", "user.email=test@example.com",
        "-c", "commit.gpgsign=false",
        ...args,
      ],
      { cwd: this.dir, encoding: "utf8" },
    );
  }

  write(files: Record<string, string>): this {
    for (const [path, content] of Object.entries(files)) {
      const full = join(this.dir, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    return this;
  }

  remove(...paths: string[]): this {
    this.git("rm", "-q", ...paths);
    return this;
  }

  move(from: string, to: string): this {
    this.git("mv", from, to);
    return this;
  }

  commit(message = "change"): string {
    this.git("add", "-A");
    this.git("commit", "-q", "--allow-empty", "-m", message);
    return this.git("rev-parse", "HEAD").trim();
  }

  branch(name: string): this {
    this.git("switch", "-q", "-c", name);
    return this;
  }

  switch(name: string): this {
    this.git("switch", "-q", name);
    return this;
  }

  cleanup(): void {
    // Windows keeps a folder locked while a git process still runs in it; retry briefly.
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
