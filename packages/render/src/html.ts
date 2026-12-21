import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { FileStatus, PrMap } from "@pr-atlas/core";
import type { FileLinks, ViewData } from "./model.js";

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
    '<meta name="generator" content="pr-atlas">',
    `<title>${escapeHtml(options.title ?? pageTitle(map))}</title>`,
    "<style>html,body{margin:0;height:100%}#app{height:100vh}</style>",
    "</head>",
    "<body>",
    '<div id="app"></div>',
    "<noscript>This change map needs JavaScript.</noscript>",
    `<script type="application/json" id="pr-atlas-data">${jsonForScript(data)}</script>`,
    `<script>${script.replace(/<\/(script)/gi, "<\\/$1")}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** Links to each file's diff in the pull request and to the file itself, when the host is known. */
export function computeLinks(map: PrMap): Record<string, FileLinks> {
  const { provider, owner, name } = map.repo;
  if (!owner || !name || provider === "local") return {};
  const links: Record<string, FileLinks> = {};
  for (const file of map.files) {
    const sha = file.status === "deleted" ? map.base.sha : map.head.sha;
    const path = file.path.split("/").map(encodeURIComponent).join("/");
    const changed = isChange(file.status);
    const entry: FileLinks = {};
    if (provider === "github") {
      entry.file = `https://github.com/${owner}/${name}/blob/${sha}/${path}`;
      // GitHub anchors each file of a PR diff as "diff-" + SHA-256 of its path.
      if (map.pr && changed) entry.diff = `https://github.com/${owner}/${name}/pull/${map.pr.number}/files#diff-${sha256(file.path)}`;
    } else if (provider === "gitlab") {
      entry.file = `https://gitlab.com/${owner}/${name}/-/blob/${sha}/${path}`;
      if (map.pr && changed) entry.diff = `https://gitlab.com/${owner}/${name}/-/merge_requests/${map.pr.number}/diffs`;
    } else {
      entry.file = `https://bitbucket.org/${owner}/${name}/src/${sha}/${path}`;
      if (map.pr && changed) entry.diff = `https://bitbucket.org/${owner}/${name}/pull-requests/${map.pr.number}/diff#chg-${path}`;
    }
    links[file.path] = entry;
  }
  return links;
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
  throw new Error("Viewer bundle not found (dist/viewer.bundle.js); run `pnpm build` in pr-atlas");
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

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function isChange(status: FileStatus): boolean {
  return status === "added" || status === "modified" || status === "deleted" || status === "renamed";
}
