import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { text as readStream } from "node:stream/consumers";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { PR_MAP_SCHEMA_VERSION, buildPrMap, buildProjectIndex, type PrMap } from "@pr-atlas/core";
import { renderHtml, renderMermaidMarkdown } from "@pr-atlas/render";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /** Reads standard input (for `render -`). */
  stdin?(): Promise<string>;
}

const processIo: Io = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  stdin: () => readStream(process.stdin),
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
  /** Accepts positional arguments (file names). */
  positionals?: boolean;
  run?: (values: Values, positionals: string[], io: Io) => Promise<number>;
}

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
      "  --no-diffs            Leave out diffs, symbol diffs and usages (smaller map)",
      "  --max-diff-lines <n>  Diff lines kept in the whole map (default: 6000; 400 per file)",
      "  --repo <path>         Repository directory (default: current directory)",
      "  --out <file>          Write JSON to a file instead of stdout",
      "  --html <file>         Also write the interactive HTML map",
      "  --compact             Single-line JSON",
    ],
    options: {
      repo: { type: "string" },
      out: { type: "string" },
      html: { type: "string" },
      compact: { type: "boolean" },
      base: { type: "string" },
      head: { type: "string" },
      pr: { type: "string" },
      "impact-depth": { type: "string" },
      deps: { type: "boolean" },
      diffs: { type: "boolean", default: true },
      "max-diff-lines": { type: "string" },
    },
    run: async (values, _positionals, io) => {
      const map = await buildPrMap({
        diffs: values["diffs"] !== false,
        ...(typeof values["max-diff-lines"] === "string"
          ? { maxDiffLines: nonNegativeInt(values["max-diff-lines"], "--max-diff-lines") }
          : {}),
        cwd: repoDir(values),
        ...(typeof values["base"] === "string" ? { base: values["base"] } : {}),
        ...(typeof values["head"] === "string" ? { head: values["head"] } : {}),
        ...(typeof values["pr"] === "string" ? { pr: { number: positiveInt(values["pr"], "--pr") } } : {}),
        impactDepth:
          typeof values["impact-depth"] === "string" ? nonNegativeInt(values["impact-depth"], "--impact-depth") : 1,
        includeDependencies: values["deps"] === true,
        toolVersion: VERSION,
      });
      if (typeof values["html"] === "string") await writeOutput(values["html"], await renderHtml(map), io);
      await emit(json(map, values), values, io);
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
    options: {
      repo: { type: "string" },
      out: { type: "string" },
      compact: { type: "boolean" },
      ref: { type: "string" },
    },
    run: async (values, _positionals, io) => {
      const index = await buildProjectIndex({
        cwd: repoDir(values),
        ...(typeof values["ref"] === "string" ? { ref: values["ref"] } : {}),
      });
      await emit(json(index, values), values, io);
      return 0;
    },
  },
  {
    name: "render",
    stage: 2,
    summary: "Render a change map as single-file HTML and a Mermaid preview",
    usage: [
      "pr-atlas render <map.json | -> [options]",
      "",
      "  --out <file>       Write the HTML page to a file (default: stdout)",
      "  --mermaid <file>   Also write a Mermaid preview as a Markdown code block",
      "  --max-files <n>    Files drawn in the Mermaid preview (default: 30)",
      "  --title <text>     Page title",
    ],
    positionals: true,
    options: {
      out: { type: "string" },
      mermaid: { type: "string" },
      "max-files": { type: "string" },
      title: { type: "string" },
    },
    run: async (values, positionals, io) => {
      const [input] = positionals;
      if (input === undefined || positionals.length > 1) throw new Error("expects one map file (or - for stdin)");
      const source = input === "-" ? await (io.stdin ?? processIo.stdin!)() : await readFile(resolve(input), "utf8");
      const map = parseMap(source, input);

      if (typeof values["mermaid"] === "string") {
        const maxFiles =
          typeof values["max-files"] === "string" ? positiveInt(values["max-files"], "--max-files") : undefined;
        await writeOutput(values["mermaid"], renderMermaidMarkdown(map, maxFiles ? { maxFiles } : {}), io);
      }
      const html = await renderHtml(map, typeof values["title"] === "string" ? { title: values["title"] } : {});
      await emit(html, values, io);
      return 0;
    },
  },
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
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...rest],
      options: { ...command.options, help: { type: "boolean", short: "h" } },
      strict: true,
      allowPositionals: command.positionals === true,
      // `--no-diffs` turns off a boolean that defaults to on.
      allowNegative: true,
    }));
  } catch (error) {
    io.err(`${(error as Error).message}\n\n${(command.usage ?? []).join("\n")}\n`);
    return 1;
  }
  if (values["help"]) {
    io.out(`${[command.summary, "", ...(command.usage ?? [])].join("\n")}\n`);
    return 0;
  }

  try {
    return await command.run(values, positionals, io);
  } catch (error) {
    io.err(`pr-atlas ${command.name}: ${(error as Error).message}\n`);
    return 1;
  }
}

function json(data: unknown, values: Values): string {
  return `${JSON.stringify(data, null, values["compact"] ? undefined : 2)}\n`;
}

/** Writes to `--out` when given, otherwise to stdout. */
async function emit(content: string, values: Values, io: Io): Promise<void> {
  if (typeof values["out"] === "string") await writeOutput(values["out"], content, io);
  else io.out(content);
}

async function writeOutput(file: string, content: string, io: Io): Promise<void> {
  const path = resolve(file);
  await writeFile(path, content, "utf8");
  io.err(`pr-atlas: wrote ${path}\n`);
}

function parseMap(source: string, name: string): PrMap {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    throw new Error(`${name} is not valid JSON: ${(error as Error).message}`);
  }
  const map = data as Partial<PrMap> | null;
  if (map?.schema !== PR_MAP_SCHEMA_VERSION || !Array.isArray(map.files) || !Array.isArray(map.edges)) {
    throw new Error(`${name} is not a pr-atlas map (schema ${PR_MAP_SCHEMA_VERSION}); create one with "pr-atlas pr"`);
  }
  return { ...map, groups: map.groups ?? [] } as PrMap;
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
