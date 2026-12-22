import { isChanged } from "./queries.js";
import { sha256 } from "./sha256.js";
import type { PrMap } from "./types.js";

/** Links shown for a file in a viewer. */
export interface FileLinks {
  /** The file's diff in the pull request. */
  diff?: string;
  /** The file at the compared commit. */
  file?: string;
}

const PUBLIC_ROOT = { github: "https://github.com", gitlab: "https://gitlab.com", bitbucket: "https://bitbucket.org" };

/** Links to each file's diff in the pull request and to the file itself, when the host is known. */
export function computeLinks(map: PrMap): Record<string, FileLinks> {
  const { provider, owner, name } = map.repo;
  if (!owner || !name || provider === "local") return {};
  const links: Record<string, FileLinks> = {};
  const { webUrl } = map.repo;
  const root = `${webUrl ?? PUBLIC_ROOT[provider]}/${owner}/${name}`;
  for (const file of map.files) {
    const sha = file.status === "deleted" ? map.base.sha : map.head.sha;
    const path = file.path.split("/").map(encodeURIComponent).join("/");
    const changed = isChanged(file.status);
    const entry: FileLinks = {};
    if (provider === "github") {
      entry.file = `${root}/blob/${sha}/${path}`;
      // GitHub anchors each file of a PR diff as "diff-" + SHA-256 of its path.
      if (map.pr && changed) entry.diff = `${root}/pull/${map.pr.number}/files#diff-${sha256(file.path)}`;
    } else if (provider === "gitlab") {
      entry.file = `${root}/-/blob/${sha}/${path}`;
      if (map.pr && changed) entry.diff = `${root}/-/merge_requests/${map.pr.number}/diffs`;
    } else if (webUrl) {
      // Bitbucket Server and Data Center lay their addresses out differently from bitbucket.org.
      const server = `${webUrl}/projects/${owner}/repos/${name}`;
      entry.file = `${server}/browse/${path}?at=${sha}`;
      if (map.pr && changed) entry.diff = `${server}/pull-requests/${map.pr.number}/diff#${path}`;
    } else {
      entry.file = `${root}/src/${sha}/${path}`;
      if (map.pr && changed) entry.diff = `${root}/pull-requests/${map.pr.number}/diff#chg-${path}`;
    }
    links[file.path] = entry;
  }
  return links;
}
