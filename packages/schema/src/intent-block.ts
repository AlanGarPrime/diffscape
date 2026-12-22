import { INTENT_SCHEMA_VERSION, type PrIntent, type PrMap, type ReviewGroup, type RiskLevel } from "./types.js";

/**
 * The intent block is an HTML comment in the PR description. GitHub, GitLab and Bitbucket
 * do not render HTML comments, so reviewers don't see it, while CI can read it through the
 * API:
 *
 *     <!-- diffscape:intent
 *     { "schema": 1, "groups": [ ... ] }
 *     -->
 */
const MARKER = "diffscape:intent";
const BLOCK_RE = /<!--[ \t]*diffscape:intent[ \t]*\r?\n([\s\S]*?)\r?\n-->/g;

const RISKS: readonly RiskLevel[] = ["low", "medium", "high"];

export class IntentBlockError extends Error {
  override name = "IntentBlockError";
}

/**
 * Serializes the intent as a hidden block. Every `--` in the JSON is written as
 * `-\u002d`: JSON.parse reads it back unchanged, but the comment can never be closed early
 * by text such as a group title containing `-->`.
 */
export function encodeIntentBlock(intent: PrIntent, options: IntentBlockOptions = {}): string {
  const json = JSON.stringify(intent, null, options.compact ? undefined : 2).replace(/--/g, "-\\u002d");
  return `<!-- ${MARKER}\n${json}\n-->`;
}

export interface IntentBlockOptions {
  /** One-line JSON: for links, where every indentation space costs three characters. */
  compact?: boolean;
}

/** How many intent blocks a PR description holds; more than one means a block was pasted twice. */
export function countIntentBlocks(body: string | null | undefined): number {
  return [...(body ?? "").matchAll(BLOCK_RE)].length;
}

/**
 * Finds the intent block in a PR description. With several blocks (a new one pasted below an
 * old one), the last one counts.
 * Returns `undefined` when there is none; throws {@link IntentBlockError} when the block is
 * present but unreadable, so CI can report it instead of silently dropping the groups.
 */
export function extractIntentBlock(body: string | null | undefined): PrIntent | undefined {
  const match = [...(body ?? "").matchAll(BLOCK_RE)].at(-1);
  if (!match) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(match[1] ?? "");
  } catch (error) {
    throw new IntentBlockError(`Intent block is not valid JSON: ${(error as Error).message}`);
  }
  return parseIntent(data);
}

/**
 * Puts the intent block into a PR description: in place of an existing block, or at the end.
 * Several old blocks are all removed and the new one goes at the end.
 */
export function upsertIntentBlock(
  body: string | null | undefined,
  intent: PrIntent,
  options: IntentBlockOptions = {},
): string {
  const block = encodeIntentBlock(intent, options);
  let current = body ?? "";
  const blocks = countIntentBlocks(current);
  if (blocks === 1) {
    // A replacer function, so `$` sequences in the JSON are not treated as patterns.
    return current.replace(BLOCK_RE, () => block);
  }
  if (blocks > 1) current = current.replace(BLOCK_RE, "");
  const text = current.trimEnd();
  return text === "" ? `${block}\n` : `${text}\n\n${block}\n`;
}

/**
 * Copies the review groups of a PR description's intent block into a map. A damaged block is
 * reported as a warning instead of failing the map; groups written for an older head commit
 * are kept but flagged with `intentStale`.
 */
export function applyIntent(map: PrMap, body: string | null | undefined): { map: PrMap; warning?: string } {
  let intent: PrIntent | undefined;
  try {
    intent = extractIntentBlock(body);
  } catch (error) {
    return { map, warning: `Ignored the diffscape intent block: ${(error as Error).message}` };
  }
  if (!intent) return { map };
  return { map: applyIntentData(map, intent) };
}

/** Copies the review groups, file notes and summary of an intent into a map. */
export function applyIntentData(map: PrMap, intent: PrIntent): PrMap {
  const result: PrMap = { ...map, groups: [...intent.groups].sort((a, b) => a.order - b.order) };
  const notes = new Map((intent.notes ?? []).map((note) => [note.file, note.text]));
  result.files = map.files.map((file) => {
    const { note: _old, ...rest } = file;
    const note = notes.get(file.path);
    return note === undefined ? rest : { ...rest, note };
  });
  delete result.summary;
  delete result.intentStale;
  if (intent.summary) result.summary = intent.summary;
  if (intent.headSha && !map.head.sha.startsWith(intent.headSha)) result.intentStale = true;
  return result;
}

/** Validates the shape of an intent read from outside. */
export function parseIntent(data: unknown): PrIntent {
  if (!isRecord(data)) throw new IntentBlockError("Intent must be a JSON object");
  if (data["schema"] !== INTENT_SCHEMA_VERSION) {
    throw new IntentBlockError(
      `Unsupported intent schema ${JSON.stringify(data["schema"])}, expected ${INTENT_SCHEMA_VERSION}`,
    );
  }
  const groups = data["groups"];
  if (!Array.isArray(groups)) throw new IntentBlockError("Intent `groups` must be an array");

  const intent: PrIntent = {
    schema: INTENT_SCHEMA_VERSION,
    groups: groups.map((group, index) => parseGroup(group, index)),
  };
  if (typeof data["headSha"] === "string") intent.headSha = data["headSha"];
  if (typeof data["summary"] === "string") intent.summary = data["summary"];
  if (data["notes"] !== undefined) {
    if (!Array.isArray(data["notes"])) throw new IntentBlockError("Intent `notes` must be an array");
    intent.notes = data["notes"].map((note, index) => {
      const { file, text } = isRecord(note) ? note : {};
      if (typeof file !== "string" || typeof text !== "string" || text.trim() === "") {
        throw new IntentBlockError(`Intent note #${index + 1}: \`file\` and \`text\` are required`);
      }
      return { file, text: text.trim() };
    });
  }
  return intent;
}

function parseGroup(data: unknown, index: number): ReviewGroup {
  const where = `Intent group #${index + 1}`;
  if (!isRecord(data)) throw new IntentBlockError(`${where} must be an object`);
  const { id, title, rationale, files, order, risk, checks } = data;
  if (typeof id !== "string" || id === "") throw new IntentBlockError(`${where}: \`id\` is required`);
  if (typeof title !== "string") throw new IntentBlockError(`${where}: \`title\` is required`);
  if (!Array.isArray(files) || !files.every((file) => typeof file === "string")) {
    throw new IntentBlockError(`${where}: \`files\` must be an array of paths`);
  }
  if (typeof order !== "number" || !Number.isInteger(order) || order < 1) {
    throw new IntentBlockError(`${where}: \`order\` must be a positive integer`);
  }
  const group: ReviewGroup = { id, title, files, order };
  if (typeof rationale === "string") group.rationale = rationale;
  if (risk !== undefined) {
    if (!RISKS.includes(risk as RiskLevel)) throw new IntentBlockError(`${where}: \`risk\` must be ${RISKS.join(", ")}`);
    group.risk = risk as RiskLevel;
  }
  if (checks !== undefined) {
    if (!Array.isArray(checks) || !checks.every((check) => typeof check === "string")) {
      throw new IntentBlockError(`${where}: \`checks\` must be an array of texts`);
    }
    if (checks.length > 0) group.checks = checks;
  }
  return group;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
