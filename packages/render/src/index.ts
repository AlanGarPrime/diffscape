// Node entry: HTML and Mermaid rendering. Browsers import "@diffscape/render/viewer" instead.
export { renderHtml, type RenderHtmlOptions } from "./html.js";
export { renderMermaid, renderMermaidMarkdown, type MermaidOptions } from "./mermaid.js";
export { renderSummaryMarkdown, type SummaryOptions } from "./summary.js";
export { renderBrief } from "./brief.js";
export { renderModuleReport } from "./modules.js";
export type { ViewData } from "./model.js";
