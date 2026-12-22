# @diffscape/github

The GitHub side of diffscape: reads `pull_request` events, publishes a map (data branch, check
run, comment) and reads and writes the intent block of pull request descriptions. Plain
`fetch`, no Octokit. Most projects want the GitHub Action or the `diffscape` CLI instead.

Part of [diffscape](https://github.com/AlanGarPrime/diffscape): change maps for reviewing large, AI-written pull requests.
Pre-1.0: minor versions may change the API; see the changelog.
