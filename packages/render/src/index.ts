// Node entry: HTML and Mermaid rendering. Browsers import "@diffscape/render/viewer" instead.
export { renderHtml, type RenderHtmlOptions } from "./html.js";
export { computeLinks } from "./links.js";
export { renderMermaid, renderMermaidMarkdown, type MermaidOptions } from "./mermaid.js";
export { mapStats, renderSummaryMarkdown, statsLine, type MapStats, type SummaryOptions } from "./summary.js";
export { renderBrief } from "./brief.js";
export {
  crossModuleChanges,
  renderModuleReport,
  touchedModules,
  type ModuleDependency,
  type ModuleTouch,
} from "./modules.js";
export type { FileLinks, ViewData } from "./model.js";
