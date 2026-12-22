import type { PrMap } from "@diffscape/core";

/** The schema version this viewer reads. A literal: importing it would pull Node code into browsers. */
const SCHEMA: PrMap["schema"] = 1;

interface CommonSource {
  /** Extra request headers, e.g. for your own backend. */
  headers?: Record<string, string>;
  /** Default: global fetch. */
  fetch?: typeof fetch;
}

/** The map from any address: your backend, a static file, a proxy to the code host. */
export interface UrlSource extends CommonSource {
  url: string;
}

/**
 * The map from the data branch of a GitHub repository. Public repositories need no token.
 * Do not ship a shared token to browsers: for private repositories let your backend fetch
 * the file and use {@link UrlSource}, or pass the signed-in user's own token.
 */
export interface GitHubSource extends CommonSource {
  owner: string;
  repo: string;
  /** Pull request number. */
  number: number;
  token?: string;
  /** Default: diffscape-data. */
  branch?: string;
  /** REST root, for GitHub Enterprise. Default: https://api.github.com. */
  apiUrl?: string;
}

export type MapSource = UrlSource | GitHubSource;

export class LoadMapError extends Error {
  override name = "LoadMapError";
  constructor(
    message: string,
    /** HTTP status; 404 usually means that no map was published for this pull request yet. */
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Fetches a published map and checks that this viewer can read it. */
export async function loadPrMap(source: MapSource, signal?: AbortSignal): Promise<PrMap> {
  const headers: Record<string, string> = { ...source.headers };
  let url: string;
  if ("url" in source) {
    url = source.url;
  } else {
    const root = (source.apiUrl ?? "https://api.github.com").replace(/\/+$/, "");
    const branch = encodeURIComponent(source.branch ?? "diffscape-data");
    url = `${root}/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/contents/prs/${source.number}.json?ref=${branch}`;
    headers["Accept"] = "application/vnd.github.raw+json";
    if (source.token) headers["Authorization"] = `Bearer ${source.token}`;
  }
  // Called as a plain function: browsers reject fetch with another `this`.
  const request = source.fetch ?? fetch;
  const response = await request(url, { headers, ...(signal ? { signal } : {}) });
  if (!response.ok) {
    throw new LoadMapError(
      response.status === 404 ? "No change map found for this pull request" : `Loading the change map failed with ${response.status}`,
      response.status,
    );
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new LoadMapError("The change map is not valid JSON");
  }
  return checkPrMap(data);
}

/** Checks that data from outside is a map of the supported schema version. */
export function checkPrMap(data: unknown): PrMap {
  const map = data as Partial<PrMap> | null;
  if (typeof map !== "object" || map === null || !Array.isArray(map.files) || !Array.isArray(map.edges)) {
    throw new LoadMapError("The data is not a diffscape change map");
  }
  if (map.schema !== SCHEMA) {
    throw new LoadMapError(`Change map schema ${JSON.stringify(map.schema)} is not supported, expected ${SCHEMA}`);
  }
  return { ...map, groups: map.groups ?? [] } as PrMap;
}
