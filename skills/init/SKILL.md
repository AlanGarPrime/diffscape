---
name: init
description: Sets a repository up for diffscape. Adds the change-map workflow and writes module descriptions (.diffscape/modules/*.md) from the code, so the map of every pull request shows which module each file belongs to, and review groups can build on them. Use once per repository, when the user wants diffscape, change maps for pull requests, or module descriptions for code review.
argument-hint: "[--no-workflow]"
---

# Set a repository up for diffscape

Describe the project's modules: what each part is responsible for, which files belong to it,
and what a reviewer of a change there has to keep in mind. diffscape then tags every file on
a pull request's change map with its module, lists the modules a PR changes and new
dependencies between them, and the `diffscape:pr` skill uses the descriptions to group changes.

Arguments: $ARGUMENTS (`--no-workflow`: only the module descriptions, no CI workflow).

**The CLI.** Run it as `node "${CLAUDE_PLUGIN_ROOT}/scripts/diffscape.mjs" <command>` (written
`diffscape <command>` below). The first run after the plugin is installed or updated builds it
with pnpm, which takes about a minute and needs Node.js 24+ and pnpm.

## 1. Prepare

- Work in the repository root, on a new branch. This skill writes files; tell the user which.
- If `.diffscape/modules/` already holds descriptions, use the `diffscape:describe` skill
  instead: it updates them and keeps what people wrote.
- Run `diffscape init` (add `--no-workflow` if asked, or if the repository is not on GitHub).
  It creates `.diffscape/README.md` (the format, for people who edit the files later) and the
  workflow `.github/workflows/diffscape.yml`, and keeps existing files.

## 2. Survey

`diffscape modules` lists the files of HEAD by folder and counts the imports between folders.
Then read what the project says about itself: README, CLAUDE.md or AGENTS.md, architecture
notes, package manifests and workspace configs. Read the entry points and, in each folder,
the files many others import (the import counts point at them).

## 3. Design the modules

A module is a responsibility a reviewer thinks of as one thing: "Audio engine", "Recording
UI", "Preset import and export". Usually it is a folder or a few related folders and files.

- Aim for 4 to 15 modules. Avoid one-file modules unless the file is central (a store, a
  schema). Split a folder of more than about 40 source files if it holds separate
  responsibilities.
- Every source file belongs to a module. Generated or vendored code (for example UI-kit
  components copied by a generator) gets its own module that says so. Build, CI and config
  files get a "Tooling and configuration" module when changes to them need review context;
  otherwise leave them out and say so.
- `paths`: prefer folder patterns (`src/lib/audio/**`); name single files where a folder mixes
  responsibilities. The most specific pattern wins, so a broad module (`src/lib/**`) can take
  what more specific modules leave.
- `id`: short kebab-case; the file is `.diffscape/modules/<id>.md`.
- `title`: a short noun phrase.
- Description: the first paragraph (1–2 sentences) says what the module is for; it shows on
  the map. Then, in 5–15 lines: the key files and exports; how it connects to other modules
  (the import counts help); what usually changes here. End with a `## Review checks` list:
  the invariants and pitfalls of this module, one per entry, taken from the project's docs
  and code comments. The map shows that list next to the module's changed files, so write
  entries a reviewer can verify, and only ones that are easy to break (at most 8). Facts only: when you are
  unsure what something is for, say so.
- Write in the language of the project's docs; English when unsure.

## 4. Write and check

Write one file per module:

```markdown
---
id: audio-engine
title: Audio engine
paths:
  - src/lib/audio/**
  - src/hooks/useEngine.ts
---
Owns the single AudioContext and every audio node; the UI talks to it only through ...

Key files: ...

## Review checks

- Nodes are created once per context; effects re-route, they never rebuild nodes.
```

Run `diffscape modules` and fix what it reports until there are no problems, no patterns that
match no file, and no source files that no module claims (or only ones you decided to
leave out). Overlaps are fine when intended: a specific module carving files out of a broad one.

## 5. Report

Show a table of the modules (id, title, number of files, one line on what it is for), the
files you left out and why, and the imports between modules from the report as a quick
check of the boundaries. Do not commit or push without the user's OK. Suggest committing
`.diffscape/` (and the workflow) on a branch and opening a pull request: module descriptions
are reviewed like code. Maps show modules for pull requests whose head commit contains the
descriptions, so branches started earlier show them after merging or rebasing the default
branch.
