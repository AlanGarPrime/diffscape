const DARK = `
  color-scheme: dark;
  --bg: #0d1117; --fg: #e6edf3; --muted: #9198a1; --border: #3d444d; --panel: #151b23;
  --added: #3fb950; --added-bg: #12261e; --modified: #4493f8; --modified-bg: #121d2f;
  --deleted: #f85149; --deleted-bg: #25171c; --renamed: #ab7df8; --renamed-bg: #1f1a2e;
  --impacted: #768390; --context: #4d5560; --arc: #656c76; --mixed: #db6d28;
  --api: #d29922; --api-bg: #272115; --focus: #4493f8;
  --m1: #f07b2f; --m2: #4a9fd8; --m3: #1fb58a; --m4: #e08bb8; --m5: #d9ab1c; --m6: #8fcdf2; --m7: #a99bd6; --m0: #768390;
`;

/** Styles of the viewer; injected into its shadow root, so they never leak into a host page. */
export const STYLES = `
:host { display: block; height: 100%; }
.pa {
  color-scheme: light;
  --bg: #ffffff; --fg: #1f2328; --muted: #59636e; --border: #d1d9e0; --panel: #f6f8fa;
  --added: #1a7f37; --added-bg: #dafbe1; --modified: #0969da; --modified-bg: #ddf4ff;
  --deleted: #cf222e; --deleted-bg: #ffebe9; --renamed: #8250df; --renamed-bg: #fbefff;
  --impacted: #8c959f; --context: #b7bfc7; --arc: #8c959f; --mixed: #bc4c00;
  --m1: #d55e00; --m2: #0072b2; --m3: #007a5a; --m4: #b0588a; --m5: #a07800; --m6: #2f9bd6; --m7: #6b5b95; --m0: #8c959f;
  --api: #9a6700; --api-bg: #fff8c5; --focus: #0969da;
  display: flex; flex-direction: column; height: 100%; min-height: 320px;
  background: var(--bg); color: var(--fg);
  font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
}
@media (prefers-color-scheme: dark) {
  .pa:not([data-theme="light"]) {${DARK}}
}
.pa[data-theme="dark"] {${DARK}}
.pa * { box-sizing: border-box; }
.pa-header { padding: 12px 16px 10px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 6px; }
.pa-title { font-size: 16px; font-weight: 600; margin: 0; }
.pa-meta { color: var(--muted); font-size: 12px; }
.pa-meta code { font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.pa-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.pa-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.pa-chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border: 1px solid var(--border);
  border-radius: 999px; background: var(--bg); color: var(--fg); font: inherit; font-size: 12px; }
button.pa-chip { cursor: pointer; }
button.pa-chip[aria-pressed="false"] { opacity: .45; text-decoration: line-through; }
.pa-dot { width: 10px; height: 10px; border-radius: 3px; border: 1.5px solid var(--impacted); }
.pa-dot.added { background: var(--added-bg); border-color: var(--added); }
.pa-dot.modified { background: var(--modified-bg); border-color: var(--modified); }
.pa-dot.deleted { background: var(--deleted-bg); border-color: var(--deleted); }
.pa-dot.renamed { background: var(--renamed-bg); border-color: var(--renamed); }
.pa-dot.impacted { border-style: dashed; }
.pa-dot.context { border-style: dotted; border-color: var(--context); }
.pa-modules { align-items: center; }
button.pa-chip[data-module][aria-pressed="false"] { opacity: 1; text-decoration: none; }
button.pa-chip[data-module][aria-pressed="true"] { border-color: var(--fg); background: var(--panel); font-weight: 600; }
.pa-mdot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; }
${[0, 1, 2, 3, 4, 5, 6, 7].map((n) => `.pa-mdot.m${n} { background: var(--m${n}); } .stripe.m${n} { fill: var(--m${n}); }`).join("\n")}
.pa-actions { display: flex; gap: 6px; margin-left: auto; }
.pa-button { padding: 3px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel);
  color: var(--fg); font: inherit; font-size: 12px; cursor: pointer; }
.pa-button:hover { border-color: var(--muted); }
.pa-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--muted); font-size: 12px; }
.pa-legend span { display: inline-flex; align-items: center; gap: 6px; }
.pa-legend svg { overflow: visible; }
.pa-body { flex: 1; display: flex; min-height: 0; }
.pa-canvas { flex: 1; overflow: auto; min-width: 0; }
.pa-panel { width: 440px; flex: none; overflow: auto; background: var(--panel); padding: 12px 14px; }
.pa-resize { width: 5px; flex: none; cursor: col-resize; background: var(--border); }
.pa-resize:hover { background: var(--focus); }
.pa-diff { font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; border: 1px solid var(--border);
  border-radius: 6px; overflow: auto; background: var(--bg); margin: 6px 0 10px; max-height: 70vh; }
.pa-diff table { border-collapse: collapse; min-width: 100%; }
.pa-diff td { padding: 0 8px; white-space: pre; vertical-align: top; }
.pa-diff td.num { color: var(--muted); text-align: right; user-select: none; width: 1%; padding: 0 6px; }
.pa-diff tr.add td { background: var(--added-bg); }
.pa-diff tr.del td { background: var(--deleted-bg); }
.pa-diff tr.add td.code { color: var(--fg); }
.pa-diff tr.hunk td { color: var(--muted); background: var(--panel); }
.pa-diff tr.note td { color: var(--muted); font-style: italic; }
.pa-usages { max-height: 40vh; }
.pa-usage-head { margin-top: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.pa-symbols { list-style: none; padding-left: 0; }
.pa-symbols details summary { cursor: pointer; }
.pa-symbols details[open] summary { margin-bottom: 4px; }
.pa-panel h2 { font-size: 14px; margin: 0 0 2px; word-break: break-all; }
.pa-panel h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 14px 0 6px; }
.pa-panel p { margin: 4px 0; }
.pa-panel ul, .pa-panel ol { margin: 0; padding-left: 18px; }
.pa-panel li { margin: 2px 0; overflow-wrap: anywhere; }
.pa-path { color: var(--muted); font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }
.pa-hint { color: var(--muted); }
.pa-module { margin-bottom: 2px; }
.pa-note { border-left: 3px solid var(--focus); padding: 2px 0 2px 9px; }
.pa-checks summary { cursor: pointer; color: var(--focus); }
.pa-panel .pa-signals { list-style: none; padding: 0; }
.pa-panel .pa-signals li { border-left: 3px solid var(--border); padding: 1px 0 1px 9px; margin: 6px 0; word-break: break-word; }
.pa-panel .pa-signals li.risk { border-color: var(--deleted); }
.pa-tag.risk-high { color: var(--deleted); border-color: var(--deleted); }
.pa-tag.risk-medium { color: var(--api); border-color: var(--api); }
.pa-links { display: flex; gap: 10px; margin-top: 6px; }
.pa-links a { color: var(--focus); }
.pa-link { color: var(--focus); cursor: pointer; background: none; border: 0; padding: 0; font: inherit; text-align: left; }
.pa-link:hover { text-decoration: underline; }
.pa-tag { display: inline-block; padding: 0 6px; border-radius: 999px; font-size: 11px; border: 1px solid var(--border); margin-left: 4px; }
.pa-tag.added { color: var(--added); border-color: var(--added); }
.pa-tag.modified { color: var(--modified); border-color: var(--modified); }
.pa-tag.removed, .pa-tag.deleted { color: var(--deleted); border-color: var(--deleted); }
.pa-tag.renamed { color: var(--renamed); border-color: var(--renamed); }
.pa-kind { color: var(--muted); font-size: 11px; }
.pa-group { cursor: pointer; padding: 4px 6px; border-radius: 6px; }
.pa-group:hover, .pa-group.active { background: var(--bg); }
.pa-group.active { cursor: default; }
.pa-group small { display: block; color: var(--muted); }

svg.pa-map { display: block; }
svg.pa-map text { fill: var(--fg); font-size: 12.5px; dominant-baseline: central; }
.connector { fill: none; stroke: var(--border); stroke-width: 1.25; }
.node { cursor: pointer; }
.node .box { fill: var(--bg); stroke: var(--border); stroke-width: 1.25; }
.node:hover .box { stroke: var(--muted); }
.folder .box { fill: var(--panel); }
.folder .label { font-weight: 600; }
.folder.collapsed .box { stroke-width: 1.75; stroke-dasharray: 6 2; }
.folder .hint { fill: var(--muted); font-size: 11.5px; }
.status-added .box { fill: var(--added-bg); stroke: var(--added); stroke-width: 1.75; }
.status-modified .box { fill: var(--modified-bg); stroke: var(--modified); stroke-width: 1.75; }
.status-deleted .box { fill: var(--deleted-bg); stroke: var(--deleted); stroke-width: 1.75; }
.status-deleted .label { text-decoration: line-through; }
.status-renamed .box { fill: var(--renamed-bg); stroke: var(--renamed); stroke-width: 1.75; }
.status-impacted .box { stroke: var(--impacted); stroke-dasharray: 4 3; }
.status-context .box { stroke: var(--context); stroke-dasharray: 2 3; }
svg.pa-map .status-impacted .label, svg.pa-map .status-context .label { fill: var(--muted); }
.node.selected .box { stroke: var(--focus); stroke-width: 2.5; }
svg.pa-map .add { fill: var(--added); font-size: 11.5px; }
svg.pa-map .del { fill: var(--deleted); font-size: 11.5px; }
.api rect { fill: var(--api-bg); stroke: var(--api); }
svg.pa-map .api text { fill: var(--api); font-size: 10px; font-weight: 600; }
.mark circle { fill: var(--focus); }
.mark.risk circle { fill: var(--deleted); }
svg.pa-map .mark text { fill: var(--bg); font-size: 10.5px; font-weight: 700; text-anchor: middle; }
.group-badge circle { fill: var(--fg); }
svg.pa-map .group-badge text { fill: var(--bg); font-size: 10.5px; font-weight: 700; text-anchor: middle; }
.arc { fill: none; stroke: var(--arc); stroke-width: 1.25; opacity: .85; }
.arc.added { stroke: var(--added); stroke-width: 1.75; }
.arc.removed { stroke: var(--deleted); stroke-dasharray: 5 3; }
.arc.mixed { stroke: var(--mixed); }
.arc.type-only { stroke-dasharray: 2 3; }
.mk-default path { fill: var(--arc); }
.mk-added path { fill: var(--added); }
.mk-removed path { fill: var(--deleted); }
.mk-mixed path { fill: var(--mixed); }
svg.focused .node:not(.hl) { opacity: .25; }
svg.focused .arc:not(.hl) { opacity: .06; }
svg.focused .connector { opacity: .35; }
svg.focused .arc.hl { stroke-width: 2.25; opacity: 1; }
`;
