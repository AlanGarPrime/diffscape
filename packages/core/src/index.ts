// The map's types and queries come along, so analysis code needs one import.
export * from "@diffscape/schema";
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
  type ModuleMatch,
  type ModuleSet,
} from "./modules.js";
export { buildModuleReport, type BuildModuleReportOptions } from "./module-report.js";
export { languageOf } from "./typescript/analyze.js";
