/** What diffscape needs from a GitHub `pull_request` event. */
export interface PullRequestContext {
  owner: string;
  repo: string;
  number: number;
  title?: string;
  url?: string;
  /** The PR description; holds the intent block. */
  body?: string;
  baseRef: string;
  baseSha: string;
  headRef: string;
  headSha: string;
  /** The PR comes from a fork: the workflow token is read-only there. */
  fromFork: boolean;
}

export class EventError extends Error {
  override name = "EventError";
}

/**
 * Reads the payload of a `pull_request` (or `pull_request_target`) event, as found in the file
 * at $GITHUB_EVENT_PATH.
 */
export function readPullRequestEvent(payload: unknown): PullRequestContext {
  const pr = field(payload, "pull_request");
  if (!isRecord(pr)) {
    throw new EventError("Not a pull_request event: run diffscape on `pull_request` (types opened, synchronize, reopened, edited)");
  }
  const base = record(pr, "base");
  const head = record(pr, "head");
  const baseRepo = record(base, "repo");
  const owner = text(record(baseRepo, "owner"), "login");
  const repo = text(baseRepo, "name");
  const number = field(pr, "number");
  if (typeof number !== "number") throw new EventError("pull_request.number is missing");

  const context: PullRequestContext = {
    owner,
    repo,
    number,
    baseRef: text(base, "ref"),
    baseSha: text(base, "sha"),
    headRef: text(head, "ref"),
    headSha: text(head, "sha"),
    fromFork: optionalText(field(head, "repo"), "full_name") !== optionalText(baseRepo, "full_name"),
  };
  const title = optionalText(pr, "title");
  if (title !== undefined) context.title = title;
  const url = optionalText(pr, "html_url");
  if (url !== undefined) context.url = url;
  const body = optionalText(pr, "body");
  if (body !== undefined) context.body = body;
  return context;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function field(value: unknown, name: string): unknown {
  return isRecord(value) ? value[name] : undefined;
}

function record(value: unknown, name: string): Record<string, unknown> {
  const result = field(value, name);
  if (!isRecord(result)) throw new EventError(`pull_request event: \`${name}\` is missing`);
  return result;
}

function text(value: unknown, name: string): string {
  const result = field(value, name);
  if (typeof result !== "string" || result === "") throw new EventError(`pull_request event: \`${name}\` is missing`);
  return result;
}

function optionalText(value: unknown, name: string): string | undefined {
  const result = field(value, name);
  return typeof result === "string" ? result : undefined;
}
