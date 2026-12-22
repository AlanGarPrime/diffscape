import { spawnSync } from "node:child_process";
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { text as readStream } from "node:stream/consumers";
import { parseArgs, type ParseArgsConfig } from "node:util";
import {
  Git,
  INTENT_SCHEMA_VERSION,
  MODULES_DIR,
  PR_MAP_SCHEMA_VERSION,
  applyIntent,
  applyIntentData,
  buildModuleReport,
  buildPrMap,
  buildProjectIndex,
  isModuleFile,
  checkIntent,
  countIntentBlocks,
  encodeIntentBlock,
  extractIntentBlock,
  parseIntent,
  parseRemote,
  upsertIntentBlock,
  type PrIntent,
  type PrMap,
} from "@diffscape/core";
import {
  DEFAULT_DATA_BRANCH,
  GitHubClient,
  checkRunPayload,
  commentBody,
  compareUrl,
  findOpenPullRequest,
  getPullRequest,
  publishMap,
  readPullRequestEvent,
  writeIntent,
  type PullRequestContext,
  type PullRequestInfo,
  type PullRequestRef,
  type PublishTarget,
} from "@diffscape/github";
import { renderBrief, renderHtml, renderMermaidMarkdown, renderModuleReport, renderSummaryMarkdown } from "@diffscape/render";
import { MODULES_README, MODULES_README_PATH, WORKFLOW_PATH, WORKFLOW_TEMPLATE } from "./templates.js";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /** Reads standard input (for `render -`, `intent check -`). */
  stdin?(): Promise<string>;
  /** Environment variables (GITHUB_TOKEN and friends). Default: process.env. */
  env?: Record<string, string | undefined>;
  /** HTTP client for the GitHub API. Default: global fetch. */
  fetch?: typeof fetch;
  /** Token of a signed-in GitHub CLI, the last resort for `intent write`. */
  ghToken?(): string | undefined;
}

const processIo: Io = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  stdin: () => readStream(process.stdin),
  ghToken: () => {
    const result = spawnSync("gh", ["auth", "token"], { encoding: "utf8", timeout: 10_000 });
    const token = result.status === 0 ? result.stdout.trim() : "";
    return token === "" ? undefined : token;
  },
};

/**
 * GitHub fails on longer "open a pull request" links. Measured on 2026-12-21: 6850 characters
 * worked, 6900 got 500 Internal Server Error, 9169 got 414 Request-URI Too Large.
 */
const MAX_URL = 6500;

const require = createRequire(import.meta.url);
export const VERSION = (require("../package.json") as { version: string }).version;

type Options = NonNullable<ParseArgsConfig["options"]>;
type Values = Record<string, string | boolean | undefined>;

interface Command {
  name: string;
  stage: number;
  summary: string;
  usage?: string[];
  options?: Options;
  /** Accepts positional arguments (file names). */
  positionals?: boolean;
  run?: (values: Values, positionals: string[], io: Io) => Promise<number>;
}

const COMMANDS: Command[] = [
  {
    name: "pr",
    stage: 1,
    summary: "Build the change map of a pull request (base...head) as JSON",
    usage: [
      "diffscape pr [--base <ref>] [--head <ref>] [options]",
      "",
      "  --base <ref>          Target branch (default: origin/HEAD, origin/main, main, master)",
      "  --head <ref>          Branch or commit with the changes (default: HEAD)",
      "  --pr <number>         Pull request number to record in the map",
      "  --event <file>        GitHub pull_request event ($GITHUB_EVENT_PATH): base, head, PR number,",
      "                        title and the review groups from the PR description",
      "  --impact-depth <n>    Hops of unchanged importers to show (default: 1, 0 = none)",
      "  --deps                Also show unchanged files that changed files import",
      "  --no-diffs            Leave out diffs, symbol diffs and usages (smaller map)",
      "  --max-diff-lines <n>  Diff lines kept in the whole map (default: 6000; 400 per file)",
      "  --intent <file>       Review groups to show, from an intent file (see diffscape intent)",
      "  --repo <path>         Repository directory (default: current directory)",
      "  --out <file>          Write JSON to a file instead of stdout",
      "  --html <file>         Also write the interactive HTML map",
      "  --brief               Print a compact text summary for agents instead of JSON",
      "  --compact             Single-line JSON",
    ],
    options: {
      repo: { type: "string" },
      out: { type: "string" },
      html: { type: "string" },
      brief: { type: "boolean" },
      intent: { type: "string" },
      compact: { type: "boolean" },
      base: { type: "string" },
      head: { type: "string" },
      pr: { type: "string" },
      "impact-depth": { type: "string" },
      deps: { type: "boolean" },
      diffs: { type: "boolean", default: true },
      "max-diff-lines": { type: "string" },
      event: { type: "string" },
    },
    run: async (values, _positionals, io) => {
      const event = typeof values["event"] === "string" ? await readEvent(values["event"]) : undefined;
      const base = typeof values["base"] === "string" ? values["base"] : event?.baseSha;
      const head = typeof values["head"] === "string" ? values["head"] : event?.headSha;
      const pr: PrMap["pr"] | undefined =
        typeof values["pr"] === "string"
          ? { number: positiveInt(values["pr"], "--pr") }
          : event
            ? { number: event.number, ...(event.title ? { title: event.title } : {}), ...(event.url ? { url: event.url } : {}) }
            : undefined;

      let map = await buildPrMap({
        diffs: values["diffs"] !== false,
        ...(typeof values["max-diff-lines"] === "string"
          ? { maxDiffLines: nonNegativeInt(values["max-diff-lines"], "--max-diff-lines") }
          : {}),
        cwd: repoDir(values),
        ...(base !== undefined ? { base } : {}),
        ...(head !== undefined ? { head } : {}),
        ...(pr ? { pr } : {}),
        impactDepth:
          typeof values["impact-depth"] === "string" ? nonNegativeInt(values["impact-depth"], "--impact-depth") : 1,
        includeDependencies: values["deps"] === true,
        toolVersion: VERSION,
        onWarning: (message) => io.err(`diffscape: warning: ${message}\n`),
      });
      if (event) {
        // The event knows the repository better than the git remote: GitHub Enterprise may live
        // under any host name.
        const origin = event.url ? new URL(event.url).origin : "https://github.com";
        const { webUrl: _remote, ...repo } = map.repo;
        map = {
          ...map,
          repo: { ...repo, provider: "github", owner: event.owner, name: event.repo, ...(origin === "https://github.com" ? {} : { webUrl: origin }) },
        };
        // Show branch names rather than the SHAs the map was built from.
        map = { ...map, base: { ...map.base, ref: event.baseRef }, head: { ...map.head, ref: event.headRef } };
        const intent = applyIntent(map, event.body);
        map = intent.map;
        if (intent.warning) io.err(`diffscape: ${intent.warning}\n`);
      }
      if (typeof values["intent"] === "string") {
        const check = checkIntent(await readIntentFile(values["intent"], io), map);
        reportCheck(check.errors, check.warnings, io);
        map = applyIntentData(map, check.intent);
      }
      if (typeof values["html"] === "string") await writeOutput(values["html"], await renderHtml(map), io);
      await emit(values["brief"] ? renderBrief(map) : json(map, values), values, io);
      return 0;
    },
  },
  {
    name: "index",
    stage: 1,
    summary: "Build the dependency graph of the whole project (unstable format)",
    usage: [
      "diffscape index [--ref <ref>] [options]",
      "",
      "  --ref <ref>     Commit to index (default: HEAD)",
      "  --repo <path>   Repository directory (default: current directory)",
      "  --out <file>    Write JSON to a file instead of stdout",
      "  --compact       Single-line JSON",
    ],
    options: {
      repo: { type: "string" },
      out: { type: "string" },
      compact: { type: "boolean" },
      ref: { type: "string" },
    },
    run: async (values, _positionals, io) => {
      const index = await buildProjectIndex({
        cwd: repoDir(values),
        ...(typeof values["ref"] === "string" ? { ref: values["ref"] } : {}),
      });
      await emit(json(index, values), values, io);
      return 0;
    },
  },
  {
    name: "render",
    stage: 2,
    summary: "Render a change map as single-file HTML and a Mermaid preview",
    usage: [
      "diffscape render <map.json | -> [options]",
      "",
      "  --out <file>       Write the HTML page to a file (default: stdout)",
      "  --mermaid <file>   Also write a Mermaid preview as a Markdown code block",
      "  --max-files <n>    Files drawn in the Mermaid preview (default: 30)",
      "  --title <text>     Page title",
    ],
    positionals: true,
    options: {
      out: { type: "string" },
      mermaid: { type: "string" },
      "max-files": { type: "string" },
      title: { type: "string" },
    },
    run: async (values, positionals, io) => {
      const [input] = positionals;
      if (input === undefined || positionals.length > 1) throw new Error("expects one map file (or - for stdin)");
      const map = parseMap(await readInput(input, io), input);

      if (typeof values["mermaid"] === "string") {
        const maxFiles =
          typeof values["max-files"] === "string" ? positiveInt(values["max-files"], "--max-files") : undefined;
        await writeOutput(values["mermaid"], renderMermaidMarkdown(map, maxFiles ? { maxFiles } : {}), io);
      }
      const html = await renderHtml(map, typeof values["title"] === "string" ? { title: values["title"] } : {});
      await emit(html, values, io);
      return 0;
    },
  },
  {
    name: "publish",
    stage: 3,
    summary: "Publish a change map to its GitHub pull request: data branch, check run, comment",
    usage: [
      "diffscape publish <map.json> [options]",
      "",
      "Needs GITHUB_TOKEN in the environment (in Actions: env: GITHUB_TOKEN: ${{ github.token }})",
      "with contents, pull-requests and checks write permissions.",
      "",
      "  --map-url <url>        Link to the interactive map (e.g. the uploaded HTML artifact)",
      "  --event <file>         GitHub event; PRs from forks are skipped (their token is read-only)",
      "  --repository <o/name>  Repository (default: $GITHUB_REPOSITORY, then the map's origin)",
      `  --data-branch <name>   Branch for prs/<number>.json (default: ${DEFAULT_DATA_BRANCH})`,
      "  --keep-days <n>        Remove maps of pull requests closed n days ago (default: 0, keep all)",
      "  --no-data              Do not write the data branch",
      "  --no-check             Do not create a check run",
      "  --no-comment           Do not post or update the PR comment",
      "  --dry-run              Print what would be published; no token needed",
    ],
    positionals: true,
    options: {
      "map-url": { type: "string" },
      event: { type: "string" },
      repository: { type: "string" },
      "data-branch": { type: "string" },
      "keep-days": { type: "string" },
      data: { type: "boolean", default: true },
      check: { type: "boolean", default: true },
      comment: { type: "boolean", default: true },
      "dry-run": { type: "boolean" },
    },
    run: async (values, positionals, io) => {
      const [input] = positionals;
      if (input === undefined || positionals.length > 1) throw new Error("expects one map file");
      const map = parseMap(await readFile(resolve(input), "utf8"), input);
      const env = io.env ?? process.env;
      const event = typeof values["event"] === "string" ? await readEvent(values["event"]) : undefined;
      if (event?.fromFork) {
        io.err("diffscape: pull request from a fork — the workflow token is read-only, nothing published.\n");
        return 0;
      }

      const target = publishTarget(map, values, env, event);
      const mapUrl = typeof values["map-url"] === "string" && values["map-url"] !== "" ? values["map-url"] : undefined;
      const options = {
        ...(mapUrl ? { mapUrl } : {}),
        comment: values["comment"] !== false,
        check: values["check"] !== false,
        dataBranch: values["data"] === false ? (false as const) : typeof values["data-branch"] === "string" ? values["data-branch"] : DEFAULT_DATA_BRANCH,
        ...(typeof values["keep-days"] === "string" ? { keepDays: nonNegativeInt(values["keep-days"], "--keep-days") } : {}),
        toolVersion: VERSION,
      };

      if (values["dry-run"]) {
        const check = checkRunPayload(map, target, options) as { output: { title: string; annotations: unknown[] } };
        io.out(
          [
            `Target: ${target.owner}/${target.repo}#${target.number} at ${target.headSha.slice(0, 7)}`,
            options.dataBranch ? `Data: ${options.dataBranch}:prs/${target.number}.json` : "Data: skipped",
            options.check ? `Check run: "${check.output.title}" with ${check.output.annotations.length} annotations` : "Check run: skipped",
            options.comment ? "Comment:" : "Comment: skipped",
            ...(options.comment ? ["", commentBody(map, options)] : []),
          ].join("\n") + "\n",
        );
        return 0;
      }

      const token = env["GITHUB_TOKEN"];
      if (!token) throw new Error("GITHUB_TOKEN is not set (in Actions: env: GITHUB_TOKEN: ${{ github.token }})");
      const report = await publishMap(githubClient(env, io, token), map, target, options);

      if (report.data) io.err(`diffscape: wrote ${report.data.branch}:${report.data.path}${report.data.createdBranch ? " (created the branch)" : ""}\n`);
      if (report.check) io.err(`diffscape: check run ${report.check.url}\n`);
      if (report.comment) io.err(`diffscape: ${report.comment.action} comment ${report.comment.url}\n`);
      if (report.removed?.length) io.err(`diffscape: removed old maps of ${report.removed.map((number) => `#${number}`).join(", ")}\n`);
      for (const warning of report.warnings) io.err(`diffscape: warning: ${warning}\n`);
      for (const error of report.errors) io.err(`diffscape publish: ${error}\n`);

      // In GitHub Actions: step outputs and the run's summary page.
      if (env["GITHUB_OUTPUT"]) {
        const outputs = [
          report.comment ? `comment-url=${report.comment.url}` : "",
          report.check ? `check-url=${report.check.url}` : "",
        ].filter(Boolean);
        if (outputs.length) await appendFile(env["GITHUB_OUTPUT"], `${outputs.join("\n")}\n`);
      }
      if (env["GITHUB_STEP_SUMMARY"]) {
        await appendFile(env["GITHUB_STEP_SUMMARY"], renderSummaryMarkdown(map, mapUrl ? { mapUrl } : {}));
      }
      return report.errors.length > 0 ? 1 : 0;
    },
  },
  {
    name: "intent",
    stage: 4,
    summary: "Check review groups and put them into a PR description (the intent block)",
    usage: [
      "diffscape intent check <intent.json | -> [options]   Check the groups against the PR's changes",
      "diffscape intent block <intent.json | -> [options]   Print the block (or a whole description) to paste",
      "diffscape intent write <intent.json | -> [--pr <n>]  Put the block into the PR description on GitHub",
      "diffscape intent read [--pr <n>]                     Find the PR and print its intent as JSON",
      "",
      'An intent file: { "schema": 1, "summary": "...", "groups": [',
      '  { "id": "engine-api", "title": "...", "rationale": "...", "files": ["src/a.ts"], "order": 1,',
      '    "risk": "low|medium|high", "checks": ["..."] } ],',
      '  "notes": [ { "file": "src/a.ts", "text": "..." } ] }  (risk, checks and notes are optional)',
      "Every path must be on the PR's map; every changed file should be in a group.",
      "",
      "  --base <ref>           Target branch (default: the PR's for write, else origin/HEAD, origin/main, main)",
      "  --head <ref>           Branch or commit with the changes (default: HEAD)",
      "  --repo <path>          Repository directory (default: current directory)",
      "  --pr <number>          Pull request (write, read; default: the open PR of the checked-out branch).",
      "                         block --pr: print the PR's whole description with the block put in,",
      "                         to paste over it (no token needed for public repositories)",
      "  --repository <o/name>  GitHub repository (default: the origin remote)",
      "  --body-file <file>     block: print this PR description with the block put in",
      "  --compare-url          block: print a link that opens a new pull request with the",
      "                         description filled in (the branch must be pushed)",
      "  --out <file>           Write the output to a file instead of stdout",
      "",
      "write needs a token: GITHUB_TOKEN or GH_TOKEN, or a signed-in GitHub CLI (gh auth login).",
      "read works without one for public repositories.",
    ],
    positionals: true,
    options: {
      base: { type: "string" },
      head: { type: "string" },
      repo: { type: "string" },
      pr: { type: "string" },
      repository: { type: "string" },
      "body-file": { type: "string" },
      "compare-url": { type: "boolean" },
      out: { type: "string" },
    },
    run: async (values, positionals, io) => {
      const [action, input, ...extra] = positionals;
      const env = io.env ?? process.env;
      const git = new Git(repoDir(values));
      const token = (): string | undefined => env["GITHUB_TOKEN"] || env["GH_TOKEN"] || io.ghToken?.();

      if (action === "read") {
        if (input !== undefined) throw new Error("read takes no file");
        const found = await findPull(values, git, githubClient(env, io, token()), io);
        if (!found) return 0;
        const intent = extractIntentBlock(found.pull.body);
        if (!intent) {
          io.err("diffscape: it has no intent block yet\n");
          return 0;
        }
        const blocks = countIntentBlocks(found.pull.body);
        if (blocks > 1) io.err(`diffscape: warning: the description holds ${blocks} intent blocks; the last one counts\n`);
        await emit(json(intent, values), values, io);
        return 0;
      }
      if (action !== "check" && action !== "block" && action !== "write") {
        throw new Error("expects an action: check, block, write or read");
      }
      if (input === undefined || extra.length > 0) throw new Error(`${action} expects one intent file (or - for stdin)`);
      if (action === "block" && typeof values["pr"] === "string") {
        if (values["compare-url"]) throw new Error("--pr and --compare-url do not go together: --compare-url is for a pull request that does not exist yet");
        if (typeof values["body-file"] === "string") throw new Error("--pr and --body-file do not go together: --pr takes the description from the pull request");
      }
      const intent = await readIntentFile(input, io);

      let base = typeof values["base"] === "string" ? values["base"] : undefined;
      let target: { client: GitHubClient; found: FoundPull } | undefined;
      if (action === "write" || (action === "block" && typeof values["pr"] === "string")) {
        // write needs a token; block --pr only reads, which works without one for public repositories.
        const secret = token();
        if (action === "write" && !secret) {
          throw new Error(
            "needs a GitHub token: set GITHUB_TOKEN or GH_TOKEN, or sign in with the GitHub CLI (gh auth login). " +
              "Without one, `diffscape intent block --pr <n>` prints the description with the block put in, to paste.",
          );
        }
        const client = githubClient(env, io, secret);
        const found = await findPull(values, git, client, io);
        if (!found) throw new Error("no pull request to write to: open one first or pass --pr <number>");
        target = { client, found };
        // Compare against the PR's own target branch unless told otherwise.
        const remoteBase = `origin/${found.pull.baseRef}`;
        base ??= (await git.refExists(remoteBase)) ? remoteBase : found.pull.baseRef;
      }

      const map = await buildPrMap({
        cwd: git.cwd,
        ...(base !== undefined ? { base } : {}),
        ...(typeof values["head"] === "string" ? { head: values["head"] } : {}),
        diffs: false,
        impactDepth: 1,
        toolVersion: VERSION,
      });
      const check = checkIntent(intent, map);
      reportCheck(check.errors, check.warnings, io);
      if (check.errors.length > 0) return 1;

      if (action === "check") {
        const changed = map.files.filter((file) => file.status !== "impacted" && file.status !== "context").length;
        const groups = check.intent.groups.length;
        io.out(
          `OK: ${groups} ${groups === 1 ? "group covers" : "groups cover"} ${changed - check.uncovered.length} of ${changed} changed files ` +
            `(${map.base.ref} @ ${map.base.sha.slice(0, 7)} -> ${map.head.ref} @ ${map.head.sha.slice(0, 7)})\n`,
        );
        return 0;
      }

      if (action === "block") {
        // In a link every indentation space costs three characters, so the JSON goes on one line.
        const compact = values["compare-url"] === true;
        const description =
          typeof values["body-file"] === "string" ? await readFile(resolve(values["body-file"]), "utf8") : target?.found.pull.body;
        const body =
          description !== undefined
            ? upsertIntentBlock(description, check.intent, { compact })
            : `${encodeIntentBlock(check.intent, { compact })}\n`;
        if (!values["compare-url"]) {
          if (target) {
            io.err(`diffscape: this is the whole new description of ${target.found.pull.url}: replace the current one with it\n`);
          }
          await emit(body, values, io);
          return 0;
        }
        const { owner, repo } = await githubRepository(values, git);
        const base = await branchName(git, map.base.ref ?? "origin/HEAD");
        const head = typeof values["head"] === "string" ? await branchName(git, values["head"]) : await git.symbolicRef("HEAD");
        if (!head) throw new Error("HEAD is detached: pass --head <branch>");
        const pushed = (await git.refExists(`origin/${head}`)) && (await git.resolve(`origin/${head}`)) === map.head.sha;
        if (!pushed) io.err(`diffscape: warning: push the branch first (git push -u origin ${head}); GitHub opens pull requests only for pushed branches\n`);
        const url = compareUrl({ owner, repo, base, head, body, ...(env["GITHUB_SERVER_URL"] ? { serverUrl: env["GITHUB_SERVER_URL"] } : {}) });
        if (url.length > MAX_URL) {
          throw new Error(
            `the link would be ${url.length} characters, and GitHub fails on links much over ${MAX_URL}. ` +
              "Shorten the description or rationales, or open the pull request first and paste the output " +
              "of `diffscape intent block` into its description.",
          );
        }
        await emit(`${url}\n`, values, io);
        return 0;
      }

      if (!target) throw new Error("write needs a pull request");
      const result = await writeIntent(target.client, target.found.ref, check.intent);
      if (result.pull.headSha !== map.head.sha) {
        io.err(
          `diffscape: warning: the pull request is at ${result.pull.headSha.slice(0, 7)} but the groups were checked against ` +
            `${map.head.sha.slice(0, 7)}; push your commits or check out the PR branch, then run this again\n`,
        );
      }
      io.err(`diffscape: ${result.changed ? "wrote the intent block into" : "the intent block is already up to date in"} ${result.pull.url}\n`);
      io.out(`${result.pull.url}\n`);
      return 0;
    },
  },
  {
    name: "init",
    stage: 4,
    summary: "Set up .diffscape/ (module descriptions) and the CI workflow in a project",
    usage: [
      "diffscape init [options]",
      "",
      `Creates ${MODULES_README_PATH} (what the folder is and how to describe a module),`,
      `${MODULES_DIR}/ and ${WORKFLOW_PATH}. Existing files are kept unless --force.`,
      "The modules themselves come next: the diffscape:init skill of Claude Code, or by hand.",
      "",
      "  --repo <path>   Repository directory (default: current directory)",
      "  --no-workflow   Do not create the workflow",
      "  --force         Overwrite the README and the workflow",
    ],
    options: {
      repo: { type: "string" },
      workflow: { type: "boolean", default: true },
      force: { type: "boolean" },
    },
    run: async (values, _positionals, io) => {
      const root = await new Git(repoDir(values)).topLevel();
      const files: [string, string][] = [[MODULES_README_PATH, MODULES_README]];
      if (values["workflow"] !== false) files.push([WORKFLOW_PATH, WORKFLOW_TEMPLATE]);
      await mkdir(join(root, MODULES_DIR), { recursive: true });
      for (const [path, content] of files) {
        const full = join(root, path);
        const exists = await stat(full).then(
          () => true,
          () => false,
        );
        if (exists && !values["force"]) {
          io.out(`kept     ${path} (exists; --force overwrites it)\n`);
          continue;
        }
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, content, "utf8");
        io.out(`${exists ? "replaced" : "created "} ${path}\n`);
      }
      io.out(
        [
          "",
          `Next: describe the modules in ${MODULES_DIR}/<id>.md — run /diffscape:init in Claude Code,`,
          `or write them by hand (see ${MODULES_README_PATH}) — then check them with \`diffscape modules\`.`,
          "",
        ].join("\n"),
      );
      return 0;
    },
  },
  {
    name: "modules",
    stage: 4,
    summary: "Check the module descriptions and show which files fall into which module",
    usage: [
      "diffscape modules [options]",
      "",
      `Reads the module descriptions in ${MODULES_DIR}/ of the working tree (so new ones count`,
      "before they are committed) and assigns the files of a commit to them. Lists the files no",
      "module claims, by folder, and the imports between modules (folders for unclaimed files).",
      "Exits with 1 when a module file cannot be read.",
      "",
      "  --ref <ref>      Commit whose files to assign (default: HEAD)",
      "  --committed      Read the module descriptions from that commit, not the working tree",
      "  --files          List every file of every module and folder",
      "  --json           JSON instead of text",
      "  --repo <path>    Repository directory (default: current directory)",
      "  --out <file>     Write to a file instead of stdout",
    ],
    options: {
      ref: { type: "string" },
      committed: { type: "boolean" },
      files: { type: "boolean" },
      json: { type: "boolean" },
      repo: { type: "string" },
      out: { type: "string" },
    },
    run: async (values, _positionals, io) => {
      const root = await new Git(repoDir(values)).topLevel();
      const ref = typeof values["ref"] === "string" ? values["ref"] : "HEAD";
      const definitions = values["committed"] ? undefined : await readWorkingModules(root);
      const report = await buildModuleReport({ cwd: root, ref, ...(definitions ? { definitions } : {}) });
      const source = values["committed"] ? `the commit` : "the working tree";
      await emit(
        values["json"] ? json(report, values) : renderModuleReport(report, { files: values["files"] === true, source }),
        values,
        io,
      );
      if (report.modules.length === 0 && report.problems.length === 0) {
        io.err(`diffscape: no module descriptions yet in ${MODULES_DIR}/ (diffscape init, then /diffscape:init)\n`);
      }
      return report.problems.length > 0 ? 1 : 0;
    },
  },
];

/** Module files as they are on disk, keyed by repository path. */
async function readWorkingModules(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  let names: string[];
  try {
    names = await readdir(join(root, MODULES_DIR));
  } catch {
    return files;
  }
  for (const name of names.sort()) {
    const path = `${MODULES_DIR}/${name}`;
    if (!isModuleFile(path)) continue;
    files.set(path, await readFile(join(root, MODULES_DIR, name), "utf8"));
  }
  return files;
}

export function usage(): string {
  const width = Math.max(...COMMANDS.map((command) => command.name.length));
  const lines = COMMANDS.map((command) => {
    const note = command.run ? "" : ` (stage ${command.stage}, not implemented yet)`;
    return `  ${command.name.padEnd(width)}  ${command.summary}${note}`;
  });
  return [
    `diffscape ${VERSION} — change maps for reviewing pull requests`,
    "",
    "Usage: diffscape <command> [options]",
    "",
    "Commands:",
    ...lines,
    "",
    "Options:",
    "  -h, --help     Show help (also: diffscape <command> --help)",
    "  -v, --version  Show the version",
    "",
    `Writes PR maps in schema version ${PR_MAP_SCHEMA_VERSION}.`,
  ].join("\n");
}

export async function run(argv: readonly string[], io: Io = processIo): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "-h" || name === "--help") {
    io.out(`${usage()}\n`);
    return 0;
  }
  if (name === "-v" || name === "--version") {
    io.out(`${VERSION}\n`);
    return 0;
  }

  const command = COMMANDS.find((candidate) => candidate.name === name);
  if (!command) {
    io.err(`Unknown command: ${name}\n\n${usage()}\n`);
    return 1;
  }
  if (!command.run) {
    io.err(`diffscape ${command.name} is not implemented yet (planned for stage ${command.stage}, see docs/design.md).\n`);
    return 2;
  }

  let values: Values;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...rest],
      options: { ...command.options, help: { type: "boolean", short: "h" } },
      strict: true,
      allowPositionals: command.positionals === true,
      // `--no-diffs` turns off a boolean that defaults to on.
      allowNegative: true,
    }));
  } catch (error) {
    io.err(`${(error as Error).message}\n\n${(command.usage ?? []).join("\n")}\n`);
    return 1;
  }
  if (values["help"]) {
    io.out(`${[command.summary, "", ...(command.usage ?? [])].join("\n")}\n`);
    return 0;
  }

  try {
    return await command.run(values, positionals, io);
  } catch (error) {
    io.err(`diffscape ${command.name}: ${(error as Error).message}\n`);
    return 1;
  }
}

function json(data: unknown, values: Values): string {
  return `${JSON.stringify(data, null, values["compact"] ? undefined : 2)}\n`;
}

/** Writes to `--out` when given, otherwise to stdout. */
async function emit(content: string, values: Values, io: Io): Promise<void> {
  if (typeof values["out"] === "string") await writeOutput(values["out"], content, io);
  else io.out(content);
}

async function writeOutput(file: string, content: string, io: Io): Promise<void> {
  const path = resolve(file);
  await writeFile(path, content, "utf8");
  io.err(`diffscape: wrote ${path}\n`);
}

function parseMap(source: string, name: string): PrMap {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    throw new Error(`${name} is not valid JSON: ${(error as Error).message}`);
  }
  const map = data as Partial<PrMap> | null;
  if (map?.schema !== PR_MAP_SCHEMA_VERSION || !Array.isArray(map.files) || !Array.isArray(map.edges)) {
    throw new Error(`${name} is not a diffscape map (schema ${PR_MAP_SCHEMA_VERSION}); create one with "diffscape pr"`);
  }
  return { ...map, groups: map.groups ?? [] } as PrMap;
}

async function readEvent(file: string): Promise<PullRequestContext> {
  const text = await readFile(resolve(file), "utf8");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
  }
  return readPullRequestEvent(payload);
}

/**
 * Repository and PR to publish to. The repository comes from, in order: --repository, the
 * event (the PR's own repository), $GITHUB_REPOSITORY, the map's origin remote.
 */
function publishTarget(
  map: PrMap,
  values: Values,
  env: Record<string, string | undefined>,
  event: PullRequestContext | undefined,
): PublishTarget {
  let owner: string | undefined;
  let repo: string | undefined;
  const named =
    typeof values["repository"] === "string" ? values["repository"] : event ? undefined : env["GITHUB_REPOSITORY"];
  if (named) {
    ({ owner, repo } = splitRepository(named));
  } else {
    owner = event?.owner ?? map.repo.owner;
    repo = event?.repo ?? map.repo.name;
  }
  if (!owner || !repo) throw new Error("Cannot tell the repository: pass --repository owner/name");
  const number = event?.number ?? map.pr?.number;
  if (number === undefined) throw new Error("The map has no pull request number: build it with --pr or --event");
  return { owner, repo, number, headSha: map.head.sha };
}

async function readInput(input: string, io: Io): Promise<string> {
  return input === "-" ? await (io.stdin ?? processIo.stdin!)() : await readFile(resolve(input), "utf8");
}

/** Reads an intent file; `schema` may be left out (the current version is assumed). */
async function readIntentFile(input: string, io: Io): Promise<PrIntent> {
  const source = await readInput(input, io);
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    throw new Error(`${input} is not valid JSON: ${(error as Error).message}`);
  }
  if (typeof data === "object" && data !== null && !Array.isArray(data) && !("schema" in data)) {
    data = { schema: INTENT_SCHEMA_VERSION, ...data };
  }
  return parseIntent(data);
}

function reportCheck(errors: readonly string[], warnings: readonly string[], io: Io): void {
  for (const error of errors) io.err(`diffscape: error: ${error}\n`);
  for (const warning of warnings) io.err(`diffscape: warning: ${warning}\n`);
}

function githubClient(env: Record<string, string | undefined>, io: Io, token: string | undefined): GitHubClient {
  return new GitHubClient({
    ...(token ? { token } : {}),
    ...(env["GITHUB_API_URL"] ? { apiUrl: env["GITHUB_API_URL"] } : {}),
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
}

/** The GitHub repository: --repository, otherwise the origin remote. */
async function githubRepository(values: Values, git: Git): Promise<{ owner: string; repo: string }> {
  if (typeof values["repository"] === "string") return splitRepository(values["repository"]);
  const remote = parseRemote(await git.remoteUrl());
  if (remote.provider !== "github" || !remote.owner || !remote.name) {
    throw new Error("Cannot tell the GitHub repository from the origin remote: pass --repository owner/name");
  }
  return { owner: remote.owner, repo: remote.name };
}

interface FoundPull {
  ref: PullRequestRef;
  pull: PullRequestInfo;
}

/**
 * The pull request to work on: --pr, otherwise the open one whose head is the checked-out
 * branch. Says on stderr which one it found, or that there is none.
 */
async function findPull(values: Values, git: Git, client: GitHubClient, io: Io): Promise<FoundPull | undefined> {
  const repository = await githubRepository(values, git);
  let pull: PullRequestInfo | undefined;
  if (typeof values["pr"] === "string") {
    pull = await getPullRequest(client, { ...repository, number: positiveInt(values["pr"], "--pr") });
  } else {
    const branch = await git.symbolicRef("HEAD");
    if (!branch) throw new Error("HEAD is detached: pass --pr <number>");
    pull = await findOpenPullRequest(client, repository, branch);
    if (!pull) {
      io.err(`diffscape: no open pull request for branch ${branch} in ${repository.owner}/${repository.repo}\n`);
      return undefined;
    }
  }
  io.err(`diffscape: pull request #${pull.number} "${pull.title}" (${pull.baseRef} <- ${pull.headRef}) ${pull.url}\n`);
  return { ref: { ...repository, number: pull.number }, pull };
}

/** Branch name of a ref as GitHub knows it: `origin/main` → `main`, `origin/HEAD` → the default branch. */
async function branchName(git: Git, ref: string): Promise<string> {
  let name = ref;
  if (name === "origin/HEAD" || name === "refs/remotes/origin/HEAD") name = (await git.symbolicRef("refs/remotes/origin/HEAD")) ?? name;
  return name.replace(/^refs\/(heads|remotes)\//, "").replace(/^origin\//, "");
}

function splitRepository(named: string): { owner: string; repo: string } {
  const slash = named.lastIndexOf("/");
  if (slash <= 0 || slash === named.length - 1) throw new Error(`--repository must look like owner/name, got "${named}"`);
  return { owner: named.slice(0, slash), repo: named.slice(slash + 1) };
}

function repoDir(values: Values): string {
  return typeof values["repo"] === "string" ? resolve(values["repo"]) : process.cwd();
}

function positiveInt(text: string, flag: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${flag} must be a positive integer, got "${text}"`);
  return value;
}

function nonNegativeInt(text: string, flag: string): number {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${flag} must be 0 or a positive integer, got "${text}"`);
  return value;
}
