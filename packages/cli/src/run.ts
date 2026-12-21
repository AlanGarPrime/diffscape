import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { PR_MAP_SCHEMA_VERSION, buildPrMap, buildProjectIndex } from "@pr-atlas/core";

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

const processIo: Io = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
};

const require = createRequire(import.meta.url);
export const VERSION = (require("../package.json") as { version: string }).version;

type Options = NonNullable<ParseArgsConfig["options"]>;
type Values = Record<string, string | boolean | undefined>;

interface Command {
  name: string;
  stage: number;
  summary: string;
  usage?: string[];
  options?: Options;
  run?: (values: Values, io: Io) => Promise<number>;
}

const outputOptions: Options = {
  repo: { type: "string" },
  out: { type: "string" },
  compact: { type: "boolean" },
};

const COMMANDS: Command[] = [
  {
    name: "pr",
    stage: 1,
    summary: "Build the change map of a pull request (base...head) as JSON",
    usage: [
      "pr-atlas pr [--base <ref>] [--head <ref>] [options]",
      "",
      "  --base <ref>          Target branch (default: origin/HEAD, origin/main, main, master)",
      "  --head <ref>          Branch or commit with the changes (default: HEAD)",
      "  --pr <number>         Pull request number to record in the map",
      "  --impact-depth <n>    Hops of unchanged importers to show (default: 1, 0 = none)",
      "  --deps                Also show unchanged files that changed files import",
      "  --repo <path>         Repository directory (default: current directory)",
      "  --out <file>          Write JSON to a file instead of stdout",
      "  --compact             Single-line JSON",
    ],
    options: {
      ...outputOptions,
      base: { type: "string" },
      head: { type: "string" },
      pr: { type: "string" },
      "impact-depth": { type: "string" },
      deps: { type: "boolean" },
    },
    run: async (values, io) => {
      const map = await buildPrMap({
        cwd: repoDir(values),
        ...(typeof values["base"] === "string" ? { base: values["base"] } : {}),
        ...(typeof values["head"] === "string" ? { head: values["head"] } : {}),
        ...(typeof values["pr"] === "string" ? { pr: { number: positiveInt(values["pr"], "--pr") } } : {}),
        impactDepth:
          typeof values["impact-depth"] === "string" ? nonNegativeInt(values["impact-depth"], "--impact-depth") : 1,
        includeDependencies: values["deps"] === true,
        toolVersion: VERSION,
      });
      await emit(map, values, io);
      return 0;
    },
  },
  {
    name: "index",
    stage: 1,
    summary: "Build the dependency graph of the whole project (unstable format)",
    usage: [
      "pr-atlas index [--ref <ref>] [options]",
      "",
      "  --ref <ref>     Commit to index (default: HEAD)",
      "  --repo <path>   Repository directory (default: current directory)",
      "  --out <file>    Write JSON to a file instead of stdout",
      "  --compact       Single-line JSON",
    ],
    options: { ...outputOptions, ref: { type: "string" } },
    run: async (values, io) => {
      const index = await buildProjectIndex({
        cwd: repoDir(values),
        ...(typeof values["ref"] === "string" ? { ref: values["ref"] } : {}),
      });
      await emit(index, values, io);
      return 0;
    },
  },
  { name: "render", stage: 2, summary: "Render a change map as single-file HTML and a Mermaid preview" },
  { name: "publish", stage: 3, summary: "Publish a change map: data branch, PR comment, check run" },
  { name: "intent", stage: 4, summary: "Read or write the intent block in a PR description" },
  { name: "init", stage: 4, summary: "Set up .pr-atlas/ and the CI workflow in a project" },
];

export function usage(): string {
  const width = Math.max(...COMMANDS.map((command) => command.name.length));
  const lines = COMMANDS.map((command) => {
    const note = command.run ? "" : ` (stage ${command.stage}, not implemented yet)`;
    return `  ${command.name.padEnd(width)}  ${command.summary}${note}`;
  });
  return [
    `pr-atlas ${VERSION} — change maps for reviewing pull requests`,
    "",
    "Usage: pr-atlas <command> [options]",
    "",
    "Commands:",
    ...lines,
    "",
    "Options:",
    "  -h, --help     Show help (also: pr-atlas <command> --help)",
    "  -v, --version  Show the version",
    "",
    `Writes PR maps in schema version ${PR_MAP_SCHEMA_VERSION}.`,
  ].join("\n");
}

export async function run(argv: readonly string[], io: Io = processIo): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "-h" || name === "--help") {
    io.out(`${usage()}\n`);
    return 0;
  }
  if (name === "-v" || name === "--version") {
    io.out(`${VERSION}\n`);
    return 0;
  }

  const command = COMMANDS.find((candidate) => candidate.name === name);
  if (!command) {
    io.err(`Unknown command: ${name}\n\n${usage()}\n`);
    return 1;
  }
  if (!command.run) {
    io.err(`pr-atlas ${command.name} is not implemented yet (planned for stage ${command.stage}, see docs/design.md).\n`);
    return 2;
  }

  let values: Values;
  try {
    values = parseArgs({
      args: [...rest],
      options: { ...command.options, help: { type: "boolean", short: "h" } },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (error) {
    io.err(`${(error as Error).message}\n\n${(command.usage ?? []).join("\n")}\n`);
    return 1;
  }
  if (values["help"]) {
    io.out(`${[command.summary, "", ...(command.usage ?? [])].join("\n")}\n`);
    return 0;
  }

  try {
    return await command.run(values, io);
  } catch (error) {
    io.err(`pr-atlas ${command.name}: ${(error as Error).message}\n`);
    return 1;
  }
}

async function emit(data: unknown, values: Values, io: Io): Promise<void> {
  const json = `${JSON.stringify(data, null, values["compact"] ? undefined : 2)}\n`;
  if (typeof values["out"] === "string") {
    const path = resolve(values["out"]);
    await writeFile(path, json, "utf8");
    io.err(`pr-atlas: wrote ${path}\n`);
  } else {
    io.out(json);
  }
}

function repoDir(values: Values): string {
  return typeof values["repo"] === "string" ? resolve(values["repo"]) : process.cwd();
}

function positiveInt(text: string, flag: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${flag} must be a positive integer, got "${text}"`);
  return value;
}

function nonNegativeInt(text: string, flag: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${flag} must be 0 or a positive integer, got "${text}"`);
  return value;
}
