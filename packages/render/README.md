# @diffscape/render

Shows change maps. Two entry points:

- `@diffscape/render` (Node.js): `renderHtml` (one self-contained page), `renderMermaid`,
  `renderSummaryMarkdown`, `renderBrief`.
- `@diffscape/render/viewer` (browsers, no framework, no dependencies at run time):

```ts
import { loadPrMap, mountChangeMap } from "@diffscape/render/viewer";
const map = await loadPrMap({ owner: "acme", repo: "app", number: 42 });
const view = mountChangeMap(document.getElementById("map")!, { map, theme: "auto" });
view.destroy();
```

For React use `@diffscape/react`.

Part of [diffscape](https://github.com/AlanGarPrime/diffscape): change maps for reviewing large, AI-written pull requests.
Pre-1.0: minor versions may change the API; see the changelog.
