#!/usr/bin/env node
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { PR_MAP_SCHEMA_VERSION } from "@pr-atlas/core";

/** Planned commands; each lands in the stage noted (see docs/design.md, "Roadmap"). */
const COMMANDS = [
  { name: "index", stage: 1, summary: "Build the dependency graph of the project" },
  { name: "pr", stage: 1, summary: "Build the change map of a pull request (base...head) as JSON" },
  { name: "render", stage: 2, summary: "Render a change map as single-file HTML and a Mermaid preview" },
  { name: "publish", stage: 3, summary: "Publish a change map: data branch, PR comment, check run" },
  { name: "intent", stage: 4, summary: "Read or write the intent block in a PR description" },
  { name: "init", stage: 4, summary: "Set up .pr-atlas/ and the CI workflow in a project" },
] as const;

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

function usage(): string {
  const width = Math.max(...COMMANDS.map((command) => command.name.length));
  const lines = COMMANDS.map(
    (command) => `  ${command.name.padEnd(width)}  ${command.summary} (stage ${command.stage})`,
  );
  return [
    `pr-atlas ${version} — change maps for reviewing pull requests`,
    "",
    "Usage: pr-atlas <command> [options]",
    "",
    "Commands (not implemented yet):",
    ...lines,
    "",
    "Options:",
    "  -h, --help     Show this help",
    "  -v, --version  Show the version",
    "",
    `Writes PR maps in schema version ${PR_MAP_SCHEMA_VERSION}.`,
  ].join("\n");
}

function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: false,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values["version"]) {
    console.log(version);
    return 0;
  }
  const [name] = positionals;
  if (values["help"] || name === undefined) {
    console.log(usage());
    return 0;
  }

  const command = COMMANDS.find((candidate) => candidate.name === name);
  if (!command) {
    console.error(`Unknown command: ${name}\n\n${usage()}`);
    return 1;
  }
  console.error(
    `pr-atlas ${command.name} is not implemented yet (planned for stage ${command.stage}, see docs/design.md).`,
  );
  return 2;
}

process.exitCode = main(process.argv.slice(2));
