import { upsertIntentBlock, type PrIntent } from "@diffscape/schema";
import { encodePath, type GitHubClient } from "./client.js";

export interface PullRequestRef {
  owner: string;
  repo: string;
  number: number;
}

export interface PullRequestInfo {
  number: number;
  title: string;
  body: string;
  url: string;
  state: string;
  headSha: string;
  headRef: string;
  baseRef: string;
}

interface PullResponse {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  state: string;
  head: { sha: string; ref: string };
  base: { ref: string };
}

export async function getPullRequest(client: GitHubClient, ref: PullRequestRef): Promise<PullRequestInfo> {
  const { data } = await client.request<PullResponse>("GET", pullPath(ref));
  return pullInfo(data);
}

/** The open pull request whose head is `branch` in the same repository, if there is one. */
export async function findOpenPullRequest(
  client: GitHubClient,
  repository: { owner: string; repo: string },
  branch: string,
): Promise<PullRequestInfo | undefined> {
  const { owner, repo } = repository;
  const head = encodeURIComponent(`${owner}:${branch}`);
  const { data } = await client.request<PullResponse[]>(
    "GET",
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=open&head=${head}&per_page=1`,
  );
  const [first] = data;
  return first ? pullInfo(first) : undefined;
}

function pullInfo(data: PullResponse): PullRequestInfo {
  return {
    number: data.number,
    title: data.title,
    body: data.body ?? "",
    url: data.html_url,
    state: data.state,
    headSha: data.head.sha,
    headRef: data.head.ref,
    baseRef: data.base.ref,
  };
}

export interface WriteIntentResult {
  pull: PullRequestInfo;
  /** False when the description already held exactly this block. */
  changed: boolean;
}

/**
 * Puts the intent block into the PR description, replacing an earlier one and keeping the
 * rest of the text. GitHub then sends an `edited` event, and the diffscape workflow rebuilds
 * the map with the new groups.
 */
export async function writeIntent(client: GitHubClient, ref: PullRequestRef, intent: PrIntent): Promise<WriteIntentResult> {
  const pull = await getPullRequest(client, ref);
  const body = upsertIntentBlock(pull.body, intent);
  if (body === pull.body) return { pull, changed: false };
  await client.request("PATCH", pullPath(ref), { body });
  return { pull: { ...pull, body }, changed: true };
}

export interface CompareUrlOptions {
  owner: string;
  repo: string;
  /** Target branch name, e.g. `main`. */
  base: string;
  /** Branch with the changes; must be pushed. */
  head: string;
  /** Description to prefill. */
  body?: string;
  /** Web root; $GITHUB_SERVER_URL on GitHub Enterprise. Default https://github.com. */
  serverUrl?: string;
}

/** Link to GitHub's "open a pull request" page with the description already filled in. */
export function compareUrl(options: CompareUrlOptions): string {
  const server = (options.serverUrl ?? "https://github.com").replace(/\/+$/, "");
  const repo = `${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}`;
  // encodeURIComponent rather than URLSearchParams: spaces become %20, not `+`.
  const body = options.body === undefined ? "" : `&body=${encodeURIComponent(options.body)}`;
  return `${server}/${repo}/compare/${encodePath(options.base)}...${encodePath(options.head)}?expand=1${body}`;
}

function pullPath(ref: PullRequestRef): string {
  return `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/pulls/${ref.number}`;
}
