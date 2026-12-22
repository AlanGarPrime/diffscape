#!/usr/bin/env node
// Removes every package's build output. `tsc -b --clean` forgets files whose source was moved
// or deleted, and those would be published to npm.
import { readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const packages = new URL("../packages/", import.meta.url);
for (const name of readdirSync(packages)) {
  for (const path of ["dist", "tsconfig.tsbuildinfo"]) {
    rmSync(fileURLToPath(new URL(`${name}/${path}`, packages)), { recursive: true, force: true });
  }
}
