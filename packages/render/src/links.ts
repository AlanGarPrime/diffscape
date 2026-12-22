import type { FileStatus, PrMap } from "@diffscape/core";
import type { FileLinks } from "./model.js";
import { sha256 } from "./sha256.js";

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

function isChange(status: FileStatus): boolean {
  return status === "added" || status === "modified" || status === "deleted" || status === "renamed";
}
