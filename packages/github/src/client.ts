export class GitHubError extends Error {
  override name = "GitHubError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface GitHubClientOptions {
  /** Without a token only public repositories can be read. */
  token?: string;
  /** REST API root; $GITHUB_API_URL on GitHub Enterprise. Default https://api.github.com. */
  apiUrl?: string;
  /** For tests. */
  fetch?: typeof fetch;
}

export interface GitHubResponse<T> {
  status: number;
  data: T;
}

/** A minimal GitHub REST client on the built-in fetch: no dependencies to install. */
export class GitHubClient {
  private readonly apiUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: GitHubClientOptions) {
    this.apiUrl = (options.apiUrl ?? "https://api.github.com").replace(/\/+$/, "");
    this.fetchImpl = options.fetch ?? fetch;
  }

  /**
   * Sends a request; statuses listed in `allow` come back instead of throwing
   * (e.g. 404 for "does it exist yet").
   */
  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    allow: readonly number[] = [],
  ): Promise<GitHubResponse<T>> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "diffscape",
    };
    if (this.options.token) headers["Authorization"] = `Bearer ${this.options.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await this.fetchImpl(`${this.apiUrl}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const raw = await response.text();
    let data: unknown = undefined;
    if (raw !== "") {
      try {
        data = JSON.parse(raw);
      } catch {
        data = raw;
      }
    }
    if (!response.ok && !allow.includes(response.status)) {
      const message =
        typeof data === "object" && data !== null && "message" in data ? String((data as { message: unknown }).message) : raw;
      throw new GitHubError(`${method} ${path} failed with ${response.status}: ${message}${hint(response.status)}`, response.status);
    }
    return { status: response.status, data: data as T };
  }
}

function hint(status: number): string {
  if (status === 401) return " (the token is missing or invalid)";
  if (status === 403 || status === 404) {
    return (
      " (the token lacks access: in a workflow, contents, pull-requests and checks need `write`, and pull requests" +
      " from forks get a read-only token; a personal token needs read and write access to pull requests)"
    );
  }
  return "";
}

/** Encodes each segment of a repository path for use in a URL. */
export function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}
