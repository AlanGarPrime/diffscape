import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Tests run against workspace sources, so they do not need a build first.
    alias: {
      "@pr-atlas/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
    },
  },
  test: {
    // Tests create real git repositories in a temp folder; git is slow on Windows.
    testTimeout: 60_000,
  },
});
