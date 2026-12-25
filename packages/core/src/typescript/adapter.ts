import type { LanguageAdapter } from "../language.js";
import { LANGUAGE_BY_EXTENSION, analyzeTypeScript, isConfig } from "./analyze.js";
import { findUsages } from "./usages.js";

const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/** TypeScript and JavaScript, through the TypeScript compiler API. */
export const typescript: LanguageAdapter = {
  extensions: LANGUAGE_BY_EXTENSION,
  isConfig,
  isTest: (path) => TEST_FILE.test(path),
  testsOf(path, files) {
    const match = /^(.*)\.([cm]?[jt]sx?)$/.exec(path);
    if (!match) return [];
    return ["test", "spec"]
      .flatMap((kind) => ["ts", "tsx", "js", "jsx"].map((ext) => `${match[1]}.${kind}.${ext}`))
      .filter((name) => files.has(name));
  },
  analyze: analyzeTypeScript,
  findUsages,
};
