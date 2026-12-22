import { readFile } from "node:fs/promises";
import type { PrMap } from "@diffscape/core";
import { computeLinks } from "./links.js";
import type { ViewData } from "./model.js";

export interface RenderHtmlOptions {
  /** Page and header title. Default: built from the repository and the PR. */
  title?: string;
  /** Viewer script to inline. Default: the bundled viewer (dist/viewer.bundle.js). */
  viewerScript?: string;
}

/**
 * A self-contained HTML page with the interactive map: viewer script and data inlined,
 * no network access needed. Opens from disk, a CI artifact or any static host.
 */
export async function renderHtml(map: PrMap, options: RenderHtmlOptions = {}): Promise<string> {
  const script = options.viewerScript ?? (await readViewerBundle());
  const data: ViewData = { map, links: computeLinks(map) };
  if (options.title) data.title = options.title;

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="generator" content="diffscape">',
    `<title>${escapeHtml(options.title ?? pageTitle(map))}</title>`,
    "<style>html,body{margin:0;height:100%}#app{height:100vh}</style>",
    "</head>",
    "<body>",
    '<div id="app"></div>',
    "<noscript>This change map needs JavaScript.</noscript>",
    `<script type="application/json" id="diffscape-data">${jsonForScript(data)}</script>`,
    `<script>${script.replace(/<\/(script)/gi, "<\\/$1")}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** dist/viewer.bundle.js — next to this file when built, one level up when run from sources (tests). */
async function readViewerBundle(): Promise<string> {
  for (const candidate of ["./viewer.bundle.js", "../dist/viewer.bundle.js"]) {
    try {
      return await readFile(new URL(candidate, import.meta.url), "utf8");
    } catch {
      // try the next location
    }
  }
  throw new Error("Viewer bundle not found (dist/viewer.bundle.js); run `pnpm build` in diffscape");
}

function pageTitle(map: PrMap): string {
  const what = map.pr ? `PR #${map.pr.number}` : `${map.head.ref ?? map.head.sha.slice(0, 7)}`;
  return `${what}${map.repo.name ? ` · ${map.repo.name}` : ""} · change map`;
}

/** JSON that is safe inside a <script> element: no "</script>", no "<!--". */
function jsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
