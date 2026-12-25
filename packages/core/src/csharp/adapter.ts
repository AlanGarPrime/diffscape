import { posix } from "node:path";
import type { FileAnalysis, ImportRef, LanguageAdapter, WantedSymbol } from "../language.js";
import type { Snapshot } from "../snapshot.js";
import { usageAt } from "../usage-lines.js";
import { Assemblies, isAssemblyFile } from "./assemblies.js";
import { collectDeclarations, type FileDeclarations } from "./declarations.js";
import { collectReferences, type References } from "./references.js";
import { loadParser, parse } from "./syntax.js";
import { TypeIndex } from "./types.js";

const EXTENSION = ".cs";
/**
 * With one implementation a call through an interface is as good as a direct one, with a few it
 * is worth a look. With many, such as the commands of an app, it says nothing about a change.
 */
const MAX_STAND_INS = 3;
/** `PlayerTests.cs`, a `Tests` folder (Unity's convention), or a project like `Shop.Tests`. */
const TEST_FILE = /(^|\/)([^/]+\.)?(Unit|Integration|EditMode|PlayMode)?Tests?\/|[a-z0-9]Tests?\.cs$/;

/**
 * C#: Unity and .NET projects. The parser gives syntax only, no compiler is involved: what
 * a name means is worked out from the project's own declarations, and code that depends on
 * types of libraries stays unresolved.
 */
export const csharp: LanguageAdapter = {
  extensions: { [EXTENSION]: "csharp" },
  isConfig: isAssemblyFile,
  isTest: (path) => TEST_FILE.test(path),
  testsOf(path, files) {
    const name = posix.basename(path, EXTENSION);
    const names = new Set([`${name}Tests${EXTENSION}`, `${name}Test${EXTENSION}`]);
    return [...files].filter((file) => names.has(posix.basename(file)));
  },
  load: loadParser,
  analyze,
  findUsages(_path, text, wanted) {
    // A file may use a method both directly and through its interface.
    const lines = new Map<string, { entry: WantedSymbol; lines: Set<number> }>();
    for (const entry of wanted) {
      const key = `${entry.from}\0${entry.symbol}`;
      const known = lines.get(key) ?? { entry, lines: new Set() };
      for (const line of entry.lines ?? []) known.lines.add(line);
      lines.set(key, known);
    }
    return [...lines.values()].flatMap(({ entry, lines }) => usageAt(entry, lines, text) ?? []);
  },
};

/** Declarations of the last commit analysed: a map compares two that share most files. */
let previous = new Map<string, { text: string; declarations: FileDeclarations }>();

function declarationsOf(sources: readonly (readonly [string, string])[]): Map<string, FileDeclarations> {
  const current = new Map<string, { text: string; declarations: FileDeclarations }>();
  for (const [path, text] of sources) {
    const known = previous.get(path);
    current.set(path, known?.text === text ? known : { text, declarations: collectDeclarations(path, text, parse(text)) });
  }
  previous = current;
  return new Map([...current].map(([path, { declarations }]) => [path, declarations]));
}

function analyze(snapshot: Snapshot): Map<string, FileAnalysis> {
  const sources = [...snapshot.contents].filter(([path]) => path.toLowerCase().endsWith(EXTENSION));
  // The syntax trees of a big project do not fit in memory together, so every file is parsed
  // twice: for what it declares, then, with all declarations known, for what it uses.
  const declarations = declarationsOf(sources);
  const assemblies = new Assemblies(snapshot);
  const index = new TypeIndex(declarations, assemblies);

  const standIns = index.standIns(csharp.isTest);

  const analyses = new Map<string, FileAnalysis>();
  for (const [path, text] of sources) {
    const own = declarations.get(path)!;
    const references = collectReferences(path, text, parse(text), own, assemblies.assemblyOf(path), index);
    const replaceable = [...(standIns.get(path) ?? [])].filter(([, by]) => by.length <= MAX_STAND_INS);
    analyses.set(path, {
      path,
      language: "csharp",
      imports: importsOf(references),
      exports: own.exports,
      ...(replaceable.length > 0 ? { standIns: new Map(replaceable) } : {}),
    });
  }
  return analyses;
}

function importsOf(references: References): ImportRef[] {
  return [...references]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([to, symbols]) => {
      const names = [...symbols.keys()].sort((a, b) => a.localeCompare(b));
      return {
        to,
        kind: "import",
        names,
        bindings: names.map((name) => {
          const lines = [...symbols.get(name)!].sort(([a], [b]) => a - b);
          const exactLines = lines.filter(([, exact]) => exact).map(([line]) => line);
          return { imported: name, local: name, lines: lines.map(([line]) => line), ...(exactLines.length > 0 ? { exactLines } : {}) };
        }),
      };
    });
}
