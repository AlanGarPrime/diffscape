import { isTypeDeclaration, modifiersOf, typeParamsOf, typeRef, type FileDeclarations, type TypeDecl } from "./declarations.js";
import { child, childOfType, isComment, type Node } from "./syntax.js";
import type { Context, FoundMember, Type, TypeIndex } from "./types.js";

/**
 * Lines of one file that use symbols of other files: file → symbol → line number → whether the
 * line means the symbol itself only, not an override or implementation of it.
 */
export type References = Map<string, Map<string, Map<number, boolean>>>;

/** Finds what one file uses from the other files of the project. */
export function collectReferences(
  file: string,
  source: string,
  tree: Node,
  declarations: FileDeclarations,
  assembly: string,
  index: TypeIndex,
): References {
  return new Walker(file, source, declarations, assembly, index).run(tree);
}

/** What an expression stands for: a value or type (treated alike), or a namespace. */
interface Meaning {
  type?: Type | undefined;
  namespace?: string;
}

/** Type an argument gets from the method it is passed to, as `x => …` and `out var x` do. */
type Expected = (position: number, argument: Node) => Type | undefined;

const NOTHING: Expected = () => undefined;

const SCOPES = new Set([
  "block", "for_statement", "foreach_statement", "using_statement", "fixed_statement", "switch_section", "switch_expression_arm",
  "catch_clause", "query_expression", "lambda_expression", "anonymous_method_expression", "local_function_statement",
  "method_declaration", "constructor_declaration", "destructor_declaration", "operator_declaration",
  "conversion_operator_declaration", "indexer_declaration", "property_declaration", "event_declaration", "accessor_declaration",
]);

const TYPE_NODES = new Set([
  "predefined_type", "qualified_name", "alias_qualified_name", "array_type", "nullable_type", "tuple_type", "ref_type", "scoped_type",
  "pointer_type", "function_pointer_type", "implicit_type",
]);

// Library calls whose result is clear from the name: Unity, LINQ, collections, dependency
// injection, Entity Framework. Everything else a library returns stays unknown.
const RETURNS_ARGUMENT = /^(GetComponent(InChildren|InParent)?|AddComponent|GetOrAddComponent|FindObjectOfType|Find(First|Any)ObjectByType|CreateInstance|Load|LoadAssetAtPath|Instantiate|Get(Required)?(Keyed)?Service|Resolve|Get|Deserialize(Object)?|FromJson|(Get|Read)FromJson)$/;
const RETURNS_ARGUMENTS = /^(GetComponents(InChildren|InParent)?|FindObjectsOfType|FindObjectsByType|LoadAll|OfType|Cast)$/;
const RETURNS_ELEMENT = /^((First|Last|Single|ElementAt)(OrDefault)?|Find|FindLast|MinBy|MaxBy|Dequeue|Peek|Pop)$/;
const RETURNS_SEQUENCE = /^(Where|OrderBy|OrderByDescending|ThenBy|ThenByDescending|ToList|ToArray|ToHashSet|AsEnumerable|AsReadOnly|Take|TakeLast|TakeWhile|Skip|SkipLast|SkipWhile|Reverse|Distinct|DistinctBy|Concat|Union|Except|Intersect|Append|Prepend|FindAll|DefaultIfEmpty|AsQueryable|AsAsyncEnumerable|WithCancellation|Include|ThenInclude|As(No)?Tracking(WithIdentityResolution)?|As(Split|Single)Query|IgnoreQueryFilters|IgnoreAutoIncludes|TagWith|FromSql(Raw|Interpolated)?)$/;
/** Their lambdas get something else than the collection's elements first. */
const OTHER_LAMBDA = /^(Aggregate|Join|GroupJoin|Zip|ThenInclude)$/;
/** Entity Framework: `db.Orders.Add(order)` gives an EntityEntry, which leads back to the entity. */
const DB_SET = /^I?DbSet$/;
const RETURNS_ENTRY = /^(Add|Attach|Update|Remove)$/;
/** `builder.Property(order => order.Total)` in the configuration of an entity. */
const ENTITY_BUILDER = /^EntityTypeBuilder$/;
/** `services.Configure<ShopOptions>(options => …)`. */
const CONFIGURES_ARGUMENT = /^(Post)?Configure(All)?$/;
/** `RuleFor(order => order.Total)` in a FluentValidation `AbstractValidator<Order>`. */
const VALIDATES = /^(RuleFor(Each)?|When|Unless)$/;
const COLLECTIONS = /^(\[\]|I?(ReadOnly)?(List|Collection|Set)|IEnumerable|IOrderedEnumerable|IQueryable|IOrderedQueryable|IIncludableQueryable|I?DbSet|FrozenSet|HashSet|SortedSet|LinkedList|(Concurrent|Priority)?(Queue|Stack|Bag)|ObservableCollection|Immutable(List|Array|HashSet)|Native(Array|List)|NetworkList|(ReadOnly)?(Span|Memory)|ArraySegment|IAsyncEnumerable|IEnumerator)$/;
const DICTIONARIES = /^(I|IReadOnly|ReadOnly|Sorted|Concurrent|Immutable|Serialized|Frozen)?Dictionary$|^SortedList$/;
const TASKS = /^(Task|ValueTask|UniTask|Awaitable)$/;
const CALLBACKS = /^(Action|UnityAction|UnityEvent|Predicate|Func)$/;

class Walker {
  private readonly found: References = new Map();
  private context: Context;
  /** Local variables, innermost scope last. A variable of unknown type still hides members. */
  private locals: Map<string, Type | undefined>[] = [new Map()];
  /** What `?.` is applied to. */
  private readonly receivers: (Type | undefined)[] = [];

  constructor(
    private readonly file: string,
    private readonly source: string,
    private readonly declarations: FileDeclarations,
    assembly: string,
    private readonly index: TypeIndex,
  ) {
    this.context = { file, assembly, scope: declarations.root, params: new Map() };
  }

  run(tree: Node): References {
    this.visit(tree);
    return this.found;
  }

  private text(node: Node): string {
    return this.source.slice(node.start, node.end);
  }

  // Recording

  private record(decl: TypeDecl, symbol: string, node: Node, exact = false): void {
    if (decl.file === this.file) return;
    let symbols = this.found.get(decl.file);
    if (!symbols) this.found.set(decl.file, (symbols = new Map()));
    let lines = symbols.get(symbol);
    if (!lines) symbols.set(symbol, (lines = new Map()));
    lines.set(node.line, exact && (lines.get(node.line) ?? true));
  }

  private recordType(type: Type | undefined, node: Node): void {
    const { project } = type ?? {};
    // A type with a part in this file is not a dependency; its members in other parts are.
    if (project && !project.decls.some(({ file }) => file === this.file)) this.record(project.primary, project.primary.path, node);
  }

  private recordMember(found: FoundMember, node: Node, exact = false): void {
    this.record(found.decl, found.member.symbol, node, exact);
  }

  // Scopes

  private scoped<T>(run: () => T): T {
    this.locals.push(new Map());
    try {
      return run();
    } finally {
      this.locals.pop();
    }
  }

  private declare(name: Node | undefined, type: Type | undefined): void {
    if (name) this.locals.at(-1)!.set(this.text(name), type);
  }

  private within<T>(context: Context, run: () => T): T {
    const outer = this.context;
    this.context = context;
    try {
      return run();
    } finally {
      this.context = outer;
    }
  }

  private self(): Type | undefined {
    const { type, params } = this.context;
    return type && { name: type.name, args: type.primary.typeParams.map(({ name }) => params.get(name)), project: type };
  }

  // Declarations

  private typeDeclaration(node: Node): void {
    const decl = this.declarations.typesAt.get(node.start);
    if (!decl) return;
    const type = this.index.typeOf(decl);
    const name = child(node, "name")!;
    // Parts of a partial class belong together: each points at the main one.
    if (type.primary !== decl) this.record(type.primary, type.primary.path, name);
    const outer = this.locals;
    this.locals = [new Map()];
    this.within(this.index.contextOf(decl), () => {
      for (const item of node.children) if (item !== name) this.visit(item);
    });
    this.locals = outer;
  }

  /** Links an override or an implementation to the member it fulfils. */
  private fulfils(node: Node): void {
    const name = child(node, "name");
    const self = this.self();
    if (!name || !self) return;
    const explicit = childOfType(node, "explicit_interface_specifier")?.children.find((item) => item.named);
    if (explicit) {
      const type = this.type(explicit);
      const found = type && this.index.member(type, this.text(name));
      if (found) this.recordMember(found, name, true);
      return;
    }
    const modifiers = modifiersOf(node, this.source);
    if (!modifiers.includes("override") && !modifiers.includes("public")) return;
    const found = this.index.member(self, this.text(name), false);
    if (found && (modifiers.includes("override") || found.decl.kind === "interface")) this.recordMember(found, name, true);
  }

  // Types

  /** Resolves a node in type position, recording every project type it mentions. */
  private type(node: Node): Type | undefined {
    switch (node.type) {
      case "implicit_type":
      case "predefined_type":
        return typeOrUndefined(node, this.source);
      case "array_type": {
        const element = child(node, "type");
        const type = element && this.type(element);
        const rank = child(node, "rank");
        if (rank) this.visit(rank);
        return { name: "[]", args: [type] };
      }
      case "nullable_type":
      case "ref_type":
      case "scoped_type":
      case "type": {
        const inner = child(node, "type") ?? node.children.find((item) => item.named);
        return inner && this.type(inner);
      }
      case "identifier":
      case "generic_name":
      case "qualified_name":
      case "alias_qualified_name": {
        this.typeArguments(node);
        const ref = typeRef(node, this.source);
        if (!ref) return undefined;
        const found = ref.path.length === 1 && this.context.params.has(ref.path[0]!) ? undefined : this.index.lookup(ref.path, ref.args.length, this.context);
        this.recordType(found?.type, node);
        // `x is State.Idle` looks like a type but names a member.
        if (found && found.rest.length > 0) {
          const member = this.index.member(found.type, found.rest[0]!);
          if (member) this.recordMember(member, node);
          return member && this.index.memberType(member);
        }
        return this.index.resolve(ref, this.context);
      }
      default:
        for (const item of node.children) if (item.named) this.visit(item);
        return undefined;
    }
  }

  private typeArguments(node: Node): (Type | undefined)[] {
    if (node.type === "type_argument_list") return node.children.filter((item) => item.named && !isComment(item)).map((item) => this.type(item));
    return node.children.flatMap((item) => (item.type === "identifier" ? [] : this.typeArguments(item)));
  }

  // Expressions and statements

  private visitChildren(node: Node, skip?: Node): void {
    for (const item of node.children) if (item !== skip) this.visit(item);
  }

  /** Walks a node and returns the type of its value, if it is an expression of a known type. */
  private visit(node: Node, expected?: Type): Type | undefined {
    if (!node.named) return node.type === "this" ? this.self() : undefined;
    return SCOPES.has(node.type) ? this.scoped(() => this.visitNode(node, expected)) : this.visitNode(node, expected);
  }

  private visitNode(node: Node, expected: Type | undefined): Type | undefined {
    if (isTypeDeclaration(node)) return void this.typeDeclaration(node);
    if (TYPE_NODES.has(node.type) || ((node.field === "type" || node.field === "returns") && node.type !== "implicit_type")) return this.type(node);

    const field = (name: string): Node | undefined => child(node, name);
    const visitField = (name: string, type?: Type): Type | undefined => {
      const item = field(name);
      return item && this.visit(item, type);
    };
    const named = (): Node[] => node.children.filter((item) => item.named && !isComment(item));

    switch (node.type) {
      case "using_directive":
      case "extern_alias_directive":
      case "goto_statement":
      case "comment":
        return undefined;
      case "namespace_declaration":
      case "file_scoped_namespace_declaration": {
        const scope = this.declarations.scopesAt.get(node.start);
        return void this.within(scope ? { ...this.context, scope } : this.context, () => this.visitChildren(node, field("name")));
      }

      // Members
      case "method_declaration":
      case "local_function_statement": {
        const name = field("name");
        if (node.type === "method_declaration") this.fulfils(node);
        return void this.within(this.index.withParams(this.context, typeParamsOf(node, this.source)), () => this.visitChildren(node, name));
      }
      case "property_declaration":
      case "event_declaration": {
        this.fulfils(node);
        const type = visitField("type");
        // For the setters.
        this.locals.at(-1)!.set("value", type);
        for (const item of node.children) if (item.field !== "name" && item.field !== "type") this.visit(item, type);
        return undefined;
      }
      case "field_declaration":
      case "event_field_declaration": {
        // Fields are members, not locals: look at the types and initial values only.
        const declaration = childOfType(node, "variable_declaration");
        for (const item of node.children) if (item !== declaration) this.visit(item);
        const type = declaration && child(declaration, "type");
        const resolved = type && this.type(type);
        for (const item of declaration?.children ?? []) if (item.type === "variable_declarator") this.declarator(item, resolved);
        return undefined;
      }
      case "base_list":
        for (const item of named()) {
          if (item.type === "primary_constructor_base_type") this.visit(item);
          else if (item.type !== "argument_list") this.type(item);
          else this.visit(item);
        }
        return undefined;
      case "explicit_interface_specifier":
      case "type_parameter_list":
        return undefined;
      case "type_parameter_constraints_clause":
        return void this.visitChildren(node, childOfType(node, "identifier"));
      case "attribute": {
        const name = field("name");
        const ref = name && typeRef(name, this.source);
        if (ref) {
          const suffixed = [...ref.path.slice(0, -1), `${ref.path.at(-1)}Attribute`];
          const type = [ref.path, suffixed].map((path) => this.index.lookup(path, ref.args.length, this.context)).find((item) => item?.rest.length === 0);
          this.recordType(type?.type, name!);
          this.typeArguments(name!);
        }
        return void this.visitChildren(node, name);
      }
      case "attribute_argument":
      case "tuple_element":
        return void this.visitChildren(node, field("name"));
      case "parameter": {
        const type = visitField("type") ?? expected;
        this.visitChildren({ ...node, children: node.children.filter((item) => item.field !== "type" && item.field !== "name") });
        this.declare(field("name"), type);
        return undefined;
      }
      case "parameter_list":
      case "bracketed_parameter_list": {
        for (const item of node.children) if (item.type === "parameter") this.visit(item);
        // `params Foo[] items` hangs its type and name directly on the list.
        const type = field("type");
        if (type) this.declare(field("name"), this.type(type));
        return undefined;
      }

      // Local variables
      case "variable_declaration": {
        const type = visitField("type");
        for (const item of node.children) {
          if (item.type === "variable_declarator") this.declare(child(item, "name"), this.declarator(item, type));
        }
        return undefined;
      }
      case "declaration_expression":
      case "catch_declaration": {
        const type = visitField("type") ?? expected;
        const designation = childOfType(node, "parenthesized_variable_designation");
        if (designation) this.designation(designation);
        this.declare(field("name"), type);
        return type;
      }
      case "foreach_statement": {
        const right = visitField("right");
        const type = visitField("type") ?? this.elementOf(right);
        const left = field("left");
        if (left?.type === "identifier") this.declare(left, type);
        else if (left) this.designation(left);
        visitField("body");
        return undefined;
      }
      case "from_clause": {
        const name = field("name");
        const type = visitField("type");
        const items = named().filter((item) => item !== name && item.field !== "type");
        const from = items.map((item) => this.visit(item)).at(-1);
        this.declare(name, type ?? this.elementOf(from));
        return undefined;
      }

      // Patterns
      case "is_pattern_expression": {
        const type = visitField("expression");
        const pattern = field("pattern");
        if (pattern) this.pattern(pattern, type);
        return undefined;
      }
      case "is_expression": {
        visitField("left");
        const right = field("right");
        if (right) this.type(right);
        return undefined;
      }
      case "switch_statement": {
        const type = visitField("value");
        const body = field("body");
        for (const section of body?.children ?? []) {
          if (section.type === "switch_section") this.scoped(() => this.arm(section, type));
          else this.visit(section);
        }
        return undefined;
      }
      case "switch_expression": {
        const [value, ...arms] = named();
        const type = value && this.visit(value);
        for (const arm of arms.flatMap((item) => (item.type === "switch_expression_arm" ? [item] : item.children))) {
          this.scoped(() => this.arm(arm, type));
        }
        return undefined;
      }

      // Expressions
      case "identifier":
      case "generic_name":
      case "member_access_expression":
        return this.meaning(node).type;
      case "member_binding_expression": {
        const name = field("name");
        return name && this.memberAccess({ type: this.receivers.at(-1) }, name).type;
      }
      case "element_binding_expression":
        this.visitChildren(node);
        return this.valueAt(this.receivers.at(-1));
      case "conditional_access_expression": {
        const condition = field("condition");
        const type = condition && this.visit(condition);
        this.receivers.push(type);
        const results = named().filter((item) => item !== condition).map((item) => this.visit(item));
        this.receivers.pop();
        return results.at(-1);
      }
      case "element_access_expression": {
        const receiver = field("expression");
        const type = receiver && this.visit(receiver);
        visitField("subscript");
        return this.valueAt(type);
      }
      case "invocation_expression":
        return this.call(node);
      case "object_creation_expression": {
        const type = visitField("type");
        for (const item of node.children) {
          if (item.type === "argument_list") this.visit(item);
          else if (item.type === "initializer_expression") this.initializer(item, type);
        }
        return type;
      }
      case "implicit_object_creation_expression":
        for (const item of node.children) {
          if (item.type === "initializer_expression") this.initializer(item, expected);
          else this.visit(item);
        }
        return expected;
      case "array_creation_expression":
      case "stackalloc_expression": {
        const type = visitField("type");
        for (const item of node.children) if (item.type === "initializer_expression") this.initializer(item, type);
        return type;
      }
      case "implicit_array_creation_expression": {
        const list = childOfType(node, "initializer_expression");
        const types = (list?.children ?? []).map((item) => this.visit(item));
        return { name: "[]", args: [types.find((type) => type !== undefined)] };
      }
      case "initializer_expression":
        return this.initializer(node, expected);
      case "with_expression": {
        const [value, ...parts] = named();
        const type = value && this.visit(value);
        for (const part of parts) {
          const [name, ...rest] = part.children.filter((item) => item.named && !isComment(item));
          if (name) this.memberOf(type, name);
          for (const item of rest) this.visit(item);
        }
        return type;
      }
      case "assignment_expression": {
        const type = visitField("left");
        visitField("right", type);
        return type;
      }
      case "cast_expression": {
        const type = visitField("type");
        visitField("value");
        return type;
      }
      case "as_expression": {
        visitField("left");
        const right = field("right");
        return right && this.type(right);
      }
      case "default_expression":
        return visitField("type") ?? expected;
      case "await_expression": {
        const type = named().map((item) => this.visit(item)).at(-1);
        return type && !type.project && TASKS.test(type.name) ? type.args[0] : undefined;
      }
      case "parenthesized_expression":
      case "checked_expression":
      case "ref_expression":
      case "postfix_unary_expression":
        return named().map((item) => this.visit(item, expected)).at(-1);
      case "conditional_expression": {
        visitField("condition");
        const type = visitField("consequence", expected);
        return visitField("alternative", expected) ?? type;
      }
      case "binary_expression": {
        const type = visitField("left");
        const right = visitField("right", type);
        return node.children.some((item) => item.type === "??") ? (type ?? right) : undefined;
      }
      case "lambda_expression":
      case "anonymous_method_expression":
        return this.lambda(node, expected);
      case "type_argument_list":
        return void this.typeArguments(node);
      case "labeled_statement":
        return void this.visitChildren(node, childOfType(node, "identifier"));
      default:
        for (const item of node.children) {
          if (item.field === "name" && item.type === "identifier") this.declareUnknown(node, item);
          else this.visit(item);
        }
        return undefined;
    }
  }

  /** Names introduced by constructs without a rule of their own, such as `let x = …`. */
  private declareUnknown(node: Node, name: Node): void {
    if (node.type.endsWith("_clause")) this.declare(name, undefined);
  }

  /** Visits the value of a declarator; the type is the declared one, else the value's. */
  private declarator(node: Node, declared: Type | undefined): Type | undefined {
    const name = child(node, "name");
    let value: Type | undefined;
    for (const item of node.children) if (item !== name) value = this.visit(item, declared) ?? value;
    return declared ?? value;
  }

  private designation(node: Node): void {
    for (const item of node.children) {
      if (item.field === "name" || item.type === "identifier") this.declare(item, undefined);
      else if (item.named) this.designation(item);
    }
  }

  private arm(node: Node, type: Type | undefined): void {
    for (const item of node.children) {
      if (item.type.endsWith("_pattern")) this.pattern(item, type);
      else this.visit(item);
    }
  }

  private pattern(node: Node, input: Type | undefined): void {
    const written = child(node, "type");
    const type = (written && this.type(written)) ?? (written ? undefined : input);
    for (const item of node.children) {
      if (item === written || !item.named) continue;
      if (item.field === "name") this.declare(item, type);
      else if (item.type === "property_pattern_clause") {
        for (const sub of item.children) {
          if (sub.type !== "subpattern") continue;
          const [name, ...rest] = sub.children.filter((part) => part.named && !isComment(part));
          const member = name?.type === "identifier" ? this.memberOf(type, name) : undefined;
          for (const part of rest) this.patternOrValue(part, member);
        }
      } else if (item.type === "parenthesized_variable_designation") this.designation(item);
      else this.patternOrValue(item, type);
    }
  }

  private patternOrValue(node: Node, input: Type | undefined): void {
    if (node.type.endsWith("_pattern") || node.type.endsWith("_pattern_clause") || node.type === "subpattern") this.pattern(node, input);
    else this.visit(node);
  }

  /** For `x => x.Name` the type tells what it returns: `Select` needs that. */
  private lambda(node: Node, expected: Type | undefined): Type | undefined {
    const types = lambdaParameters(expected);
    const parameters = child(node, "parameters");
    if (parameters?.type === "implicit_parameter" || parameters?.type === "identifier") this.declare(parameters, types[0]);
    else {
      const list = parameters?.children.filter((item) => item.type === "parameter") ?? [];
      list.forEach((item, position) => this.visit(item, types[position]));
    }
    const body = child(node, "body");
    let result: Type | undefined;
    for (const item of node.children) {
      if (item === parameters) continue;
      const type = this.visit(item);
      if (item === body && item.type !== "block") result = type;
    }
    const isAsync = modifiersOf(node, this.source).includes("async");
    return result && !isAsync ? { name: "Func", args: [...types, result] } : undefined;
  }

  /** `new Player { Speed = 5 }`: the names on the left are members of the new object. */
  private initializer(node: Node, target: Type | undefined): Type | undefined {
    for (const item of node.children) {
      const left = item.type === "assignment_expression" ? child(item, "left") : undefined;
      if (left?.type === "identifier" && target) {
        const type = this.memberOf(target, left);
        const right = child(item, "right");
        if (right) this.visit(right, type);
      } else if (left?.type === "identifier") {
        const right = child(item, "right");
        if (right) this.visit(right);
      } else this.visit(item, this.elementOf(target));
    }
    return target;
  }

  // Names

  private meaning(node: Node): Meaning {
    switch (node.type) {
      case "identifier":
        return this.simpleName(node, this.text(node), 0);
      case "generic_name": {
        const args = this.typeArguments(node);
        const name = childOfType(node, "identifier");
        return name ? withArguments(this.simpleName(name, this.text(name), args.length), args) : {};
      }
      case "alias_qualified_name": {
        const name = child(node, "name");
        if (!name) return {};
        const text = this.text(name);
        const type = this.index.inNamespace("", text, undefined, this.context);
        this.recordType(type, name);
        return type ? { type } : this.index.hasNamespace(text) ? { namespace: text } : {};
      }
      case "member_access_expression": {
        const receiver = child(node, "expression");
        const name = child(node, "name");
        if (!receiver || !name) return {};
        if (receiver.type === "base") return { type: this.baseMember(name)?.type };
        return this.memberAccess(this.meaning(receiver), name);
      }
      default:
        return { type: this.visit(node) };
    }
  }

  private simpleName(node: Node, name: string, arity: number): Meaning {
    const local = this.local(name);
    if (local) return { type: local.type };
    const member = this.memberInReach(name);
    if (member) {
      this.recordMember(member, node);
      return { type: member.member.isMethod ? undefined : this.index.memberType(member) };
    }
    if (arity === 0 && this.context.params.has(name)) return { type: this.context.params.get(name) };
    const found = this.index.first(name, arity, this.context);
    if (typeof found === "string") return { namespace: found };
    this.recordType(found, node);
    return { type: found };
  }

  private local(name: string): { type: Type | undefined } | undefined {
    for (let index = this.locals.length - 1; index >= 0; index--) {
      const scope = this.locals[index]!;
      if (scope.has(name)) return { type: scope.get(name) };
    }
    return undefined;
  }

  /** A member that code here can use by its name alone: of the enclosing types, or `using static`. */
  private memberInReach(name: string): FoundMember | undefined {
    let type = this.self();
    while (type) {
      const found = this.index.member(type, name);
      if (found) return found;
      const outer: Context["type"] = type.project?.outer;
      type = outer && { name: outer.name, args: [], project: outer };
    }
    for (let scope: Context["scope"] | undefined = this.context.scope; scope; scope = scope.parent) {
      for (const { using, scope: at } of this.index.usingsOf(scope, this.context.assembly)) {
        if (!using.isStatic) continue;
        const target = this.index.resolve(using.target, { file: this.file, assembly: this.context.assembly, scope: at, params: new Map() });
        const found = target && this.index.member(target, name);
        if (found) return found;
      }
    }
    return undefined;
  }

  private memberAccess(receiver: Meaning, name: Node): Meaning {
    const args = name.type === "generic_name" ? this.typeArguments(name) : [];
    const text = this.nameOf(name);
    if (receiver.namespace !== undefined) {
      const type = this.index.inNamespace(receiver.namespace, text, args.length, this.context);
      this.recordType(type, name);
      const full = `${receiver.namespace}.${text}`;
      return type ? withArguments({ type }, args) : this.index.hasNamespace(full) ? { namespace: full } : {};
    }
    const { type } = receiver;
    if (!type) return {};
    const found = this.index.member(type, text);
    if (found) {
      this.recordMember(found, name);
      return { type: found.member.isMethod ? undefined : this.index.memberType(found) };
    }
    if (type.project) {
      const nested = this.index.lookupNested(type.project, text, args.length, this.context);
      this.recordType(nested, name);
      // `Slot? slot`: the type forgets the question mark, `slot.Value` is the slot.
      if (!nested && text === "Value" && type.project.primary.isStruct) return { type };
      return withArguments({ type: nested }, args);
    }
    return { type: libraryProperty(type, text) };
  }

  private memberOf(type: Type | undefined, name: Node): Type | undefined {
    return name.type === "identifier" ? this.memberAccess({ type }, name).type : undefined;
  }

  private baseMember(name: Node, args: readonly (Type | undefined)[] = []): { type: Type | undefined; found: FoundMember } | undefined {
    const self = this.self();
    const found = self && this.index.member(self, this.nameOf(name), false);
    if (!found) return undefined;
    this.recordMember(found, name, true);
    return { type: this.index.memberType(found, args), found };
  }

  private nameOf(node: Node): string {
    return this.text(node.type === "generic_name" ? (childOfType(node, "identifier") ?? node) : node);
  }

  // Calls

  private call(node: Node): Type | undefined {
    const callee = child(node, "function");
    const list = child(node, "arguments");
    if (!callee) return void this.visitChildren(node);
    const access = callee.type === "member_access_expression" || callee.type === "member_binding_expression";
    const name = access ? child(callee, "name") : callee;
    if (!name || (name.type !== "identifier" && name.type !== "generic_name")) {
      const type = this.visit(callee);
      this.arguments(list, NOTHING);
      return type && undefined;
    }
    const text = this.nameOf(name);
    const args = name.type === "generic_name" ? this.typeArguments(name) : [];

    if (!access) {
      if (this.local(text)) return void this.arguments(list, NOTHING);
      const found = this.memberInReach(text);
      if (found) {
        this.recordMember(found, name);
        this.arguments(list, (position) => this.index.paramType(found, position, args));
        return this.resultOf(found, args);
      }
      const self = VALIDATES.test(text) ? this.self() : undefined;
      const validated = self && this.firstBase(self, (base) => (base.name === "AbstractValidator" ? base.args[0] : undefined));
      const [first] = this.arguments(list, (position, { type }) =>
        type === "declaration_expression" ? args[0] : validated && position === 0 ? { name: "Action", args: [validated] } : undefined,
      );
      return libraryCall(text, undefined, args, first, undefined);
    }

    const target = callee.type === "member_binding_expression" ? undefined : child(callee, "expression");
    if (target?.type === "base") {
      const base = this.baseMember(name, args);
      this.arguments(list, (position) => base && this.index.paramType(base.found, position, args));
      return base?.found.member.isMethod ? base.type : undefined;
    }
    const receiver: Meaning = target ? this.meaning(target) : { type: this.receivers.at(-1) };
    if (receiver.namespace !== undefined) return void this.arguments(list, NOTHING);

    const { type } = receiver;
    const own = type && this.index.member(type, text);
    if (own) {
      this.recordMember(own, name);
      this.arguments(list, (position) => this.index.paramType(own, position, args));
      return this.resultOf(own, args);
    }
    const element = this.elementOf(type);
    const extension = this.index.extension(text, type, this.context);
    if (extension) {
      this.recordMember(extension, name);
      const { member } = extension;
      // `this T component` and `this IEnumerable<T> items`: the receiver tells what T is.
      const inferred = member.typeParams.map(
        ({ name }, position) =>
          args[position] ?? (member.extends?.path[0] === name ? type : member.extends?.args[0]?.path[0] === name ? (element ?? type?.args[0]) : undefined),
      );
      this.arguments(list, (position) => this.index.paramType(extension, position, inferred));
      return this.resultOf(extension, inferred);
    }
    const [first] = this.arguments(list, this.libraryArguments(text, type, element, args));
    return libraryCall(text, type, args, first, element);
  }

  private resultOf(found: FoundMember, args: readonly (Type | undefined)[]): Type | undefined {
    if (found.member.isMethod) return this.index.memberType(found, args);
    // A field that holds a delegate: `Func<int, Enemy> create`.
    const type = this.index.memberType(found);
    return type?.name === "Func" && !type.project ? type.args.at(-1) : undefined;
  }

  private libraryArguments(name: string, type: Type | undefined, element: Type | undefined, args: readonly (Type | undefined)[]): Expected {
    const out = name === "TryGetValue" ? this.valueAt(type) : /^Try(Get|Dequeue|Peek|Pop)/.test(name) ? (args[0] ?? element) : undefined;
    const lambda = libraryLambda(name, type, element, args);
    return (position, argument) =>
      argument.type === "declaration_expression" ? out : argument.type === "lambda_expression" ? lambda(position) : undefined;
  }

  private arguments(list: Node | undefined, expected: Expected): (Type | undefined)[] {
    const types: (Type | undefined)[] = [];
    for (const argument of list?.children ?? []) {
      if (argument.type !== "argument") continue;
      const name = child(argument, "name");
      for (const item of argument.children) {
        if (item === name || !item.named || isComment(item)) continue;
        // A named argument may stand anywhere.
        types.push(this.visit(item, name ? undefined : expected(types.length, item)));
      }
    }
    return types;
  }

  // Collections

  /** What `foreach` gets from a value. */
  private elementOf(type: Type | undefined, depth = 0): Type | undefined {
    if (!type || depth > 5) return undefined;
    if (type.project) return this.firstBase(type, (base) => this.elementOf(base, depth + 1));
    if (DICTIONARIES.test(type.name)) return { name: "KeyValuePair", args: type.args };
    return COLLECTIONS.test(type.name) ? type.args[0] : undefined;
  }

  /** What `value[…]` gives. */
  private valueAt(type: Type | undefined, depth = 0): Type | undefined {
    if (!type || depth > 5) return undefined;
    if (type.project) return this.firstBase(type, (base) => this.valueAt(base, depth + 1));
    return DICTIONARIES.test(type.name) ? type.args[1] : COLLECTIONS.test(type.name) ? type.args[0] : undefined;
  }

  private firstBase(type: Type, find: (base: Type) => Type | undefined): Type | undefined {
    for (const base of this.index.basesOf(type)) {
      const found = find(base);
      if (found) return found;
    }
    return undefined;
  }
}

/** `Pool<Enemy>.Instance`: what stands between the brackets belongs to the type. */
function withArguments(meaning: Meaning, args: readonly (Type | undefined)[]): Meaning {
  const { type } = meaning;
  return type?.project && args.length > 0 && type.args.length === 0 ? { type: { ...type, args: [...args] } } : meaning;
}

/** What the lambdas passed to a library method get, by the position of the argument. */
function libraryLambda(
  name: string,
  type: Type | undefined,
  element: Type | undefined,
  args: readonly (Type | undefined)[],
): (position: number) => Type | undefined {
  const callback = (...params: (Type | undefined)[]): Type => ({ name: "Action", args: params });
  if (type && CALLBACKS.test(type.name)) return () => callback(...type.args);
  if (type && ENTITY_BUILDER.test(type.name)) return (position) => (position === 0 ? callback(type.args[0]) : undefined);
  if (args.length === 1 && CONFIGURES_ARGUMENT.test(name)) return () => callback(args[0]);
  if (args.length === 1 && name === "Entity") return () => callback({ name: "EntityTypeBuilder", args: [...args] });
  if (!element || OTHER_LAMBDA.test(name)) return () => undefined;
  // The second parameter is another element when sorting, else the position.
  return () => (name === "Sort" ? callback(element, element) : callback(element));
}

function typeOrUndefined(node: Node, source: string): Type | undefined {
  return node.type === "predefined_type" ? { name: source.slice(node.start, node.end), args: [] } : undefined;
}

function lambdaParameters(expected: Type | undefined): (Type | undefined)[] {
  if (!expected || expected.project) return [];
  const { name, args } = expected;
  if (name === "Expression") return lambdaParameters(args[0]);
  if (name === "Func") return args.slice(0, -1);
  if (name === "EventHandler") return [undefined, args[0]];
  if (name === "Comparison") return [args[0], args[0]];
  return CALLBACKS.test(name) ? args : [];
}

function libraryProperty(type: Type, name: string): Type | undefined {
  if (type.name === "KeyValuePair") return name === "Key" ? type.args[0] : name === "Value" ? type.args[1] : undefined;
  if (DICTIONARIES.test(type.name) && (name === "Keys" || name === "Values")) return { name: "IEnumerable", args: [type.args[name === "Keys" ? 0 : 1]] };
  if (name === "Result" && TASKS.test(type.name)) return type.args[0];
  if (name === "Entity" && type.name === "EntityEntry") return type.args[0];
  if (name === "CurrentValue") return type.args[0];
  // Lazy, IOptions, NetworkVariable, ReactiveProperty: a wrapper of one type gives it back.
  return name === "Value" && type.args.length === 1 ? type.args[0] : undefined;
}

function libraryCall(
  name: string,
  receiver: Type | undefined,
  args: readonly (Type | undefined)[],
  firstArgument: Type | undefined,
  element: Type | undefined,
): Type | undefined {
  if (RETURNS_ARGUMENT.test(name)) return args.length === 1 ? args[0] : name === "Instantiate" ? firstArgument : undefined;
  if (RETURNS_ARGUMENTS.test(name)) return args.length === 1 ? { name: "[]", args: [...args] } : undefined;
  if (name === "ConfigureAwait") return receiver;
  if (name === "Set" && args.length === 1) return { name: "DbSet", args: [...args] };
  if (name === "Entity" && args.length === 1) return { name: "EntityTypeBuilder", args: [...args] };
  if (name === "Entries" && args.length === 1) return { name: "IEnumerable", args: [{ name: "EntityEntry", args: [...args] }] };
  // `FirstOrDefaultAsync`, `ToListAsync`: the same in a task.
  if (/.Async$/.test(name)) {
    const result = libraryCall(name.slice(0, -"Async".length), receiver, args, firstArgument, element);
    return result && { name: "Task", args: [result] };
  }
  if (!element) return undefined;
  if (receiver && DB_SET.test(receiver.name) && RETURNS_ENTRY.test(name)) return { name: "EntityEntry", args: [element] };
  if (name === "Select" || name === "SelectMany") {
    const result = firstArgument?.name === "Func" ? firstArgument.args.at(-1) : undefined;
    if (name === "Select") return result && { name: "IEnumerable", args: [result] };
    return result && COLLECTIONS.test(result.name) ? { name: "IEnumerable", args: result.args.slice(0, 1) } : undefined;
  }
  if (RETURNS_ELEMENT.test(name)) return element;
  return RETURNS_SEQUENCE.test(name) ? { name: "IEnumerable", args: [element] } : undefined;
}
