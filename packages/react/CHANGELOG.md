# @diffscape/react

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
