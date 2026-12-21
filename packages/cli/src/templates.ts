// Files `pr-atlas init` writes into a project. The workflow is a copy of
// templates/github/pr-atlas.yml at the repository root (a test keeps them equal); it is
// embedded because the published CLI ships only its dist folder.

export const WORKFLOW_PATH = ".github/workflows/pr-atlas.yml";
export const MODULES_README_PATH = ".pr-atlas/README.md";

export const WORKFLOW_TEMPLATE = `# pr-atlas: a change map for every pull request.
# Copy to .github/workflows/pr-atlas.yml in your repository.
name: pr-atlas

on:
  pull_request:
    # \`edited\` picks up review groups written into the PR description.
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: write # data branch with prs/<number>.json
  pull-requests: write # the PR comment
  checks: write # the check run

concurrency:
  group: pr-atlas-\${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  map:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0 # the merge base must be in the clone

      # v0 follows the latest 0.x release; pin a full version (e.g. @v0.1.0) for a frozen setup.
      - uses: AlanGarPrime/pr-atlas@v0
`;

export const MODULES_README = `# .pr-atlas

Module descriptions for [pr-atlas](https://github.com/AlanGarPrime/pr-atlas). The change map of
every pull request shows which module each file belongs to, its comment lists the modules a
pull request changes and new dependencies between them, and the \`pr-atlas:pr\` skill reads
these descriptions to group a pull request's changes.

One file per module in \`modules/\`, named after its id:

\`\`\`markdown
---
id: audio-engine
title: Audio engine
paths:
  - src/lib/audio/**
  - src/hooks/useEngine.ts
---
What the module is responsible for, its key files and exports, and what a reviewer of a
change here should keep in mind.
\`\`\`

- \`paths\` are glob patterns from the repository root: \`**\` spans folders, \`*\` and \`?\` stay
  within one, \`{a,b}\` picks one of several, and a pattern without wildcards names a file or
  a whole folder. A file that several modules match belongs to the module with the most
  specific pattern (the longest part before the first wildcard).
- The first paragraph of the description shows on the map, so make it say what the module
  is for.
- Outside quotes, \` #\` starts a comment: quote a title that contains it (\`title: "Panel #2"\`).
- Write the files by hand or with the \`pr-atlas:init\` and \`pr-atlas:describe\` skills of
  Claude Code, and review them like code. \`pr-atlas modules\` checks them and lists the files
  no module claims.
`;
