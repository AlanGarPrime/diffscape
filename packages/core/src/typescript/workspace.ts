import { posix } from "node:path";
import type { Snapshot } from "../snapshot.js";

interface WorkspacePackage {
  /** Folder of its package.json ("" for the repository root). */
  dir: string;
  manifest: Record<string, unknown>;
}

/** Folders builds write to; packages point there, but the repository holds the source. */
const OUTPUT_DIR = /^(dist|build|lib|out|output|es|esm|cjs)\//;
const SOURCE_DIRS = ["src/", "source/", "lib/", ""];
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const BUILT_EXTENSION = /(\.d)?\.[cm]?[jt]sx?$/;
/** Conditions of an "exports" entry, most telling about the source first. */
const CONDITIONS = ["source", "development", "types", "typings", "import", "module", "default", "require", "node", "browser"];

/**
 * Finds the source behind `import "@scope/pkg/sub"` when the package lives in the same
 * repository (pnpm, npm or yarn workspaces). node_modules and build output are not in git, so
 * the entry a package.json names (`./dist/index.js`) is traced back to its source file.
 */
export class WorkspacePackages {
  private readonly byName = new Map<string, WorkspacePackage>();

  constructor(private readonly snapshot: Snapshot) {
    for (const [path, text] of snapshot.contents) {
      if (path !== "package.json" && !path.endsWith("/package.json")) continue;
      let manifest: unknown;
      try {
        manifest = JSON.parse(text);
      } catch {
        continue;
      }
      if (typeof manifest !== "object" || manifest === null) continue;
      const { name } = manifest as { name?: unknown };
      // Two packages of one name (fixtures, templates): the one nearest the root is the real one.
      if (typeof name !== "string") continue;
      const dir = path === "package.json" ? "" : posix.dirname(path);
      const known = this.byName.get(name);
      if (!known || dir.split("/").length < known.dir.split("/").length) {
        this.byName.set(name, { dir, manifest: manifest as Record<string, unknown> });
      }
    }
  }

  /** Repository path of the source file a bare specifier means; undefined for other packages. */
  resolve(specifier: string): string | undefined {
    const match = /^(@[^/]+\/[^/]+|[^@./][^/]*)(?:\/(.+))?$/.exec(specifier);
    const found = match && this.byName.get(match[1]!);
    if (!match || !found) return undefined;
    const subpath = match[2];
    for (const target of entryTargets(found.manifest, subpath)) {
      const source = this.sourceOf(found.dir, target);
      if (source) return source;
    }
    // No usable entry: the usual places.
    return this.sourceOf(found.dir, `dist/${subpath ?? "index"}.js`) ?? (subpath ? this.sourceOf(found.dir, `dist/${subpath}/index.js`) : undefined);
  }

  private sourceOf(dir: string, target: string): string | undefined {
    const file = posix.normalize(target).replace(/^\.\//, "");
    const has = (path: string): string | undefined => {
      const full = posix.join(dir, path);
      return this.snapshot.files.has(full) ? full : undefined;
    };
    const stem = file.replace(BUILT_EXTENSION, "");
    const inside = stem.replace(OUTPUT_DIR, "");
    // `dist/esm/index.js`: some builds nest one more output folder.
    const deeper = inside.replace(OUTPUT_DIR, "");
    // The file itself, unless it is build output someone committed: the source is what changes.
    const direct = OUTPUT_DIR.test(file) ? undefined : has(file);
    if (direct) return direct;
    for (const rest of new Set([inside, deeper])) {
      for (const folder of SOURCE_DIRS) {
        for (const extension of SOURCE_EXTENSIONS) {
          const candidate = has(`${folder}${rest}${extension}`);
          if (candidate) return candidate;
        }
      }
    }
    return has(file);
  }
}

/** Files a package.json names for the package itself or one of its subpaths. */
function entryTargets(manifest: Record<string, unknown>, subpath: string | undefined): string[] {
  const targets: string[] = [];
  const { exports } = manifest;
  if (exports !== undefined) {
    const key = subpath === undefined ? "." : `./${subpath}`;
    if (typeof exports === "string" || !hasSubpaths(exports)) {
      if (subpath === undefined) targets.push(...conditionTargets(exports));
    } else {
      const table = exports as Record<string, unknown>;
      if (key in table) targets.push(...conditionTargets(table[key]));
      else {
        // `"./*": "./dist/*.js"`; the longest matching pattern wins, as in Node.
        const patterns = Object.keys(table).filter((name) => name.includes("*")).sort((a, b) => b.length - a.length);
        for (const pattern of patterns) {
          const [before = "", after = ""] = pattern.split("*");
          if (key.length < pattern.length - 1 || !key.startsWith(before) || !key.endsWith(after)) continue;
          const star = key.slice(before.length, key.length - after.length);
          targets.push(...conditionTargets(table[pattern]).map((target) => target.replaceAll("*", star)));
          break;
        }
      }
    }
  }
  if (subpath === undefined) {
    for (const field of ["source", "types", "typings", "module", "main"]) {
      if (typeof manifest[field] === "string") targets.push(manifest[field]);
    }
  }
  return targets;
}

function hasSubpaths(exports: unknown): boolean {
  return typeof exports === "object" && exports !== null && Object.keys(exports).some((key) => key.startsWith("."));
}

/** The files of a target that may be split by conditions, nested in any depth. */
function conditionTargets(target: unknown): string[] {
  if (typeof target === "string") return [target];
  if (Array.isArray(target)) return target.flatMap(conditionTargets);
  if (typeof target !== "object" || target === null) return [];
  const rank = (name: string): number => (CONDITIONS.includes(name) ? CONDITIONS.indexOf(name) : CONDITIONS.length);
  return Object.entries(target)
    .sort(([a], [b]) => rank(a) - rank(b))
    .flatMap(([, value]) => conditionTargets(value));
}
