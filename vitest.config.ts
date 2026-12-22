import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against workspace sources, so they do not need a build first.
    alias: {
      "@diffscape/schema": source("./packages/schema/src/index.ts"),
      "@diffscape/core": source("./packages/core/src/index.ts"),
      // Before the plain name: an alias matches prefixes, and the first match wins.
      "@diffscape/render/viewer": source("./packages/render/src/viewer/mount.ts"),
      "@diffscape/render": source("./packages/render/src/index.ts"),
      "@diffscape/github": source("./packages/github/src/index.ts"),
    },
  },
  test: {
    // Bundles the viewer once, because HTML rendering inlines it.
    globalSetup: ["./vitest.setup.ts"],
    // Tests create real git repositories in a temp folder; git is slow on Windows.
    testTimeout: 60_000,
  },
});
