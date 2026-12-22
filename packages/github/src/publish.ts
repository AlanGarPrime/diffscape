import { changedExports, mapStats, reviewSignals, statsLine, usersOf, type PrMap } from "@diffscape/schema";
import { renderSummaryMarkdown } from "@diffscape/render";
import { removeOldMaps } from "./cleanup.js";
import { GitHubError, encodePath, type GitHubClient } from "./client.js";

/** Hidden marker that identifies diffscape's own comment, so it is updated instead of repeated. */
export const COMMENT_MARKER = "<!-- diffscape:comment -->";
export const DEFAULT_DATA_BRANCH = "diffscape-data";
const CHECK_NAME = "diffscape";
/** GitHub limits comment bodies and check-run summaries to 65 536 characters. */
const MAX_TEXT = 65_000;
const MAX_ANNOTATIONS = 50;

export interface PublishTarget {
  owner: string;
  repo: string;
  number: number;
  headSha: string;
}

export interface PublishOptions {
  /** Link to the interactive map (e.g. the uploaded HTML artifact). */
  mapUrl?: string;
  /** Post or update the PR comment. Default true. */
  comment?: boolean;
  /** Create a check run. Default true. */
  check?: boolean;
  /** Branch for `prs/<number>.json`; false to skip. Default "diffscape-data". */
  dataBranch?: string | false;
  /** Also remove maps of pull requests closed this many days ago; 0 (default) keeps all. */
  keepDays?: number;
  toolVersion: string;
}

export interface PublishReport {
  data?: { branch: string; path: string; createdBranch: boolean };
  check?: { id: number; url: string };
  comment?: { id: number; url: string; action: "created" | "updated" };
  /** Old maps removed from the data branch, by PR number. */
  removed?: number[];
  /** Problems that did not affect this pull request's results. */
  warnings: string[];
  /** Steps that failed; the others were still attempted. */
  errors: string[];
}

/**
 * Publishes a PR map: the JSON in the data branch (for the extension and embedded viewers),
 * a check run with a summary and annotations, and one comment that is updated on every push.
 */
export async function publishMap(
  client: GitHubClient,
  map: PrMap,
  target: PublishTarget,
  options: PublishOptions,
): Promise<PublishReport> {
  const report: PublishReport = { warnings: [], errors: [] };
  const step = async (name: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      report.errors.push(`${name}: ${(error as Error).message}`);
    }
  };

  const branch = options.dataBranch ?? DEFAULT_DATA_BRANCH;
  if (branch !== false) {
    await step("data branch", async () => {
      const path = `prs/${target.number}.json`;
      const { createdBranch } = await writeDataFile(
        client,
        target,
        branch,
        path,
        `${JSON.stringify(map)}\n`,
        `Change map of #${target.number} at ${target.headSha.slice(0, 7)}`,
      );
      report.data = { branch, path, createdBranch };
    });
  }
  if (options.check !== false) {
    await step("check run", async () => {
      report.check = await upsertCheckRun(client, target, checkRunPayload(map, target, options));
    });
  }
  if (options.comment !== false) {
    await step("comment", async () => {
      report.comment = await upsertComment(client, target, commentBody(map, options));
    });
  }
  if (branch !== false && report.data && options.keepDays) {
    try {
      report.removed = await removeOldMaps(client, { owner: target.owner, repo: target.repo, branch, keepDays: options.keepDays });
    } catch (error) {
      report.warnings.push(`removing old maps: ${(error as Error).message}`);
    }
  }
  return report;
}

/** The PR comment: marker, summary, footer. */
export function commentBody(map: PrMap, options: Pick<PublishOptions, "mapUrl" | "toolVersion">): string {
  const footer = `<sub>Updated for ${map.head.sha.slice(0, 7)} by diffscape ${options.toolVersion}.</sub>`;
  const summary = renderSummaryMarkdown(map, options.mapUrl ? { mapUrl: options.mapUrl } : {});
  return clip(`${COMMENT_MARKER}\n${summary}\n${footer}\n`);
}

export interface CheckAnnotation {
  path: string;
  start_line: number;
  end_line: number;
  annotation_level: "notice" | "warning" | "failure";
  title: string;
  message: string;
}

/** Body of `POST /repos/{owner}/{repo}/check-runs`. Informational: the conclusion is neutral. */
export function checkRunPayload(
  map: PrMap,
  target: PublishTarget,
  options: Pick<PublishOptions, "mapUrl">,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: CHECK_NAME,
    head_sha: target.headSha,
    status: "completed",
    conclusion: "neutral",
    output: {
      title: statsLine(mapStats(map)),
      summary: clip(renderSummaryMarkdown(map, options.mapUrl ? { mapUrl: options.mapUrl } : {})),
      annotations: annotations(map),
    },
  };
  if (options.mapUrl?.startsWith("https://")) payload["details_url"] = options.mapUrl;
  return payload;
}

/** File-level notes in the diff: likely mistakes, the author's notes, exported API changes, new dependencies. */
export function annotations(map: PrMap): CheckAnnotation[] {
  const notes: CheckAnnotation[] = [];
  const add = (path: string, level: CheckAnnotation["annotation_level"], title: string, message: string): void => {
    notes.push({ path, start_line: 1, end_line: 1, annotation_level: level, title, message });
  };
  // GitHub cannot show annotations on files that are gone.
  const present = new Set(map.files.filter((file) => file.status !== "deleted").map((file) => file.path));
  for (const signal of reviewSignals(map)) {
    if (signal.level === "risk" && present.has(signal.path)) add(signal.path, "warning", signal.title, signal.text);
  }
  for (const file of map.files) if (file.note && present.has(file.path)) add(file.path, "notice", "Read closely", file.note);
  for (const file of map.files) {
    if (file.status === "deleted") continue;
    const changed = changedExports(file);
    if (changed.length === 0) continue;
    const users = usersOf(map, file.path).length;
    const symbols = changed.map((symbol) => `${symbol.name} (${symbol.status})`).join(", ");
    notes.push({
      path: file.path,
      start_line: 1,
      end_line: 1,
      annotation_level: "notice",
      title: "Exported API changed",
      message: `${symbols}.${users ? ` ${users === 1 ? "1 file on the map uses" : `${users} files on the map use`} it — review them too.` : ""}`,
    });
  }
  const newDependencies = new Map<string, string[]>();
  for (const edge of map.edges) {
    if (edge.change !== "added") continue;
    const list = newDependencies.get(edge.from);
    if (list) list.push(edge.to);
    else newDependencies.set(edge.from, [edge.to]);
  }
  for (const [path, targets] of newDependencies) {
    notes.push({
      path,
      start_line: 1,
      end_line: 1,
      annotation_level: "notice",
      title: targets.length === 1 ? "New dependency" : "New dependencies",
      message: `Now imports ${targets.join(", ")}.`,
    });
  }
  return notes.slice(0, MAX_ANNOTATIONS);
}

/**
 * Updates this commit's diffscape check run if there is one (a PR edit reruns the workflow on
 * the same commit), otherwise creates it.
 */
async function upsertCheckRun(
  client: GitHubClient,
  target: PublishTarget,
  payload: Record<string, unknown>,
): Promise<{ id: number; url: string }> {
  const repo = `/repos/${target.owner}/${target.repo}`;
  const { data } = await client.request<{ check_runs?: { id: number }[] }>(
    "GET",
    `${repo}/commits/${target.headSha}/check-runs?check_name=${encodeURIComponent(CHECK_NAME)}&per_page=1`,
  );
  const existing = data.check_runs?.[0];
  const { head_sha: _sha, ...update } = payload;
  const result = existing
    ? await client.request<{ id: number; html_url: string }>("PATCH", `${repo}/check-runs/${existing.id}`, update)
    : await client.request<{ id: number; html_url: string }>("POST", `${repo}/check-runs`, payload);
  return { id: result.data.id, url: result.data.html_url };
}

async function upsertComment(
  client: GitHubClient,
  target: PublishTarget,
  body: string,
): Promise<{ id: number; url: string; action: "created" | "updated" }> {
  const base = `/repos/${target.owner}/${target.repo}/issues`;
  for (let page = 1; page <= 20; page++) {
    const { data } = await client.request<{ id: number; body?: string }[]>(
      "GET",
      `${base}/${target.number}/comments?per_page=100&page=${page}`,
    );
    const existing = data.find((comment) => comment.body?.includes(COMMENT_MARKER));
    if (existing) {
      const updated = await client.request<{ id: number; html_url: string }>("PATCH", `${base}/comments/${existing.id}`, { body });
      return { id: updated.data.id, url: updated.data.html_url, action: "updated" };
    }
    if (data.length < 100) break;
  }
  const created = await client.request<{ id: number; html_url: string }>("POST", `${base}/${target.number}/comments`, { body });
  return { id: created.data.id, url: created.data.html_url, action: "created" };
}

const DATA_README = [
  "# diffscape data",
  "",
  "Change maps of pull requests, written by the diffscape GitHub Action: one JSON file per pull",
  "request in `prs/`. Read by the diffscape browser extension and embedded viewers.",
  "",
  "This branch has no code and is never merged.",
  "",
].join("\n");

/** Writes one file to the data branch through the contents API, creating the branch if needed. */
async function writeDataFile(
  client: GitHubClient,
  target: PublishTarget,
  branch: string,
  path: string,
  content: string,
  message: string,
): Promise<{ createdBranch: boolean }> {
  const repo = `/repos/${target.owner}/${target.repo}`;
  const ref = await client.request("GET", `${repo}/git/ref/heads/${encodePath(branch)}`, undefined, [404]);
  let createdBranch = false;
  if (ref.status === 404) {
    // An orphan branch: no history shared with the code.
    const tree = await client.request<{ sha: string }>("POST", `${repo}/git/trees`, {
      tree: [{ path: "README.md", mode: "100644", type: "blob", content: DATA_README }],
    });
    const commit = await client.request<{ sha: string }>("POST", `${repo}/git/commits`, {
      message: "Start the diffscape data branch",
      tree: tree.data.sha,
      parents: [],
    });
    // 422: another run created it a moment ago — fine.
    const created = await client.request("POST", `${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.data.sha }, [422]);
    createdBranch = created.status === 201;
  }

  const encoded = Buffer.from(content, "utf8").toString("base64");
  const url = `${repo}/contents/${encodePath(path)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await client.request<{ sha: string }>("GET", `${url}?ref=${encodeURIComponent(branch)}`, undefined, [404]);
    const put = await client.request(
      "PUT",
      url,
      { message, content: encoded, branch, ...(existing.status === 200 ? { sha: existing.data.sha } : {}) },
      // Another run wrote the branch in between: read the new sha and try again.
      [409, 422],
    );
    if (put.status === 200 || put.status === 201) return { createdBranch };
  }
  throw new GitHubError(`Could not write ${path} to ${branch}: it kept changing under us`, 409);
}

function clip(text: string): string {
  return text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT)}\n\n…(shortened)\n`;
}
