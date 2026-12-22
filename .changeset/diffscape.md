---
"diffscape": minor
"@diffscape/core": minor
"@diffscape/render": minor
"@diffscape/github": minor
"@diffscape/react": minor
---

Renamed from pr-atlas to **diffscape**: the npm scope of the old name belongs to another
project. There is no compatibility with the old names. To move a project over:

- workflow: `uses: AlanGarPrime/diffscape@v0`, file `.github/workflows/diffscape.yml`;
- module descriptions: rename `.pr-atlas/` to `.diffscape/`;
- maps are now written to the branch `diffscape-data`; the branch `pr-atlas-data` can go;
- intent blocks in open pull requests start with `diffscape:intent`: run the skill again;
- plugin: install `diffscape` from `AlanGarPrime/diffscape`, uninstall `pr-atlas`. The skills
  are `/diffscape:pr`, `/diffscape:init` and `/diffscape:describe`; `$DIFFSCAPE_CLI` replaces
  `$PR_ATLAS_CLI`.
