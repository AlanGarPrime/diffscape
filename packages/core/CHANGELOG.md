# @pr-atlas/core

## 0.1.0

### Minor Changes

- cb6e8ca: TypeScript/JavaScript analysis and the `pr-atlas pr` and `pr-atlas index` commands: change maps
  with changed exported symbols, impacted importers, and dependencies a PR adds or removes.
- 924e166: Show the changes themselves: PR maps now carry file diffs (with limits), diffs of modified
  exported symbols and the lines where files use modified or removed symbols. The viewer shows
  them in a resizable side panel. `pr-atlas pr --no-diffs` leaves them out; `--max-diff-lines`
  sets the budget.
- 45538dd: GitHub integration: a composite GitHub Action and `pr-atlas publish` post the change map of every
  pull request as an updated comment, a `pr-atlas` check run with annotations and
  `prs/<number>.json` in a `pr-atlas-data` branch, with the interactive map uploaded as an HTML
  artifact. `pr-atlas pr --event` builds the map from a pull_request event and takes the review
  order from the intent block in the PR description (`applyIntent`). The summary is available as
  `renderSummaryMarkdown`.
