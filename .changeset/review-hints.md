---
"diffscape": minor
"@diffscape/schema": minor
"@diffscape/core": minor
"@diffscape/render": minor
"@diffscape/github": minor
"@diffscape/react": minor
---

**Hints for the reviewer.** The map now says where to look, not only what changed:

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
