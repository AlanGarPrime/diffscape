# diffscape — design

Status: draft, written after the requirements interview on 2026-12-21. Pilot project:
[web-audio-api-lab-react](https://github.com/AlanGarPrime/web-audio-api-lab-react).

## Problem

AI agents produce pull requests faster than people can review them. A typical AI-written PR
touches dozens of files across modules, and the diff view is a flat list of files: it does not
show how the changed files relate, which exported APIs changed, or what else depends on them.
Reviews become superficial and side effects surface after merge.

## Goal

Every pull request gets a **change map**: a horizontal tree of the file structure that shows
only the affected paths, dependency links between files, changed exported symbols, unchanged
files that depend on changed ones ("impacted"), and — when an agent prepared the PR — groups of
changes with a suggested review order.

Non-goals: replacing code review, judging code quality, running AI in CI.

## Decisions

| Topic | Decision |
| --- | --- |
| AI agent | Claude Code only (skills in `SKILL.md` format, shipped as a plugin) |
| Packaging | Claude Code plugin with skills + npm package with the CLI, one public MIT monorepo |
| Who builds the graph | Deterministic code (the CLI). AI never decides what links to what |
| AI in CI | None. CI builds the structural map for every PR, including PRs opened by hand |
| Semantic layer (groups, review order) | Added by a skill on the developer's machine, stored as a hidden block in the PR description, picked up by CI |
| What the project repo stores | Only module descriptions (`.diffscape/`); the graph is computed on the fly |
| Granularity (v1) | Files + changed exported symbols; no call graph |
| Per-PR data | JSON in a service branch of the same repo (`diffscape-data`, `prs/<number>.json`) |
| Where reviewers see it | PR comment with a Mermaid preview and a link to the interactive HTML map, Checks summary; later a Chrome/Edge extension and a React component for the owner's project-management system |
| Languages | TypeScript/JavaScript first, then C# (.NET, Unity); Python and Go later |
| First milestone | CLI → CI → PR comment on the pilot project |

## Architecture

```mermaid
flowchart LR
  subgraph dev["Developer machine"]
    skill["Skill diffscape:pr"] --> cli1["CLI: diffscape pr"]
    skill --> intent["Intent block in PR description"]
  end
  subgraph ci["CI (GitHub Action)"]
    cli2["CLI: diffscape pr + publish"]
  end
  intent --> cli2
  cli2 --> data["Branch diffscape-data: prs/N.json"]
  cli2 --> html["Single-file HTML map (artifact)"]
  cli2 --> comment["PR comment: Mermaid preview + link"]
  cli2 --> checks["Check run summary"]
  data --> ext["Chrome/Edge extension"]
  data --> react["React component"]
```

The CLI is the single source of truth: skills and CI call the same commands, so a map built
locally and one built in CI agree.

## Contracts

These are read by code outside this repo, so they are versioned. See the rules in
[CLAUDE.md](../CLAUDE.md#contracts-versioned--never-change-silently).

### 1. PR map JSON (`schema: 1`)

Defined in [packages/schema/src/types.ts](../packages/schema/src/types.ts). One document per PR
head commit:

- `base` / `head` — what was compared. `base.ref` is the target branch as given, `base.sha`
  its **merge base** with head, so the map shows exactly the changes a PR diff shows.
- `files[]` — every file on the map with `status`: `added`, `modified`, `deleted`, `renamed`
  (changed in the PR), `impacted` (unchanged, depends on a changed file; `impactDepth` hops
  away) or `context` (unchanged, shown because a changed file started or stopped depending on
  it, or with `--deps`). Changed files carry `additions`, `deletions` and `symbols[]` (changed
  exported symbols: name, kind, added/modified/removed).
- The changes themselves (all optional; left out with `--no-diffs`):
  - `files[].diff` — the file's hunks as in the PR diff (`binary` for binary files). Capped at
    400 lines per file and 6000 per map (`--max-diff-lines`), sources first and lockfiles
    last; `truncated` marks a cut, and the viewer links to the host for the rest.
  - `symbols[].diff` — for modified symbols, a diff of the **definition** (the declaration
    plus the private helpers it uses), so a change that only touched a helper is visible.
    Its line numbers count within the definition, not the file.
  - `files[].usages` — for any file on the map, the lines where it uses a symbol the PR
    modified or removed (by local name, through `import * as ns` as `ns.symbol`, in JSX and
    in types), 20 lines per symbol. For an impacted file this answers "what do I check here".
    Usages through re-exporting files (`index.ts`) are followed to the defining file.
- `edges[]` — `from` imports `to`, with kind (`import`, `type-import`, `re-export`,
  `dynamic-import`) and imported names. Kept when at least one end changed, or along a chain
  of impact. `change: "added" | "removed"` marks a dependency the PR introduced or dropped in
  a file that existed before — the "this UI file now imports billing" signal reviewers need.
- `groups[]` — review groups from the intent block, empty when the PR has none; `summary` —
  the block's few sentences on what the PR does (optional, added in stage 4).

The map has three layers, and a viewer can show each without the others:

| Layer | Written by | Fields |
| --- | --- | --- |
| Facts | CI, from the code | `files`, `edges`, `signals` |
| Meaning | the `diffscape:pr` skill, through the intent block | `summary`, `groups` (`risk`, `checks`), `files[].note` |
| Project knowledge | module descriptions | `modules` (`checks`), `files[].module` |

- `signals[]` ([signals.ts](../packages/core/src/signals.ts)) are rare and precise on purpose:
  a removed export that is still used (the only `risk`), exported code that changed while the
  tests of that file did not, files imported by 10 or more others, the first import between two
  modules. They carry data, not text; `reviewSignals` in the schema package words them.
- Types, the check for maps from outside and the answers viewers need live in
  [packages/schema](../packages/schema), without dependencies. Viewers (HTML, React, comment,
  later the extension) only draw: a rule about the data belongs there, not into a viewer.

### 2. Intent block in the PR description

The skill writes the semantic layer into the PR description as an HTML comment, which GitHub
does not render:

```text
<!-- diffscape:intent
{ "schema": 1, "headSha": "…", "summary": "…", "groups": [ … ] }
-->
```

Implemented in [packages/schema/src/intent-block.ts](../packages/schema/src/intent-block.ts).
`--` inside the JSON is escaped so the comment can never be closed early. `headSha` lets CI
mark the groups as possibly stale when more commits were pushed after the skill ran. When a
description holds several blocks (a new one pasted below an old one), the last one counts,
and writing the block again leaves only one.

### 3. Module descriptions (`.diffscape/` in the project repo)

```text
.diffscape/
  README.md              # the format, for people editing the files (written by diffscape init)
  modules/
    audio-engine.md      # one file per module, named after its id
```

```markdown
---
id: audio-engine
title: Audio engine
paths:
  - src/lib/audio/**
  - src/hooks/useEngine.ts
---
Owns the single AudioContext and every audio node. (First paragraph: shown on the map.)

Key files, connections to other modules, ...

## Review checks

- Nodes are created once per context.
```

Implemented in [packages/core/src/modules.ts](../packages/core/src/modules.ts).

- Front matter is a small YAML subset: `key: value`, lists of `- item` lines or `[a, b]`,
  quotes, ` #` comments outside quotes. `id` defaults to the file name and must match it;
  unknown keys are ignored, so fields can be added later (owners, say).
- `paths` are globs from the repository root: `**` spans folders, `*` and `?` stay within one,
  `{a,b}` alternatives; a pattern without wildcards is a file or a whole folder. A file several
  modules match belongs to the one whose matching pattern is most specific (longest fixed part
  before the first wildcard; ties go to the first module by id).
- Read from the **head commit** of the map (like everything else), so a PR that edits the
  descriptions is mapped with its own version. A broken file is skipped with a warning; the
  map still builds.
- In the map: `FileNode.module` (the id) and `PrMap.modules` (id, title, the description's
  first paragraph cut at 400 characters, and the entries of its `## Review checks` list, also
  accepted after a line "What a reviewer must check:") for the modules on the map.
- Written by `diffscape:init`, refreshed by `diffscape:describe`, reviewed like any other code.
  One file per module keeps parallel PRs from conflicting.
- The planned `config.json` (languages, source roots, ignore globs, impact depth) is left out:
  languages and roots are detected, impact depth is a workflow input, and the interview
  decided the repository keeps only module descriptions. It comes back when a setting
  belongs to the repository rather than to the workflow.

### 4. Data branch

Branch `diffscape-data` (orphan, no code), file `prs/<number>.json` overwritten on every push;
git history keeps earlier versions. Readers fetch it through the vendor API with the same
access rights as the code. The same layout works on GitLab and Bitbucket. The GitHub adapter
creates the branch on first use (a commit with a README and no parents) and writes through
the contents API, retrying when another run moved the branch in between.

## Components

### CLI (`diffscape`)

| Command | Purpose | Stage |
| --- | --- | --- |
| `diffscape index` | Project dependency graph (unstable format, for debugging and skills) | 1 ✅ |
| `diffscape pr --base <ref> --head <ref>` | Build the PR map JSON (`--impact-depth`, `--deps`, `--pr`, `--out`, `--html`, `--no-diffs`, `--max-diff-lines`) | 1 ✅ |
| `diffscape render <map.json>` | Single-file HTML (`--out`) and Mermaid preview (`--mermaid`) | 2 ✅ |
| `diffscape pr --event <file>` | Same, from a GitHub `pull_request` event: base/head SHAs, PR number and title, review groups from the description | 3 ✅ |
| `diffscape publish <map.json>` | Data branch, check run, PR comment (`--map-url`, `--no-data`, `--no-check`, `--no-comment`, `--dry-run`); token from `GITHUB_TOKEN` only | 3 ✅ |
| `diffscape pr --brief` / `--intent <file>` | Compact text for agents instead of JSON / review groups from an intent file (local preview) | 4 ✅ |
| `diffscape intent check/block/write/read` | Check review groups against the PR; print the block (or a description with it, or a link that opens a new PR prefilled); write it into the PR description; read a PR's intent | 4 ✅ |
| `diffscape init` | Create `.diffscape/README.md`, `.diffscape/modules/` and the CI workflow in a project (keeps existing files unless `--force`) | 4b ✅ |
| `diffscape modules` | Check the module descriptions of the working tree (or `--committed`) against the files of a commit: files per module, files no module claims (by folder), patterns that match nothing, overlaps, imports between modules (folders for unclaimed files); `--json` | 4b ✅ |

Runs via `pnpm dlx diffscape …` or as a dev dependency. Minimal runtime dependencies.

### Skills (Claude Code plugin)

- **`diffscape:pr`** ✅ ([skills/pr/SKILL.md](../skills/pr/SKILL.md)) — before or after a PR is
  opened: gets the facts from `diffscape pr --brief`, reads the diff, groups the changes by
  intent, chooses a review order, checks the groups with `diffscape intent check` and delivers
  the block. Designed to be called from other skills that prepare PRs: with `--block` it
  returns the block instead of writing it, so a calling skill can put it into the PR body it
  creates.
- **`diffscape:init`** ✅ ([skills/init/SKILL.md](../skills/init/SKILL.md)) — once per project:
  runs `diffscape init`, surveys the project with `diffscape modules` and its own docs, designs
  4–15 modules by responsibility, writes their descriptions (purpose, key files, connections,
  invariants a reviewer must check) and checks them until every source file has a module.
- **`diffscape:describe`** ✅ ([skills/describe/SKILL.md](../skills/describe/SKILL.md)) —
  refreshes the descriptions after the structure changed, keeping ids and the sentences
  people wrote that are still true.

The `pr` skill reads the descriptions of the modules a PR touches and puts their invariants
into its rationales; a new dependency between modules gets a sentence of its own.

**Where modules show.** The brief tags every path with its module and lists the modules the
PR touches; the PR comment names the changed modules and new dependencies between modules
(the "UI now imports billing" signal); the viewer shows a file's module and its description.

There is no CI skill: CI has no agent. CI is a GitHub Action calling the same CLI.

**Packaging.** The repository root is both the plugin (`.claude-plugin/plugin.json`,
`skills/`) and a one-plugin marketplace (`.claude-plugin/marketplace.json`, source `./`), so
`/plugin marketplace add AlanGarPrime/diffscape` is all a team needs. Claude Code copies the
plugin, which is the whole repository, into its plugin cache, one folder per version. Skills
run the CLI through [scripts/diffscape.mjs](../scripts/diffscape.mjs), which, like the Action,
builds diffscape with pnpm on first use of a version and reuses the build afterwards
(`$DIFFSCAPE_CLI` points it at a local build instead). Once the CLI is on npm, the launcher can
run the published package. `plugin.json`'s `version` follows the packages' version
(`pnpm release:version` syncs it): Claude Code updates a plugin when that version changes.

**Delivering the block without a token.** The owner has neither the GitHub CLI nor a token on
the machine, so `intent write` is one of three ways: `intent block --pr <n>` prints an existing
PR's whole description with the block put in, to paste over it (reading a public repository
needs no token), and `intent block --compare-url` prints a link to GitHub's "Open a pull
request" page with the description (and block) filled in. Either way CI picks the block up
(`opened` or `edited`). GitHub fails on such links above about 6850 characters (measured), so
the CLI refuses links over 6500 and writes the block's JSON on one line in them.

### GitHub Action

A composite action at the repository root ([action.yml](../action.yml)); projects copy
[templates/github/diffscape.yml](../templates/github/diffscape.yml). Runs on `pull_request`
(`opened`, `synchronize`, `reopened`, `edited` — the last one picks up a new intent block)
after `actions/checkout` with `fetch-depth: 0`. Permissions: `contents: write` (data branch),
`pull-requests: write` (comment), `checks: write`.

Steps: build diffscape from the action's own files (not on npm yet), `diffscape pr --event`
(map + HTML, intent merged), upload the HTML as a non-zipped artifact, `diffscape publish`
with the artifact URL. Publishing does three independent steps — a failing one does not stop
the others, and the step fails at the end with all errors listed:

- **Data branch**: `prs/<number>.json`. Maps of pull requests closed more than `keep-days` (90)
  ago are removed, at most 20 lookups a run; a failure there is only a warning. They stay for a
  while after closing because embedded viewers show merged pull requests too.
- **Check run** "diffscape", conclusion `neutral` (informational, never blocks a merge): the
  summary as output, the map as details link, file annotations for exported API changes and
  new dependencies. A rerun on the same commit (PR edited) updates it instead of adding one.
- **Comment**: one per PR, found by a hidden marker and updated on every run: numbers, link to
  the map, review order, exported API changes with how many files use them, a collapsed
  Mermaid preview.

The summary also goes to the workflow run's summary page. Pull requests from forks get a
read-only token, so the action builds and uploads the map but publishes nothing.

The diffscape repository runs the action on its own pull requests (`uses: ./`).

The map link opens the non-zipped HTML artifact on github.com, scripts included (verified on
2026-12-21); viewers must be signed in to GitHub, and the artifact expires after
`retention-days` (30 by default). The data branch keeps the JSON for longer-lived viewers.

Versions: projects pin the action to the major tag (`uses: AlanGarPrime/diffscape@v0`), which is
moved to each new `v0.x.y` release; `@main` is for trying unreleased changes only.

### Rendering and viewers

- `@diffscape/render` — framework-agnostic renderer, no runtime dependencies
  ([packages/render/src](../packages/render/src)):
  - **Tree** (`tree.ts`): only the files on the map, folders before files, chains of
    single-folder folders compacted (`components/panels/`), like compact folders in VS Code.
  - **Layout** (`layout.ts`): a horizontal tree — folders in columns by depth, every file in
    one column on the right, one file per row, folders centred on their children. Dependencies
    are arcs to the right of the file column, from the importing file to the imported one, so
    all their ends sit on one line. A custom layout instead of a graph-layout library (ELK):
    it matches the approved mockup, is predictable, and keeps the viewer at ~26 KB.
  - **Viewer** (`viewer/mount.ts`): SVG plus a side panel, mounted in a shadow root so a host
    page cannot restyle it. Hover lights up a file's dependencies; click opens a resizable
    panel with the file's status and lines, where it uses changed code, its changed exported
    symbols (each expandable to its definition diff), the file diff with line numbers,
    "depends on" / "used by" (new and removed dependencies marked) and links to the host;
    folders collapse and expand by click, merging their arcs;
    impacted and context files can be hidden; review groups and modules highlight their files
    (a stripe on each file shows its module; seven colours, further modules share the grey).
    Maps over 40 files open with unchanged folders collapsed. All text goes through
    `textContent` — file names and titles come from other people's repositories.
  - Browsers import `@diffscape/render/viewer` (`mountChangeMap(element, data)`); Node imports
    `@diffscape/render` for `renderHtml` and `renderMermaid`.
- Single-file HTML (viewer bundle + data inlined, ~30 KB for the pilot's demo PR) — the
  artifact linked from the PR comment; works offline from disk.
- Mermaid preview for the PR comment: changed files grouped by folder, new dependencies bold,
  removed ones dotted, impacted files when they fit; at most 30 files, the rest summarised.
- `@diffscape/react` — `<ChangeMap>` (a thin wrapper that mounts the viewer in an effect) and
  `usePrMap`, for the owner's React-based project-management system. The loader and the links to
  the code host live in the viewer package without Node imports, so every other viewer can use
  them. A host app sets the colours with `theme`; without it they follow the system.
- Chrome/Edge extension (Manifest V3) — adds a "Change map" view to GitHub PR pages.

### Analysis

- Everything is read from git objects (`git cat-file --batch`), never from the working tree,
  so the map matches the commits exactly.
- TypeScript/JavaScript via the TypeScript compiler API (`packages/core/src/typescript/`).
  Module resolution uses each file's own tsconfig — the one that includes it, closest to it —
  so path aliases (`@/`), solution-style configs with `references` and per-package configs in
  monorepos work. Imports of non-code files (`./index.css`) are linked by path. TypeScript 7 is
  a native compiler without the classic in-process JS API, so analysis uses TypeScript 6.x,
  installed under the alias `typescript6` so it never collides with a project's own
  TypeScript. The repo itself builds with TypeScript 7.
- Imports of packages from the same repository (`@scope/pkg`, pnpm, npm or yarn workspaces) are
  resolved by their `package.json` ([workspace.ts](../packages/core/src/typescript/workspace.ts)):
  node_modules and build output are not in git, so an entry such as `./dist/index.js` is traced
  to its source by the usual folder names (`src/`, `source/`, `lib/`, the package itself).
- Changed symbols: each export's **definition** is fingerprinted — its own declaration plus
  every private (non-exported, non-imported) top-level declaration it uses, transitively.
  A change in a private helper, or in the class behind `export const engine = new Engine()`,
  marks the export as modified; a change in another export does not blame its callers. The
  fingerprint is a hash of the token stream, so comments, formatting, semicolons and trailing
  commas do not count.
- Kinds: `hook` (`use*`), `component` (PascalCase function, arrow or `forwardRef`/`memo` in
  `.tsx`/`.jsx`), `function`, `class`, `interface`, `type`, `enum`, `variable`, `other`.
- Impact: unchanged importers of changed (and deleted) files, hop by hop, depth 1 by default.
  Re-exporting files are looked through ([reexports.ts](../packages/core/src/reexports.ts)):
  a file that gets a changed symbol from an `index.ts` is shown at its real distance together
  with the files in between, while other importers of that `index.ts` stay off the map.
- Everything that depends on the language is behind one interface, `LanguageAdapter`
  ([language.ts](../packages/core/src/language.ts)): which files are sources, configs and
  tests, what a file imports and exports, where it uses a symbol. Comparing commits,
  re-exports, impact and signals only see its answers. Adapters are listed in
  [languages.ts](../packages/core/src/languages.ts); Python and Go are next. An adapter that
  is not sure leaves a dependency out.

### C#

[packages/core/src/csharp/](../packages/core/src/csharp/). Parsed with tree-sitter, because
Roslyn would need the .NET SDK in CI and Unity's own assemblies. Syntax alone does not say what
`player.Hit()` calls, so the adapter resolves names itself:

- **Two passes.** First every file's declarations, then, with all types known, what each file
  uses. Files are parsed twice: the syntax trees of a big project do not fit in memory together.
- **Names** follow C#'s rules: nested types, namespaces from the inside out, `using`, aliases,
  `global using`, `using static`. A name that fits two types resolves to neither.
- **Types of expressions** come from declarations, plus a short list of library calls whose
  result is plain from the call (`GetComponent<T>()`, LINQ, collections, `await`, Entity
  Framework's queries and `EntityTypeBuilder<T>`, `Configure<T>`, FluentValidation's `RuleFor`).
  `x => …` and `out var x` take their types from the method they are passed to. A receiver of
  unknown type gives no dependency. The exception is an extension method that no ordinary
  member of the project shares its name with.
- **Symbols**: a type (its declaration line, constructors, operators; an enum as a whole) and
  each non-private member as `Type.Member`, overloads together, with the private members it
  uses. Private members nobody in the type uses are symbols too: Unity calls `Update` by name.
  So are `[SerializeField]` fields, whose values live in scenes. The parameters of a record are
  properties: turning a class into `record Order(int Id)` removes nothing.
- **Dependencies** point at the file that declares the member. An override or implementation
  uses the member it fulfils.
- **Stand-ins.** A call through an interface depends on the interface, but the implementation is
  what runs. The analysis lists the implementations and overrides of each member
  (`FileAnalysis.standIns`), and the map leads a change in one of them to those calls the way it
  follows re-exports: by way of the interface's file. No edge is drawn from the caller to the
  implementation, since the code has no such dependency; an edge would also report false
  dependencies between modules. Implementations in tests do not count, a member with more
  than three gets none (a call to `ICommand.Run` says nothing about one command), and
  `base.Die()` means the base member only.
- **Assemblies**: `.asmdef` files (references by name or GUID) limit what a script can see;
  so do `.csproj` files with their `ProjectReference` items, transitively. Without either the
  repository is one assembly.
- **Project files** ([projects.ts](../packages/core/src/csharp/projects.ts)) are read as text,
  without MSBuild: references, `<Using Include="…" />`, the namespaces `ImplicitUsings` opens for
  the project's SDK, files compiled from other folders, shared
  `.props`/`.targets`/`.projitems`, the nearest `Directory.Build.*`. Conditions are ignored. When a
  reference depends on an unknown property, the project may use everything. The `.csproj` files
  Unity generates are skipped.
- **`#if`**: both branches are read, unless they do not parse together.
- The import is derived from the uses, so its bindings carry lines. When an unchanged file's
  use leads nowhere at head, the map takes it from base (`LostImports` in
  [pr-map.ts](../packages/core/src/pr-map.ts)): that is how a removed method finds its callers.
- Not done: scenes and prefabs (they refer to scripts by GUID, and to methods by name in
  UnityEvents); `.meta` files appear as ordinary changed files; C# inside `.razor`, `.cshtml`
  and `.xaml` files is not read.
- The grammar is a dev dependency whose `.wasm` is copied into `dist/grammars`: its package has
  an install script, which would stop `pnpm add diffscape` for users.
- Checked on the history of dotnet/eShop and Unity's Boss Room. Their main branches compile, so
  every "removed but still used" on them is a false alarm: 138 changes gave none. Names
  declared once in a project, searched for as plain text, show what the resolver misses.
- Speed: 1.6–2 s per MB of C# for both commits together, most of it in the parser.

## Packages

| Package | Status |
| --- | --- |
| `@diffscape/schema` — map types, checks, answers for viewers; no dependencies | after 0.4 |
| `@diffscape/core` — analysis | stage 1: TS/JS analysis, PR maps |
| `diffscape` — CLI | stage 2: `pr`, `index`, `render` |
| `@diffscape/render` — HTML page, browser viewer, Mermaid | stage 2 |
| `@diffscape/github` — events, REST client, publishing | stage 3 |
| `action.yml` — composite GitHub Action | stage 3 |
| Claude Code plugin (`.claude-plugin/`, `skills/`, `scripts/diffscape.mjs`) | stage 4: `diffscape:pr`, `diffscape:init`, `diffscape:describe` |
| `extension/` — Chrome/Edge | planned, stage 5 |
| `@diffscape/react` ([packages/react](../packages/react)) | stage 6: component and loader; not published |

## Roadmap

| Stage | Result | Done when |
| --- | --- | --- |
| 0 ✅ | Repository scaffold, contracts, this document | `pnpm build` and `pnpm test` pass, CLI prints help |
| 1 ✅ | TS analysis + `diffscape pr` | Correct map JSON for real commits of the pilot |
| 2 ✅ | Renderer + single-file HTML | The pilot's map opens in a browser |
| 2.1 ✅ | Changes in the viewer: file diffs, symbol diffs, usages of changed symbols | Clicking a file of the pilot's demo PR shows what changed and where it is used |
| 3 ✅ | GitHub Action + `publish` | A PR in the pilot gets the comment, the check and the data file (verified on the pilot's PR #2) |
| 4a ✅ | Plugin with the `diffscape:pr` skill, `intent`, `pr --brief` | A PR prepared by the skill shows groups and review order (diffscape PR #7, pilot PR #5; released in 0.2.0) |
| 4b ✅ | `init`, `modules`, module descriptions, skills `diffscape:init` and `diffscape:describe` | Files on the pilot's map carry their module (pilot PR #5; released in 0.3.0) |
| 5 (postponed) | Chrome/Edge extension | The map shows on the GitHub PR page |
| 6 | React component | The map renders as a tab in the project-management system |
| 7 | C# (done), Python, Go | Maps for projects in those languages |

Stages 0–4 make the first usable version.

## Open questions

- **Name.** Called pr-atlas until 0.3.0. The npm scope of that name belongs to another project
  (priority3/pr-atlas), so everything was renamed to diffscape on 2026-12-22, without
  compatibility for the old names (the pilot was the only user). The owner holds the npm org
  `diffscape`. Tags up to `v0.3.0` keep the old names inside.
- Self-hosted servers are recognised by `github`, `gitlab` or `bitbucket` in the host name, and
  GitHub Enterprise under any name from the pull request event. GitLab or Bitbucket under
  another name still get no links.
- `gh` CLI is not installed on the owner's machine: `intent write` needs it or a token
  (`GITHUB_TOKEN`/`GH_TOKEN`); without either the skill hands over the block or a prefilled
  new-PR link.
- How the React project-management system authenticates to GitHub: the recommended way for
  private repositories is its backend fetching the map (`usePrMap({ url })`).

## Prior art

- [tapioca24/changemap](https://github.com/tapioca24/changemap) — local interactive viewer of
  changed files and their direct dependencies (TypeScript, Go). No CI, PR integration, symbols
  or grouping. Worth reading for its TypeScript dependency analysis.
- [code-review-graph](https://pypi.org/project/code-review-graph) — tree-sitter graph and
  blast radius for AI agents, GitHub-only PR comment.
- [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) — dependency graphs of
  changed files for JS/TS as Mermaid.
