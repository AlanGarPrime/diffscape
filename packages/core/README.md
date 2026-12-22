# @diffscape/core

Data contracts and analysis engine: the types of the change map (`PrMap`), `buildPrMap` and
`buildProjectIndex` (TypeScript and JavaScript, read from git), the intent block of pull
request descriptions and the module descriptions. Runs in Node.js; browsers use its types only.

```ts
import { buildPrMap } from "@diffscape/core";
const map = await buildPrMap({ cwd: ".", base: "origin/main", toolVersion: "my-tool" });
```

Part of [diffscape](https://github.com/AlanGarPrime/diffscape): change maps for reviewing large, AI-written pull requests.
Pre-1.0: minor versions may change the API; see the changelog.
