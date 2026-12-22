import { createHash } from "node:crypto";
import { posix } from "node:path";
// TypeScript 6 is the last release with the in-process compiler API (TypeScript 7 is native).
import ts from "typescript6";
import type { EdgeKind, SymbolKind } from "@diffscape/schema";
import type { Snapshot } from "../snapshot.js";
import { WorkspacePackages } from "./workspace.js";

/** Virtual absolute root under which snapshot paths are presented to the compiler. */
const ROOT = "/repo";

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ".ts": "typescript",
  ".tsx": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
};

const CONFIG_RE = /(^|\/)(tsconfig|jsconfig)(\.[^/]*)?\.json$/;

export function languageOf(path: string): string | undefined {
  return LANGUAGE_BY_EXTENSION[posix.extname(path).toLowerCase()];
}

/** Files whose contents the analysis needs: sources, tsconfig/jsconfig files, package.json. */
export function needsContent(path: string): boolean {
  return (
    languageOf(path) !== undefined ||
    CONFIG_RE.test(path) ||
    path === "package.json" ||
    path.endsWith("/package.json")
  );
}

export interface ImportRef {
  /** Repository path of the imported file. */
  to: string;
  kind: EdgeKind;
  names: string[];
  /** Local names the import binds: `import { a as b }` → { imported: "a", local: "b" }; namespaces use "*". */
  bindings: ImportBinding[];
  /**
   * What this file passes on from there: `export { a as b } from` → { imported: "a", exported:
   * "b" }; `export * from` → "*", "*"; `export * as ns from` → "*", "ns".
   */
  reExports?: ReExport[];
}

export interface ReExport {
  imported: string;
  exported: string;
}

export interface ImportBinding {
  imported: string;
  local: string;
}

export interface ExportedSymbol {
  name: string;
  kind: SymbolKind;
  /** Fingerprint of the declaration's tokens; ignores comments and formatting. */
  hash: string;
  /** Source of the definition: the declaration, then the private helpers it uses. */
  text: string;
}

export interface FileAnalysis {
  path: string;
  language: string;
  imports: ImportRef[];
  exports: ExportedSymbol[];
}

/** Resolves and parses every TypeScript/JavaScript file of a snapshot. */
export function analyzeTypeScript(snapshot: Snapshot): Map<string, FileAnalysis> {
  const fs = new VirtualFs(snapshot);
  const projects = new ProjectConfigs(snapshot, fs);
  const workspace = new WorkspacePackages(snapshot);
  const result = new Map<string, FileAnalysis>();

  for (const path of [...snapshot.files].sort()) {
    const language = languageOf(path);
    const text = snapshot.contents.get(path);
    if (!language || text === undefined) continue;

    const source = ts.createSourceFile(toAbs(path), text, ts.ScriptTarget.Latest, false, scriptKind(path));
    const config = projects.configFor(path);
    const imports: ImportRef[] = [];
    for (const raw of collectImports(source)) {
      const to = resolveImport(raw.specifier, path, config, fs) ?? workspace.resolve(raw.specifier);
      if (to !== undefined && to !== path) {
        imports.push({ to, kind: raw.kind, names: raw.names, bindings: raw.bindings, ...(raw.reExports ? { reExports: raw.reExports } : {}) });
      }
    }
    result.set(path, {
      path,
      language,
      imports: mergeImports(imports),
      exports: collectExports(source, isJsxFile(path)),
    });
  }
  return result;
}

// ---------------------------------------------------------------------------------------
// Virtual file system over a snapshot

function toAbs(rel: string): string {
  return rel === "" ? ROOT : `${ROOT}/${rel}`;
}

function toRel(abs: string): string | undefined {
  const normalized = posix.normalize(abs.replace(/\\/g, "/")).replace(/\/$/, "");
  if (normalized === ROOT) return "";
  if (!normalized.startsWith(`${ROOT}/`)) return undefined;
  return normalized.slice(ROOT.length + 1);
}

type MatchFiles = (
  path: string,
  extensions: readonly string[] | undefined,
  excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined,
  useCaseSensitiveFileNames: boolean,
  currentDirectory: string,
  depth: number | undefined,
  getFileSystemEntries: (path: string) => { files: readonly string[]; directories: readonly string[] },
  realpath: (path: string) => string,
) => string[];

/**
 * `ts.matchFiles` implements tsconfig include/exclude globbing exactly like tsc. It is not
 * in the public typings, but TypeScript 6 is the final JavaScript release, so it will not
 * move. A plain extension filter is the fallback if it is ever missing.
 */
const matchFiles = (ts as unknown as { matchFiles?: MatchFiles }).matchFiles;

class VirtualFs implements ts.ModuleResolutionHost, ts.ParseConfigHost {
  readonly useCaseSensitiveFileNames = true;
  private readonly dirs = new Map<string, { files: Set<string>; directories: Set<string> }>();

  constructor(private readonly snapshot: Snapshot) {
    this.dir("");
    for (const file of snapshot.files) {
      const parts = file.split("/");
      let current = "";
      for (const part of parts.slice(0, -1)) {
        this.dir(current).directories.add(part);
        current = current === "" ? part : `${current}/${part}`;
        this.dir(current);
      }
      this.dir(current).files.add(parts.at(-1) ?? file);
    }
  }

  has(path: string): boolean {
    return this.snapshot.files.has(path);
  }

  fileExists = (abs: string): boolean => {
    const rel = toRel(abs);
    return rel !== undefined && this.snapshot.files.has(rel);
  };

  readFile = (abs: string): string | undefined => {
    const rel = toRel(abs);
    return rel === undefined ? undefined : this.snapshot.contents.get(rel);
  };

  directoryExists = (abs: string): boolean => {
    const rel = toRel(abs);
    return rel !== undefined && this.dirs.has(rel);
  };

  getDirectories = (abs: string): string[] => [...this.entries(abs).directories];

  getCurrentDirectory = (): string => ROOT;

  realpath = (abs: string): string => abs;

  readDirectory = (
    rootDir: string,
    extensions: readonly string[],
    excludes: readonly string[] | undefined,
    includes: readonly string[],
    depth?: number,
  ): string[] => {
    if (matchFiles) {
      return matchFiles(rootDir, extensions, excludes, includes, true, ROOT, depth, this.entries, this.realpath);
    }
    const base = toRel(rootDir) ?? "";
    return [...this.snapshot.files]
      .filter((file) => (base === "" || file.startsWith(`${base}/`)) && extensions.some((ext) => file.endsWith(ext)))
      .map(toAbs);
  };

  private entries = (abs: string): { files: string[]; directories: string[] } => {
    const rel = toRel(abs);
    const entry = rel === undefined ? undefined : this.dirs.get(rel);
    return { files: entry ? [...entry.files] : [], directories: entry ? [...entry.directories] : [] };
  };

  private dir(path: string): { files: Set<string>; directories: Set<string> } {
    let entry = this.dirs.get(path);
    if (!entry) {
      entry = { files: new Set(), directories: new Set() };
      this.dirs.set(path, entry);
    }
    return entry;
  }
}

// ---------------------------------------------------------------------------------------
// tsconfig / jsconfig handling

interface ProjectConfig {
  /** Directory of the config file ("" for the repository root). */
  dir: string;
  path: string;
  options: ts.CompilerOptions;
  /** Source files the config includes. */
  fileNames: ReadonlySet<string>;
  cache: ts.ModuleResolutionCache;
}

class ProjectConfigs {
  private readonly configs: ProjectConfig[] = [];
  private readonly fallback: ProjectConfig;

  constructor(snapshot: Snapshot, fs: VirtualFs) {
    for (const path of [...snapshot.files].sort()) {
      if (!CONFIG_RE.test(path)) continue;
      const text = snapshot.contents.get(path);
      if (text === undefined) continue;
      const json = ts.parseConfigFileTextToJson(toAbs(path), text);
      if (json.error || typeof json.config !== "object" || json.config === null) continue;
      const dir = parentDir(path);
      // Configuration errors (deprecated options, empty "files") do not matter for resolution.
      const parsed = ts.parseJsonConfigFileContent(json.config, fs, toAbs(dir), undefined, toAbs(path));
      const fileNames = new Set<string>();
      for (const name of parsed.fileNames) {
        const rel = toRel(name);
        if (rel !== undefined) fileNames.add(rel);
      }
      this.configs.push(makeConfig(dir, path, parsed.options, fileNames));
    }
    this.fallback = makeConfig("", "", {}, new Set());
  }

  /**
   * The config that includes the file, preferring the one closest to it; otherwise the
   * nearest tsconfig.json/jsconfig.json above it; otherwise bundler-style defaults.
   */
  configFor(path: string): ProjectConfig {
    let best: ProjectConfig | undefined;
    for (const config of this.configs) {
      if (!config.fileNames.has(path)) continue;
      if (!best || isBetterConfig(config, best)) best = config;
    }
    if (best) return best;

    for (let dir = parentDir(path); ; dir = parentDir(dir)) {
      const prefix = dir === "" ? "" : `${dir}/`;
      const nearest = this.configs.find(
        (config) => config.path === `${prefix}tsconfig.json` || config.path === `${prefix}jsconfig.json`,
      );
      if (nearest) return nearest;
      if (dir === "") return this.fallback;
    }
  }
}

function isBetterConfig(candidate: ProjectConfig, current: ProjectConfig): boolean {
  if (candidate.dir.length !== current.dir.length) return candidate.dir.length > current.dir.length;
  const candidateIsMain = posix.basename(candidate.path) === "tsconfig.json";
  const currentIsMain = posix.basename(current.path) === "tsconfig.json";
  if (candidateIsMain !== currentIsMain) return candidateIsMain;
  return candidate.path < current.path;
}

function makeConfig(
  dir: string,
  path: string,
  options: ts.CompilerOptions,
  fileNames: ReadonlySet<string>,
): ProjectConfig {
  const resolution: ts.CompilerOptions = { ...options, allowJs: true, resolveJsonModule: true };
  if (resolution.moduleResolution === undefined) {
    resolution.moduleResolution = ts.ModuleResolutionKind.Bundler;
    resolution.module = ts.ModuleKind.ESNext;
  }
  const cache = ts.createModuleResolutionCache(ROOT, (name) => name, resolution);
  return { dir, path, options: resolution, fileNames, cache };
}

function parentDir(path: string): string {
  const dir = posix.dirname(path);
  return dir === "." ? "" : dir;
}

// ---------------------------------------------------------------------------------------
// Imports

interface RawImport {
  specifier: string;
  kind: EdgeKind;
  names: string[];
  bindings: ImportBinding[];
  reExports?: ReExport[];
}

function collectImports(source: ts.SourceFile): RawImport[] {
  const found: RawImport[] = [];

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      const names: string[] = [];
      const bindings: ImportBinding[] = [];
      let typeOnly = clause?.isTypeOnly ?? false;
      if (clause?.name) {
        names.push("default");
        bindings.push({ imported: "default", local: clause.name.text });
      }
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) {
        names.push("*");
        bindings.push({ imported: "*", local: named.name.text });
      }
      if (named && ts.isNamedImports(named)) {
        for (const element of named.elements) {
          const imported = (element.propertyName ?? element.name).text;
          names.push(imported);
          bindings.push({ imported, local: element.name.text });
        }
        const allTypes = named.elements.length > 0 && named.elements.every((element) => element.isTypeOnly);
        if (!clause?.name && allTypes) typeOnly = true;
      }
      found.push({
        specifier: statement.moduleSpecifier.text,
        kind: typeOnly ? "type-import" : "import",
        names,
        bindings,
      });
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const clause = statement.exportClause;
      const names =
        !clause || ts.isNamespaceExport(clause)
          ? ["*"]
          : clause.elements.map((element) => (element.propertyName ?? element.name).text);
      found.push({ specifier: statement.moduleSpecifier.text, kind: "re-export", names, bindings: [], reExports: reExportsOf(clause) });
    } else if (
      ts.isImportEqualsDeclaration(statement) &&
      ts.isExternalModuleReference(statement.moduleReference) &&
      ts.isStringLiteral(statement.moduleReference.expression)
    ) {
      found.push({
        specifier: statement.moduleReference.expression.text,
        kind: statement.isTypeOnly ? "type-import" : "import",
        names: ["default"],
        // `import x = require("y")` binds the whole module, like a namespace import.
        bindings: [{ imported: "*", local: statement.name.text }],
      });
    }
  }

  // `import { a } from "./a"; export { a as b };` passes `a` on as well.
  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || !statement.exportClause) continue;
    if (!ts.isNamedExports(statement.exportClause)) continue;
    for (const element of statement.exportClause.elements) {
      const local = (element.propertyName ?? element.name).text;
      for (const item of found) {
        const binding = item.bindings.find((candidate) => candidate.local === local);
        if (binding) (item.reExports ??= []).push({ imported: binding.imported, exported: element.name.text });
      }
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const [argument] = node.arguments;
      if (argument && ts.isStringLiteralLike(argument)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          found.push({ specifier: argument.text, kind: "dynamic-import", names: [], bindings: [] });
        } else if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
          found.push({ specifier: argument.text, kind: "import", names: [], bindings: [] });
        }
      }
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push({ specifier: node.argument.literal.text, kind: "type-import", names: [], bindings: [] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return found;
}

function reExportsOf(clause: ts.ExportDeclaration["exportClause"]): ReExport[] {
  if (!clause) return [{ imported: "*", exported: "*" }];
  if (ts.isNamespaceExport(clause)) return [{ imported: "*", exported: clause.name.text }];
  return clause.elements.map((element) => ({ imported: (element.propertyName ?? element.name).text, exported: element.name.text }));
}

function resolveImport(specifier: string, from: string, config: ProjectConfig, fs: VirtualFs): string | undefined {
  const { resolvedModule } = ts.resolveModuleName(specifier, toAbs(from), config.options, fs, config.cache);
  if (resolvedModule && !resolvedModule.isExternalLibraryImport) {
    const rel = toRel(resolvedModule.resolvedFileName);
    if (rel !== undefined && fs.has(rel)) return rel;
  }
  // Non-code files the compiler does not resolve: "./index.css", "./logo.svg".
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const candidate = posix.normalize(posix.join(parentDir(from), specifier));
    if (fs.has(candidate)) return candidate;
  }
  return undefined;
}

function mergeImports(imports: readonly ImportRef[]): ImportRef[] {
  const merged = new Map<string, ImportRef>();
  for (const item of imports) {
    const key = `${item.to}\0${item.kind}`;
    const existing = merged.get(key);
    if (existing) {
      for (const name of item.names) if (!existing.names.includes(name)) existing.names.push(name);
      for (const binding of item.bindings) {
        if (!existing.bindings.some((known) => known.local === binding.local)) existing.bindings.push(binding);
      }
      if (item.reExports) existing.reExports = [...(existing.reExports ?? []), ...item.reExports];
    } else {
      merged.set(key, { to: item.to, kind: item.kind, names: [...item.names], bindings: [...item.bindings], ...(item.reExports ? { reExports: [...item.reExports] } : {}) });
    }
  }
  return [...merged.values()]
    .map((item) => ({ ...item, names: [...item.names].sort() }))
    .sort((a, b) => (a.to === b.to ? a.kind.localeCompare(b.kind) : a.to.localeCompare(b.to)));
}

// ---------------------------------------------------------------------------------------
// Exports

interface PendingExport {
  kind: SymbolKind;
  nodes: ts.Node[];
}

function collectExports(source: ts.SourceFile, jsx: boolean): ExportedSymbol[] {
  const locals = new Map<string, { kind: SymbolKind; nodes: ts.Node[]; imported: boolean }>();
  const exported = new Map<string, PendingExport>();
  const deferred: { exportedName: string; localName: string; node: ts.Node }[] = [];
  /** Locals that are exports themselves: compared on their own, not through their users. */
  const exportedLocals = new Set<string>();

  const addLocal = (name: string, kind: SymbolKind, node: ts.Node, imported = false): void => {
    const entry = locals.get(name);
    if (entry) entry.nodes.push(node);
    else locals.set(name, { kind, nodes: [node], imported });
  };
  const addExport = (name: string, kind: SymbolKind, nodes: readonly ts.Node[]): void => {
    const entry = exported.get(name);
    if (entry) entry.nodes.push(...nodes);
    else exported.set(name, { kind, nodes: [...nodes] });
  };

  for (const statement of source.statements) {
    const isExported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);

    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const localName = statement.name?.text;
      const kind = ts.isFunctionDeclaration(statement) ? functionKind(localName, jsx) : "class";
      if (localName) addLocal(localName, kind, statement);
      if (isExported) {
        addExport(isDefault ? "default" : (localName ?? "default"), kind, [statement]);
        if (localName) exportedLocals.add(localName);
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name)) {
          const kind = variableKind(name, declaration.initializer, jsx);
          addLocal(name, kind, declaration);
          if (isExported) {
            addExport(name, kind, [declaration]);
            exportedLocals.add(name);
          }
        }
      }
    } else if (
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement) ||
      ts.isModuleDeclaration(statement)
    ) {
      const kind: SymbolKind = ts.isInterfaceDeclaration(statement)
        ? "interface"
        : ts.isTypeAliasDeclaration(statement)
          ? "type"
          : ts.isEnumDeclaration(statement)
            ? "enum"
            : "other";
      const name = statement.name.text;
      addLocal(name, kind, statement);
      if (isExported) {
        addExport(name, kind, [statement]);
        exportedLocals.add(name);
      }
    } else if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name) addLocal(clause.name.text, "other", statement, true);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) addLocal(bindings.name.text, "other", statement, true);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) addLocal(element.name.text, "other", element, true);
      }
    } else if (ts.isExportAssignment(statement)) {
      const name = statement.isExportEquals ? "export=" : "default";
      if (ts.isIdentifier(statement.expression)) {
        deferred.push({ exportedName: name, localName: statement.expression.text, node: statement });
      } else {
        addExport(name, expressionKind(statement.expression, jsx), [statement]);
      }
    } else if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (statement.moduleSpecifier) {
        // Re-exports from another module: only the list of names is ours to compare.
        if (clause && ts.isNamedExports(clause)) {
          for (const element of clause.elements) addExport(element.name.text, "other", [element]);
        } else if (clause && ts.isNamespaceExport(clause)) {
          addExport(clause.name.text, "other", [statement]);
        }
      } else if (clause && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          deferred.push({
            exportedName: element.name.text,
            localName: (element.propertyName ?? element.name).text,
            node: element,
          });
        }
      }
    }
  }

  for (const { exportedName, localName, node } of deferred) {
    const local = locals.get(localName);
    addExport(exportedName, local?.kind ?? "other", local ? [...local.nodes, node] : [node]);
    exportedLocals.add(localName);
  }

  /**
   * Text that defines an export: its own declarations plus every non-exported, non-imported
   * top-level declaration it uses, directly or through other locals. So a change in a private
   * helper — or in the class behind `export const engine = new Engine()` — marks the export
   * as modified.
   */
  const definitionText = (nodes: readonly ts.Node[]): string => {
    const seen = new Set<string>();
    const pending = [...nodes];
    const used: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) {
        const local = locals.get(node.text);
        if (local && !local.imported && !exportedLocals.has(node.text) && !seen.has(node.text)) {
          seen.add(node.text);
          used.push(node.text);
          pending.push(...local.nodes);
        }
      }
      ts.forEachChild(node, visit);
    };
    for (let next = pending.shift(); next; next = pending.shift()) visit(next);
    const own = nodes.map((node) => node.getText(source));
    const helpers = used
      .sort()
      .flatMap((name) => locals.get(name)?.nodes ?? [])
      .filter((node) => !nodes.includes(node))
      .map((node) => node.getText(source));
    return [...own, ...helpers].join("\n\n");
  };

  return [...exported.entries()]
    .map(([name, entry]) => {
      const text = definitionText(entry.nodes);
      return { name, kind: entry.kind, hash: fingerprint(text), text };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  const names: string[] = [];
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) names.push(...bindingNames(element.name));
  }
  return names;
}

function functionKind(name: string | undefined, jsx: boolean): SymbolKind {
  if (name && /^use[A-Z0-9]/.test(name)) return "hook";
  if (name && jsx && /^[A-Z]/.test(name)) return "component";
  return "function";
}

function variableKind(name: string, initializer: ts.Expression | undefined, jsx: boolean): SymbolKind {
  if (!initializer) return "variable";
  const expression = skipWrappers(initializer);
  if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return functionKind(name, jsx);
  if (ts.isClassExpression(expression)) return "class";
  if (ts.isCallExpression(expression) && jsx && /^[A-Z]/.test(name) && isComponentFactory(expression.expression)) {
    return "component";
  }
  return "variable";
}

/** `forwardRef(...)`, `memo(...)`, `React.lazy(...)` and the like. */
function isComponentFactory(callee: ts.Expression): boolean {
  const name = ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : undefined;
  return name === "forwardRef" || name === "memo" || name === "lazy";
}

function expressionKind(expression: ts.Expression, jsx: boolean): SymbolKind {
  const inner = skipWrappers(expression);
  if (ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) return functionKind(undefined, jsx);
  if (ts.isClassExpression(inner)) return "class";
  return "other";
}

function skipWrappers(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Hash of the token stream: comments, whitespace, semicolons and trailing commas do not
 * count, so reformatting a declaration does not mark it as modified.
 */
export function fingerprint(text: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
  const tokens: { kind: ts.SyntaxKind; text: string }[] = [];
  const templateDepths: number[] = [];

  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    const last = templateDepths.length - 1;
    if (kind === ts.SyntaxKind.TemplateHead) {
      templateDepths.push(0);
    } else if (kind === ts.SyntaxKind.OpenBraceToken && last >= 0) {
      templateDepths[last] = (templateDepths[last] ?? 0) + 1;
    } else if (kind === ts.SyntaxKind.CloseBraceToken && last >= 0) {
      if (templateDepths[last] === 0) {
        kind = scanner.reScanTemplateToken(false);
        if (kind === ts.SyntaxKind.TemplateTail) templateDepths.pop();
      } else {
        templateDepths[last] = (templateDepths[last] ?? 1) - 1;
      }
    }
    tokens.push({ kind, text: scanner.getTokenText() });
  }

  const kept = tokens.filter((token, index) => {
    if (token.kind === ts.SyntaxKind.SemicolonToken) return false;
    if (token.kind !== ts.SyntaxKind.CommaToken) return true;
    const next = tokens[index + 1]?.kind;
    return !(
      next === ts.SyntaxKind.CloseParenToken ||
      next === ts.SyntaxKind.CloseBracketToken ||
      next === ts.SyntaxKind.CloseBraceToken ||
      next === ts.SyntaxKind.GreaterThanToken
    );
  });
  return createHash("sha1")
    .update(kept.map((token) => token.text).join(" "))
    .digest("hex")
    .slice(0, 16);
}

function isJsxFile(path: string): boolean {
  return /\.(tsx|jsx)$/i.test(path);
}

export function scriptKind(path: string): ts.ScriptKind {
  const ext = posix.extname(path).toLowerCase();
  if (ext === ".tsx") return ts.ScriptKind.TSX;
  if (ext === ".jsx") return ts.ScriptKind.JSX;
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}
