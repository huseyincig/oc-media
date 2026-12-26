import { describe, expect, it } from "vitest";
import { createAfterExecuteHook, createBeforeExecuteHook } from "../src/delegation.js";
import type { BeforeExecuteEventLike } from "../src/delegation.js";
import { createDefaultConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import { classifyFailure, formatFailureGuidance } from "../src/failure-classifier.js";
import type { FailureClass } from "../src/failure-classifier.js";

const CASES: Array<[unknown, FailureClass]> = [
  [{ status: 402 }, "payment"],
  [{ status: 429, message: "Your credit balance is too low" }, "payment"],
  [{ status: 403, message: "Your account has been suspended" }, "account-disabled"],
  [{ status: 429, code: "insufficient_quota" }, "quota"],
  [{ message: "You exceeded your current quota" }, "quota"],
  [{ type: "provider.quota" }, "quota"],
  [{ message: "Disk quota exceeded", code: "EDQUOT" }, "task"],
  [{ name: "QuotaExceededError", message: "storage is full" }, "task"],
  [{ type: "provider.auth" }, "auth"],
  [{ _tag: "LLM.Error", reason: { _tag: "RateLimit" } }, "rate-limit"],
  [{ type: "provider.transport", message: "unauthorized" }, "transient"],
  [{ response: { status: 401 } }, "auth"],
  [new Error("Invalid API key provided"), "auth"],
  [{ message: "The model `x` has been decommissioned" }, "model-deprecated"],
  [{ name: "AbortError" }, "cancelled"],
  ["429 Too Many Requests", "rate-limit"],
  [{ cause: { code: "ECONNRESET" } }, "transient"],
  [{ statusCode: 503 }, "transient"],
  [{ status: 403, message: "Permission denied" }, "task"],
  [{ message: "render script exited with code 1" }, "task"],
  [undefined, "task"],
  [{ status: 410, type: "provider.invalid-request", message: "ModelDeprecated" }, "model-deprecated"],
  [{ type: "provider.invalid-request", message: "model_not_found" }, "model-deprecated"],
  [{ _tag: "InvalidRequest", message: "The model x has been retired" }, "model-deprecated"],
  [{ type: "provider.invalid-request", message: "max_tokens is too large" }, "task"],
  [{ type: "provider.content-filter", message: "model_not_found" }, "task"],
  [{ status: 401, type: "provider.invalid-request", message: "ModelDeprecated: unauthorized" }, "auth"],
  [{ status: 401, type: "provider.invalid-request", message: "ModelDeprecated" }, "auth"],
  [{ type: "provider.invalid-request", message: "ModelDeprecated: invalid API key" }, "auth"],
  [{ type: "provider.invalid-request", message: "ModelDeprecated", cause: { type: "provider.auth" } }, "auth"],
  [{ status: 429, type: "provider.invalid-request", message: "ModelDeprecated" }, "rate-limit"],
  [{ type: "provider.invalid-request", message: "ModelDeprecated: requests per minute" }, "rate-limit"],
  [{ type: "provider.invalid-request", message: "ModelDeprecated", cause: { type: "provider.rate-limit" } }, "rate-limit"],
  [{ status: 429, message: "ModelDeprecated" }, "rate-limit"],
];

describe("classifyFailure", () => {
  it.each(CASES)("classifies %j as %s", (error, expected) => {
    expect(classifyFailure(error).failureClass).toBe(expected);
  });

  it("never echoes payload text", () => {
    const classified = classifyFailure({ status: 401, message: "bad key sk-SECRET123" });
    expect(JSON.stringify(classified)).not.toContain("SECRET");
    expect(formatFailureGuidance(classified)).not.toContain("SECRET");
  });

  it("survives cycles, throwing getters and oversized payloads", () => {
    const cyclic: Record<string, unknown> = { message: "x".repeat(100_000) };
    cyclic.cause = cyclic;
    Object.defineProperty(cyclic, "code", {
      get() {
        throw new Error("boom");
      },
    });
    expect(classifyFailure(cyclic).failureClass).toBe("task");
  });

  it("forbids retries only for user-actionable failures", () => {
    for (const error of [{ status: 402 }, { status: 401 }, { code: "insufficient_quota" }]) {
      const classified = classifyFailure(error);
      expect(classified.userActionable).toBe(true);
      expect(formatFailureGuidance(classified)).toContain("Do NOT retry");
    }
    expect(classifyFailure({ status: 503 }).userActionable).toBe(false);
  });

  it("allows one fresh delegation for a deprecated model only when the role has a fallback", () => {
    const deprecated = classifyFailure({ status: 410, type: "provider.invalid-request", message: "ModelDeprecated" });
    const blocked = "Do NOT retry or start another delegation; tell the user: the model is no longer available.";
    expect(formatFailureGuidance(deprecated)).toBe(blocked);
    expect(formatFailureGuidance(deprecated, { hasFallback: false })).toBe(blocked);
    expect(formatFailureGuidance(deprecated, { hasFallback: true })).toBe(
      "The primary model is unavailable; start one fresh oc_delegate call for this role to use its configured fallback, otherwise tell the user.",
    );
    expect(formatFailureGuidance(classifyFailure({ status: 401 }), { hasFallback: true })).toContain("Do NOT retry");
  });

  it("classifies per-minute quota rate limits as retryable rate-limit and timeout aborts as transient", () => {
    expect(
      classifyFailure({
        type: "provider.rate-limit",
        status: 429,
        message: "Quota exceeded for quota metric 'Generate Content API requests per minute'",
      }),
    ).toMatchObject({ failureClass: "rate-limit", userActionable: false });
    expect(
      classifyFailure({ message: "Quota exceeded for requests per minute" }),
    ).toMatchObject({ failureClass: "rate-limit", userActionable: false });
    expect(
      classifyFailure({ name: "TimeoutError", message: "The operation was aborted due to timeout" }),
    ).toMatchObject({ failureClass: "transient", userActionable: false });
  });

  it("never throws on Symbol or throwing valueOf in status fields", () => {
    const hostileValueOf = {
      valueOf() {
        throw new Error("boom");
      },
    };
    expect(classifyFailure({ status: Symbol("bad") }).failureClass).toBe("task");
    expect(classifyFailure({ statusCode: hostileValueOf }).failureClass).toBe("task");
  });
});

describe("failed delegation release", () => {
  async function run(error: unknown) {
    const effortState = new EffortStateManager();
    const before = createBeforeExecuteHook({ ctx: {}, config: createDefaultConfig(), effortState });
    const event: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      callID: "c1",
      input: { agent: "copywriter", description: "Copy", prompt: "Write." },
    };
    await before(event);
    await createAfterExecuteHook({ effortState })({ ...event, status: "error", error });
    return {
      history: effortState.getWorkerHistory("s1")[0],
      activity: effortState.getActivity("s1")[0]!,
    };
  }

  it("records a specific class on history and activity", async () => {
    const { history, activity } = await run({ status: 401, message: "secret-token" });
    expect(history?.failureClass).toBe("auth");
    expect(activity.failureClass).toBe("auth");
    expect(activity.label).toContain(classifyFailure({ status: 401 }).summary);
    expect(activity.label).not.toContain("secret-token");
  });

  it("keeps the plain label for task failures", async () => {
    const { history, activity } = await run(new Error("boom"));
    expect(history?.failureClass).toBe("task");
    expect(activity.label).toBe("Delegation failed: copywriter");
  });
});
