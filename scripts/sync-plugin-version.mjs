#!/usr/bin/env node
// Gives the Claude Code plugin the version of the packages (run by `pnpm release:version`).
// Claude Code updates an installed plugin only when plugin.json's version changes.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("..", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("packages/cli/package.json", root), "utf8"));
const manifestPath = fileURLToPath(new URL(".claude-plugin/plugin.json", root));
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

if (manifest.version === version) {
  console.log(`plugin.json is already at ${version}`);
} else {
  console.log(`plugin.json: ${manifest.version} -> ${version}`);
  manifest.version = version;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}
