export * from "./schema.js";
export {
  IntentBlockError,
  applyIntent,
  applyIntentData,
  countIntentBlocks,
  encodeIntentBlock,
  extractIntentBlock,
  parseIntent,
  upsertIntentBlock,
  type IntentBlockOptions,
} from "./intent-block.js";
export { checkIntent, type IntentCheck } from "./intent-check.js";
export { Git, GitError } from "./git.js";
export { buildPrMap, type BuildPrMapOptions } from "./pr-map.js";
export { buildProjectIndex, type BuildProjectIndexOptions } from "./graph.js";
export { parseRemote } from "./remote.js";
export {
  MODULES_DIR,
  ModuleFileError,
  ModuleIndex,
  globToRegExp,
  isModuleFile,
  loadModules,
  moduleSummary,
  parseModuleFile,
  type ModuleDefinition,
  type ModuleMatch,
  type ModuleSet,
} from "./modules.js";
export { buildModuleReport, type BuildModuleReportOptions, type ModuleReport } from "./module-report.js";
export { languageOf } from "./typescript/analyze.js";
