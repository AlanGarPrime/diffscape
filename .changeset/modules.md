---
"pr-atlas": minor
"@pr-atlas/core": minor
"@pr-atlas/render": minor
---

Module descriptions. A repository describes its modules in `.pr-atlas/modules/<id>.md`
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
