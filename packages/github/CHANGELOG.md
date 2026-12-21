# @pr-atlas/github

## 0.1.0

### Minor Changes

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
