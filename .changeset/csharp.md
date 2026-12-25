---
"@diffscape/core": minor
"diffscape": minor
---

C# projects: .NET and Unity

- The map shows changed types and members (`Player.Hit`) and the lines that use them. Types of
  variables are worked out from the project's own code: fields, `var`, patterns, generics,
  LINQ, Entity Framework, `GetComponent<T>()`, inherited members, extension methods. What stays
  unclear is left out.
- A changed method also leads to the calls that reach it through an interface or a base class,
  when that member has no more than three implementations outside the tests.
- .NET: `.csproj` files say which projects can use each other, and which namespaces are open
  everywhere (`<Using Include="…" />`, `ImplicitUsings`), also through `Directory.Build.props` and shared files.
- Unity: assembly definitions (`.asmdef`) limit what a script can use; `Awake`, `Update` and
  other private methods the engine calls, and `[SerializeField]` fields, count as symbols.
- Not on the map yet: links from scenes and prefabs to scripts, C# inside Razor and XAML files.
- C# is parsed with tree-sitter (new dependency `web-tree-sitter`), so no .NET SDK is needed.
