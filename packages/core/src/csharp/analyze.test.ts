import { beforeAll, describe, expect, it } from "vitest";
import { snapshotFromFiles } from "../snapshot.js";
import { csharp } from "./adapter.js";

beforeAll(() => csharp.load!());

const analyze = (files: Record<string, string>) => csharp.analyze(snapshotFromFiles(files));

/** `file → symbol:lines` for everything `path` uses. */
function uses(files: Record<string, string>, path: string): Record<string, Record<string, number[]>> {
  const imports = analyze(files).get(path)!.imports;
  return Object.fromEntries(imports.map((ref) => [ref.to, Object.fromEntries(ref.bindings.map(({ imported, lines }) => [imported, [...lines!]]))]));
}

const exportsOf = (text: string) => analyze({ "A.cs": text }).get("A.cs")!.exports;
const names = (text: string): string[] => exportsOf(text).map(({ name }) => name);
/** Symbols whose fingerprint differs between two versions of a file. */
function changed(before: string, after: string): string[] {
  const old = new Map(exportsOf(before).map(({ name, hash }) => [name, hash]));
  return exportsOf(after).filter(({ name, hash }) => old.get(name) !== hash).map(({ name }) => name);
}

const ENEMY = "public class Enemy { public int Hp; public void Hit(int damage) { } public Enemy Next() => null; }";

describe("C# symbols", () => {
  it("lists types and the members others can use", () => {
    expect(
      names(`namespace Game {
        public class Player { public int Hp { get; set; } public void Jump() { } internal event System.Action Died; protected float speed, height;
          public class Slot { public int Count; } private class Hidden { public int X; } }
        public interface IDamageable { void Hit(int damage); }
        public enum State { Idle, Run }
        public delegate void Callback(int value);
        public record Order(int Id);
      }`),
    ).toEqual([
      "Callback", "IDamageable", "IDamageable.Hit", "Order", "Order.Id", "Player", "Player.Died", "Player.height", "Player.Hidden", "Player.Hp",
      "Player.Jump", "Player.Slot", "Player.Slot.Count", "Player.speed", "State",
    ]);
  });

  it("ignores comments and formatting", () => {
    expect(changed("class A { public int F() { return 1; } }", "// note\nclass A\n{\n  /* x */ public int F()\n  {\n    return 1; // one\n  }\n}")).toEqual([]);
  });

  it("puts a change on the member, and on the type only for its own declaration", () => {
    const player = (base: string, body: string, ctor = ""): string => `class Player${base} { ${ctor} public void Jump() { ${body} } public void Run() { } }`;
    expect(changed(player("", "a();"), player("", "b();"))).toEqual(["Player.Jump"]);
    expect(changed(player("", "a();"), player(" : Unit", "a();"))).toEqual(["Player"]);
    expect(changed(player("", "a();", "public Player() { }"), player("", "a();", "public Player(int hp) { }"))).toEqual(["Player"]);
  });

  it("takes the parameters of a record for the properties they are", () => {
    const asClass = "public class Ship { public int Number { get; set; } public Ship(int number) { Number = number; } }";
    expect(names(asClass)).toEqual(names("public record Ship(int Number);"));
    expect(changed("public record Ship(int Number, int Id);", "public record Ship(long Number, int Id);")).toEqual(["Ship", "Ship.Number"]);
    expect(uses({ "Ship.cs": "public record Ship(int Number);", "A.cs": "class A { int M(Ship ship) =>\nship.Number; }" }, "A.cs")["Ship.cs"]).toEqual({ Ship: [1], "Ship.Number": [2] });
  });

  it("counts a private helper as part of the members that use it", () => {
    const text = (value: number): string => `class A { public int F() => G(); public int H() => 0; int G() => K; const int K = ${value}; }`;
    expect(changed(text(1), text(2))).toEqual(["A.F"]);
  });

  it("shows Unity messages and serialized fields, which only the engine uses", () => {
    expect(names("class A : MonoBehaviour { [SerializeField] private float speed; int count; void Awake() { count = 1; } void Update() { Move(); } void Move() { } }")).toEqual([
      "A", "A.Awake", "A.speed", "A.Update",
    ]);
  });

  it("reads code inside #if", () => {
    expect(names("class A {\n#if UNITY_EDITOR\n  public void Draw() { }\n#else\n  public void Skip() { }\n#endif\n}")).toEqual(["A", "A.Draw", "A.Skip"]);
    // Branches that only make sense one at a time.
    expect(names("class A {\n#if X\n  public void F(int a) {\n#else\n  public void F() {\n#endif\n  }\n  public void G() { }\n}")).toEqual(["A", "A.F", "A.G"]);
  });
});

describe("C# dependencies", () => {
  it("resolves names through namespaces and usings", () => {
    const files = {
      "Enemy.cs": `namespace Game.Units { ${ENEMY} }`,
      "Other.cs": `namespace Other { ${ENEMY} }`,
      "A.cs": "using Game.Units;\nclass A { Enemy e; }",
      "B.cs": "namespace Game.Units.Ai;\nclass B { Enemy e; }",
      "C.cs": "namespace Game { class C { Units.Enemy e; } }",
      "D.cs": "using Foe = Other.Enemy;\nclass D { Foe e; }",
      "E.cs": "class E { Enemy unknown; }",
      "F.cs": "using Game.Units;\nusing Other;\nclass F { Enemy ambiguous; }",
      "G.cs": "class G { global::Game.Units.Enemy e; void M() { new Other.Enemy().Hit(1); } }",
    };
    expect(uses(files, "A.cs")).toEqual({ "Enemy.cs": { Enemy: [2] } });
    expect(uses(files, "B.cs")).toEqual({ "Enemy.cs": { Enemy: [2] } });
    expect(uses(files, "C.cs")).toEqual({ "Enemy.cs": { Enemy: [1] } });
    expect(uses(files, "D.cs")).toEqual({ "Other.cs": { Enemy: [2] } });
    expect(uses(files, "E.cs")).toEqual({});
    expect(uses(files, "F.cs")).toEqual({});
    expect(uses(files, "G.cs")).toEqual({ "Enemy.cs": { Enemy: [1] }, "Other.cs": { Enemy: [1], "Enemy.Hit": [1] } });
  });

  it("applies global usings", () => {
    const files = { "Enemy.cs": `namespace Game { ${ENEMY} }`, "Usings.cs": "global using Game;", "A.cs": "class A { Enemy e; }" };
    expect(uses(files, "A.cs")).toEqual({ "Enemy.cs": { Enemy: [1] } });
  });

  it("does not mistake a library's or a namesake's member for the project's", () => {
    const files = { "Enemy.cs": ENEMY, "A.cs": "class A { void M(Socket s, int Hp) { s.Hit(1); var x = Load(); x.Hit(2); Hp = 1; Hit(3); } }" };
    expect(uses(files, "A.cs")).toEqual({});
  });

  it.each([
    ["a field", "Enemy e; void M() {\ne.Hit(1); }"],
    ["a parameter", "void M(Enemy e) {\ne.Hit(1); }"],
    ["var and new", "void M() { var e = new Enemy();\ne.Hit(1); }"],
    ["a cast", "void M(object o) { Enemy x;\n((Enemy)o).Hit(1); }"],
    ["as and ?.", "void M(object o) { var e = o as Enemy;\ne?.Hit(1); }"],
    ["a pattern", "void M(object o) { if (o is not Enemy e) return;\ne.Hit(1); }"],
    ["a switch", "void M(object o) { switch (o) { case Enemy e:\ne.Hit(1); break; } }"],
    ["out", "void M(Component c) { c.TryGetComponent(out Enemy e);\ne.Hit(1); }"],
    ["out var with a type argument", "void M(Component c) { if (c.TryGetComponent<Enemy>(out var e))\ne.Hit(1); }"],
    ["GetComponent", "void M() { var e = GetComponent<Enemy>();\ne.Hit(1); }"],
    ["Instantiate", "Enemy prefab; void M() { var e = Instantiate(prefab, pos, rot);\ne.Hit(1); }"],
    ["foreach", "List<Enemy> all; void M() { foreach (var e in all)\ne.Hit(1); }"],
    ["an index", "Enemy[] all; void M() {\nall[0].Hit(1); }"],
    ["a dictionary", "Dictionary<int, Enemy> all; void M() { foreach (var pair in all)\npair.Value.Hit(1); }"],
    ["TryGetValue", "Dictionary<int, Enemy> all; void M() { all.TryGetValue(1, out var e);\ne.Hit(1); }"],
    ["LINQ", "List<Enemy> all; void M() {\nall.Where(e => e != null).OrderBy(x => 1).First().Hit(1); }"],
    ["a lambda", "List<Enemy> all; void M() { all.ForEach(e =>\ne.Hit(1)); }"],
    ["a callback", "event Action<Enemy> Died; void M() { Died += e =>\ne.Hit(1); }"],
    ["await", "async Task<Enemy> Load() => null; async void M() { var e = await Load();\ne.Hit(1); }"],
    ["??", "Enemy a, b; void M() { var e = a ?? b;\ne.Hit(1); }"],
    ["a constraint", "void M<T>(T e) where T : Enemy {\ne.Hit(1); }"],
    ["Entity Framework", "ShopDb db; async Task M() { var e = await db.Set<Enemy>().Include(x => x.Next()).Where(x => true).FirstOrDefaultAsync(x => true);\ne.Hit(1); }"],
    ["a DbSet of the project's context", "Db db; async Task M() { var all = await db.Enemies.AsNoTracking().ToListAsync();\nall[0].Hit(1); }\nclass Db : DbContext { public DbSet<Enemy> Enemies { get; set; } }"],
    ["an EntityEntry", "DbSet<Enemy> all; void M(Enemy e) { var entry = all.Add(e);\nentry.Entity.Hit(1); }"],
    ["Select", "List<string> all; void M() { var found = all.Select(name => new Enemy()).ToList();\nfound[0].Hit(1); }"],
    ["SelectMany", "List<Squad> all; void M() { foreach (var e in all.SelectMany(squad => squad.Units))\ne.Hit(1); }\nclass Squad { public List<Enemy> Units; }"],
    ["out var of a method of the project", "bool Find(int id, out Enemy found) { found = null; return true; } void M() { if (Find(1, out var e))\ne.Hit(1); }"],
    ["a lambda passed to a method of the project", "void Each(int from, Action<Enemy> run) { } void M() { Each(1, e =>\ne.Hit(1)); }"],
    ["a static member of a generic type", "void M() {\nPool<Enemy>.Instance.Take().Hit(1); }\nclass Pool<T> { public static Pool<T> Instance; public T Take() => default; }"],
    ["a wrapper of a library", "NetworkVariable<Enemy> boss; IOptionsMonitor<Enemy> options; void M() {\nboss.Value.Hit(1); options.CurrentValue.Hit(2); }"],
    ["an options lambda", "void M(IServiceCollection services) { services.Configure<Enemy>(e =>\ne.Hit(1)); }"],
    ["an entity's configuration", "void Configure(EntityTypeBuilder<Enemy> builder) { builder.Property(e =>\ne.Hit(1)); }"],
    ["a validator", "class Rules : AbstractValidator<Enemy> { Rules() { RuleFor(e =>\ne.Hit(1)); } }"],
    ["a deserialized object", "async Task M(HttpClient client) { var e = await client.GetFromJsonAsync<Enemy>(url);\ne.Hit(1); }"],
    ["await foreach", "DbSet<Enemy> all; async Task M() { await foreach (var e in all.AsAsyncEnumerable())\ne.Hit(1); }"],
    ["a method group", "Enemy e; void M() {\nbutton.onClick.AddListener(e.Hit); }"],
  ])("knows the type of %s", (_name, body) => {
    expect(uses({ "Enemy.cs": ENEMY, "A.cs": `class A { ${body} }` }, "A.cs")["Enemy.cs"]!["Enemy.Hit"]).toEqual([2]);
  });

  it("looks into nullable structs", () => {
    const files = { "Slot.cs": "public struct Slot { public int Count; }", "A.cs": "class A { Slot? slot; Slot? Find() => null; void M() {\nslot.Value.Count.ToString();\nvar s = Find().Value; s.Count++; } }" };
    expect(uses(files, "A.cs")["Slot.cs"]!["Slot.Count"]).toEqual([2, 3]);
  });

  it("follows chains, properties and results", () => {
    const files = { "Enemy.cs": ENEMY, "World.cs": "class World { public static World Instance { get; } public Enemy Boss { get; } public Enemy Spawn(int i) => null; }", "A.cs": "class A { void M() {\nWorld.Instance.Boss.Next().Hp = 1;\nWorld.Instance.Spawn(1).Hit(2); } }" };
    expect(uses(files, "A.cs")).toEqual({
      "Enemy.cs": { "Enemy.Hit": [3], "Enemy.Hp": [2], "Enemy.Next": [2] },
      "World.cs": { World: [2, 3], "World.Boss": [2], "World.Instance": [2, 3], "World.Spawn": [3] },
    });
  });

  it("finds inherited members, also through a generic base", () => {
    const files = {
      "Singleton.cs": "public class Singleton<T> : MonoBehaviour where T : Singleton<T> { public static T Instance; }",
      "Game.cs": "public class Game : Singleton<Game> { public int Score; }",
      "A.cs": "class A { void M() { Game.Instance.Score++; } }",
    };
    expect(uses(files, "A.cs")).toEqual({ "Game.cs": { Game: [1], "Game.Score": [1] }, "Singleton.cs": { "Singleton.Instance": [1] } });
    expect(uses(files, "Game.cs")).toEqual({ "Singleton.cs": { Singleton: [1] } });
  });

  it("links overrides and implementations to what they fulfil", () => {
    const files = {
      "Unit.cs": "public abstract class Unit { protected virtual void Die() { } public void Stop() { } }",
      "IHit.cs": "public interface IHit { void Hit(int d); int Hp { get; } }",
      "A.cs": "class A : Unit, IHit {\nprotected override void Die() { base.Die(); }\npublic void Hit(int d) { }\nint IHit.Hp => 1;\npublic void Other() { } }",
    };
    expect(uses(files, "A.cs")).toEqual({ "IHit.cs": { IHit: [1, 4], "IHit.Hit": [3], "IHit.Hp": [4] }, "Unit.cs": { Unit: [1], "Unit.Die": [2] } });
  });

  it("sees object initializers, property patterns and enum values", () => {
    const files = { "Enemy.cs": ENEMY, "State.cs": "public enum State { Idle, Run }", "A.cs": "class A { void M(object o, State s) {\nEnemy e = new() { Hp = 1 };\nif (o is Enemy { Hp: > 0 }) { }\nif (s is State.Idle) { } } }" };
    expect(uses(files, "A.cs")).toEqual({ "Enemy.cs": { Enemy: [2, 3], "Enemy.Hp": [2, 3] }, "State.cs": { State: [1, 4] } });
  });

  it("finds extension methods when their namespace is open and the name is unmistakable", () => {
    const files = {
      "Ext.cs": "namespace Tools { public static class Ext { public static void Clear(this Transform t) { } public static T Tuned<T>(this T e) where T : Enemy => e; public static void Hit(this Transform t) { } } }",
      "Enemy.cs": ENEMY,
      "A.cs": "using Tools;\nclass A { Enemy e; void M() {\ntransform.Clear();\ntransform.Hit();\ne.Tuned().Hit(1); } }",
      "B.cs": "class B { void M() { transform.Clear(); } }",
    };
    expect(uses(files, "A.cs")).toEqual({ "Enemy.cs": { Enemy: [2], "Enemy.Hit": [5] }, "Ext.cs": { "Ext.Clear": [3], "Ext.Tuned": [5] } });
    expect(uses(files, "B.cs")).toEqual({});
  });

  it("joins the parts of a partial class", () => {
    const files = { "Player.Input.cs": "partial class Player { public void Read() { Jump(); } }", "Player.cs": "partial class Player { public void Jump() { } }", "A.cs": "class A { Player p; void M() { p.Read(); } }" };
    expect(uses(files, "Player.Input.cs")).toEqual({ "Player.cs": { Player: [1], "Player.Jump": [1] } });
    expect(uses(files, "A.cs")).toEqual({ "Player.cs": { Player: [1] }, "Player.Input.cs": { "Player.Read": [1] } });
  });

  it("respects assembly definitions", () => {
    const files = {
      "Assets/Core/Core.asmdef": '{ "name": "Core" }',
      "Assets/Core/Core.asmdef.meta": "fileFormatVersion: 2\nguid: abc123\n",
      "Assets/Core/Enemy.cs": ENEMY,
      "Assets/Ui/Ui.asmdef": '{ "name": "Ui", "references": ["GUID:abc123"] }',
      "Assets/Ui/View.cs": "class View { Enemy e; }",
      "Assets/Net/Net.asmdef": '{ "name": "Net", "references": [] }',
      "Assets/Net/Client.cs": "class Client { Enemy other; }",
      "Assets/Game.cs": "class Game { Enemy e; }",
    };
    expect(uses(files, "Assets/Ui/View.cs")).toEqual({ "Assets/Core/Enemy.cs": { Enemy: [1] } });
    expect(uses(files, "Assets/Net/Client.cs")).toEqual({});
    expect(uses(files, "Assets/Game.cs")).toEqual({ "Assets/Core/Enemy.cs": { Enemy: [1] } });
  });

  describe("with .csproj files", () => {
    const project = (items = "") => `<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n${items}\n  </ItemGroup>\n</Project>`;
    const domain = { "src/Domain/Domain.csproj": project(), "src/Domain/Enemy.cs": `namespace Game; ${ENEMY}` };
    const used = { "src/Domain/Enemy.cs": { Enemy: [1] } };

    it("tells types of one name apart by project references", () => {
      const settings = "public class Settings { public int Port; }";
      const files = {
        ...domain,
        "src/Domain/Settings.cs": settings,
        "src/Worker/Worker.csproj": project(),
        "src/Worker/Settings.cs": settings,
        "src/Worker/Job.cs": "class Job { Settings s; }",
        "src/App/App.csproj": project('<ProjectReference Include="..\\domain\\Domain.csproj" />'),
        "src/Api/Api.csproj": project("<ProjectReference Include='../App/App.csproj'><Private>false</Private></ProjectReference>"),
        "src/Api/Start.cs": "class Start { Settings s; }",
        "src/Other/Other.csproj": project('<!-- <ProjectReference Include="../Domain/Domain.csproj" /> --><PackageReference Include="Serilog" />'),
        "src/Other/Main.cs": "class Main { Settings s; Game.Enemy e; }",
      };
      expect(uses(files, "src/Worker/Job.cs")).toEqual({ "src/Worker/Settings.cs": { Settings: [1] } });
      // Through App, which refers to Domain.
      expect(uses(files, "src/Api/Start.cs")).toEqual({ "src/Domain/Settings.cs": { Settings: [1] } });
      expect(uses(files, "src/Other/Main.cs")).toEqual({});
    });

    it("applies usings from project files and the files they share", () => {
      const files = {
        ...domain,
        "src/A/A.csproj": project('<ProjectReference Include="../Domain/Domain.csproj" />\n<Using Include="Game" />'),
        "src/A/A.cs": "class A { Enemy e; }",
        "src/B/B.csproj": project('<ProjectReference Include="../Domain/Domain.csproj" />'),
        "src/B/B.cs": "class B { Enemy e; }",
        "tests/Directory.Build.props": `<Project><Import Project="$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))" /></Project>`,
        "Directory.Build.props": `<Project><Import Project="build/tests.props" Condition="$(IsTest) == 'true'" /></Project>`,
        "build/tests.props": project('<ProjectReference Include="$(MSBuildThisFileDirectory)..\\src\\Domain\\Domain.csproj" /><Using Include="Game.Enemy" Alias="Foe" />'),
        "tests/T/T.csproj": project(),
        "tests/T/T.cs": "class T { Foe e; }",
      };
      expect(uses(files, "src/A/A.cs")).toEqual(used);
      expect(uses(files, "src/B/B.cs")).toEqual({});
      expect(uses(files, "tests/T/T.cs")).toEqual(used);
    });

    it("opens the namespaces the SDK opens by itself", () => {
      const project = (sdk: string, rest = "") => `<Project Sdk="${sdk}"><PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup><ItemGroup><ProjectReference Include="../Lib/Lib.csproj" />${rest}</ItemGroup></Project>`;
      const files = (app: string) => ({
        "Lib/Lib.csproj": '<Project Sdk="Microsoft.NET.Sdk" />',
        "Lib/Bus.cs": "namespace Microsoft.Extensions.Hosting; public static class Bus { public static void AddBus(this IHostApplicationBuilder builder) { } }",
        "App/App.csproj": app,
        "App/Program.cs": "builder.AddBus();",
      });
      const found = (app: string) => uses(files(app), "App/Program.cs")["Lib/Bus.cs"];
      expect(found(project("Microsoft.NET.Sdk.Web"))).toEqual({ "Bus.AddBus": [1] });
      expect(found(project("Microsoft.NET.Sdk.Worker/9.0.0"))).toEqual({ "Bus.AddBus": [1] });
      expect(found(project("Microsoft.NET.Sdk"))).toBeUndefined();
      expect(found(project("Microsoft.NET.Sdk.Web").replace("enable", "disable"))).toBeUndefined();
      expect(found(project("Microsoft.NET.Sdk.Web", '<Using Remove="Microsoft.Extensions.Hosting" />'))).toBeUndefined();
      expect(uses({ ...files('<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><ProjectReference Include="../Lib/Lib.csproj" /></ItemGroup></Project>'), "Directory.Build.props": "<Project><PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup></Project>" }, "App/Program.cs")["Lib/Bus.cs"]).toEqual({ "Bus.AddBus": [1] });
    });

    it("rules nothing out when a reference is unclear, and knows packages and files taken from other folders", () => {
      const main = "class Main { Game.Enemy e; }";
      const of = (items: string) => uses({ ...domain, "src/X/X.csproj": project(items), "src/X/Main.cs": main }, "src/X/Main.cs");
      expect(of("")).toEqual({});
      expect(of('<ProjectReference Include="$(Root)src/Domain/Domain.csproj" />')).toEqual(used);
      expect(of('<ProjectReference Include="$(DomainProject)" />')).toEqual(used);
      expect(of('<PackageReference Include="Domain" Version="1.0.0" />')).toEqual(used);
      expect(of('<Compile Include="..\\Domain\\**\\*.cs" LinkBase="Domain" />')).toEqual(used);
      expect(uses({ ...domain, "shared/S.cs": main }, "shared/S.cs")).toEqual(used);
      expect(uses({ ...domain, "shared/S.cs": "class S { }", "src/Domain/D.cs": "class D { S s; }" }, "src/Domain/D.cs")).toEqual({ "shared/S.cs": { S: [1] } });
    });

    it("leaves the project files Unity generates out", () => {
      const files = {
        "ProjectSettings/ProjectVersion.txt": "m_EditorVersion: 6000.0.1f1",
        "Assembly-CSharp.csproj": project(),
        "Assets/Core/Core.asmdef": '{ "name": "Core" }',
        "Assets/Core/Enemy.cs": ENEMY,
        "Assets/Game.cs": "class Game { Enemy e; }",
      };
      expect(uses(files, "Assets/Game.cs")).toEqual({ "Assets/Core/Enemy.cs": { Enemy: [1] } });
    });
  });

  it("knows what stands in for interface members and virtual ones", () => {
    const standIns = (files: Record<string, string>, path: string) => Object.fromEntries(analyze(files).get(path)!.standIns ?? []);
    const files = {
      "IHit.cs": "public interface IAlive { int Hp { get; } } public interface IHit : IAlive { void Hit(int d); }",
      "Unit.cs": "public abstract class Unit { public virtual void Die() { } public void Hit(int d) { } }",
      "Orc.cs": "public class Orc : Unit, IHit { public override void Die() { } int IAlive.Hp => 1; }",
      "Tests/FakeHit.cs": "public class FakeHit : IHit { public void Hit(int d) { } public int Hp => 1; }",
    };
    expect(standIns(files, "IHit.cs")).toEqual({ "IAlive.Hp": [{ file: "Orc.cs", symbol: "Orc.Hp" }], "IHit.Hit": [{ file: "Unit.cs", symbol: "Unit.Hit" }] });
    expect(standIns(files, "Unit.cs")).toEqual({ "Unit.Die": [{ file: "Orc.cs", symbol: "Orc.Die" }] });

    const many = Object.fromEntries([1, 2, 3, 4].map((n) => [`C${n}.cs`, `class C${n} : ICommand { public void Run() { } }`]));
    expect(standIns({ "ICommand.cs": "interface ICommand { void Run(); }", ...many }, "ICommand.cs")).toEqual({});
  });

  it("counts lines right after non-Latin text and with Windows line ends", () => {
    const files = { "Enemy.cs": ENEMY, "A.cs": "// Враг 👾\r\nclass A {\r\n  string s = \"Привет 👾\"; Enemy e;\r\n\r\n  void M() { /* ё */ e.Hit(1); }\r\n}\r\n" };
    expect(uses(files, "A.cs")).toEqual({ "Enemy.cs": { Enemy: [3], "Enemy.Hit": [5] } });
  });

  it("survives broken code and types that refer to themselves", () => {
    const files = { "A.cs": "class A : A.B { class B : A { } void M( { x. } ", "C.cs": "class C<T> : C<C<T>> where T : C<T> { void M() { this.X(); X(); } }", "Enemy.cs": ENEMY, "D.cs": "class D { Enemy e; void M() { e.; } }" };
    expect(uses(files, "D.cs")["Enemy.cs"]!["Enemy"]).toEqual([1]);
  });
});

describe("C# files", () => {
  it("knows tests by name and folder", () => {
    expect(["Assets/Tests/A.cs", "src/Shop.Tests/A.cs", "Assets/PlayerTests.cs", "Assets/Tests/EditMode/B.cs"].every(csharp.isTest)).toBe(true);
    expect(["Assets/Contest.cs", "Assets/Test.cs", "Assets/Latest/A.cs"].some(csharp.isTest)).toBe(false);
    expect(csharp.testsOf("Assets/Player.cs", new Set(["Assets/Player.cs", "Assets/Tests/PlayerTests.cs", "Assets/Tests/EnemyTests.cs"]))).toEqual(["Assets/Tests/PlayerTests.cs"]);
  });
});
