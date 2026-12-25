# diffscape

Change maps for reviewing large, AI-written pull requests.

diffscape attaches an interactive **change map** to every pull request: a horizontal tree
of the file structure that shows only the affected paths, the dependency links between
them, which exported symbols changed, which unchanged files are indirectly affected, and
a suggested review order grouped by intent.

> **Status: pre-alpha (stage 4).** For TypeScript/JavaScript and C# (.NET, Unity) projects on GitHub: a GitHub
> Action maps every pull request — a comment with a preview, a Checks summary and an
> interactive HTML map — and Claude Code skills describe the project's modules and add the
> review order. See [docs/design.md](docs/design.md) for the design and the roadmap.

## Add it to a GitHub repository

Copy [templates/github/diffscape.yml](templates/github/diffscape.yml) to
`.github/workflows/diffscape.yml`. On every pull request it:

- builds the change map of the PR (with the review order from its description, if any);
- uploads the interactive map as an HTML artifact;
- posts one comment (updated on every push) with the numbers, exported API changes and a
  Mermaid preview;
- adds a `diffscape` check with the same summary and notes on files whose API changed;
- stores the map as `prs/<number>.json` in a `diffscape-data` branch, for the browser
  extension.

Pull requests from forks get a read-only token: the map is built and uploaded, nothing is
posted.

The template uses `AlanGarPrime/diffscape@v0`, which follows the latest 0.x release. Pin a full
version such as `@v0.1.0` to change only when you decide to; changes are listed in each
package's `CHANGELOG.md`.

## Add the review order with Claude Code

The map says *what* changed and what depends on it. The `diffscape:pr` skill adds *why* and
*in which order*: Claude reads the PR, splits it into review groups (for example "1. Engine
API, 2. Panels that use it, 3. Lockfile"), and puts them into the PR description as a hidden
block. The workflow above then shows the groups on the map and the review order in its comment.

Install the plugin once (Claude Code 2.1.275 or later; needs Node.js 24+ and pnpm, which
build the CLI on first use):

```text
/plugin install diffscape --marketplace AlanGarPrime/diffscape
```

Then, on the branch of a pull request (or before opening one):

```text
/diffscape:pr
```

It writes the block into the PR description when a token is available (`GITHUB_TOKEN`,
`GH_TOKEN` or a signed-in GitHub CLI). Without one it gives you the block to paste, or a link
that opens a new pull request with the description filled in. A skill that creates pull
requests can call `/diffscape:pr --block` and put the block into the description itself.

## Describe the modules

Maps get more useful when the repository says what its parts are. `/diffscape:init` (once per
repository) adds the workflow and writes one Markdown file per module into
`.diffscape/modules/`: which paths belong to it, what it is for, and what a reviewer of a
change there must keep in mind. Every file on a map then carries its module, the PR comment
lists the changed modules and new dependencies between modules, and `/diffscape:pr` uses the
descriptions in its review groups. `/diffscape:describe` updates them when the structure
changes; `diffscape modules` checks them and lists files no module claims.

## Run it locally

```sh
# from the repository you want to inspect
node /path/to/diffscape/packages/cli/dist/cli.js pr --base main --head my-branch --out map.json --html map.html

# a Mermaid preview for a PR comment, from an existing map
node /path/to/diffscape/packages/cli/dist/cli.js render map.json --out map.html --mermaid preview.md

# review groups: check them against the PR, then print the block for its description
node /path/to/diffscape/packages/cli/dist/cli.js intent check intent.json --base origin/main
node /path/to/diffscape/packages/cli/dist/cli.js intent block intent.json --base origin/main
```

## How it fits together

- **CLI** (`diffscape`) builds the dependency graph and the change map deterministically —
  no AI involved in what links to what.
- **Claude Code plugin** with skills that call the CLI and add the semantic layer
  (groups of changes, review order) to the pull request description. This repository is the
  plugin and its marketplace.
- **GitHub Action** that builds the map for every PR, stores it, and posts a comment with a
  preview and a link to the interactive map.
- **Viewers** built on one renderer: a single-file HTML map, a Chrome/Edge extension and a
  React component.

## Development

Requires Node.js 24+ and pnpm.

```sh
pnpm install
pnpm build   # tsc -b over all packages + the viewer bundle
pnpm test    # vitest
```

| Package | Path | Purpose |
| --- | --- | --- |
| `@diffscape/schema` | [packages/schema](packages/schema) | The map as data: types, checks, answers for viewers; no dependencies |
| `@diffscape/core` | [packages/core](packages/core) | Analysis engine |
| `@diffscape/render` | [packages/render](packages/render) | HTML page, browser viewer, Mermaid preview, summary |
| `@diffscape/react` | [packages/react](packages/react) | React component and loader for published maps |
| `@diffscape/github` | [packages/github](packages/github) | Pull request events, publishing to GitHub |
| `diffscape` | [packages/cli](packages/cli) | Command-line interface |
| Claude Code plugin | [.claude-plugin](.claude-plugin), [skills](skills), [scripts/diffscape.mjs](scripts/diffscape.mjs) | Skills and the launcher they run |

## License

[MIT](LICENSE)
