# @pr-atlas/render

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
- 10ed5a6: React package: `<ChangeMap map theme />` and `usePrMap`, which loads a published map from the
  data branch of a GitHub repository or from your own backend.
  
  The viewer (`@diffscape/render/viewer`) gains `loadPrMap`, `checkPrMap`, a `theme` option with
  `setTheme` on the handle, and computes links to the code host itself when none are given.

### Patch Changes

- Updated dependencies [36c3d25]
  - @diffscape/core@0.4.0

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

- Updated dependencies [7fe3238]
- Updated dependencies [d2fa818]
  - @pr-atlas/core@0.2.0

## 0.1.0

### Minor Changes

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
- Updated dependencies [45538dd]
  - @pr-atlas/core@0.1.0
