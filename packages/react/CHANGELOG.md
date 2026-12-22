# @diffscape/react

## 0.6.0

### Patch Changes

- Updated dependencies [eefd3a8]
  - @diffscape/render@0.6.0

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

### Patch Changes

- Updated dependencies [c9d1316]
- Updated dependencies [81bc524]
  - @diffscape/schema@0.5.0
  - @diffscape/render@0.5.0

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
- Updated dependencies [10ed5a6]
  - @diffscape/core@0.4.0
  - @diffscape/render@0.4.0
