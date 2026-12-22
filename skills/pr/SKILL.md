---
name: pr
description: Groups a pull request's changes by intent and writes a review order into its description as a hidden diffscape intent block; the diffscape change map and PR comment then show the groups. Use when preparing, opening or updating a pull request in a project that runs the diffscape workflow (.github/workflows/diffscape.yml), when asked for a review order or review plan for a PR, or when a skill that creates a PR asks for the diffscape block.
argument-hint: "[pr-number] [--base <branch>] [--block]"
---

# Review order for a pull request

Split the pull request's changes into review groups, put the groups in the order a reviewer
should read them, and write the result into the PR description as a hidden diffscape intent
block. The diffscape GitHub Action reads the block and shows the groups on the change map and
in its PR comment.

The facts (which files changed, what imports what, which exported API changed, who uses it)
come from the diffscape CLI. Your part is the meaning: why changes belong together, and what a
reviewer has to check.

Arguments: $ARGUMENTS

- a number: the pull request (default: the open PR of the checked-out branch);
- `--base <branch>`: the target branch (default: the PR's, else the default branch);
- `--block`: only return the block, for a skill that creates the PR itself; write nothing to GitHub.

**The CLI.** Run it as `node "${CLAUDE_PLUGIN_ROOT}/scripts/diffscape.mjs" <command>` (written
`diffscape <command>` below). The first run after the plugin is installed or updated builds it
with pnpm, which takes about a minute and needs Node.js 24+ and pnpm.

## 1. What to compare

- Work in the repository root on the PR's branch. Commit state is what counts: if
  `git status --short` lists changes, tell the user they are not part of the PR and ask whether
  to go on.
- Unless `--block` was given, find the PR: `diffscape intent read` (add `--pr <n>` if a number
  was given). It reports on stderr the PR, its branches and URL, and prints its current intent
  block, if any, as JSON. "No open pull request" is fine: the PR may not exist yet. A token
  error for a private repository means you cannot read it; carry on without.
- Base: `--base`, else the PR's target branch, else the default branch. Use the remote branch
  (`origin/main`) and fetch it first (`git fetch origin main`) so the diff matches GitHub's.

## 2. Facts

`diffscape pr --base <base> --brief` prints the changed files with line counts and changed
exports, dependencies the PR added or removed, and impacted files (unchanged files that use
changed code, and which symbols). If the repository describes its modules
(`.diffscape/modules/`), every path carries its module id, and a section lists the modules the
PR touches and new dependencies between modules. If `intent read` printed a block, treat it
as a draft: keep ids, order and wording that are still right.

## 3. Read the changes

Group from the diff, not from file names. `git log --oneline <base>..HEAD` and the PR
title/description give the author's intent. Then `git diff --stat <base>...HEAD` and
`git diff <base>...HEAD -- <paths>` area by area. In a large PR read fully the files whose
exports changed and the files with new dependencies, skim the rest; skip lockfiles and
generated files. If the repository has `.diffscape/modules/*.md`, read the files of the modules
the PR touches: they name the invariants and pitfalls a reviewer must check, which belong in
your rationales. A new dependency between modules deserves a sentence of its own. If changed
files belong to no module or the PR adds a folder, tell the user that the
`diffscape:describe` skill can update the module descriptions.

## 4. Group and order

A group is something a reviewer can judge on its own: one intent ("Add per-band gain to the
EQ engine"), not a folder ("components") and not a kind of file ("tests").

- Usually 2–6 groups; a small single-purpose PR may have one. Needing more than about 8
  means the PR does several things: tell the user and suggest splitting it.
- Every changed file goes into exactly one group. Tests go with the code they test.
  Lockfiles, generated files and snapshots go into a last group (e.g. "Lockfile and
  generated files") whose rationale says a skim is enough.
- A group may also list impacted (unchanged) files the reviewer must look at, such as a
  caller whose behaviour changes through a modified function; say why in the rationale. Do
  not add impacted files by default.
- Order: what the rest builds on comes first (contracts, types, schemas, core logic), then
  its consumers (UI, CLI, handlers), then standalone tests, docs and configuration. Between
  independent groups, the riskier one first.
- `title`: at most about 60 characters, says what changes.
- `rationale`: 1–3 sentences on what changed and what to verify. Name the functions,
  components or types; point out behaviour changes, migrations, and security- or
  performance-sensitive code. Do not repeat the file list.
- `summary`: 1–3 sentences on what the PR does and why.
- `id`: short kebab-case; keep it when you rerun on the same PR.
- Language: that of the PR title and description; with no PR yet, that of the commit messages.
- If the code and commits do not tell why something changed, say so in the rationale rather
  than invent a reason.

## 5. Intent file and check

Write the JSON to a file outside the repository: your scratchpad directory if you have one,
else the system temp directory. Never put it into the working tree.

```json
{
  "schema": 1,
  "summary": "What the PR does and why.",
  "groups": [
    {
      "id": "eq-engine",
      "order": 1,
      "title": "Per-band gain in the EQ engine",
      "rationale": "What changed and what to verify.",
      "files": ["src/lib/audio/engine.ts", "src/lib/audio/engine.test.ts"]
    }
  ]
}
```

Paths are repository-relative with forward slashes, as the brief prints them.

Run `diffscape intent check <file> --base <base>` until it prints `OK`. Errors (paths not in
the PR, duplicate ids) must be fixed. Fix warnings (changed files in no group, a file in
several groups) unless you have a reason; then tell the user the reason.

Optional preview: `diffscape pr --base <base> --intent <file> --html <temp-dir>/diffscape-map.html`
writes the interactive map with the groups. Offer to open it.

## 6. Deliver

Use the first case that applies. Running this skill on an existing PR is the go-ahead to
write the block into its description. Pushing a branch and creating a PR always need the
user's OK first.

1. **`--block`** (a calling skill creates the PR): run `diffscape intent block <file> --base <base>`
   and return its output for the caller to append to the PR body. Write nothing to GitHub.
2. **The PR exists and a token is available** (`GITHUB_TOKEN` or `GH_TOKEN`, or a signed-in
   GitHub CLI): run `diffscape intent write <file>` (`--pr <n>` if not on its branch). It
   replaces an earlier block and keeps the rest of the description. GitHub then sends an
   `edited` event, and the workflow rebuilds the map with the groups.
3. **The PR exists, no token** (`intent write` says it needs one): run
   `diffscape intent block <file> --pr <n>`. It prints the PR's whole description with the
   block put in, an earlier block replaced. Give it to the user in a code block: they open
   Edit on the description, replace all of its text with it, and save. The map refreshes
   after that. If the PR cannot be read either (a private repository), run
   `diffscape intent block <file> --base <base>` instead: it prints only the block. Tell the
   user to replace an existing block, from `<!-- diffscape:intent` to `-->`, or to paste it at
   the end if there is none. With two blocks in a description, the last one counts.
4. **No PR yet**: the branch must be on GitHub, so ask before `git push -u origin <branch>`.
   Then `diffscape intent block <file> --base <base> --compare-url` prints a link to GitHub's
   "Open a pull request" page with the description already filled in; the user adds a title
   and creates the PR. To put a description of your own above the block, write it to a temp
   file and add `--body-file <file>`. GitHub fails on links much over 6500 characters (about
   25 files with short rationales), and the command says so: shorten the description and
   rationales, or let the user open the PR first and continue with case 2 or 3.

## 7. Report

Show the review order as a numbered list (title, then a short rationale). Say where the block
went: written into PR #n, a link to open the PR, or a block to paste. Name any warnings you
left. The block is an HTML comment, so GitHub hides it in the description. The diffscape
comment shows the review order once the workflow has run.
