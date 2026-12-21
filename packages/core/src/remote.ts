import type { PrMap } from "./schema.js";

const REMOTE_RE = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[/:](.+?)(?:\.git)?\/?$/i;

/** Provider, owner and repository name from a git remote URL (SSH or HTTPS). */
export function parseRemote(url: string | undefined): PrMap["repo"] {
  if (!url) return { provider: "local" };
  // A remote that is a folder on disk: keep the local path out of the map.
  if (/^([a-z]:[\\/]|[\\/.~]|file:)/i.test(url.trim())) return { provider: "local" };
  const match = REMOTE_RE.exec(url.trim());
  if (!match) return { provider: "local" };
  const host = (match[1] ?? "").toLowerCase();
  const segments = (match[2] ?? "").split("/").filter(Boolean);
  const name = segments.pop();
  const owner = segments.join("/");
  const provider = host.includes("github")
    ? "github"
    : host.includes("gitlab")
      ? "gitlab"
      : host.includes("bitbucket")
        ? "bitbucket"
        : "local";
  const repo: PrMap["repo"] = { provider };
  if (owner) repo.owner = owner;
  if (name) repo.name = name;
  return repo;
}
