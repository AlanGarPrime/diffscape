# pr-atlas

## 0.1.0

### Minor Changes

- cb6e8ca: TypeScript/JavaScript analysis and the `pr-atlas pr` and `pr-atlas index` commands: change maps
  with changed exported symbols, impacted importers, and dependencies a PR adds or removes.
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
- Updated dependencies [a17af09]
- Updated dependencies [45538dd]
  - @pr-atlas/core@0.1.0
  - @pr-atlas/render@0.1.0
  - @pr-atlas/github@0.1.0
