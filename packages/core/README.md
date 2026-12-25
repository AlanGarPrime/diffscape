# @diffscape/core

Analysis engine: `buildPrMap` and `buildProjectIndex` (TypeScript, JavaScript and C#,
read from git) and the module descriptions. Runs in Node.js. The map's types and queries are in
`@diffscape/schema`, which browsers can use; this package re-exports them.

```ts
import { buildPrMap } from "@diffscape/core";
const map = await buildPrMap({ cwd: ".", base: "origin/main", toolVersion: "my-tool" });
```

Part of [diffscape](https://github.com/AlanGarPrime/diffscape): change maps for reviewing large, AI-written pull requests.
Pre-1.0: minor versions may change the API; see the changelog.
