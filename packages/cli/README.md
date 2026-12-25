# diffscape

Change maps for reviewing large, AI-written pull requests: which files changed, what depends
on them, which exported symbols changed and who uses them, grouped in a review order.
TypeScript, JavaScript and C# (.NET, Unity) projects. Needs Node.js 24 or later and git.

```sh
# the interactive map of your branch, as one HTML file
pnpm dlx diffscape pr --base origin/main --out map.json --html map.html

# set a repository up: module descriptions and the GitHub workflow
pnpm dlx diffscape init
```

`diffscape <command> --help` describes the commands: `pr`, `index`, `render`, `publish`,
`intent`, `init`, `modules`. The [repository](https://github.com/AlanGarPrime/diffscape) has the GitHub Action, which comments the
map on every pull request, and the Claude Code plugin, which writes the review order.
