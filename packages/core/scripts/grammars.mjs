#!/usr/bin/env node
// Copies the C# grammar into dist/grammars, with its license. The grammar's npm package also
// carries a native module with an install script; as a dependency of @diffscape/core it would
// stop `pnpm add diffscape` until the user decides about that script. Only the .wasm is needed.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const from = dirname(createRequire(import.meta.url).resolve("tree-sitter-c-sharp/package.json"));
const to = fileURLToPath(new URL("../dist/grammars/", import.meta.url));
mkdirSync(to, { recursive: true });
copyFileSync(join(from, "tree-sitter-c_sharp.wasm"), join(to, "tree-sitter-c_sharp.wasm"));
copyFileSync(join(from, "LICENSE"), join(to, "tree-sitter-c_sharp.LICENSE"));
