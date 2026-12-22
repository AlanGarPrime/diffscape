---
name: describe
description: Refreshes the diffscape module descriptions (.diffscape/modules/*.md) after the project's structure changed. It assigns new folders and files, fixes patterns that match nothing, splits or merges modules, and updates descriptions while keeping what people wrote. Use when `diffscape modules` lists files no module claims, when a pull request adds or moves folders, or when asked to update the module descriptions.
argument-hint: "[module-id ...]"
---

# Refresh the module descriptions

Bring `.diffscape/modules/*.md` up to date with the code, changing as little as possible:
people review and edit these files, so wording that is still true stays.

Arguments: $ARGUMENTS (module ids: refresh only those; default: all).

**The CLI.** Run it as `node "${CLAUDE_PLUGIN_ROOT}/scripts/diffscape.mjs" <command>` (written
`diffscape <command>` below). The first run after the plugin is installed or updated builds it
with pnpm, which takes about a minute and needs Node.js 24+ and pnpm.

## 1. What is out of date

- Work in the repository root. If `.diffscape/modules/` is empty or missing, use the
  `diffscape:init` skill instead.
- `diffscape modules` reports module files it cannot read, patterns that match no file
  (usually a moved folder), files no module claims, files several modules match, and the
  imports between modules.
- What changed since the descriptions were last touched: find the commit with
  `git log -1 --format=%h -- .diffscape/modules`, then read `git log --oneline <commit>..HEAD`
  and `git diff --stat <commit>..HEAD`. Read the module files and the code that changed.

## 2. Update

- Fix patterns that match nothing; give every new source file a module.
- A new folder with its own responsibility becomes a new module; files that belong to an
  existing module go into its `paths`.
- Split a module that grew past about 40 source files with separate responsibilities; merge
  a module left with one or two files into its neighbour.
- Change descriptions only where they are wrong or miss something important: new key
  files, a new dependency on another module, a new invariant (into the `## Review checks` list,
  which the map shows; at most 8 entries). Keep the other sentences as
  they are.
- Keep ids: maps and review groups refer to them. Rename one only when the module's meaning
  changed, and say so.

## 3. Check and report

Run `diffscape modules` until it reports no problems, no patterns that match nothing and no
source files left unclaimed (or only ones you decided to leave out). Show what changed
(`git diff --stat -- .diffscape` and one line per module), and do not commit or push without
the user's OK.
