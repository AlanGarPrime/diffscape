---
"@pr-atlas/core": minor
"@pr-atlas/render": minor
"pr-atlas": minor
---

Show the changes themselves: PR maps now carry file diffs (with limits), diffs of modified
exported symbols and the lines where files use modified or removed symbols. The viewer shows
them in a resizable side panel. `pr-atlas pr --no-diffs` leaves them out; `--max-diff-lines`
sets the budget.
