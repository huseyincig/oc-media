import { statSync } from "node:fs";
import type { AfterExecuteEventLike } from "./delegation.js";
import { resolveWorkspacePath } from "./path-containment.js";
import { resolveSessionWorkspaceRoot } from "./session-workspace.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";

const MAX_SCAN_LENGTH = 64 * 1024;
const MAX_PATHS = 20;
const MAX_PATH_LENGTH = 260;
const MAX_PATH_GAPS = 6;
/** Control characters, plus the receipt's own `;` separator and backticks. */
const UNSAFE_PATH_CHARS = /[\p{Cc}\p{Cf}\u2028\u2029;`]/u;

const EXTENSIONS = "png|jpe?g|webp|svg|gif|mp4|mov|webm|mp3|wav|json|md|html|pdf|srt|vtt|xcf|kra";
const DELIVERABLE = new RegExp(`\\.(?:${EXTENSIONS})$`, "i");
const LEADING_DELIVERABLE = new RegExp(`^.*?\\.(?:${EXTENSIONS})(?=$|\\s|[),;:])`, "i");
const PRODUCED_HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*)?produced files:(?:\*\*)?\s*$/i;
const UNRUNNABLE = new Set(["error", "failed", "running", "background", "cancelled", "interrupted"]);

export interface ClaimedPaths {
  declared: string[];
  mentioned: string[];
  /** Unique claims beyond the cap, which are not checked. */
  unchecked?: number;
}

export interface ClaimVerification {
  verified: string[];
  missing: string[];
  empty: string[];
  outside: string[];
  unchecked?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Rejects URLs, globs, template placeholders and prose. Claimed paths are echoed
 * in the receipt, so spaces are only accepted in something shaped like a file path.
 */
function isConcretePath(path: string): boolean {
  if (path.length > MAX_PATH_LENGTH || UNSAFE_PATH_CHARS.test(path)) return false;
  if (/https?:\/\/|[*<{]|YYYY/.test(path)) return false;
  const gaps = path.match(/\s+/g)?.length ?? 0;
  if (gaps === 0) return true;
  return (
    gaps <= MAX_PATH_GAPS &&
    path.includes("/") &&
    /\.[A-Za-z0-9]{1,8}$/.test(path) &&
    !/[.!?:]\s/.test(path)
  );
}

function declaredPath(line: string): string | undefined {
  let item = line.trim().replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, "");
  const quoted = /^(?:\*\*)?`([^`]+)`/.exec(item) ?? /^\[[^\]]*\]\(([^)]+)\)/.exec(item);
  if (quoted) {
    item = quoted[1]!;
  } else {
    item = item.replace(/^\*\*|\*\*$/g, "");
    item = LEADING_DELIVERABLE.exec(item)?.[0] ?? item.split(/\s+[—–-]\s+|:\s/)[0]!;
  }
  item = item.trim().replace(/^\.\//, "");
  if (/^\(?none\)?\.?$/i.test(item)) return undefined;
  // Prose inside the block is not a claim.
  if (!item.includes("/") && !/\.[A-Za-z0-9]{1,8}$/.test(item)) return undefined;
  return isConcretePath(item) ? item : undefined;
}

/** The end of the reply, where `Produced files:` belongs, without a cut-off first line. */
function scanWindow(text: string): string {
  if (text.length <= MAX_SCAN_LENGTH) return text;
  const tail = text.slice(-MAX_SCAN_LENGTH);
  if (text[text.length - MAX_SCAN_LENGTH - 1] === "\n") return tail;
  const lineEnd = tail.indexOf("\n");
  return tail.slice((lineEnd >= 0 ? lineEnd : tail.search(/\s|$/)) + 1);
}

export function extractClaimedPaths(text: string): ClaimedPaths {
  const scanned = scanWindow(text);
  const seen = new Set<string>();
  const claims: ClaimedPaths = { declared: [], mentioned: [] };
  const add = (list: string[], path: string): void => {
    if (seen.has(path)) return;
    seen.add(path);
    if (seen.size <= MAX_PATHS) list.push(path);
    else claims.unchecked = seen.size - MAX_PATHS;
  };

  let inBlock = false;
  let hasItems = false;
  for (const line of scanned.split(/\r?\n/)) {
    if (PRODUCED_HEADING.test(line)) {
      inBlock = true;
      hasItems = false;
    } else if (inBlock) {
      const blank = line.trim().length === 0;
      if (blank && !hasItems) continue;
      if (blank || /^\s*#{1,6}\s/.test(line)) {
        inBlock = false;
        continue;
      }
      hasItems = true;
      const path = declaredPath(line);
      if (path) add(claims.declared, path);
    }
  }

  const mention = (candidate: string): void => {
    const path = candidate.replace(/^\.\//, "");
    if (path.startsWith("projects/") && DELIVERABLE.test(path) && isConcretePath(path)) {
      add(claims.mentioned, path);
    }
  };
  // Backticked spans first: they are the only reliable form for paths with spaces.
  const rest = scanned.replace(/`([^`\n]+)`/g, (_match, span: string) => {
    mention(span.trim());
    return " ";
  });
  for (const token of rest.split(/[\s"'()[\]|,;]+/)) {
    mention(token.replace(/^[*_]+/, "").replace(/(?:\*\*|[_.:!?])+$/, ""));
  }
  return claims;
}

export function verifyClaims(root: string, claims: ClaimedPaths): ClaimVerification {
  const result: ClaimVerification = { verified: [], missing: [], empty: [], outside: [] };
  for (const claim of new Set([...claims.declared, ...claims.mentioned])) {
    const resolved = resolveWorkspacePath(root, claim);
    if (resolved === undefined) {
      result.outside.push(claim);
      continue;
    }
    try {
      const stats = statSync(resolved);
      if (!stats.isFile()) result.missing.push(claim);
      else (stats.size === 0 ? result.empty : result.verified).push(claim);
    } catch {
      result.missing.push(claim);
    }
  }
  if (claims.unchecked) result.unchecked = claims.unchecked;
  return result;
}

export function formatReceipt(result: ClaimVerification): string | undefined {
  const { verified, missing, empty, outside } = result;
  const parts: string[] = [];
  if (verified.length > 0) parts.push(`${verified.length} verified`);
  if (missing.length > 0) {
    const noun = missing.length === 1 ? "file" : "files";
    parts.push(`${missing.length} claimed ${noun} not found: ${missing.join(", ")}`);
  }
  if (empty.length > 0) parts.push(`${empty.length} empty: ${empty.join(", ")}`);
  if (outside.length > 0) parts.push(`${outside.length} outside workspace: ${outside.join(", ")}`);
  const overflow = result.unchecked ? ` (+${result.unchecked} more unchecked)` : "";
  return parts.length > 0 ? `Receipt: ${parts.join("; ")}${overflow}.` : undefined;
}

export function isUnfinished(result: Record<string, unknown>): boolean {
  return [result, result.output, result.metadata].some(
    (candidate) =>
      isRecord(candidate) &&
      (candidate.isError === true ||
        candidate.background === true ||
        Boolean(candidate.error) ||
        (typeof candidate.status === "string" && UNRUNNABLE.has(candidate.status))),
  );
}

/** Reply text of a subagent tool result. */
export function resultTextOf(result: Record<string, unknown>): string {
  const { content, output } = result;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (isRecord(part) && part.type === "text" && typeof part.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  if (isRecord(output) && typeof output.output === "string") return output.output;
  return typeof output === "string" ? output : "";
}

/**
 * Appends a file-existence receipt to a finished studio worker's reply. It is
 * informational: it never throws and never changes the call status.
 */
export async function attachClaimReceipt(
  event: AfterExecuteEventLike,
  opts: { ctx?: SessionWorkspaceContextLike; roles: Record<string, unknown> },
): Promise<void> {
  try {
    const { input, result } = event;
    if (event.status === "error" || !isRecord(result) || isUnfinished(result)) return;
    const agent = isRecord(input) && typeof input.agent === "string" ? input.agent.trim() : "";
    if (!Object.hasOwn(opts.roles, agent) || !opts.ctx) return;

    const text = resultTextOf(result);
    const claims = extractClaimedPaths(text);
    if (claims.declared.length + claims.mentioned.length === 0) return;
    const root = await resolveSessionWorkspaceRoot(
      opts.ctx,
      event.sessionID,
      opts.ctx.location?.directory ?? "",
    );
    if (!root) return;
    const verification = verifyClaims(root, claims);
    const receipt = formatReceipt(verification);
    if (!receipt) return;

    const content = Array.isArray(result.content)
      ? [...result.content, { type: "text", text: receipt }]
      : [typeof result.content === "string" ? result.content : text, receipt]
          .filter(Boolean)
          .join("\n\n");
    event.result = {
      ...result,
      content,
      metadata: {
        ...(isRecord(result.metadata) ? result.metadata : {}),
        ocReceipt: verification,
      },
    };
  } catch {
    // A receipt must never turn a successful delegation into a failure.
  }
}
