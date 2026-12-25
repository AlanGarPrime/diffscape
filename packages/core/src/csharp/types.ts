import { posix } from "node:path";
import type { Assemblies } from "./assemblies.js";
import type { FileDeclarations, Member, Scope, TypeDecl, TypeParam, TypeRef, Using } from "./declarations.js";

/** A type of the project: one declaration, or all parts of a partial one. */
export interface ProjectType {
  name: string;
  arity: number;
  assembly: string;
  outer?: ProjectType;
  decls: TypeDecl[];
  /** The part that stands for the whole type: `Player.cs` rather than `Player.Input.cs`. */
  primary: TypeDecl;
  nested: Map<string, ProjectType[]>;
}

/** What is known about the type of an expression. Without `project` it comes from a library. */
export interface Type {
  name: string;
  args: (Type | undefined)[];
  project?: ProjectType;
}

export type TypeParams = ReadonlyMap<string, Type | undefined>;

/** Where a name is written, which decides what it can mean. */
export interface Context {
  file: string;
  assembly: string;
  scope: Scope;
  type?: ProjectType;
  /** Type parameters in reach, with what they stand for: an argument or their constraint. */
  params: TypeParams;
}

export interface FoundMember {
  decl: TypeDecl;
  member: Member;
  /** The type that has the member; for an inherited one, the base with its type arguments. */
  owner: Type;
}

/** A symbol by the file that declares it. */
export interface SymbolRef {
  file: string;
  symbol: string;
}

const NO_PARAMS: TypeParams = new Map();
const PREDEFINED = new Set(["string", "bool", "int", "uint", "long", "ulong", "short", "ushort", "byte", "sbyte", "char", "float", "double", "decimal"]);

/**
 * All types of the project, and C#'s rules for finding them by name. Every rule prefers no
 * answer to a guess: a name that fits two types resolves to neither.
 */
export class TypeIndex {
  private readonly byNamespace = new Map<string, Map<string, ProjectType[]>>();
  private readonly byDecl = new Map<TypeDecl, ProjectType>();
  private readonly namespaces = new Set<string>();
  private readonly globalUsings = new Map<string, { using: Using; scope: Scope }[]>();
  private readonly extensions = new Map<string, FoundMember[]>();
  private readonly instanceMembers = new Set<string>();
  private readonly bases = new Map<ProjectType, Type[]>();
  private readonly resolvingBases = new Set<ProjectType>();

  constructor(
    files: ReadonlyMap<string, FileDeclarations>,
    private readonly assemblies: Assemblies,
  ) {
    for (const [path, { root, types }] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
      const assembly = assemblies.assemblyOf(path);
      for (const using of root.usings) if (using.isGlobal) push(this.globalUsings, assembly, { using, scope: root });
      for (const decl of types) this.add(decl, assembly);
    }
    for (const [assembly, usings] of assemblies.usings) {
      for (const using of usings) push(this.globalUsings, assembly, { using, scope: { namespace: "", usings: [] } });
    }
    for (const [decl, type] of this.byDecl) {
      for (const member of decl.members.values()) {
        if (member.extends) push(this.extensions, member.name, { decl, member, owner: { name: type.name, args: [], project: type } });
        else this.instanceMembers.add(member.name);
      }
    }
  }

  private add(decl: TypeDecl, assembly: string): void {
    const outer = decl.outer && this.byDecl.get(decl.outer);
    let siblings: Map<string, ProjectType[]>;
    if (outer) siblings = outer.nested;
    else {
      const { namespace } = decl.scope;
      for (let name = namespace; name; name = parentOf(name)) this.namespaces.add(name);
      siblings = getOrAdd(this.byNamespace, namespace, () => new Map());
    }
    const arity = decl.typeParams.length;
    const known = siblings.get(decl.name)?.find(
      (type) =>
        type.arity === arity &&
        type.assembly === assembly &&
        // Two declarations in one file are the branches of an #if.
        ((decl.partial && type.primary.partial) || type.decls.some(({ file }) => file === decl.file)),
    );
    if (known) {
      known.decls.push(decl);
      if (posix.basename(decl.file, ".cs") === decl.name) known.primary = decl;
      this.byDecl.set(decl, known);
      return;
    }
    const type: ProjectType = { name: decl.name, arity, assembly, ...(outer ? { outer } : {}), decls: [decl], primary: decl, nested: new Map() };
    push(siblings, decl.name, type);
    this.byDecl.set(decl, type);
  }

  typeOf(decl: TypeDecl): ProjectType {
    return this.byDecl.get(decl)!;
  }

  /** The view from inside a declaration; `args` are the type's arguments when used from outside. */
  contextOf(decl: TypeDecl, args: readonly (Type | undefined)[] = []): Context {
    const type = this.typeOf(decl);
    const context: Context = { file: decl.file, assembly: type.assembly, scope: decl.scope, type, params: NO_PARAMS };
    const outer = decl.outer ? this.contextOf(decl.outer).params : NO_PARAMS;
    return this.withParams({ ...context, params: outer }, decl.typeParams, args);
  }

  withParams(context: Context, typeParams: readonly TypeParam[], args: readonly (Type | undefined)[] = []): Context {
    if (typeParams.length === 0) return context;
    const params = new Map(context.params);
    const result = { ...context, params };
    // Constraints may name each other (`where T : Pool<T>`): those still open count as unknown.
    for (const { name } of typeParams) params.set(name, undefined);
    typeParams.forEach(({ name, constraint }, index) => {
      params.set(name, args[index] ?? (constraint && this.resolve(constraint, result)));
    });
    return result;
  }

  /** The type a reference means; library types keep their name, unknown ones are undefined. */
  resolve(ref: TypeRef, context: Context): Type | undefined {
    const [first] = ref.path;
    if (first === "?") return undefined;
    if (ref.path.length === 1 && context.params.has(first!)) return context.params.get(first!);
    const args = ref.args.map((arg) => this.resolve(arg, context));
    const found = first === "[]" ? undefined : this.lookup(ref.path, args.length, context);
    if (found?.rest.length === 0) return found.type.args.length > 0 ? found.type : { ...found.type, args };
    return { name: ref.path.at(-1)!, args };
  }

  /**
   * Follows a dotted name as far as it names types; `rest` is what comes after the last type,
   * as in `State.Idle`. The arity counts for the last name only.
   */
  lookup(path: readonly string[], arity: number, context: Context): { type: Type; rest: string[] } | undefined {
    const found = this.first(path[0]!, path.length === 1 ? arity : undefined, context);
    if (!found) return undefined;
    let index = 1;
    let type: Type | undefined;
    if (typeof found === "string") {
      let namespace = found;
      while (!type && index < path.length) {
        const name = path[index]!;
        type = this.inNamespace(namespace, name, index === path.length - 1 ? arity : undefined, context);
        namespace = `${namespace}.${name}`;
        index++;
        if (!type && !this.namespaces.has(namespace)) return undefined;
      }
      if (!type) return undefined;
    } else type = found;
    while (index < path.length && type.project) {
      const nested = this.nested(type.project, path[index]!, index === path.length - 1 ? arity : undefined, context);
      if (!nested) break;
      type = nested;
      index++;
    }
    return { type, rest: path.slice(index) };
  }

  /** What a simple name means: a type, or a namespace (as its full name). */
  first(name: string, arity: number | undefined, context: Context): Type | string | undefined {
    for (let type = context.type; type; type = type.outer) {
      const nested = this.nested(type, name, arity, context);
      if (nested) return nested;
    }
    for (let scope: Scope | undefined = context.scope; scope; scope = scope.parent) {
      const outermost = scope.parent?.namespace ?? "";
      for (let namespace = scope.namespace; ; namespace = parentOf(namespace)) {
        const candidates = this.candidates(namespace, name, arity, context);
        if (candidates.length > 0) return only(candidates);
        const full = namespace ? `${namespace}.${name}` : name;
        if (this.namespaces.has(full)) return full;
        if (namespace === scope.namespace) {
          const used = this.fromUsings(scope, name, arity, context);
          if (used !== null) return used;
        }
        if (!namespace || parentOf(namespace) === outermost) break;
      }
    }
    return undefined;
  }

  /** Null when no `using` has the name; undefined when it is a library's or ambiguous. */
  private fromUsings(scope: Scope, name: string, arity: number | undefined, context: Context): Type | string | undefined | null {
    const usings = this.usingsOf(scope, context.assembly);
    for (const { using, scope: at } of usings) {
      if (using.alias !== name) continue;
      const path = using.target.path.join(".");
      if (using.target.args.length === 0 && this.namespaces.has(path)) return path;
      // An alias cannot use the aliases next to it.
      const outside: Context = { ...context, scope: at.parent ?? { namespace: "", usings: [] }, params: NO_PARAMS };
      delete outside.type;
      return this.resolve(using.target, outside);
    }
    const found = new Map<ProjectType, Type>();
    for (const { using, scope: at } of usings) {
      if (using.alias || using.isStatic) continue;
      for (const type of this.candidates(this.namespaceOf(using, at), name, arity, context)) found.set(type.project!, type);
    }
    return found.size === 0 ? null : only([...found.values()]);
  }

  usingsOf(scope: Scope, assembly: string): readonly { using: Using; scope: Scope }[] {
    const own = scope.usings.filter((using) => !using.isGlobal).map((using) => ({ using, scope }));
    return scope.parent ? own : [...own, ...(this.globalUsings.get(assembly) ?? [])];
  }

  /** `using UI;` inside `namespace Game` may mean `Game.UI`. */
  private namespaceOf(using: Using, scope: Scope): string {
    const path = using.target.path.join(".");
    for (let outer = scope.namespace; outer; outer = parentOf(outer)) if (this.namespaces.has(`${outer}.${path}`)) return `${outer}.${path}`;
    return path;
  }

  hasNamespace(name: string): boolean {
    return this.namespaces.has(name);
  }

  inNamespace(namespace: string, name: string, arity: number | undefined, context: Context): Type | undefined {
    return only(this.candidates(namespace, name, arity, context));
  }

  private candidates(namespace: string, name: string, arity: number | undefined, context: Context): Type[] {
    return this.visible(this.byNamespace.get(namespace)?.get(name), arity, context);
  }

  private visible(types: readonly ProjectType[] | undefined, arity: number | undefined, context: Context): Type[] {
    if (!types) return [];
    const usable = types.filter(
      (type) => (arity === undefined || type.arity === arity) && this.assemblies.canUse(context.assembly, type.assembly),
    );
    // Types of one name: the own file's comes first, then the own assembly's.
    const closest = [
      usable.filter((type) => type.decls.some(({ file }) => file === context.file)),
      usable.filter((type) => type.assembly === context.assembly),
      usable,
    ].find((list) => list.length > 0);
    return (closest ?? []).map((project) => ({ name: project.name, args: [], project }));
  }

  lookupNested(type: ProjectType, name: string, arity: number, context: Context): Type | undefined {
    return this.nested(type, name, arity, context);
  }

  private nested(type: ProjectType, name: string, arity: number | undefined, context: Context, seen = new Set<ProjectType>()): Type | undefined {
    if (seen.has(type)) return undefined;
    seen.add(type);
    const own = only(this.visible(type.nested.get(name), arity, context));
    if (own) return own;
    for (const base of this.basesOf({ name: type.name, args: [], project: type })) {
      const inherited = base.project && this.nested(base.project, name, arity, context, seen);
      if (inherited) return inherited;
    }
    return undefined;
  }

  /** Base class and interfaces, library types included. */
  basesOf(type: Type): readonly Type[] {
    const { project } = type;
    if (!project) return [];
    const generic = project.arity > 0 && type.args.length > 0;
    const known = generic ? undefined : this.bases.get(project);
    if (known) return known;
    if (this.resolvingBases.has(project)) return [];
    this.resolvingBases.add(project);
    const result = project.decls.flatMap((decl) => {
      // The base list is outside the type: it does not see the types nested in it.
      const context = this.contextOf(decl, type.args);
      if (project.outer) context.type = project.outer;
      else delete context.type;
      return decl.bases.flatMap((ref) => this.resolve(ref, context) ?? []);
    });
    this.resolvingBases.delete(project);
    if (!generic) this.bases.set(project, result);
    return result;
  }

  /** A member of a type or of its bases. `own` false looks in the bases only. */
  member(type: Type, name: string, own = true, seen = new Set<ProjectType>()): FoundMember | undefined {
    const { project } = type;
    if (!project || seen.has(project)) return undefined;
    seen.add(project);
    if (own) {
      for (const decl of project.decls) {
        const member = decl.members.get(name);
        if (member) return { decl, member, owner: type };
      }
    }
    for (const base of this.basesOf(type)) {
      const found = this.member(base, name, true, seen);
      if (found) return found;
    }
    return undefined;
  }

  /**
   * What may really run when code uses a member: implementations of an interface member,
   * overrides of a virtual one. Keyed by that member's file and symbol.
   */
  standIns(isIgnored: (file: string) => boolean): Map<string, Map<string, SymbolRef[]>> {
    const result = new Map<string, Map<string, SymbolRef[]>>();
    const link = (to: TypeDecl, symbol: string, by: TypeDecl, member: Member): void => {
      const known = getOrAdd(getOrAdd(result, to.file, () => new Map<string, SymbolRef[]>()), symbol, () => []);
      if (!known.some((item) => item.file === by.file && item.symbol === member.symbol)) known.push({ file: by.file, symbol: member.symbol });
    };
    for (const project of new Set(this.byDecl.values())) {
      if (project.primary.kind !== "class" || isIgnored(project.primary.file)) continue;
      const type: Type = { name: project.name, args: [], project };
      for (const base of this.allBases(type)) {
        for (const decl of base.decls) {
          for (const member of decl.members.values()) {
            const found = this.member(type, member.name);
            // The class may inherit the implementation from its own base class.
            if (found?.decl.kind === "class" && (decl.kind === "interface" || (found.member.overrides && found.decl !== decl))) {
              link(decl, member.symbol, found.decl, found.member);
            }
          }
        }
      }
    }
    return result;
  }

  /** Every class and interface of the project a type descends from. */
  private allBases(type: Type, found = new Set<ProjectType>()): Set<ProjectType> {
    for (const base of this.basesOf(type)) {
      if (!base.project || base.project === type.project || found.has(base.project)) continue;
      found.add(base.project);
      this.allBases(base, found);
    }
    return found;
  }

  /** Type of a field or property, or what a method returns. */
  memberType({ decl, member, owner }: FoundMember, args: readonly (Type | undefined)[] = []): Type | undefined {
    if (!member.type) return undefined;
    return this.resolve(member.type, this.withParams(this.contextOf(decl, owner.args), member.typeParams, args));
  }

  /** Type of a method's parameter, for arguments that take theirs from it: `out var x`, `x => …`. */
  paramType({ decl, member, owner }: FoundMember, position: number, args: readonly (Type | undefined)[] = []): Type | undefined {
    const ref = member.params?.[position];
    return ref && this.resolve(ref, this.withParams(this.contextOf(decl, owner.args), member.typeParams, args));
  }

  /**
   * An extension method by name. When the receiver's type is unknown, the name must be unlike
   * any ordinary member of the project, or the call may mean that one.
   */
  extension(name: string, receiver: Type | undefined, context: Context): FoundMember | undefined {
    const known = this.extensions.get(name);
    if (!known || (!receiver && this.instanceMembers.has(name))) return undefined;
    const namespaces = this.openNamespaces(context);
    const matches = known.filter(({ decl, member }) => {
      const type = this.typeOf(decl);
      if (!namespaces.has(decl.scope.namespace) || !this.assemblies.canUse(context.assembly, type.assembly)) return false;
      if (!receiver) return true;
      const target = this.resolve(member.extends!, this.withParams(this.contextOf(decl), member.typeParams));
      if (!target) return true;
      if (target.project) return receiver.project !== undefined && this.isSubtype(receiver, target.project);
      if (receiver.project) return true;
      const exact = (type: Type): boolean => PREDEFINED.has(type.name);
      return exact(target) && exact(receiver) ? target.name === receiver.name : true;
    });
    return only(matches);
  }

  private isSubtype(type: Type, of: ProjectType, seen = new Set<ProjectType>()): boolean {
    if (type.project === of) return true;
    if (!type.project || seen.has(type.project)) return false;
    seen.add(type.project);
    return this.basesOf(type).some((base) => this.isSubtype(base, of, seen));
  }

  private readonly open = new WeakMap<Scope, ReadonlySet<string>>();

  private openNamespaces({ scope, assembly }: Context): ReadonlySet<string> {
    let result = this.open.get(scope);
    if (!result) {
      const names = new Set([""]);
      for (let at: Scope | undefined = scope; at; at = at.parent) {
        for (let name = at.namespace; name; name = parentOf(name)) names.add(name);
        for (const { using, scope: from } of this.usingsOf(at, assembly)) {
          if (!using.alias && !using.isStatic) names.add(this.namespaceOf(using, from));
        }
      }
      this.open.set(scope, (result = names));
    }
    return result;
  }
}

function parentOf(namespace: string): string {
  return namespace.slice(0, Math.max(0, namespace.lastIndexOf(".")));
}

function only<T>(items: readonly T[]): T | undefined {
  return items.length === 1 ? items[0] : undefined;
}

function getOrAdd<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, (value = create()));
  return value;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  getOrAdd(map, key, () => []).push(value);
}
