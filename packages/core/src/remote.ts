import type { PrMap } from "@diffscape/schema";

const PUBLIC_HOSTS = new Set(["github.com", "ssh.github.com", "gitlab.com", "altssh.gitlab.com", "bitbucket.org", "altssh.bitbucket.org"]);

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
  const provider = host.includes("github")
    ? "github"
    : host.includes("gitlab")
      ? "gitlab"
      : host.includes("bitbucket")
        ? "bitbucket"
        : "local";
  const selfHosted = provider !== "local" && host.includes(".") && !PUBLIC_HOSTS.has(host);
  // Bitbucket Server clones over https from /scm/<project>/<repo>.
  if (selfHosted && provider === "bitbucket" && segments[0] === "scm") segments.shift();
  const owner = segments.join("/");
  const repo: PrMap["repo"] = { provider };
  if (owner) repo.owner = owner;
  if (name) repo.name = name;
  if (selfHosted) {
    // The port of an https address belongs to the web server too; an SSH port does not.
    const web = /^(https?):\/\/(?:[^@/]+@)?[^/:]+(:\d+)?/i.exec(url.trim());
    repo.webUrl = `${web?.[1]?.toLowerCase() ?? "https"}://${host}${web?.[2] ?? ""}`;
  }
  return repo;
}
