# @diffscape/schema

The diffscape change map as data: its types, a check for maps from outside, and the answers
every viewer needs, so that each viewer only draws them. No dependencies; runs in Node.js and
in browsers.

```ts
import { changedExports, checkPrMap, reviewOrder, reviewSignals, usersOf } from "@diffscape/schema";

const map = checkPrMap(await response.json()); // throws MapFormatError
for (const group of reviewOrder(map)) console.log(group.order, group.title, group.risk, group.checks);
for (const signal of reviewSignals(map)) console.log(signal.level, signal.path, signal.text);
```

Also here: the numbers of a map (`mapStats`), links to the code host (`computeLinks`), touched
modules (`touchedModules`) and the hidden intent block of pull request descriptions
(`extractIntentBlock`, `upsertIntentBlock`, `checkIntent`).

Maps carry `schema: 1`. New fields are always optional, and readers skip what they do not
know, so older maps keep opening and newer maps open in older viewers.

Part of [diffscape](https://github.com/AlanGarPrime/diffscape): change maps for reviewing large,
AI-written pull requests. Pre-1.0: minor versions may change the API; see the changelog.
