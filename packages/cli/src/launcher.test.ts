import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { VERSION } from "./run.js";

// The script the Claude Code plugin's skills run: scripts/pr-atlas.mjs at the repository root.
const launcher = fileURLToPath(new URL("../../../scripts/pr-atlas.mjs", import.meta.url));
const builtCli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const builtViewer = fileURLToPath(new URL("../../render/dist/viewer.bundle.js", import.meta.url));

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function launch(args: string[], env: Record<string, string | undefined> = {}): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [launcher, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
}

describe("plugin launcher", () => {
  it("passes arguments and the exit code through to $PR_ATLAS_CLI", () => {
    dir = mkdtempSync(join(tmpdir(), "pr-atlas-launcher-"));
    const stub = join(dir, "cli.js");
    writeFileSync(stub, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\nprocess.exit(3);\n");
    const result = launch(["intent", "check", "my intent.json"], { PR_ATLAS_CLI: stub });
    expect(result.status).toBe(3);
    expect(JSON.parse(result.stdout)).toEqual(["intent", "check", "my intent.json"]);
  });

  it("says so when $PR_ATLAS_CLI points nowhere", () => {
    const result = launch(["--version"], { PR_ATLAS_CLI: join(tmpdir(), "pr-atlas-missing", "cli.js") });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("PR_ATLAS_CLI points to");
  });

  // Uses the build of this checkout; without one the launcher would start a pnpm build.
  it.skipIf(!existsSync(builtCli) || !existsSync(builtViewer))("runs the CLI built in this checkout", () => {
    const result = launch(["--version"], { PR_ATLAS_CLI: undefined });
    expect(result.stderr).toBe("");
    expect(result.stdout.trim()).toBe(VERSION);
  });
});
