# diffscape — project notes for Claude

Tool that attaches an interactive change map (file tree + dependency links + changed
symbols + review order) to pull requests, to make large AI-written PRs reviewable.
Design, decisions and roadmap: [docs/design.md](docs/design.md) — read it before changing
contracts or adding packages. Code, comments and docs are in English; conversation with
the owner is usually Russian. The owner is new to publishing libraries: when a stage
introduces a packaging/publishing concept, explain it briefly.

Pilot project: `../web-audio-api-lab-react` (React + Vite + TS, pnpm, GitHub).

## Commands

- Package manager is **pnpm**. Never use npm/npx (owner preference).
- `pnpm build` = `tsc -b` over the workspace (project references in [tsconfig.json](tsconfig.json)),
  then the C# grammar is copied into core's `dist`, and esbuild bundles the browser viewer into `packages/render/dist/viewer.bundle.js`.
- `pnpm test` = vitest over `packages/**/*.test.ts`. [vitest.config.ts](vitest.config.ts) aliases
  the workspace packages to their sources and [vitest.setup.ts](vitest.setup.ts) bundles the
  viewer first, so tests need no build. Most core tests build real git repositories in the
  temp folder with [GitFixture](packages/core/src/test-utils/git-fixture.ts).
- `pnpm typecheck` type-checks sources and tests together ([tsconfig.test.json](tsconfig.test.json));
  run it after `pnpm build` (vitest does not type-check).
- Try it on the pilot: `node packages/cli/dist/cli.js pr --repo ../web-audio-api-lab-react --base <ref> --head <ref> --html map.html`.
  To look at a page in the app's browser, serve its folder on 127.0.0.1 (a `file://` page
  opens with scripts off).
- `pnpm changeset` records a version bump for a user-visible change (see "Releases").

## Layout and conventions

- pnpm workspace, one folder per package under `packages/`. Each package: `src/` → `dist/`,
  ESM only (`"type": "module"`), its own `tsconfig.json` extending
  [tsconfig.base.json](tsconfig.base.json) and listed in the root `tsconfig.json` references.
- `module: nodenext`: relative imports carry the `.js` extension (`./schema.js`), type-only
  imports use `import type` (`verbatimModuleSyntax`), unused locals fail the build.
- Test files (`*.test.ts`) sit next to the code and are excluded from `dist`.
- The CLI uses `node:util` `parseArgs` — keep runtime dependencies minimal; every dependency
  of `diffscape` lands in every project that installs it.
- Analysis imports TypeScript 6 as `typescript6` (npm alias); the build uses TypeScript 7.
  Never `import ... from "typescript"` in package code: in a user's project that may resolve
  to their TypeScript 7, which has no compiler API.
- What depends on a programming language goes behind `LanguageAdapter`
  ([language.ts](packages/core/src/language.ts), registered in
  [languages.ts](packages/core/src/languages.ts)); graph, map and signals must not know which
  language a file is in. C# (`packages/core/src/csharp/`) resolves names without a compiler:
  when unsure it must return nothing, never a guess. A caller of an interface member gets no
  edge to the implementation; that link goes through `standIns`. Its grammar is copied from a dev
  dependency into `packages/core/dist/grammars` by `pnpm build` and by the test setup.
- Analysis reads commits through [git.ts](packages/core/src/git.ts), never the working tree.
  Two deliberate exceptions in the CLI: `diffscape init` writes files, and `diffscape modules`
  reads module descriptions from the working tree so skills can check them before a commit.
  CLI tests always pass `--repo <fixture>`: a command run without it acts on this repository.
  Do not run git commands in parallel where one can fail early — on Windows a still-running
  sibling keeps the folder locked.
- `packages/render`: `tree.ts`, `layout.ts`, `mermaid.ts` and everything under `src/viewer/`
  must run in browsers — no Node imports there. Only `html.ts` uses Node (fs, crypto). The
  viewer builds DOM with `textContent`/`setAttribute`, never `innerHTML`: paths and titles
  come from other people's repositories. It lives in a shadow root; styles are in
  [styles.ts](packages/render/src/viewer/styles.ts) with light/dark CSS variables.
- `packages/schema` has no dependencies and runs everywhere. A rule about the map's data (what
  counts as changed, wording of signals, links, titles) goes there once; viewers only draw.
  render, github and react never import `@diffscape/core`: it would bring TypeScript along.
- `packages/react` is browser code too: import from `@diffscape/schema` and
  `@diffscape/render/viewer` only. React is a peer dependency. Test it like a consumer
  after changing exports: `pnpm pack` core, render and react into a small Vite app.
- `packages/github` is the only code that talks to a code host. It uses the built-in `fetch`
  (no Octokit). Tests run against [FakeGitHub](packages/github/src/test-utils/fake-github.ts),
  an in-memory API; extend it when publishing uses a new endpoint. Tokens come only from the
  environment (`GITHUB_TOKEN`; `intent` also `GH_TOKEN`, then `gh auth token`), never from
  flags or files — they would end up in logs.
- [action.yml](action.yml) is a composite action that builds diffscape from its own files and
  runs the CLI; pass inputs to scripts through `env:`, never `${{ }}` inside `run:` (script
  injection). The repo runs it on its own PRs ([.github/workflows/diffscape.yml](.github/workflows/diffscape.yml)),
  so a PR here is a real test of the action.
- The repository root is also the Claude Code plugin: [.claude-plugin/](.claude-plugin)
  (manifest + one-plugin marketplace), [skills/](skills) (one folder per skill, `SKILL.md`),
  [scripts/diffscape.mjs](scripts/diffscape.mjs) (the launcher skills run; builds the CLI with
  pnpm on first use of a plugin version, or uses `$DIFFSCAPE_CLI`). Skills reference files as
  `${CLAUDE_PLUGIN_ROOT}/...` — Claude Code substitutes it in the Markdown, it is not an
  environment variable. This CLAUDE.md is not loaded for plugin users; put what they need
  into the skills. Check the manifests with `claude plugin validate .` (the CLAUDE.md warning
  is expected). Skills never push, create PRs or edit them without the user's go-ahead.
- pnpm blocks dependencies' install scripts; `allowBuilds` in
  [pnpm-workspace.yaml](pnpm-workspace.yaml) records each decision (esbuild: false — it works
  without its postinstall). A new dependency with a build script fails `pnpm install` until it
  is listed there; ask the owner before allowing one.

## Contracts (versioned — never change silently)

All five are read or written by code we do not control at runtime (CI of other repos, the browser
extension, embedded components, other people's skills):

1. **PR map JSON** (`PrMap`, `schema: 1`) — [packages/schema/src/types.ts](packages/schema/src/types.ts).
2. **Intent block** in the PR description — [packages/schema/src/intent-block.ts](packages/schema/src/intent-block.ts).
3. **CLI commands and flags** — [packages/cli/src/run.ts](packages/cli/src/run.ts). Skills of
   the plugin call them, and so may other people's skills: `pr --brief`'s text is for agents
   and may change, but the commands and flags may not.
4. **Skill names and arguments** (`/diffscape:pr [pr-number] [--base] [--block]`,
   `/diffscape:init`, `/diffscape:describe [module-id ...]`) — other skills call them.
5. **Module description files** (`.diffscape/modules/<id>.md`: front matter `id`, `title`,
   `paths` + Markdown) — [packages/core/src/modules.ts](packages/core/src/modules.ts). They live
   in other people's repositories; new front-matter keys must be optional, and the parser
   ignores keys it does not know.

The viewer's input (`ViewData` in [model.ts](packages/render/src/model.ts)) and
`mountChangeMap` become a contract too once the extension and the React component use them.

Adding optional fields is fine. Renaming, removing or changing the meaning of a field means
a new schema version, a reader that still accepts the old one, and a changeset.

## Releases

Versioning with changesets: each user-visible change gets a `.changeset/*.md` file
(`pnpm changeset`). Packages released together get the same version (`linked` in
[.changeset/config.json](.changeset/config.json)); one without changes keeps its old version
and is not published again. The GitHub Action is released with them:

1. Branch `release/vX.Y.Z` from main, run `pnpm release:version` (`changeset version` bumps
   versions, writes the CHANGELOG.md files and removes the consumed changesets; then the
   plugin's `plugin.json` gets the same version, which is what makes Claude Code offer the
   update), build, test, open a PR.
2. After the owner merges it: tag the merge commit `vX.Y.Z` and move the major tag `vX` to it
   (`git tag -f vX <sha>`, `git push origin vX.Y.Z`, `git push -f origin vX`). Projects use
   `AlanGarPrime/diffscape@vX`, so moving `vX` is the moment a release reaches them — never
   move it to untested code. Ask the owner before pushing tags.
3. npm, from `main` at the tag: `pnpm run clean`, `pnpm build`,
   `pnpm -r publish --access public` (skips versions that are already on npm). The owner
   holds the npm org `diffscape`; signing in and confirming a publish are theirs to do. Do not
   build or switch branches in this folder meanwhile. The project was called pr-atlas until
   0.3.0 (changelogs keep the old name).
