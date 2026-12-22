/**
 * An in-memory stand-in for the parts of the GitHub REST API that diffscape uses, so publishing
 * can be tested end to end without the network.
 */
export class FakeGitHub {
  readonly calls: string[] = [];
  branches = new Set<string>();
  readonly files = new Map<string, { sha: string; content: string }>();
  readonly comments: { id: number; body: string }[] = [];
  readonly checkRuns: { id: number; headSha: string; name: string; payload: Record<string, unknown> }[] = [];
  /** Pull requests by number; GET and PATCH /pulls/:number. */
  readonly pulls = new Map<number, { title: string; body: string | null; headSha: string; headRef: string; baseRef: string; closedAt?: string }>();
  /** Authorization headers seen, for checking that a token was (or was not) sent. */
  readonly authorizations: (string | null)[] = [];
  /** Status to answer for a "METHOD /path" (without query); for simulating failures. */
  readonly failures = new Map<string, number>();
  private nextId = 1;

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const path = url.pathname;
    this.calls.push(`${method} ${path}${url.search}`);
    this.authorizations.push(new Headers(init?.headers).get("authorization"));

    const failure = this.failures.get(`${method} ${path}`);
    if (failure) return json(failure, { message: "simulated failure" });

    let match: RegExpExecArray | null;
    if ((match = /^\/repos\/([^/]+)\/([^/]+)\/pulls$/.exec(path)) && method === "GET") {
      const [owner, repo] = [match[1]!, match[2]!];
      const head = url.searchParams.get("head") ?? "";
      const found = [...this.pulls.entries()].filter(([, pull]) => !pull.closedAt && (head === "" || `${owner}:${pull.headRef}` === head));
      return json(200, found.map(([number]) => this.pullJson(owner, repo, number)));
    }
    if ((match = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/.exec(path))) {
      const number = Number(match[3]);
      const pull = this.pulls.get(number);
      if (!pull) return json(404, { message: "Not Found" });
      if (method === "PATCH" && typeof body["body"] === "string") pull.body = body["body"];
      return json(200, this.pullJson(match[1]!, match[2]!, number));
    }
    if ((match = /^\/repos\/[^/]+\/[^/]+\/git\/ref\/heads\/(.+)$/.exec(path)) && method === "GET") {
      return this.branches.has(decodeURIComponent(match[1]!)) ? json(200, { object: { sha: "head" } }) : json(404, {});
    }
    if (/\/git\/trees$/.test(path)) return json(201, { sha: "tree-sha" });
    if (/\/git\/commits$/.test(path)) return json(201, { sha: "commit-sha" });
    if (/\/git\/refs$/.test(path)) {
      const branch = String(body["ref"]).replace("refs/heads/", "");
      if (this.branches.has(branch)) return json(422, { message: "Reference already exists" });
      this.branches.add(branch);
      return json(201, {});
    }
    if ((match = /\/contents\/(.+)$/.exec(path))) {
      const file = decodeURIComponent(match[1]!);
      if (method === "GET" && [...this.files.keys()].some((key) => key.startsWith(`${file}/`))) {
        const inside = [...this.files].filter(([key]) => key.startsWith(`${file}/`));
        return json(200, inside.map(([key, stored]) => ({ name: key.slice(file.length + 1), sha: stored.sha })));
      }
      if (method === "DELETE") {
        if (this.files.get(file)?.sha !== body["sha"]) return json(409, { message: "sha mismatch" });
        this.files.delete(file);
        return json(200, {});
      }
      if (method === "GET") {
        const stored = this.files.get(file);
        return stored ? json(200, { sha: stored.sha }) : json(404, {});
      }
      const existing = this.files.get(file);
      if (existing && body["sha"] !== existing.sha) return json(409, { message: "sha mismatch" });
      const content = Buffer.from(String(body["content"]), "base64").toString("utf8");
      this.files.set(file, { sha: `sha-${this.nextId++}`, content });
      return json(existing ? 200 : 201, {});
    }
    if ((match = /\/commits\/([^/]+)\/check-runs$/.exec(path))) {
      const sha = match[1]!;
      const name = url.searchParams.get("check_name");
      return json(200, { check_runs: this.checkRuns.filter((run) => run.headSha === sha && run.name === name) });
    }
    if (/\/check-runs$/.test(path) && method === "POST") {
      const run = { id: this.nextId++, headSha: String(body["head_sha"]), name: String(body["name"]), payload: body };
      this.checkRuns.push(run);
      return json(201, { id: run.id, html_url: `https://github.example/check/${run.id}` });
    }
    if ((match = /\/check-runs\/(\d+)$/.exec(path)) && method === "PATCH") {
      const run = this.checkRuns.find((candidate) => candidate.id === Number(match![1]));
      if (!run) return json(404, {});
      run.payload = { ...run.payload, ...body };
      return json(200, { id: run.id, html_url: `https://github.example/check/${run.id}` });
    }
    if (/\/issues\/\d+\/comments$/.test(path)) {
      if (method === "GET") {
        const page = Number(url.searchParams.get("page") ?? "1");
        return json(200, this.comments.slice((page - 1) * 100, page * 100));
      }
      const comment = { id: this.nextId++, body: String(body["body"]) };
      this.comments.push(comment);
      return json(201, { id: comment.id, html_url: `https://github.example/comment/${comment.id}` });
    }
    if ((match = /\/issues\/comments\/(\d+)$/.exec(path)) && method === "PATCH") {
      const comment = this.comments.find((candidate) => candidate.id === Number(match![1]));
      if (!comment) return json(404, {});
      comment.body = String(body["body"]);
      return json(200, { id: comment.id, html_url: `https://github.example/comment/${comment.id}` });
    }
    return json(404, { message: `fake GitHub: no route for ${method} ${path}` });
  };

  private pullJson(owner: string, repo: string, number: number): Record<string, unknown> {
    const pull = this.pulls.get(number)!;
    return {
      number,
      title: pull.title,
      body: pull.body,
      html_url: `https://github.example/${owner}/${repo}/pull/${number}`,
      state: pull.closedAt ? "closed" : "open",
      closed_at: pull.closedAt ?? null,
      head: { sha: pull.headSha, ref: pull.headRef },
      base: { ref: pull.baseRef },
    };
  }
}

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}
