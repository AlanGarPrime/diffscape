import type { SymbolKind } from "@diffscape/schema";
import type { ExportedSymbol } from "../language.js";
import { child, childOfType, fingerprint, isComment, pieceText, type Node, type Piece } from "./syntax.js";

/** A type as written in the source, before anyone knows which type it is. */
export interface TypeRef {
  /** `Game.UI.Button` → ["Game", "UI", "Button"]; arrays are `[]` with the element as argument. */
  path: string[];
  args: TypeRef[];
}

export interface TypeParam {
  name: string;
  /** The first type in `where T : …`. */
  constraint?: TypeRef;
}

export interface Using {
  target: TypeRef;
  alias?: string;
  isStatic: boolean;
  isGlobal: boolean;
}

/** A namespace block, or the file itself: names are looked up from the inner scope outwards. */
export interface Scope {
  /** Full name; "" for the file. */
  namespace: string;
  usings: Using[];
  parent?: Scope;
}

export interface Member {
  name: string;
  kind: SymbolKind;
  /** Type of a field or property, result of a method; undefined when overloads differ. */
  type?: TypeRef;
  isMethod: boolean;
  typeParams: TypeParam[];
  /** The symbol a use of this member counts for. */
  symbol: string;
  /** Extension methods: the type of the `this` parameter. */
  extends?: TypeRef;
  /** Declared with `override`. */
  overrides?: true;
  /** Methods: types of the parameters, without the `this` one; undefined where overloads differ. */
  params?: (TypeRef | undefined)[];
}

/** One declaration of a type; a partial class has several. */
export interface TypeDecl {
  file: string;
  name: string;
  /** Name with the enclosing types, without the namespace: `Inventory.Slot`. */
  path: string;
  kind: "class" | "interface" | "enum" | "delegate";
  /** One of several parts; without it, two types of one name are different types. */
  partial: boolean;
  scope: Scope;
  outer?: TypeDecl;
  typeParams: TypeParam[];
  bases: TypeRef[];
  /** A struct: `Slot?` is a wrapper with a `Value` of its own. */
  isStruct?: true;
  members: Map<string, Member>;
}

export interface FileDeclarations {
  root: Scope;
  types: TypeDecl[];
  exports: ExportedSymbol[];
  /** By position in the file, to find them again when the file is parsed a second time. */
  typesAt: Map<number, TypeDecl>;
  scopesAt: Map<number, Scope>;
}

const TYPE_KINDS: Readonly<Record<string, TypeDecl["kind"]>> = {
  class_declaration: "class",
  struct_declaration: "class",
  record_declaration: "class",
  interface_declaration: "interface",
  enum_declaration: "enum",
  delegate_declaration: "delegate",
};

const SYMBOL_KIND: Readonly<Record<TypeDecl["kind"], SymbolKind>> = {
  class: "class",
  interface: "interface",
  enum: "enum",
  delegate: "type",
};

export function isTypeDeclaration(node: Node): boolean {
  return node.type in TYPE_KINDS;
}

/** The type a node in type position stands for; undefined for `var`, tuples and the like. */
export function typeRef(node: Node, source: string): TypeRef | undefined {
  const text = (item: Node): string => source.slice(item.start, item.end);
  switch (node.type) {
    case "identifier":
    case "predefined_type":
      return { path: [text(node)], args: [] };
    case "generic_name": {
      const name = childOfType(node, "identifier");
      const list = childOfType(node, "type_argument_list");
      if (!name) return undefined;
      const args = (list?.children ?? []).filter((item) => item.named && !isComment(item)).map((item) => typeRef(item, source) ?? UNKNOWN);
      // `typeof(Pool<,>)`: one argument more than there are commas.
      if (args.length === 0) for (let i = 0; i <= (list?.children.filter((item) => item.type === ",").length ?? 0); i++) args.push(UNKNOWN);
      return { path: [text(name)], args };
    }
    case "qualified_name": {
      const left = child(node, "qualifier");
      const right = child(node, "name");
      const outer = left && typeRef(left, source);
      const inner = right && typeRef(right, source);
      return outer && inner ? { path: [...outer.path, ...inner.path], args: inner.args } : undefined;
    }
    case "alias_qualified_name": {
      const name = child(node, "name");
      return name && typeRef(name, source);
    }
    case "array_type": {
      const element = child(node, "type");
      return { path: ["[]"], args: [(element && typeRef(element, source)) ?? UNKNOWN] };
    }
    case "nullable_type":
    case "ref_type":
    case "scoped_type":
    case "type": {
      const inner = child(node, "type") ?? node.children.find((item) => item.named);
      return inner && typeRef(inner, source);
    }
    default:
      return undefined;
  }
}

/** Stands for a type nobody can name; never equals a real type. */
export const UNKNOWN: TypeRef = { path: ["?"], args: [] };

/** Everything other files need to know about one file. */
export function collectDeclarations(file: string, source: string, tree: Node): FileDeclarations {
  const root: Scope = { namespace: "", usings: [] };
  const result: FileDeclarations = { root, types: [], exports: [], typesAt: new Map(), scopesAt: new Map() };
  const exported = new Map<string, { kind: SymbolKind; pieces: Piece[] }>();
  const addExport = (name: string, kind: SymbolKind, pieces: readonly Piece[]): void => {
    const known = exported.get(name);
    if (known) known.pieces.push(...pieces);
    else exported.set(name, { kind, pieces: [...pieces] });
  };

  const visit = (node: Node, scope: Scope): void => {
    for (const item of node.children) {
      if (item.type === "using_directive") {
        const using = usingOf(item, source);
        if (using) scope.usings.push(using);
      } else if (item.type === "namespace_declaration" || item.type === "file_scoped_namespace_declaration") {
        const name = child(item, "name");
        const path = name ? source.slice(name.start, name.end).replace(/\s+/g, "") : "";
        const inner: Scope = { namespace: scope.namespace ? `${scope.namespace}.${path}` : path, usings: [], parent: scope };
        result.scopesAt.set(item.start, inner);
        visit(child(item, "body") ?? item, inner);
      } else if (isTypeDeclaration(item)) {
        collectType(item, { file, source, scope, result, addExport }, undefined, true);
      } else if (item.type.startsWith("preproc_") || item.type === "ERROR") {
        visit(item, scope);
      }
    }
  };
  visit(tree, root);

  result.exports = [...exported.entries()]
    .map(([name, { kind, pieces }]) => ({
      name,
      kind,
      hash: fingerprint(pieces, source),
      text: pieces.map((piece) => pieceText(piece, source)).join("\n\n"),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return result;
}

function usingOf(node: Node, source: string): Using | undefined {
  const alias = child(node, "name");
  const target = node.children.findLast((item) => item.named && item !== alias && !isComment(item));
  const ref = target && typeRef(target, source);
  if (!ref) return undefined;
  const using: Using = {
    target: ref,
    isStatic: node.children.some((item) => item.type === "static"),
    isGlobal: node.children.some((item) => item.type === "global"),
  };
  if (alias) using.alias = source.slice(alias.start, alias.end);
  return using;
}

export function typeParamsOf(node: Node, source: string): TypeParam[] {
  const text = (item: Node): string => source.slice(item.start, item.end);
  const list = childOfType(node, "type_parameter_list");
  const params: TypeParam[] = [];
  for (const item of list?.children ?? []) {
    const name = child(item, "name");
    if (item.type === "type_parameter" && name) params.push({ name: text(name) });
  }
  for (const clause of node.children) {
    if (clause.type !== "type_parameter_constraints_clause") continue;
    const target = childOfType(clause, "identifier");
    const param = target && params.find(({ name }) => name === text(target));
    if (!param) continue;
    for (const constraint of clause.children) {
      const type = constraint.type === "type_parameter_constraint" ? child(constraint, "type") : undefined;
      const ref = type && typeRef(type, source);
      if (ref) {
        param.constraint = ref;
        break;
      }
    }
  }
  return params;
}

interface Context {
  file: string;
  source: string;
  scope: Scope;
  result: FileDeclarations;
  addExport: (name: string, kind: SymbolKind, pieces: readonly Piece[]) => void;
}

/** A member as a unit of change: what it is called and which code defines it. */
interface Unit {
  name: string;
  kind: SymbolKind;
  pieces: Piece[];
  /** Compared on its own; the others count as helpers of the members that use them. */
  own: boolean;
}

/**
 * Registers a type, and unless it is itself a helper (`listed` false), its symbols:
 *
 * - `Player`: the declaration line, constructors, operators — what every user depends on;
 * - `Player.Jump`: each member others can use, with the private members it needs;
 * - `Player.Update`: private members nobody in the file uses. In Unity the engine calls them,
 *   so they are entry points, not dead code.
 */
function collectType(node: Node, context: Context, outer: TypeDecl | undefined, listed: boolean): void {
  const { source, result } = context;
  const text = (item: Node): string => source.slice(item.start, item.end);
  const nameNode = child(node, "name");
  if (!nameNode) return;
  const name = text(nameNode);
  const kind = TYPE_KINDS[node.type]!;
  const decl: TypeDecl = {
    file: context.file,
    name,
    path: outer ? `${outer.path}.${name}` : name,
    kind,
    partial: modifiersOf(node, source).includes("partial"),
    scope: context.scope,
    ...(outer ? { outer } : {}),
    typeParams: typeParamsOf(node, source),
    bases: (childOfType(node, "base_list")?.children ?? []).flatMap((item) => {
      // `record A(int X) : B(X)` wraps the base in a call-like node.
      const type = item.type === "primary_constructor_base_type" ? child(item, "type") : item.named ? item : undefined;
      const ref = type && typeRef(type, source);
      return ref ? [ref] : [];
    }),
    ...(node.children.some(({ type }) => type === "struct") ? { isStruct: true as const } : {}),
    members: new Map(),
  };
  result.types.push(decl);
  result.typesAt.set(node.start, decl);

  const addMember = (member: Omit<Member, "typeParams" | "symbol"> & Partial<Member>): void => {
    const known = decl.members.get(member.name);
    if (known) {
      if (member.overrides) known.overrides = true;
      if (JSON.stringify(known.type) !== JSON.stringify(member.type)) delete known.type;
      if (member.extends && JSON.stringify(known.extends) !== JSON.stringify(member.extends)) known.extends = UNKNOWN;
      if (known.params && member.params) {
        const [own, other] = [known.params, member.params];
        const agree = (at: number): boolean => at >= own.length || at >= other.length || JSON.stringify(own[at]) === JSON.stringify(other[at]);
        known.params = (own.length > other.length ? own : other).map((ref, at) => (agree(at) ? ref : undefined));
      }
      return;
    }
    decl.members.set(member.name, { typeParams: [], symbol: `${decl.path}.${member.name}`, ...member });
  };
  const typeOf = (item: Node, field = "type"): { type?: TypeRef } => {
    const type = child(item, field);
    const ref = type && typeRef(type, source);
    return ref ? { type: ref } : {};
  };

  for (const parameter of childOfType(node, "parameter_list")?.children ?? []) {
    const parameterName = child(parameter, "name");
    if (!parameterName || kind !== "class") continue;
    const member = { name: text(parameterName), kind: "variable", isMethod: false, ...typeOf(parameter) } as const;
    // `record Order(int Id)` declares properties like any other. For a class it is a constructor
    // parameter, visible in the class only, so a member that others never ask for does no harm.
    if (node.type !== "record_declaration") addMember({ ...member, symbol: decl.path });
    else {
      addMember(member);
      if (listed) context.addExport(`${decl.path}.${member.name}`, "variable", [{ node: parameter }]);
    }
  }

  const body = child(node, "body");
  if (kind === "enum" || kind === "delegate" || !body) {
    for (const item of body?.children ?? []) {
      const memberName = child(item, "name");
      // An enum is one symbol: adding a value matters to every `switch` over it.
      if (item.type === "enum_member_declaration" && memberName) {
        addMember({ name: text(memberName), kind: "variable", isMethod: false, symbol: decl.path, type: { path: [name], args: [] } });
      }
    }
    if (listed) context.addExport(decl.path, SYMBOL_KIND[kind], [{ node }]);
    return;
  }

  const units = new Map<string, Unit>();
  const addUnit = (unit: Unit): void => {
    const known = units.get(unit.name);
    if (!known) units.set(unit.name, unit);
    else {
      known.pieces.push(...unit.pieces);
      known.own ||= unit.own;
    }
  };
  /** The declaration up to `{`, then members without a name of their own. */
  const header: Piece[] = [{ node, end: body.start }];

  const visit = (items: readonly Node[]): void => {
    for (const item of items) {
      const own = isVisible(item, kind, source) || isSerialized(item, source);
      const memberName = child(item, "name");
      const overrides = modifiersOf(item, source).includes("override") ? { overrides: true as const } : {};
      switch (item.type) {
        case "method_declaration": {
          if (!memberName) break;
          const parameters = child(item, "parameters");
          const first = parameters?.children.find((candidate) => candidate.type === "parameter");
          const extended = first?.children.some((part) => part.type === "modifier" && text(part) === "this") ? typeOf(first).type : undefined;
          addMember({
            name: text(memberName),
            kind: "function",
            isMethod: true,
            typeParams: typeParamsOf(item, source),
            ...typeOf(item, "returns"),
            ...(extended ? { extends: extended } : {}),
            ...overrides,
            params: (parameters?.children ?? [])
              .filter((candidate) => candidate.type === "parameter" && !(extended && candidate === first))
              .map((candidate) => typeOf(candidate).type),
          });
          addUnit({ name: text(memberName), kind: "function", pieces: [{ node: item }], own });
          break;
        }
        case "property_declaration":
        case "event_declaration":
          if (!memberName) break;
          addMember({ name: text(memberName), kind: "variable", isMethod: false, ...typeOf(item), ...overrides });
          addUnit({ name: text(memberName), kind: "variable", pieces: [{ node: item }], own });
          break;
        case "field_declaration":
        case "event_field_declaration": {
          const declaration = childOfType(item, "variable_declaration");
          for (const declarator of declaration?.children ?? []) {
            const fieldName = child(declarator, "name");
            if (declarator.type !== "variable_declarator" || !fieldName) continue;
            addMember({ name: text(fieldName), kind: "variable", isMethod: false, ...typeOf(declaration!) });
            addUnit({ name: text(fieldName), kind: "variable", pieces: [{ node: item }], own });
          }
          break;
        }
        case "constructor_declaration":
        case "destructor_declaration":
        case "operator_declaration":
        case "conversion_operator_declaration":
        case "indexer_declaration":
          header.push({ node: item });
          break;
        default:
          if (isTypeDeclaration(item) && memberName) {
            collectType(item, context, decl, listed && own);
            if (!own) addUnit({ name: text(memberName), kind: SYMBOL_KIND[TYPE_KINDS[item.type]!], pieces: [{ node: item }], own });
          } else if (item.type.startsWith("preproc_") || item.type === "ERROR") {
            visit(item.children);
          }
      }
    }
  };
  visit(body.children);
  if (!listed) return;

  const helpers = new Helpers(units, source);
  context.addExport(decl.path, SYMBOL_KIND[kind], [...header, ...helpers.usedBy(header)]);
  for (const unit of helpers.standalone()) {
    context.addExport(`${decl.path}.${unit.name}`, unit.kind, [...unit.pieces, ...helpers.usedBy(unit.pieces, unit)]);
  }
}

/** Which private members belong to which symbol. */
class Helpers {
  private readonly used = new Set<Unit>();
  private readonly names = new Map<Unit, ReadonlySet<Unit>>();

  constructor(
    private readonly units: ReadonlyMap<string, Unit>,
    private readonly source: string,
  ) {}

  /** Code of the private members some code uses, directly or through each other. */
  usedBy(pieces: readonly Piece[], self?: Unit): Piece[] {
    const found = new Set<Unit>();
    const pending = [...this.mentioned(pieces)];
    for (let unit = pending.pop(); unit; unit = pending.pop()) {
      if (unit === self || unit.own || found.has(unit)) continue;
      found.add(unit);
      pending.push(...this.namesOf(unit));
    }
    for (const unit of found) this.used.add(unit);
    return [...found].sort((a, b) => a.name.localeCompare(b.name)).flatMap((unit) => unit.pieces);
  }

  /** Members with a symbol of their own: the visible ones, then the private ones nothing uses. */
  standalone(): Unit[] {
    const result = [...this.units.values()].filter((unit) => unit.own);
    for (const unit of result) this.usedBy(unit.pieces, unit);
    const rest = (): Unit[] => [...this.units.values()].filter((unit) => !unit.own && !this.used.has(unit) && !result.includes(unit));
    for (let left = rest(); left.length > 0; left = rest()) {
      // Entry points first; private members that only call each other end up under one of them.
      const entry = left.filter((unit) => !left.some((other) => other !== unit && this.namesOf(other).has(unit)));
      for (const unit of entry.length > 0 ? entry : left.slice(0, 1)) {
        result.push(unit);
        this.usedBy(unit.pieces, unit);
      }
    }
    return result;
  }

  private namesOf(unit: Unit): ReadonlySet<Unit> {
    let names = this.names.get(unit);
    if (!names) this.names.set(unit, (names = this.mentioned(unit.pieces)));
    return names;
  }

  private mentioned(pieces: readonly Piece[]): Set<Unit> {
    const found = new Set<Unit>();
    for (const { node, end = node.end } of pieces) {
      const visit = (item: Node): void => {
        if (item.start >= end) return;
        if (item.type === "identifier") {
          const unit = this.units.get(this.source.slice(item.start, item.end));
          if (unit) found.add(unit);
        }
        item.children.forEach(visit);
      };
      visit(node);
    }
    return found;
  }
}

export function modifiersOf(node: Node, source: string): string[] {
  return node.children.filter((item) => item.type === "modifier").map((item) => source.slice(item.start, item.end));
}

/** Whether code outside the type can use a member. */
function isVisible(node: Node, owner: TypeDecl["kind"], source: string): boolean {
  const modifiers = modifiersOf(node, source);
  if (modifiers.some((modifier) => modifier === "public" || modifier === "internal" || modifier === "protected")) return true;
  return owner === "interface" && !modifiers.includes("private");
}

/** A private field Unity saves in scenes and prefabs: renaming it loses the values set there. */
function isSerialized(node: Node, source: string): boolean {
  return node.children.some(
    (list) =>
      list.type === "attribute_list" &&
      list.children.some((attribute) => {
        const name = child(attribute, "name");
        return name !== undefined && /(^|\.)Serialize(Field|Reference)(Attribute)?$/.test(source.slice(name.start, name.end));
      }),
  );
}
