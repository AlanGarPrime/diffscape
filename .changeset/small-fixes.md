---
"diffscape": minor
"@diffscape/core": minor
"@diffscape/render": minor
"@diffscape/github": minor
---

- **Changes behind `index.ts`.** Impact and usages follow re-exports (`export { a as b } from`,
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
