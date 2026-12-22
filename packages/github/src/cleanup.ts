import { encodePath, type GitHubClient } from "./client.js";

export interface CleanupOptions {
  owner: string;
  repo: string;
  /** The data branch. */
  branch: string;
  /** Remove maps of pull requests closed at least this many days ago. */
  keepDays: number;
  now?: Date;
}

/** Pull requests looked up in one run; the rest waits for the next one. */
const MAX_CHECKED = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes `prs/<number>.json` of pull requests that were closed long ago, oldest numbers
 * first. The branch's git history still holds them. Returns the removed numbers.
 */
export async function removeOldMaps(client: GitHubClient, options: CleanupOptions): Promise<number[]> {
  const repo = `/repos/${options.owner}/${options.repo}`;
  const { data: entries } = await client.request<unknown>(
    "GET",
    `${repo}/contents/prs?ref=${encodeURIComponent(options.branch)}`,
    undefined,
    [404],
  );
  if (!Array.isArray(entries)) return [];
  const maps = (entries as { name: string; sha: string }[])
    .map((entry) => ({ number: Number(/^(\d+)\.json$/.exec(entry.name)?.[1]), sha: entry.sha }))
    .filter((entry) => Number.isInteger(entry.number))
    .sort((a, b) => a.number - b.number);

  const open = new Set<number>();
  for (let page = 1; page <= 10; page++) {
    const { data } = await client.request<{ number: number }[]>("GET", `${repo}/pulls?state=open&per_page=100&page=${page}`);
    for (const pull of data) open.add(pull.number);
    if (data.length < 100) break;
  }

  const limit = (options.now ?? new Date()).getTime() - options.keepDays * DAY_MS;
  const removed: number[] = [];
  for (const { number, sha } of maps.filter((entry) => !open.has(entry.number)).slice(0, MAX_CHECKED)) {
    const { status, data } = await client.request<{ closed_at?: string | null }>("GET", `${repo}/pulls/${number}`, undefined, [404]);
    if (status === 404 || !data.closed_at || Date.parse(data.closed_at) > limit) continue;
    const result = await client.request(
      "DELETE",
      `${repo}/contents/${encodePath(`prs/${number}.json`)}`,
      { message: `Remove the change map of #${number}, closed ${data.closed_at.slice(0, 10)}`, sha, branch: options.branch },
      // Changed or removed by another run in between: leave it to the next one.
      [404, 409, 422],
    );
    if (result.status === 200) removed.push(number);
  }
  return removed;
}
