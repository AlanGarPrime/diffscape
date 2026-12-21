---
"pr-atlas": minor
"@pr-atlas/core": minor
"@pr-atlas/render": minor
"@pr-atlas/github": minor
---

Claude Code plugin with the `pr-atlas:pr` skill: Claude groups a pull request's changes by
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
