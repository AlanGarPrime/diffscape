#!/usr/bin/env node
// Runs the diffscape CLI for the skills of the Claude Code plugin.
//
// The plugin is this whole repository, so it carries the CLI's source but not a build of it.
// Like the GitHub Action, it builds the CLI with pnpm the first time it is needed after an
// install or an update (each version gets its own folder), then reuses the build.
//
// $DIFFSCAPE_CLI, the path to a built cli.js, overrides all of this (for development).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const builtCli = join(root, "packages", "cli", "dist", "cli.js");
// The last file the build writes: if it exists, the build finished.
const lastOutput = join(root, "packages", "render", "dist", "viewer.bundle.js");
const lock = join(root, ".diffscape-build.lock");
const STALE_LOCK_MS = 10 * 60 * 1000;

function fail(message) {
  process.stderr.write(`diffscape plugin: ${message}\n`);
  process.exit(1);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function built() {
  return existsSync(builtCli) && existsSync(lastOutput);
}

function pnpm(args) {
  // pnpm is a .cmd shim on Windows, which only a shell can start; the arguments are fixed.
  const result = spawnSync("pnpm", args, {
    cwd: root,
    stdio: ["ignore", process.stderr, process.stderr],
    shell: process.platform === "win32",
  });
  if (result.error || result.status !== 0) {
    fail(
      `"pnpm ${args.join(" ")}" failed in ${root}. diffscape needs Node.js 24+ and pnpm ` +
        "(https://pnpm.io/installation) to build itself on first use.",
    );
  }
}

/** Builds the CLI once; other sessions that start meanwhile wait for that build. */
function build() {
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (built()) return;
      if (Date.now() - statSync(lock, { throwIfNoEntry: false })?.mtimeMs > STALE_LOCK_MS) rmSync(lock, { recursive: true, force: true });
      else sleep(2000);
    }
  }
  try {
    if (built()) return;
    process.stderr.write("diffscape plugin: first run of this version, building the CLI with pnpm (about a minute)...\n");
    pnpm(["install", "--frozen-lockfile"]);
    pnpm(["build"]);
    if (!built()) fail(`the build finished but ${builtCli} is missing`);
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

let cli = process.env.DIFFSCAPE_CLI;
if (cli) {
  cli = resolve(cli);
  if (!existsSync(cli)) fail(`DIFFSCAPE_CLI points to ${cli}, which does not exist`);
} else {
  if (!built()) build();
  cli = builtCli;
}

const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: "inherit" });
if (result.error) fail(result.error.message);
process.exit(result.status ?? 1);
