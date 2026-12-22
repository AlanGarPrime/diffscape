# diffscape for React

The interactive diffscape change map as a React component, for example as a "Review" tab of a
project-management system.

```tsx
import { ChangeMap, usePrMap } from "@diffscape/react";

export function ReviewTab({ number }: { number: number }) {
  const { status, map, error, reload } = usePrMap({ owner: "acme", repo: "app", number });
  if (status === "loading") return <p>Loading…</p>;
  if (status === "error") return <p role="alert">{error.message} <button onClick={reload}>Retry</button></p>;
  return <ChangeMap map={map} theme="auto" style={{ height: 720 }} />;
}
```

- `usePrMap` reads `prs/<number>.json` from the `diffscape-data` branch the GitHub Action writes.
  Public repositories need no token.
- **Private repositories:** never ship a shared token to the browser. Let your backend fetch the
  file with its own access and pass its address: `usePrMap({ url: "/api/change-maps/42" })`
  (`headers` for your own authentication).
- `ChangeMap` also takes a map you already have. It draws into a shadow root: your styles and
  the map's do not mix. Changing `theme` keeps the selection; a new `map` object redraws.
- React 18 or later. The component mounts in an effect, so server rendering outputs an empty box.
