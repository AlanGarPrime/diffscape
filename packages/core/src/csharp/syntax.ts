import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Language, Parser, type Tree } from "web-tree-sitter";

/**
 * A syntax node as plain data. Parser nodes live in WebAssembly memory and every look at one
 * crosses into it; copying the tree once is several times faster than asking node by node.
 */
export interface Node {
  type: string;
  /** Role in the parent, e.g. `name` or `body`. */
  field: string | undefined;
  /** False for keywords and punctuation. */
  named: boolean;
  start: number;
  end: number;
  /** 1-based. */
  line: number;
  children: Node[];
}

const GRAMMAR = "tree-sitter-c_sharp.wasm";
let parser: Parser | undefined;
let loading: Promise<void> | undefined;

/** Loads the parser, once per process. */
export function loadParser(): Promise<void> {
  return (loading ??= (async () => {
    await Parser.init();
    const created = new Parser();
    created.setLanguage(await Language.load(grammarPath()));
    parser = created;
  })());
}

/** The build copies the grammar into dist/grammars; sources (tests) read it from there too. */
function grammarPath(): string {
  for (const candidate of [`../grammars/${GRAMMAR}`, `../../dist/grammars/${GRAMMAR}`]) {
    const path = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(path)) return path;
  }
  throw new Error(`C# grammar not found (dist/grammars/${GRAMMAR}); run \`pnpm build\` in diffscape`);
}

const CONDITION = /^[ \t]*#[ \t]*(if|elif|else|endif)\b.*$/gm;

/**
 * Parses both branches of every `#if`. The grammar keeps `#else` branches as unparsed text, so
 * the directives are blanked out first (positions stay). Where the branches do not fit together
 * as code, only the first ones are read.
 */
export function parse(text: string): Node {
  const flat = text.replace(CONDITION, (line) => " ".repeat(line.length));
  let tree = parseTree(flat);
  if (flat !== text && tree.rootNode.hasError) {
    tree.delete();
    tree = parseTree(text);
  }
  return toNode(tree, text);
}

function parseTree(text: string): Tree {
  if (!parser) throw new Error("The C# parser is not loaded; call loadParser() first");
  const tree = parser.parse(text);
  if (!tree) throw new Error("The C# parser returned no tree");
  return tree;
}

function toNode(tree: Tree, text: string): Node {
  const cursor = tree.walk();
  // Nodes come in order of their start, so counting lines along is cheaper than asking.
  let line = 1;
  let nextLine = text.indexOf("\n");
  try {
    const read = (): Node => {
      const start = cursor.startIndex;
      while (nextLine !== -1 && nextLine < start) {
        line++;
        nextLine = text.indexOf("\n", nextLine + 1);
      }
      const node: Node = {
        type: cursor.nodeType,
        field: cursor.currentFieldName ?? undefined,
        named: cursor.nodeIsNamed,
        start,
        end: cursor.endIndex,
        line,
        children: [],
      };
      if (cursor.gotoFirstChild()) {
        do node.children.push(read());
        while (cursor.gotoNextSibling());
        cursor.gotoParent();
      }
      return node;
    };
    return read();
  } finally {
    cursor.delete();
    tree.delete();
  }
}

export function child(node: Node, field: string): Node | undefined {
  return node.children.find((item) => item.field === field);
}

export function childOfType(node: Node, type: string): Node | undefined {
  return node.children.find((item) => item.type === type);
}

export function isComment(node: Node): boolean {
  return node.type === "comment" || node.type === "documentation_comment";
}

/** A stretch of source: a node, or its part up to `end`. */
export interface Piece {
  node: Node;
  end?: number;
}

export function pieceText(piece: Piece, source: string): string {
  return source.slice(piece.node.start, piece.end ?? piece.node.end).trimEnd();
}

/** Hash of the tokens: comments and formatting do not count. */
export function fingerprint(pieces: readonly Piece[], source: string): string {
  const tokens: string[] = [];
  for (const { node, end = node.end } of pieces) {
    let position = node.start;
    const gap = (to: number): void => {
      const text = source.slice(position, to).trim();
      if (text) tokens.push(text);
    };
    const visit = (item: Node): void => {
      if (item.start >= end) return;
      if (item.children.length > 0 && !isComment(item)) return item.children.forEach(visit);
      gap(item.start);
      if (!isComment(item)) tokens.push(source.slice(item.start, item.end));
      position = item.end;
    };
    visit(node);
    gap(end);
  }
  return createHash("sha1").update(tokens.join(" ")).digest("hex").slice(0, 16);
}
