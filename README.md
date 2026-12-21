# pr-atlas

Change maps for reviewing large, AI-written pull requests.

pr-atlas attaches an interactive **change map** to every pull request: a horizontal tree
of the file structure that shows only the affected paths, the dependency links between
them, which exported symbols changed, which unchanged files are indirectly affected, and
a suggested review order grouped by intent.

> **Status: pre-alpha (stage 2).** For TypeScript/JavaScript projects `pr-atlas pr` builds
> the change map of a branch and `--html` turns it into an interactive page; CI and the
> Claude Code skills come next. See [docs/design.md](docs/design.md) for the design and the
> roadmap.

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
| `@pr-atlas/render` | [packages/render](packages/render) | HTML page, browser viewer, Mermaid preview |
| `pr-atlas` | [packages/cli](packages/cli) | Command-line interface |

## License

[MIT](LICENSE)
