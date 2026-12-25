import type { PrMap } from "@diffscape/schema";
import { afterEach, describe, expect, it } from "vitest";
import { buildPrMap } from "../pr-map.js";
import { GitFixture } from "../test-utils/git-fixture.js";

let fixture: GitFixture | undefined;
afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

const PLAYER = `using UnityEngine;

namespace Game
{
    public class Player : MonoBehaviour
    {
        [SerializeField] private float speed = 5f;
        public int Hp { get; private set; }

        private void Update() { Move(); }
        private void Move() { transform.position += Vector3.right * speed; }
        public void Hit(int damage) { Hp -= damage; }
        public void Heal() { Hp = 100; }
    }
}
`;
const BASE = {
  "Assets/Scripts/Player.cs": PLAYER,
  "Assets/Scripts/Trap.cs": "using UnityEngine;\nnamespace Game\n{\n    public class Trap : MonoBehaviour\n    {\n        void OnTriggerEnter(Collider other)\n        {\n            if (other.TryGetComponent(out Player player)) player.Hit(10);\n        }\n    }\n}\n",
  "Assets/Scripts/Medkit.cs": "namespace Game\n{\n    public class Medkit\n    {\n        public void Use(Player player)\n        {\n            player.Heal();\n        }\n    }\n}\n",
  "Assets/Tests/PlayerTests.cs": "using Game;\nclass PlayerTests { void Heals() { var player = new Player(); player.Heal(); } }\n",
};

async function mapOf(change: (repo: GitFixture) => void, base: Record<string, string> = BASE): Promise<PrMap> {
  fixture = new GitFixture();
  fixture.write(base).commit();
  fixture.branch("feature");
  change(fixture);
  fixture.commit();
  return buildPrMap({ cwd: fixture.dir, base: "main", head: "feature", toolVersion: "test" });
}

const symbolsOf = (map: PrMap, path: string) => map.files.find((file) => file.path === path)?.symbols?.map(({ name, status }) => `${status} ${name}`);
const usagesOf = (map: PrMap, path: string) =>
  map.files.find((file) => file.path === path)?.usages?.map(({ from, symbol, lines }) => `${symbol} from ${from}: ${lines.map(({ line, text }) => `${line} ${text}`).join("; ")}`);

describe("change map of a C# project", () => {
  it("shows the changed method and the lines that call it", async () => {
    const map = await mapOf((repo) => repo.write({ "Assets/Scripts/Player.cs": PLAYER.replace("Hp -= damage", "Hp -= damage * 2") }));
    expect(symbolsOf(map, "Assets/Scripts/Player.cs")).toEqual(["modified Player.Hit"]);
    expect(map.files.map(({ path, status, language }) => [path, status, language])).toEqual([
      ["Assets/Scripts/Medkit.cs", "impacted", "csharp"],
      ["Assets/Scripts/Player.cs", "modified", "csharp"],
      ["Assets/Scripts/Trap.cs", "impacted", "csharp"],
      ["Assets/Tests/PlayerTests.cs", "impacted", "csharp"],
    ]);
    expect(usagesOf(map, "Assets/Scripts/Trap.cs")).toEqual([
      "Player.Hit from Assets/Scripts/Player.cs: 8 if (other.TryGetComponent(out Player player)) player.Hit(10);",
    ]);
    expect(usagesOf(map, "Assets/Scripts/Medkit.cs")).toBeUndefined();
    expect(map.signals).toEqual([{ kind: "tests-unchanged", path: "Assets/Scripts/Player.cs", tests: ["Assets/Tests/PlayerTests.cs"] }]);
  });

  it("follows a change in a private helper to the engine's entry point", async () => {
    const map = await mapOf((repo) => repo.write({ "Assets/Scripts/Player.cs": PLAYER.replace("Vector3.right", "Vector3.left") }));
    expect(symbolsOf(map, "Assets/Scripts/Player.cs")).toEqual(["modified Player.Update"]);
  });

  it("warns about a removed method that is still called", async () => {
    const map = await mapOf((repo) => repo.write({ "Assets/Scripts/Player.cs": PLAYER.replace("        public void Heal() { Hp = 100; }\n", "") }));
    expect(symbolsOf(map, "Assets/Scripts/Player.cs")).toEqual(["removed Player.Heal"]);
    expect(usagesOf(map, "Assets/Scripts/Medkit.cs")).toEqual(["Player.Heal from Assets/Scripts/Player.cs: 7 player.Heal();"]);
    expect(map.signals?.[0]).toEqual({
      kind: "removed-export-used",
      path: "Assets/Scripts/Player.cs",
      symbol: "Player.Heal",
      users: ["Assets/Scripts/Medkit.cs", "Assets/Tests/PlayerTests.cs"],
    });
  });

  it("does not take a method that moved to the base class, or a class that moved, for removed ones", async () => {
    const heal = "        public void Heal() { Hp = 100; }\n";
    const toBase = await mapOf((repo) =>
      repo.write({
        "Assets/Scripts/Player.cs": PLAYER.replace(heal, "").replace(": MonoBehaviour", ": Unit"),
        "Assets/Scripts/Unit.cs": "namespace Game { public class Unit : UnityEngine.MonoBehaviour { public void Heal() { } } }\n",
      }),
    );
    expect(toBase.signals?.filter(({ kind }) => kind === "removed-export-used")).toEqual([]);
    fixture?.cleanup();

    const extra = "namespace Game { public class Extra { public static void Go() { } } }\n";
    const moved = await mapOf(
      (repo) => repo.remove("Assets/Extra.cs").write({ "Assets/Scripts/Player.cs": PLAYER + extra }),
      { ...BASE, "Assets/Extra.cs": extra, "Assets/Use.cs": "namespace Game { class Use { void M() { Extra.Go(); } } }\n" },
    );
    expect(moved.signals?.filter(({ kind }) => kind === "removed-export-used")).toEqual([]);
    expect(moved.edges.filter(({ from }) => from === "Assets/Use.cs").map(({ to }) => to)).toEqual(["Assets/Scripts/Player.cs"]);
  });

  it("finds the users of a deleted file and of a class removed from a file that stays", async () => {
    const both = { ...BASE, "Assets/Scripts/Both.cs": "namespace Game { public class One { } public class Two { } }\n", "Assets/Use.cs": "namespace Game { class Use { Two two; } }\n" };
    const removed = await mapOf((repo) => repo.write({ "Assets/Scripts/Both.cs": "namespace Game { public class One { } }\n" }), both);
    expect(removed.signals).toEqual([{ kind: "removed-export-used", path: "Assets/Scripts/Both.cs", symbol: "Two", users: ["Assets/Use.cs"] }]);
    expect(removed.edges).toEqual([{ from: "Assets/Use.cs", to: "Assets/Scripts/Both.cs", kind: "import", names: ["Two"] }]);
    fixture?.cleanup();

    const deleted = await mapOf((repo) => repo.remove("Assets/Scripts/Medkit.cs", "Assets/Scripts/Both.cs"), both);
    expect(deleted.signals).toEqual([{ kind: "removed-export-used", path: "Assets/Scripts/Both.cs", symbol: "Two", users: ["Assets/Use.cs"] }]);
  });

  it("leads from a changed implementation to the calls through its interface", async () => {
    const repository = (add: string) => `namespace Shop.Data; public class Orders : Shop.IOrders\n{\n    public void Save(int id) { ${add} }\n    public void Drop(int id) { }\n}\n`;
    const map = await mapOf((repo) => repo.write({ "src/Data/Orders.cs": repository("Log();") }), {
      "src/Core/IOrders.cs": "namespace Shop; public interface IOrders { void Save(int id); void Drop(int id); }\n",
      "src/Core/Checkout.cs": "namespace Shop; public class Checkout(IOrders orders)\n{\n    public void Pay() { orders.Save(1); }\n}\n",
      "src/Core/Cleanup.cs": "namespace Shop; public class Cleanup(IOrders orders)\n{\n    public void Run() { orders.Drop(1); }\n}\n",
      "src/Data/Cache.cs": "namespace Shop.Data; public class Cache : Shop.IOrders\n{\n    public void Save(int id) { }\n    public void Drop(int id) { }\n}\n",
      "src/Data/Orders.cs": repository(""),
    });
    // Another implementation is no user of this one, and nothing depends on Data.
    expect(map.files.map(({ path, status, impactDepth }) => [path, status, impactDepth])).toEqual([
      ["src/Core/Checkout.cs", "impacted", 2],
      ["src/Core/IOrders.cs", "impacted", 1],
      ["src/Data/Orders.cs", "modified", undefined],
    ]);
    expect(usagesOf(map, "src/Core/Checkout.cs")).toEqual(["Orders.Save from src/Data/Orders.cs: 3 public void Pay() { orders.Save(1); }"]);
    expect(map.edges.map(({ from, to }) => [from, to])).toEqual([
      ["src/Core/Checkout.cs", "src/Core/IOrders.cs"],
      ["src/Data/Orders.cs", "src/Core/IOrders.cs"],
    ]);
    expect(map.signals).toEqual([]);
  });

  it("does not follow base calls and does not miss an implementation that was replaced", async () => {
    const base = {
      "Unit.cs": "public class Unit { public virtual void Die() { } }\n",
      "Orc.cs": "public class Orc : Unit { public override void Die() { } }\n",
      "Elf.cs": "public class Elf : Unit { public void Fall() {\nbase.Die(); } }\n",
      "World.cs": "public class World { public void End(Unit unit) {\nunit.Die(); } }\n",
    };
    const changed = await mapOf((repo) => repo.write({ "Orc.cs": "public class Orc : Unit { public override void Die() { Cry(); } }\n" }), base);
    expect(usagesOf(changed, "World.cs")).toEqual(["Orc.Die from Orc.cs: 2 unit.Die(); } }"]);
    expect(changed.files.some(({ path }) => path === "Elf.cs")).toBe(false);
    fixture?.cleanup();

    const replaced = await mapOf((repo) => repo.remove("Orc.cs").write({ "Troll.cs": "public class Troll : Unit { public override void Die() { } public int Size; }\n" }), base);
    expect(replaced.signals).toEqual([]);
  });
});
