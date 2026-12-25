# pr-atlas

## 0.7.0

### Minor Changes

- ced660b: C# projects: .NET and Unity
  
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

### Patch Changes

- Updated dependencies [ced660b]
  - @diffscape/core@0.7.0

## 0.6.0

### Minor Changes

- eefd3a8: - **Monorepos.** Imports of packages from the same repository by name (`@scope/pkg`,
    `@scope/pkg/sub`) lead to their source, so dependencies, impact, usages and signals work
    across packages.
  - An export that is still passed on in another way (`export { a } from` became
    `export * from`, or back) is no longer reported as removed or added.
  - The PR comment tells files of one name apart (`pr/SKILL.md`, `init/SKILL.md`).

### Patch Changes

- Updated dependencies [eefd3a8]
  - @diffscape/core@0.6.0
  - @diffscape/render@0.6.0
  - @diffscape/github@0.6.0

## 0.5.0

### Minor Changes

- c9d1316: **Hints for the reviewer.** The map now says where to look, not only what changed:
  
  - `PrMap.signals`, found by CI in the code: a removed export that is still used, exported code
    that changed while its tests did not, widely used files, the first import between two modules.
  - Review groups can carry a `risk` and `checks`, and the few files whose diff does not explain
    itself a `note`. The `diffscape:pr` skill writes them into the intent block.
  - `ModuleSummary.checks`: the `## Review checks` list of a module description, shown next to the
    module's changed files.
  
  The viewer, the PR comment and the annotations in "Files changed" show all of it. Older maps
  and intent blocks keep working.
  
  **One base for all viewers.** The new package `@diffscape/schema` holds the map's types, the
  check for maps from outside and the answers viewers draw (`reviewOrder`, `reviewSignals`,
  `changedExports`, `usersOf`, `mapStats`, `computeLinks`, the intent block, …). It has no
  dependencies, and `@diffscape/react` no longer installs the analysis with its 24 MB TypeScript.
  
  Moved: `computeLinks`, `mapStats`, `statsLine` and `touchedModules` from `@diffscape/render` to
  `@diffscape/schema`. Removed: `crossModuleChanges`; use the `module-dependency` signal.
- 81bc524: - **Changes behind `index.ts`.** Impact and usages follow re-exports (`export { a as b } from`,
    `export * from`, `export * as ns from`, import-then-export) to the defining file. Files that
    get a changed symbol that way are on the map, with the files in between; files that only
    import something else from the same `index.ts` are not.
  - **Modules on the map.** Every file has a stripe in its module's colour, and the header has a
    button per module that lights up its files and describes it.
  - **Self-hosted servers.** `PrMap.repo.webUrl` holds the address of a GitHub Enterprise, GitLab
    or Bitbucket Server, and the links to files and diffs use it.
  - **Old maps are removed.** `diffscape publish --keep-days <n>` removes maps of pull requests
    closed that long ago from the data branch. The GitHub Action does it after 90 days
    (`keep-days`, 0 keeps all); the branch's history still holds them.
  - Scrollbars follow the viewer's `theme`.

### Patch Changes

- Updated dependencies [c9d1316]
- Updated dependencies [81bc524]
  - @diffscape/core@0.5.0
  - @diffscape/render@0.5.0
  - @diffscape/github@0.5.0

## 0.4.0

### Minor Changes

- 36c3d25: Renamed from pr-atlas to **diffscape**: the npm scope of the old name belongs to another
  project. There is no compatibility with the old names. To move a project over:
  
  - workflow: `uses: AlanGarPrime/diffscape@v0`, file `.github/workflows/diffscape.yml`;
  - module descriptions: rename `.pr-atlas/` to `.diffscape/`;
  - maps are now written to the branch `diffscape-data`; the branch `pr-atlas-data` can go;
  - intent blocks in open pull requests start with `diffscape:intent`: run the skill again;
  - plugin: install `diffscape` from `AlanGarPrime/diffscape`, uninstall `pr-atlas`. The skills
    are `/diffscape:pr`, `/diffscape:init` and `/diffscape:describe`; `$DIFFSCAPE_CLI` replaces
    `$PR_ATLAS_CLI`.

### Patch Changes

- Updated dependencies [36c3d25]
- Updated dependencies [10ed5a6]
  - @diffscape/core@0.4.0
  - @diffscape/render@0.4.0
  - @diffscape/github@0.4.0

## 0.3.0

### Minor Changes

- 3a53666: Module descriptions. A repository describes its modules in `.pr-atlas/modules/<id>.md`
  (front matter `id`, `title`, `paths` globs, then what the module is for and what reviewers
  must check). Every file on a map carries its module (`FileNode.module`), the map lists the
  modules on it (`PrMap.modules`), the PR comment names the changed modules and new
  dependencies between modules, the viewer shows a file's module, and the brief for agents
  tags every path.
  
  - `pr-atlas init` creates `.pr-atlas/README.md`, `.pr-atlas/modules/` and the CI workflow.
  - `pr-atlas modules` checks the descriptions against the files of a commit: files per
    module, files no module claims, patterns that match nothing, overlaps, imports between
    modules.
  - Claude Code skills `pr-atlas:init` (describe the modules of a repository) and
    `pr-atlas:describe` (refresh them); `pr-atlas:pr` uses the descriptions.
  - `@pr-atlas/core` exports the module parser, `ModuleIndex`, `globToRegExp` and
    `buildModuleReport`; `buildPrMap` takes an `onWarning` callback. `@pr-atlas/render` exports
    `renderModuleReport`, `touchedModules` and `crossModuleChanges`.

### Patch Changes

- Updated dependencies [3a53666]
  - @pr-atlas/core@0.3.0
  - @pr-atlas/render@0.3.0
  - @pr-atlas/github@0.3.0

## 0.2.0

### Minor Changes

- d2fa818: Claude Code plugin with the `pr-atlas:pr` skill: Claude groups a pull request's changes by
  intent and writes the review order into the PR description, where the GitHub Action picks it up.
  
  - New CLI command `pr-atlas intent check | block | write | read`: checks review groups against
    the PR, prints the block (or a full description, or a link that opens a new PR with it
    filled in), writes it into the PR description (token from `GITHUB_TOKEN`, `GH_TOKEN` or the
    GitHub CLI) and reads a PR's intent; without `--pr` it finds the open PR of the branch.
  - `pr-atlas pr --brief` prints a compact text summary for agents; `--intent <file>` shows
    review groups from a file.
  - The map gets an optional `summary` from the intent block; the PR comment and the viewer show it.
  - `@pr-atlas/core` exports `checkIntent`, `applyIntentData` and `Git`; `@pr-atlas/github`
    exports `getPullRequest`, `findOpenPullRequest`, `writeIntent` and `compareUrl`;
    `@pr-atlas/render` exports `renderBrief`.

### Patch Changes

- 7fe3238: Rerunning the `pr-atlas:pr` skill without a token no longer leaves the old review order in
  force. `pr-atlas intent block --pr <n>` prints the PR's whole description with the block
  replaced, to paste over it (no token needed for public repositories). When a description
  holds several intent blocks the last one counts, `intent read` warns about it, and writing
  the block again leaves only one (`countIntentBlocks` in `@pr-atlas/core`).
  `intent block --compare-url` writes the block's JSON on one line and refuses links over
  6500 characters, which GitHub fails to open.
- Updated dependencies [7fe3238]
- Updated dependencies [d2fa818]
  - @pr-atlas/core@0.2.0
  - @pr-atlas/render@0.2.0
  - @pr-atlas/github@0.2.0

## 0.1.0

### Minor Changes

- cb6e8ca: TypeScript/JavaScript analysis and the `pr-atlas pr` and `pr-atlas index` commands: change maps
  with changed exported symbols, impacted importers, and dependencies a PR adds or removes.
- 924e166: Show the changes themselves: PR maps now carry file diffs (with limits), diffs of modified
  exported symbols and the lines where files use modified or removed symbols. The viewer shows
  them in a resizable side panel. `pr-atlas pr --no-diffs` leaves them out; `--max-diff-lines`
  sets the budget.
- a17af09: Rendering: `pr-atlas render` and `pr-atlas pr --html` produce a self-contained interactive HTML
  map (horizontal file tree, dependency arcs, collapsible folders, file details with links to
  the diff) and a Mermaid preview for PR comments. Browsers can mount the same viewer with
  `@pr-atlas/render/viewer`.
- 45538dd: GitHub integration: a composite GitHub Action and `pr-atlas publish` post the change map of every
  pull request as an updated comment, a `pr-atlas` check run with annotations and
  `prs/<number>.json` in a `pr-atlas-data` branch, with the interactive map uploaded as an HTML
  artifact. `pr-atlas pr --event` builds the map from a pull_request event and takes the review
  order from the intent block in the PR description (`applyIntent`). The summary is available as
  `renderSummaryMarkdown`.

### Patch Changes

- Updated dependencies [cb6e8ca]
- Updated dependencies [924e166]
- Updated dependencies [a17af09]
- Updated dependencies [45538dd]
  - @pr-atlas/core@0.1.0
  - @pr-atlas/render@0.1.0
  - @pr-atlas/github@0.1.0
