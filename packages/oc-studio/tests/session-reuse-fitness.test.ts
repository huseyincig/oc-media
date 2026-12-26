import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createBeforeExecuteHook } from "../src/delegation.js";
import type { BeforeExecuteEventLike, DelegationContextLike } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import { assessSessionReuse } from "../src/session-reuse-fitness.js";
import type { ChildReuseState, ReuseFacts } from "../src/session-reuse-fitness.js";
import { prepareReuseGate } from "../src/session-reuse-gate.js";

afterEach(() => {
  vi.useRealTimers();
});

const BASE: ReuseFacts = { childID: "child-1", requestedAgent: "copywriter" };

type Records = Record<string, Record<string, unknown>>;

const HEALTHY: Records = {
  s1: { id: "s1" },
  "child-1": { id: "child-1", parentID: "s1", agent: "copywriter" },
};

function ctxOf(records: Records): DelegationContextLike {
  return { session: { get: async ({ sessionID }) => records[sessionID] } };
}

function makeHook(records: Records = HEALTHY, state?: Partial<ChildReuseState>) {
  const effortState = new EffortStateManager();
  const hook = createBeforeExecuteHook({
    ctx: ctxOf(records),
    config: createDefaultConfig(),
    effortState,
    ...(state
      ? { getChildReuseState: () => ({ interrupted: false, deleted: false, active: false, ...state }) }
      : {}),
  });
  return { hook, effortState };
}

function call(tool: string, callID: string, extra: Record<string, unknown> = {}): BeforeExecuteEventLike {
  return {
    tool,
    sessionID: "s1",
    agent: "creative-director",
    callID,
    input: {
      agent: "copywriter",
      description: "Revise",
      prompt: "Tighten the hook.",
      sessionID: "child-1",
      ...extra,
    },
  };
}

const inputOf = (event: BeforeExecuteEventLike) => event.input as Record<string, string>;

describe("assessSessionReuse", () => {
  it("applies the block precedence", () => {
    const facts: ReuseFacts = {
      ...BASE,
      deleted: true,
      interrupted: true,
      active: true,
      childAgent: "art-director",
      childRootID: "other",
      callerRootID: "s1",
    };
    const order = [
      ["child-deleted", { deleted: false }],
      ["child-interrupted", { interrupted: false }],
      ["child-active", { active: false }],
      ["agent-mismatch", { childAgent: "copywriter" }],
      ["root-mismatch", { childRootID: "s1" }],
    ] as const;
    for (const [reason, fix] of order) {
      expect(assessSessionReuse(facts)).toMatchObject({ action: "fresh", reason });
      Object.assign(facts, fix);
    }
    expect(assessSessionReuse(facts)).toEqual({ action: "reuse" });
  });

  it("sanitizes and bounds agent and child IDs in the activity note", () => {
    const decision = assessSessionReuse({
      childID: "child\nspoof\t" + "x".repeat(120),
      requestedAgent: "copywriter\r\ninjected",
      deleted: true,
    });
    expect(decision.action).toBe("fresh");
    if (decision.action === "fresh") {
      expect(decision.note).not.toMatch(/[\r\n\t]/);
      expect(decision.note.length).toBeLessThan(200);
    }
  });

  it("fails open on unknown values and the generic agent name", () => {
    expect(assessSessionReuse(BASE)).toEqual({ action: "reuse" });
    expect(assessSessionReuse({ ...BASE, childAgent: "subagent" }).action).toBe("reuse");
    expect(
      assessSessionReuse({ ...BASE, requestedAgent: "subagent", childAgent: "copywriter" }).action,
    ).toBe("reuse");
    expect(assessSessionReuse({ ...BASE, childRootID: "other" }).action).toBe("reuse");
  });

  it("describes a rotation for the feed and for the new child", () => {
    const decision = assessSessionReuse({ ...BASE, interrupted: true });
    if (decision.action !== "fresh") throw new Error("expected fresh");
    expect(decision.note).toMatch(/^Fresh session for copywriter: .+ \(child-1\)$/);
    expect(decision.promptNote).toMatch(
      /^\[OC-Studio\] The previous child session could not be reused \(.+\)\. Treat this as a new assignment and inspect existing outputs before editing\.$/,
    );
  });
});

describe("prepareReuseGate", () => {
  const gate = async (records: Records) =>
    (
      await prepareReuseGate({
        ctx: ctxOf(records),
        effortState: new EffortStateManager(),
        childID: "child-1",
        requestedAgent: "copywriter",
        callerSessionID: "s1",
      })
    )();

  it("accepts a nested descendant and a wrapped record", async () => {
    const decision = await gate({
      "child-1": { data: { id: "child-1", parentID: "mid", agent: "copywriter" } },
      mid: { id: "mid", parentID: "s1" },
    } as Records);
    expect(decision).toEqual({ action: "reuse" });
  });

  it("detects agent and root mismatches from definitive records", async () => {
    expect(
      await gate({ "child-1": { id: "child-1", parentID: "s1", agent: "art-director" } }),
    ).toMatchObject({ reason: "agent-mismatch" });
    expect(
      await gate({
        "child-1": { id: "child-1", parentID: "other", agent: "copywriter" },
        other: { id: "other" },
        s1: { id: "s1" },
      }),
    ).toMatchObject({ reason: "root-mismatch" });
  });

  it("ignores records for another id and inconclusive ancestors", async () => {
    expect(await gate({ "child-1": { id: "nope", agent: "art-director" } })).toEqual({
      action: "reuse",
    });
    expect(
      await gate({ "child-1": { id: "child-1", parentID: "gone", agent: "copywriter" } }),
    ).toEqual({ action: "reuse" });
  });

  it("fails open after one shared deadline and clears its timer", async () => {
    vi.useFakeTimers();
    const pending = prepareReuseGate({
      ctx: { session: { get: () => new Promise(() => undefined) } },
      effortState: new EffortStateManager(),
      childID: "child-1",
      requestedAgent: "copywriter",
      callerSessionID: "s1",
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await pending)()).toEqual({ action: "reuse" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("delegation session reuse", () => {
  for (const tool of ["oc_delegate", "subagent"]) {
    it(`keeps a fit ${tool} child session`, async () => {
      const { hook } = makeHook();
      const event = call(tool, "c1");
      await hook(event);
      expect(inputOf(event).sessionID).toBe("child-1");
      expect(inputOf(event).prompt).toBe("Tighten the hook.");
    });

    it(`rotates an unfit ${tool} child session`, async () => {
      const { hook, effortState } = makeHook(HEALTHY, { interrupted: true });
      const event = call(tool, "c1");
      await hook(event);
      expect(inputOf(event)).not.toHaveProperty("sessionID");
      expect(inputOf(event).prompt).toMatch(/^\[OC-Studio\] .*\n\nTighten the hook\.$/);
      expect(effortState.getWorkerDetails("s1")[0]?.childSessionID).toBeUndefined();
      expect(
        effortState.getActivity("s1").find((entry) => entry.status === "rotated"),
      ).toMatchObject({ kind: "delegation", roleId: "copywriter" });
    });
  }

  it("gives one of two parallel calls on the same child a fresh session", async () => {
    const { hook } = makeHook();
    const events = [call("oc_delegate", "c1"), call("subagent", "c2")];
    await Promise.all(events.map((event) => hook(event)));
    expect(events.filter((event) => inputOf(event).sessionID === "child-1")).toHaveLength(1);
  });
});
