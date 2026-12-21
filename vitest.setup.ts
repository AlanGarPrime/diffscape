import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Builds packages/render/dist/viewer.bundle.js before the tests, with the same settings as
 * the package's "bundle" script, so `pnpm test` works without `pnpm build`.
 */
export default async function setup(): Promise<void> {
  const render = new URL("./packages/render/", import.meta.url);
  // esbuild is a dev dependency of the render package, not of the root.
  const requireFromRender = createRequire(new URL("package.json", render));
  const module = (await import(pathToFileURL(requireFromRender.resolve("esbuild")).href)) as {
    build?: typeof import("esbuild").build;
    default?: { build: typeof import("esbuild").build };
  };
  const build = module.build ?? module.default!.build;
  await build({
    entryPoints: [fileURLToPath(new URL("src/viewer/standalone.ts", render))],
    outfile: fileURLToPath(new URL("dist/viewer.bundle.js", render)),
    bundle: true,
    format: "iife",
    minify: true,
    target: "es2022",
    logLevel: "warning",
  });
}
