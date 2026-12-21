# pr-atlas

Change maps for reviewing large, AI-written pull requests.

pr-atlas attaches an interactive **change map** to every pull request: a horizontal tree
of the file structure that shows only the affected paths, the dependency links between
them, which exported symbols changed, which unchanged files are indirectly affected, and
a suggested review order grouped by intent.

> **Status: pre-alpha (stage 3).** For TypeScript/JavaScript projects on GitHub: a GitHub
> Action maps every pull request — a comment with a preview, a Checks summary and an
> interactive HTML map. The Claude Code skills come next. See [docs/design.md](docs/design.md)
> for the design and the roadmap.

## Add it to a GitHub repository

Copy [templates/github/pr-atlas.yml](templates/github/pr-atlas.yml) to
`.github/workflows/pr-atlas.yml`. On every pull request it:

- builds the change map of the PR (with the review order from its description, if any);
- uploads the interactive map as an HTML artifact;
- posts one comment (updated on every push) with the numbers, exported API changes and a
  Mermaid preview;
- adds a `pr-atlas` check with the same summary and notes on files whose API changed;
- stores the map as `prs/<number>.json` in a `pr-atlas-data` branch, for the browser
  extension.

Pull requests from forks get a read-only token: the map is built and uploaded, nothing is
posted.

The template uses `AlanGarPrime/pr-atlas@v0`, which follows the latest 0.x release. Pin a full
version such as `@v0.1.0` to change only when you decide to; changes are listed in each
package's `CHANGELOG.md`.

## Run it locally

```sh
# from the repository you want to inspect
node /path/to/pr-atlas/packages/cli/dist/cli.js pr --base main --head my-branch --out map.json --html map.html

# a Mermaid preview for a PR comment, from an existing map
node /path/to/pr-atlas/packages/cli/dist/cli.js render map.json --out map.html --mermaid preview.md
```

## How it will fit together

- **CLI** (`pr-atlas`) builds the dependency graph and the change map deterministically —
  no AI involved in what links to what.
- **Claude Code plugin** with skills that call the CLI and add the semantic layer
  (groups of changes, review order) to the pull request description.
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
| `@pr-atlas/core` | [packages/core](packages/core) | Data contracts and analysis engine |
| `@pr-atlas/render` | [packages/render](packages/render) | HTML page, browser viewer, Mermaid preview, summary |
| `@pr-atlas/github` | [packages/github](packages/github) | Pull request events, publishing to GitHub |
| `pr-atlas` | [packages/cli](packages/cli) | Command-line interface |

## License

[MIT](LICENSE)
