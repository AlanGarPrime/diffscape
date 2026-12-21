// Node entry: HTML and Mermaid rendering. Browsers import "@pr-atlas/render/viewer" instead.
export { renderHtml, computeLinks, type RenderHtmlOptions } from "./html.js";
export { renderMermaid, renderMermaidMarkdown, type MermaidOptions } from "./mermaid.js";
export type { FileLinks, ViewData } from "./model.js";
