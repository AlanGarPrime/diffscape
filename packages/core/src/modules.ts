import type { Git } from "./git.js";
import type { ModuleDefinition, ModuleSummary } from "@diffscape/schema";

/**
 * Module descriptions live in the project repository, one Markdown file per module:
 *
 *     .diffscape/modules/audio-engine.md
 *     ---
 *     id: audio-engine
 *     title: Audio engine
 *     paths:
 *       - src/lib/audio/**
 *       - src/hooks/useEngine.ts
 *     ---
 *     Owns the single AudioContext and every audio node. ...
 *
 * The front matter is a small subset of YAML: `key: value` lines and lists of `- item`
 * lines (or `[a, b]`). A file belongs to the module whose matching pattern is the most
 * specific (the longest fixed part before the first wildcard).
 */
export const MODULES_DIR = ".diffscape/modules";

/** Longest module description kept in a map (the files themselves may say more). */
const MAX_SUMMARY = 400;
const MAX_CHECKS = 8;
const MAX_CHECK = 300;
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

export class ModuleFileError extends Error {
  override name = "ModuleFileError";
}

/** Whether a repository path is a module description. */
export function isModuleFile(path: string): boolean {
  return path.startsWith(`${MODULES_DIR}/`) && path.endsWith(".md") && !path.slice(MODULES_DIR.length + 1).includes("/");
}

/** Parses one module file. Throws {@link ModuleFileError} with a message naming the problem. */
export function parseModuleFile(source: string, text: string): ModuleDefinition {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") throw new ModuleFileError(`${source}: must start with a front matter line "---"`);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) throw new ModuleFileError(`${source}: the front matter has no closing "---"`);

  const fields = new Map<string, string | string[]>();
  let list: string[] | undefined;
  for (const [offset, line] of lines.slice(1, end).entries()) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const item = /^\s+-\s*(.*)$/.exec(line);
    if (item) {
      if (!list) throw new ModuleFileError(`${source}:${offset + 2}: a list item outside a list`);
      list.push(scalar(item[1] ?? ""));
      continue;
    }
    const pair = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!pair) throw new ModuleFileError(`${source}:${offset + 2}: expected "key: value", got "${line.trim()}"`);
    const [, key = "", rest = ""] = pair;
    const value = rest.trim();
    if (value === "" || value.startsWith("#")) {
      list = [];
      fields.set(key, list);
    } else if (value.startsWith("[")) {
      const close = value.lastIndexOf("]");
      if (close < 0) throw new ModuleFileError(`${source}:${offset + 2}: the list has no closing "]"`);
      list = undefined;
      fields.set(key, value.slice(1, close).split(",").map(scalar).filter((entry) => entry !== ""));
    } else {
      list = undefined;
      fields.set(key, scalar(value));
    }
  }

  const fileId = source.slice(source.lastIndexOf("/") + 1).replace(/\.md$/, "");
  const id = fields.get("id") ?? fileId;
  const title = fields.get("title");
  const paths = fields.get("paths");
  if (typeof id !== "string" || !ID_RE.test(id)) {
    throw new ModuleFileError(`${source}: id must be lowercase letters, digits and dashes, got ${JSON.stringify(id)}`);
  }
  if (typeof title !== "string" || title === "") throw new ModuleFileError(`${source}: title is required`);
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new ModuleFileError(`${source}: paths must be a list of at least one glob pattern`);
  }
  return {
    id,
    title,
    paths: paths.map(normalizePattern),
    description: lines.slice(end + 1).join("\n").trim(),
    source,
  };
}

export interface ModuleSet {
  /** Sorted by id. */
  modules: ModuleDefinition[];
  /** Files that could not be read, ids used twice, ids that differ from the file name. */
  problems: string[];
}

/** Parses module files by path, collecting problems instead of stopping at the first. */
export function loadModules(files: ReadonlyMap<string, string>): ModuleSet {
  const modules: ModuleDefinition[] = [];
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const [source, text] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    let module: ModuleDefinition;
    try {
      module = parseModuleFile(source, text);
    } catch (error) {
      problems.push((error as Error).message);
      continue;
    }
    const other = seen.get(module.id);
    if (other) {
      problems.push(`${source}: id "${module.id}" is already used by ${other}`);
      continue;
    }
    const fileId = source.slice(source.lastIndexOf("/") + 1).replace(/\.md$/, "");
    if (fileId !== module.id) problems.push(`${source}: id "${module.id}" differs from the file name; name the file ${module.id}.md`);
    seen.set(module.id, source);
    modules.push(module);
  }
  modules.sort((a, b) => a.id.localeCompare(b.id));
  return { modules, problems };
}

/** Reads the module descriptions of a commit. */
export async function readModulesAt(git: Git, sha: string, files: Iterable<string>): Promise<ModuleSet> {
  const paths = [...files].filter(isModuleFile);
  if (paths.length === 0) return { modules: [], problems: [] };
  return loadModules(await git.readFiles(sha, paths));
}

interface CompiledPattern {
  module: ModuleDefinition;
  pattern: string;
  regex: RegExp;
  specificity: number;
}

export interface ModuleMatch {
  module: ModuleDefinition;
  /** The pattern that decided it. */
  pattern: string;
  /** Other modules whose patterns also match, less specifically. */
  others: ModuleDefinition[];
}

/** Assigns repository paths to modules. */
export class ModuleIndex {
  private readonly patterns: CompiledPattern[];

  constructor(readonly modules: readonly ModuleDefinition[]) {
    this.patterns = modules.flatMap((module) =>
      module.paths.map((pattern) => ({ module, pattern, regex: globToRegExp(pattern), specificity: specificity(pattern) })),
    );
  }

  /** The module a file belongs to, with the deciding pattern; undefined when none matches. */
  match(path: string): ModuleMatch | undefined {
    let best: CompiledPattern | undefined;
    const matching = new Set<ModuleDefinition>();
    for (const candidate of this.patterns) {
      if (!candidate.regex.test(path)) continue;
      matching.add(candidate.module);
      // Strictly more specific wins; on a tie the module that comes first (by id) keeps it.
      if (!best || candidate.specificity > best.specificity) best = candidate;
    }
    if (!best) return undefined;
    matching.delete(best.module);
    return { module: best.module, pattern: best.pattern, others: [...matching] };
  }

  moduleOf(path: string): ModuleDefinition | undefined {
    return this.match(path)?.module;
  }
}

const CHECKS_HEADING = /^(?:#{1,6}\s+(?:review )?checks|(?:#{1,6}\s+)?what a reviewer must check)\s*(?::\s*(.*))?$/i;

/**
 * The review checks of a description: the list under a `## Review checks` heading (or the
 * line "What a reviewer must check:"), or the text after that colon when there is no list.
 */
function moduleChecks(description: string): string[] {
  const lines = description.split(/\r?\n/);
  const start = lines.findIndex((line) => CHECKS_HEADING.test(line.trim()));
  if (start < 0) return [];
  const checks: string[] = [];
  const inline = CHECKS_HEADING.exec(lines[start]!.trim())?.[1];
  if (inline) checks.push(inline);
  let gap = false;
  for (const line of lines.slice(start + 1)) {
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item) checks.push(item[1]!);
    else if (line.trim() === "") {
      if (inline) break;
      gap = true;
      continue;
    } else if (gap || checks.length === 0 || /^#{1,6}\s/.test(line)) break;
    // A line right after an entry continues it.
    else checks[checks.length - 1] += ` ${line.trim()}`;
    gap = false;
  }
  return checks.slice(0, MAX_CHECKS).map((check) => shorten(check.trim(), MAX_CHECK));
}

/** What a map says about a module: its title, the start of its description and its checks. */
export function moduleSummary(module: ModuleDefinition): ModuleSummary {
  const summary: ModuleSummary = { id: module.id, title: module.title };
  const paragraph = module.description.split(/\r?\n\s*\r?\n/)[0]?.replace(/\s+/g, " ").trim() ?? "";
  if (paragraph !== "") summary.description = shorten(paragraph, MAX_SUMMARY);
  const checks = moduleChecks(module.description);
  if (checks.length > 0) summary.checks = checks;
  return summary;
}

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Compiles a glob pattern: `**` crosses folders, `*` and `?` stay within one, `{a,b}` picks
 * one of several. A pattern without wildcards names a file or a whole folder; a trailing `/`
 * names a folder.
 */
export function globToRegExp(pattern: string): RegExp {
  const glob = normalizePattern(pattern);
  if (!/[*?{]/.test(glob)) {
    const folder = glob.endsWith("/") ? glob.slice(0, -1) : glob;
    return new RegExp(`^${escape(folder)}(?:/.*)?$`);
  }
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === "*" && glob[i + 1] === "*") {
      const atStart = i === 0 || glob[i - 1] === "/";
      const slashAfter = glob[i + 2] === "/";
      if (atStart && slashAfter) {
        source += "(?:.*/)?"; // `**/`: any folders, or none
        i += 2;
      } else if (atStart && i + 2 === glob.length) {
        source += ".*"; // trailing `**`: everything below
        i += 1;
      } else {
        source += "[^/]*";
        i += 1;
      }
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else if (char === "{") {
      const close = glob.indexOf("}", i);
      if (close < 0) {
        source += escape(char);
        continue;
      }
      source += `(?:${glob.slice(i + 1, close).split(",").map(escape).join("|")})`;
      i = close;
    } else {
      source += escape(char);
    }
  }
  if (glob.endsWith("/")) source += ".*";
  return new RegExp(`^${source}$`);
}

/** How specific a pattern is: the length of its fixed part before the first wildcard. */
function specificity(pattern: string): number {
  const wildcard = pattern.search(/[*?{]/);
  return wildcard < 0 ? pattern.length + 1 : wildcard;
}

function normalizePattern(pattern: string): string {
  return pattern.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");
}

/** A YAML-like scalar: quoted text as is, otherwise up to a ` #` comment. */
function scalar(value: string): string {
  const text = value.trim();
  const quote = text[0];
  if (quote === '"' || quote === "'") {
    const close = text.indexOf(quote, 1);
    if (close > 0) return text.slice(1, close);
  }
  return text.replace(/\s+#.*$/, "").trim();
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
