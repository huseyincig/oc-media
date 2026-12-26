/** Classifies host/provider error payloads without ever echoing their contents. */

export type FailureClass =
  | "payment"
  | "account-disabled"
  | "quota"
  | "auth"
  | "model-deprecated"
  | "cancelled"
  | "rate-limit"
  | "transient"
  | "task";

export interface ClassifiedFailure {
  failureClass: FailureClass;
  /** Only the user can fix it, so retrying is pointless. */
  userActionable: boolean;
  /** Fixed wording per class; safe to show and store. */
  summary: string;
}

const MAX_DEPTH = 3;
const MAX_STRING = 2_000;
const MAX_TOTAL = 6_000;
const TEXT_KEYS = ["type", "_tag", "name", "code", "status", "statusCode", "message", "body"];
const NESTED_KEYS = ["body", "response", "reason", "cause", "error"];

const SUMMARIES: Record<FailureClass, string> = {
  payment: "provider billing or credit problem",
  "account-disabled": "provider account or key is disabled",
  quota: "provider usage quota is exhausted",
  auth: "provider authentication failed",
  "model-deprecated": "the model is no longer available",
  cancelled: "the run was cancelled",
  "rate-limit": "provider rate limit",
  transient: "temporary provider or network error",
  task: "the task itself failed",
};

const USER_ACTIONABLE: ReadonlySet<FailureClass> = new Set<FailureClass>([
  "payment",
  "account-disabled",
  "quota",
  "auth",
  "model-deprecated",
]);

/** Explicit host/provider tags, compared lower-cased with separators removed. */
const TAGS: Record<string, FailureClass> = {
  providerauth: "auth",
  authentication: "auth",
  providerquota: "quota",
  quotaexceeded: "quota",
  providerratelimit: "rate-limit",
  ratelimit: "rate-limit",
  providertransport: "transient",
  transport: "transient",
  providerinternal: "transient",
  providerinternalprovider: "transient",
  providercontentfilter: "task",
  contentpolicy: "task",
  providerinvalidrequest: "task",
  invalidrequest: "task",
};

/** Providers report a retired model as a plain invalid request, e.g. HTTP 410 `ModelDeprecated`. */
const INVALID_REQUEST_TAGS: ReadonlySet<string> = new Set(["providerinvalidrequest", "invalidrequest"]);
const MODEL_GONE: readonly RegExp[] = [
  /model(_(not_found|deprecated|decommissioned)|NotFound|Deprecated|Decommissioned)/i,
  /\bmodel\b[^.\n]{0,60}(deprecated|decommissioned|retired|no longer (available|supported))/i,
];

interface Evidence {
  text: string;
  statuses: Set<number>;
  tags: string[];
}

function read(record: object, key: string): unknown {
  try {
    return (record as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function collect(error: unknown): Evidence {
  const evidence: Evidence = { text: "", statuses: new Set(), tags: [] };
  const seen = new Set<object>();
  const append = (value: string): void => {
    const room = MAX_TOTAL - evidence.text.length;
    if (room > 0) evidence.text += `${value.slice(0, MAX_STRING)}\n`.slice(0, room);
  };
  const visit = (value: unknown, depth: number): void => {
    if (typeof value === "string") return append(value);
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    for (const key of TEXT_KEYS) {
      const field = read(value, key);
      if (key === "status" || key === "statusCode" || key === "code") {
        const status =
          typeof field === "number" || typeof field === "string" ? Number(field) : Number.NaN;
        if (Number.isInteger(status) && status >= 400 && status < 600) {
          evidence.statuses.add(status);
        }
      }
      if (typeof field !== "string") continue;
      if (key === "type" || key === "_tag") {
        evidence.tags.push(field.slice(0, 80).toLowerCase().replace(/[._\s-]/g, ""));
      }
      // Object bodies are walked below; string bodies are only text.
      append(field);
    }
    if (depth >= MAX_DEPTH) return;
    for (const key of NESTED_KEYS) {
      const nested = read(value, key);
      if (typeof nested === "object") visit(nested, depth + 1);
      else if (key !== "body" && typeof nested === "string") append(nested);
    }
  };
  visit(error, 0);
  return evidence;
}

function classOf({ text, statuses, tags }: Evidence): FailureClass {
  const has = (pattern: RegExp): boolean => pattern.test(text);
  if (
    statuses.has(402) ||
    has(/insufficient[_ -]?(funds|credits?|balance)|payment[_ -]?required|credit balance is too low|out of credits/i) ||
    has(/billing[_ -](hard[_ -]limit|not[_ -]active|error|issue|disabled)/i)
  ) {
    return "payment";
  }
  if (
    has(/(account|organi[sz]ation|api[_ -]?key|workspace)\b[^.\n]{0,40}\b(disabled|suspended|deactivated|banned)/i) ||
    has(/account_(disabled|suspended|deactivated)/i)
  ) {
    return "account-disabled";
  }
  // Disk and browser storage quotas are local task problems, not provider quota.
  const providerText = text.replace(/quotaexceedederror|(disk|storage|file ?system)[ _-]?quota/gi, "");
  const perMinuteOrSecond = /\b(requests?|tokens?)\s+per\s+(minute|second)\b|\bper[- ](minute|second)\b/i.test(text);
  const explicitRateLimitTag = tags.some((tag) => TAGS[tag] === "rate-limit");
  if (
    !explicitRateLimitTag &&
    !perMinuteOrSecond &&
    /insufficient_quota|quota[_ ]?(exceeded|exhausted)|exceeded (your|the)[^.\n]{0,30}quota|(usage|spend(ing)?) limit (reached|exceeded)/i.test(
      providerText,
    )
  ) {
    return "quota";
  }
  const modelGone = MODEL_GONE.some(has);
  const authEvidence =
    statuses.has(401) ||
    has(/unauthori[sz]ed|unauthenticated|invalid[_ -]?(x-)?api[_ -]?key|incorrect api key|authentication[_ -]?(error|failed)/i) ||
    has(/(access token|oauth token|credentials?|api key)\b[^.\n]{0,20}\b(expired|revoked|invalid|missing)/i);
  const rateLimitEvidence = explicitRateLimitTag || perMinuteOrSecond || statuses.has(429);
  for (const tag of tags) {
    if (modelGone && INVALID_REQUEST_TAGS.has(tag)) {
      // A wrong fallback would hide a credential or throttling problem.
      if (authEvidence || tags.some((other) => TAGS[other] === "auth")) return "auth";
      return rateLimitEvidence ? "rate-limit" : "model-deprecated";
    }
    if (Object.hasOwn(TAGS, tag)) return TAGS[tag]!;
  }
  if (authEvidence) return "auth";
  if (modelGone) return rateLimitEvidence ? "rate-limit" : "model-deprecated";
  if (has(/\bTimeoutError\b|due to timeout/i)) return "transient";
  if (has(/\babort(ed)?\b|abort(ed)?error|\bcancell?ed\b/i)) return "cancelled";
  if (statuses.has(429) || perMinuteOrSecond || has(/rate[_ -]?limit|too many requests|throttl/i)) {
    return "rate-limit";
  }
  if (
    [408, 500, 502, 503, 504, 529].some((status) => statuses.has(status)) ||
    has(/overloaded|timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|fetch failed|socket hang up/i) ||
    has(/service unavailable|bad gateway|network error|internal server error/i)
  ) {
    return "transient";
  }
  return "task";
}

export function classifyFailure(error: unknown): ClassifiedFailure {
  const failureClass = classOf(collect(error));
  return {
    failureClass,
    userActionable: USER_ACTIONABLE.has(failureClass),
    summary: SUMMARIES[failureClass],
  };
}

export function formatFailureGuidance(
  classified: ClassifiedFailure,
  options?: { hasFallback?: boolean },
): string {
  if (classified.failureClass === "model-deprecated" && options?.hasFallback === true) {
    return "The primary model is unavailable; start one fresh oc_delegate call for this role to use its configured fallback, otherwise tell the user.";
  }
  if (classified.userActionable) {
    return `Do NOT retry or start another delegation; tell the user: ${classified.summary}.`;
  }
  if (classified.failureClass === "cancelled") {
    return "Do not retry unless the user asks for it.";
  }
  if (classified.failureClass === "task") {
    return "Review the result before deciding whether to revise the assignment.";
  }
  return `The host already retries this (${classified.summary}); retry at most once, later.`;
}
