import ts from "typescript6";
import type { SymbolUsage } from "@diffscape/schema";
import type { WantedSymbol } from "../language.js";
import { usageAt } from "../usage-lines.js";
import { scriptKind } from "./analyze.js";

/**
 * Lines of a file that reference the wanted symbols — calls, JSX tags, type references,
 * `ns.symbol` — excluding the import statements themselves.
 */
export function findUsages(path: string, text: string, wanted: readonly WantedSymbol[]): SymbolUsage[] {
  if (wanted.length === 0) return [];
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(path));
  const direct = new Map<string, WantedSymbol[]>();
  const namespaces = new Map<string, WantedSymbol[]>();
  for (const entry of wanted) {
    const index = entry.namespace ? namespaces : direct;
    const list = index.get(entry.local);
    if (list) list.push(entry);
    else index.set(entry.local, [entry]);
  }

  const hits = new Map<WantedSymbol, Set<number>>();
  const record = (entry: WantedSymbol, node: ts.Node): void => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    let lines = hits.get(entry);
    if (!lines) {
      lines = new Set();
      hits.set(entry, lines);
    }
    lines.add(line);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) return;
    if (ts.isIdentifier(node) && !isMemberName(node)) {
      for (const entry of direct.get(node.text) ?? []) record(entry, node);
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      for (const entry of namespaces.get(node.expression.text) ?? []) {
        if (node.name.text === (entry.member ?? entry.symbol)) record(entry, node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return wanted.flatMap((entry) => usageAt(entry, hits.get(entry) ?? [], text) ?? []);
}

/** Identifiers that name a member (`obj.name`, `{ name: 1 }`) rather than reference a binding. */
function isMemberName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  if (ts.isJsxAttribute(parent)) return parent.name === node;
  if (
    ts.isPropertyAssignment(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name === node;
  }
  return false;
}
