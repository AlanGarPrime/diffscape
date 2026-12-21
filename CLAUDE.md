# pr-atlas — project notes for Claude

Tool that attaches an interactive change map (file tree + dependency links + changed
symbols + review order) to pull requests, to make large AI-written PRs reviewable.
Design, decisions and roadmap: [docs/design.md](docs/design.md) — read it before changing
contracts or adding packages. Code, comments and docs are in English; conversation with
the owner is usually Russian. The owner is new to publishing libraries: when a stage
introduces a packaging/publishing concept, explain it briefly.

Pilot project: `../web-audio-api-lab-react` (React + Vite + TS, pnpm, GitHub).

## Commands

- Package manager is **pnpm**. Never use npm/npx (owner preference).
- `pnpm build` = `tsc -b` over the workspace (project references in [tsconfig.json](tsconfig.json)).
- `pnpm test` = vitest over `packages/**/*.test.ts`. [vitest.config.ts](vitest.config.ts) aliases
  `@pr-atlas/core` to its sources, so tests need no build. Most core tests build real git
  repositories in the temp folder with [GitFixture](packages/core/src/test-utils/git-fixture.ts).
- `pnpm typecheck` type-checks sources and tests together ([tsconfig.test.json](tsconfig.test.json));
  run it after `pnpm build` (vitest does not type-check).
- Try it on the pilot: `node packages/cli/dist/cli.js pr --repo ../web-audio-api-lab-react --base <ref> --head <ref>`.
- `pnpm changeset` records a version bump for a user-visible change (see "Releases").

## Layout and conventions

- pnpm workspace, one folder per package under `packages/`. Each package: `src/` → `dist/`,
  ESM only (`"type": "module"`), its own `tsconfig.json` extending
  [tsconfig.base.json](tsconfig.base.json) and listed in the root `tsconfig.json` references.
- `module: nodenext`: relative imports carry the `.js` extension (`./schema.js`), type-only
  imports use `import type` (`verbatimModuleSyntax`), unused locals fail the build.
- Test files (`*.test.ts`) sit next to the code and are excluded from `dist`.
- The CLI uses `node:util` `parseArgs` — keep runtime dependencies minimal; every dependency
  of `pr-atlas` lands in every project that installs it.
- Analysis imports TypeScript 6 as `typescript6` (npm alias); the build uses TypeScript 7.
  Never `import ... from "typescript"` in package code: in a user's project that may resolve
  to their TypeScript 7, which has no compiler API.
- Analysis reads commits through [git.ts](packages/core/src/git.ts), never the working tree.
  Do not run git commands in parallel where one can fail early — on Windows a still-running
  sibling keeps the folder locked.

## Contracts (versioned — never change silently)

All three are read by code we do not control at runtime (CI of other repos, the browser
extension, embedded components, other people's skills):

1. **PR map JSON** (`PrMap`, `schema: 1`) — [packages/core/src/schema.ts](packages/core/src/schema.ts).
2. **Intent block** in the PR description — [packages/core/src/intent-block.ts](packages/core/src/intent-block.ts).
3. **CLI commands and flags** — [packages/cli/src/cli.ts](packages/cli/src/cli.ts).

Adding optional fields is fine. Renaming, removing or changing the meaning of a field means
a new schema version, a reader that still accepts the old one, and a changeset.

## Releases

Versioning with changesets: each user-visible change gets a `.changeset/*.md` file
(`pnpm changeset`); `pnpm release` builds and publishes. Not published yet — npm org
`@pr-atlas` still has to be created by the owner.
