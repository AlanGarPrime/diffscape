---
"pr-atlas": patch
"@pr-atlas/core": patch
---

Rerunning the `pr-atlas:pr` skill without a token no longer leaves the old review order in
force. `pr-atlas intent block --pr <n>` prints the PR's whole description with the block
replaced, to paste over it (no token needed for public repositories). When a description
holds several intent blocks the last one counts, `intent read` warns about it, and writing
the block again leaves only one (`countIntentBlocks` in `@pr-atlas/core`).
`intent block --compare-url` writes the block's JSON on one line and refuses links over
6500 characters, which GitHub fails to open.
