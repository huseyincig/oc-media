import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_WATCHDOG_CONFIG, createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import {
  OC_DELEGATE_INPUT_SCHEMA,
  createBeforeExecuteHook,
} from "../src/delegation.js";
import type { BeforeExecuteEventLike } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import type { ModelInfoLike } from "../src/variants.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";
import type { WorkerWatchdogContextLike } from "../src/worker-watchdog.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

interface PutValue {
  childSessionID: string;
  instruction: string;
  additionalWorkers?: Array<{ childSessionID: string }>;
}

function createHarness(options: { interrupt?: "ok" | "fail" | "missing"; gatePut?: boolean } = {}) {
  const clock = { now: 1_000_000 };
  const prompts: string[] = [];
  const interrupts: string[] = [];
  const puts: PutValue[] = [];
  const removes: string[] = [];
  const lookups: Array<{ sessionID: string; resolve: (value: unknown) => void }> = [];
  const putGates: Array<() => void> = [];
  const interrupt = async ({ sessionID }: { sessionID: string }) => {
    interrupts.push(sessionID);
    if (options.interrupt === "fail") throw new Error("host refused");
  };
  const ctx: WorkerWatchdogContextLike = {
    session: {
      get: ({ sessionID }) =>
        new Promise((resolve) => {
          lookups.push({ sessionID, resolve });
        }),
      prompt: async ({ text }) => {
        prompts.push(text);
      },
      ...(options.interrupt === "missing" ? {} : { interrupt }),
      instructions: {
        entry: {
          put: (input) => {
            puts.push(input.value as PutValue);
            if (!options.gatePut) return Promise.resolve();
            return new Promise<void>((resolve) => putGates.push(resolve));
          },
          remove: async ({ sessionID }) => {
            removes.push(sessionID);
          },
        },
      },
    },
  };
  const effortState = new EffortStateManager();
  const watchdog = new WorkerWatchdog({
    ctx,
    config: { ...DEFAULT_WATCHDOG_CONFIG, checkIntervalMs: 120_000 },
    effortState,
    now: () => clock.now,
  });
  cleanups.push(() => watchdog.dispose());
  const emit = (type: string, sessionID: string, data: Record<string, unknown> = {}) =>
    watchdog.handleEvent({ type, data: { sessionID, ...data } });
  const start = async (child: string, agent = "copywriter") => {
    await emit("session.created", child, { parentID: "root", agent });
    await emit("session.execution.started", child);
    await emit("session.reasoning.started", child);
  };
  const advance = async (ms: number) => {
    clock.now += ms;
    watchdog.check();
    await settle();
  };
  /** Runs every active child through the silent nudge and the Stage 2 interrupt. */
  const stall = async () => {
    await advance(90_000);
    await advance(60_000);
  };
  return {
    clock, prompts, interrupts, puts, removes, lookups, putGates,
    effortState, watchdog, ctx, interrupt, emit, start, advance, stall,
  };
}

const parentInfo = { parentID: "root", agent: "copywriter" };

describe("Fix A: no ghost workers after a pending session lookup", () => {
  it("does not resurrect a child that ended while its lookup was pending", async () => {
    const h = createHarness();
    await h.emit("session.text.delta", "child", { delta: "hello" });
    await h.emit("session.execution.succeeded", "child");
    await settle();
    h.lookups[0]!.resolve(parentInfo);
    await settle();
    expect(h.watchdog.isChildActive("child")).toBe(false);
  });

  it("drops the queue and ignores later events once a session is deleted", async () => {
    const h = createHarness();
    await h.emit("session.text.delta", "child", { delta: "hello" });
    await settle();
    await h.emit("session.deleted", "child");
    h.lookups[0]!.resolve(parentInfo);
    await settle();
    await h.emit("session.text.delta", "child", { delta: "late" });
    await settle();
    expect(h.watchdog.isChildActive("child")).toBe(false);
    expect(h.lookups).toHaveLength(1);
  });

  it("replays only what followed the last queued terminal event", async () => {
    const h = createHarness();
    await h.emit("session.tool.called", "child", { id: "old", tool: "read" });
    await h.emit("session.execution.succeeded", "child");
    await h.emit("session.execution.started", "child");
    await h.emit("session.text.delta", "child", { delta: "resumed" });
    await settle();
    h.lookups[0]!.resolve(parentInfo);
    await settle();
    expect(h.watchdog.isChildActive("child")).toBe(true);
    expect(h.effortState.getWorkerDetails("root")[0]).toMatchObject({
      toolCount: 0,
      outputChars: "resumed".length,
    });
  });

  it("drops the queue when session.created and the terminal arrive before the lookup", async () => {
    const h = createHarness();
    await h.emit("session.text.delta", "child", { delta: "hello" });
    await settle();
    await h.emit("session.created", "child", parentInfo);
    await h.emit("session.execution.succeeded", "child");
    h.lookups[0]!.resolve(parentInfo);
    await settle();
    expect(h.watchdog.isChildActive("child")).toBe(false);
  });
});

describe("Fix B: recovery guidance for parallel children", () => {
  it("aggregates parallel interrupts into one entry", async () => {
    const h = createHarness();
    await h.start("c1", "copywriter");
    await h.start("c2", "art-director");
    await h.stall();
    const latest = h.puts.at(-1)!;
    expect(latest.childSessionID).toBe("c2");
    expect(latest.additionalWorkers?.map((worker) => worker.childSessionID)).toEqual(["c1"]);
    expect(latest.instruction).toContain("c1");
    expect(latest.instruction).toContain("c2");
  });

  it("forbids another retry after the second interrupt of the same agent", async () => {
    const h = createHarness();
    await h.start("c1");
    await h.stall();
    expect(h.puts.at(-1)!.instruction).toContain("at most 1 fresh delegation");
    await h.emit("session.execution.started", "root");
    await h.emit("session.execution.interrupted", "c1");
    await h.start("c2");
    await h.stall();
    expect(h.puts.at(-1)!.instruction).toContain("Do NOT start another delegation");
    expect(h.puts.at(-1)!.additionalWorkers).toBeUndefined();
  });

  it("serializes puts and writes the newest version after the one in flight", async () => {
    const h = createHarness({ gatePut: true });
    await h.start("c1", "copywriter");
    await h.start("c2", "art-director");
    await h.stall();
    expect(h.puts).toHaveLength(1);
    h.putGates[0]!();
    await settle();
    expect(h.puts).toHaveLength(2);
    expect(h.puts[1]!.additionalWorkers).toHaveLength(1);
  });

  it("removes the note when the interrupted child restarts", async () => {
    const h = createHarness();
    await h.start("c1");
    await h.stall();
    await h.emit("session.execution.interrupted", "c1");
    expect(h.removes).toEqual([]);
    await h.emit("session.execution.started", "c1");
    await settle();
    expect(h.removes).toEqual(["root"]);
  });

  it("supersedes the note when a fresh child of the same agent appears", async () => {
    const h = createHarness();
    await h.start("c1");
    await h.stall();
    await h.emit("session.created", "c2", parentInfo);
    await settle();
    expect(h.removes).toEqual(["root"]);
  });
});

describe("retry budget across turns and siblings", () => {
  type Harness = ReturnType<typeof createHarness>;
  const HARD_CAP = "Do NOT start another delegation";

  async function interruptFirst(h: Harness): Promise<void> {
    await h.start("c1");
    await h.stall();
    await h.emit("session.execution.interrupted", "c1");
  }

  async function retryInstruction(h: Harness, child: string): Promise<string> {
    await h.start(child);
    await h.stall();
    return h.puts.at(-1)!.instruction;
  }

  it("keeps the retry count after the root ends its turn", async () => {
    const h = createHarness();
    await interruptFirst(h);
    await h.emit("session.execution.succeeded", "root");
    await settle();
    expect(h.removes).toEqual(["root"]);
    expect(await retryInstruction(h, "c2")).toContain(HARD_CAP);
  });

  it("resets the count once that agent completes a turn successfully", async () => {
    const h = createHarness();
    await interruptFirst(h);
    await h.start("c2");
    await h.emit("session.execution.succeeded", "c2");
    expect(await retryInstruction(h, "c3")).toContain("at most 1 fresh delegation");
  });

  it("resets the count when the root session is deleted", async () => {
    const h = createHarness();
    await interruptFirst(h);
    await h.emit("session.deleted", "root");
    expect(await retryInstruction(h, "c2")).toContain("at most 1 fresh delegation");
  });

  it("does not treat parallel same-role siblings as retries of each other", async () => {
    const h = createHarness();
    await h.start("c1");
    await h.start("c2");
    await h.stall();
    expect(h.puts.at(-1)!.additionalWorkers).toHaveLength(1);
    expect(h.puts.at(-1)!.instruction).not.toContain(HARD_CAP);
    await h.emit("session.execution.interrupted", "c1");
    await h.emit("session.execution.interrupted", "c2");
    expect(await retryInstruction(h, "c3")).toContain(HARD_CAP);
  });
});

describe("uninterruptible child deletion", () => {
  it("drops the recovery note of a deleted stuck child", async () => {
    const h = createHarness({ interrupt: "missing" });
    await h.start("c1");
    await h.stall();
    expect(h.puts.at(-1)!.instruction).toContain("Do not start a replacement");
    await h.emit("session.deleted", "c1");
    await settle();
    expect(h.removes).toEqual(["root"]);
  });
});

describe("Fix E: interrupt budget and exhaustion", () => {
  it("keeps the budget while interrupt is unavailable and reports it once", async () => {
    const h = createHarness({ interrupt: "missing" });
    await h.start("c1");
    await h.stall();
    await h.advance(60_000);
    await h.advance(60_000);
    const detail = h.effortState.getWorkerDetails("root")[0]!;
    expect(detail.status).toBe("stalled");
    expect(detail.stallReason).toContain("could not interrupt");
    const reports = h.effortState
      .getActivity("root")
      .filter((entry) => entry.label.includes("could not interrupt"));
    expect(reports).toHaveLength(1);
    expect(h.puts).toHaveLength(1);
    h.ctx.session!.interrupt = h.interrupt;
    await h.advance(60_000);
    expect(h.interrupts).toEqual(["c1"]);
  });

  it("heals the report raised by a repeated silent stall without a nudge", async () => {
    const h = createHarness({ interrupt: "missing" });
    await h.start("c1");
    const progress = () =>
      h.emit("session.text.delta", "c1", { delta: "a fresh and sufficiently long answer chunk" });
    for (let round = 0; round < 2; round += 1) {
      await h.advance(90_000);
      await progress();
    }
    await h.advance(90_000);
    expect(h.effortState.getWorkerDetails("root")[0]!.status).toBe("stalled");
    await progress();
    expect(h.effortState.getWorkerDetails("root")[0]).toMatchObject({
      status: "running",
      health: "healthy",
    });
    expect(h.removes).toEqual(["root"]);
  });

  it("stops after two failed attempts and surfaces the exhaustion", async () => {
    const h = createHarness({ interrupt: "fail" });
    await h.start("c1");
    await h.stall();
    await h.advance(60_000);
    await h.advance(60_000);
    await h.advance(60_000);
    expect(h.interrupts).toHaveLength(2);
    expect(h.effortState.getWorkerDetails("root")[0]!.stallReason).toContain("could not interrupt");
    expect(h.puts).toHaveLength(1);
    expect(h.puts[0]!.instruction).toContain("could not be interrupted");
  });
});

describe("Fix F: alternating tool loops", () => {
  async function alternate(
    h: ReturnType<typeof createHarness>,
    calls: number,
    outcome: "success" | "failed",
    offset = 0,
  ): Promise<void> {
    for (let index = offset; index < offset + calls; index += 1) {
      const tool = index % 2 === 0 ? "read" : "grep";
      const data = { id: `call-${index}`, tool, input: { tool } };
      await h.emit("session.tool.called", "c1", data);
      await h.emit(`session.tool.${outcome}`, "c1", { ...data, error: `boom ${tool}` });
      await settle();
    }
  }

  it("steers once for a successful A-B-A-B cycle and never interrupts it", async () => {
    const h = createHarness();
    await h.start("c1");
    await alternate(h, 7, "success");
    expect(h.prompts).toHaveLength(0);
    await alternate(h, 9, "success", 7);
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).toContain("alternating");
    await h.advance(61_000);
    expect(h.interrupts).toEqual([]);
  });

  it("steers a successful cycle only once despite commentary between calls", async () => {
    const h = createHarness();
    await h.start("c1");
    for (let index = 0; index < 20; index += 1) {
      await alternate(h, 1, "success", index);
      const commentary = Array.from(
        { length: 7 },
        (_, part) => `Note ${index}-${part}: checked area ${index * 31 + part * 7} of the brief. `,
      ).join("");
      expect(commentary.length).toBeGreaterThan(250);
      await h.emit("session.text.delta", "c1", { delta: commentary });
    }
    expect(h.prompts).toHaveLength(1);
  });

  it("still catches a freeze after commentary on a steered cycle", async () => {
    const h = createHarness();
    await h.start("c1");
    await alternate(h, 8, "success");
    await h.emit("session.text.delta", "c1", { delta: "Comparing both results before going on." });
    await h.advance(90_000);
    await h.advance(1_000);
    await h.advance(60_000);
    expect(h.interrupts).toEqual(["c1"]);
  });

  it("interrupts when every call in the cycle failed", async () => {
    const h = createHarness();
    await h.start("c1");
    await alternate(h, 12, "failed");
    expect(h.interrupts).toEqual(["c1"]);
  });

  it("heals once the cycle is broken", async () => {
    const h = createHarness();
    await h.start("c1");
    await alternate(h, 8, "success");
    const data = { id: "other", tool: "write", input: {} };
    await h.emit("session.tool.called", "c1", data);
    expect(h.effortState.getWorkerDetails("root")[0]!.health).toBe("healthy");
  });
});

const CATALOG: ModelInfoLike[] = [
  { providerID: "openai", id: "gpt-test", variants: ["low", "medium", "high", "xhigh"] },
];

function delegation(config: OcStudioConfig = createDefaultConfig()) {
  const effortState = new EffortStateManager();
  const before = createBeforeExecuteHook({
    ctx: { session: { get: async () => ({ model: { providerID: "openai", id: "gpt-test" } }) } },
    config,
    effortState,
    getModelCatalog: async () => CATALOG,
  });
  return { before, effortState };
}

function call(tool: string, input: Record<string, unknown>): BeforeExecuteEventLike {
  return {
    tool,
    sessionID: "s1",
    agent: "creative-director",
    input: { agent: "copywriter", description: "d", prompt: "p", ...input },
  };
}

describe("Fix C: a user-pinned role variant beats the director effort hint", () => {
  function pinned() {
    const config = createDefaultConfig();
    config.roles.copywriter!.model = "openai/gpt-test#high";
    return delegation(config);
  }

  it("keeps the pin and omits effort metadata", async () => {
    const { before, effortState } = pinned();
    const event = call("oc_delegate", { effort: "low" });
    await before(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#high");
    const detail = effortState.getWorkerDetails("s1")[0]!;
    expect(detail.variant).toBe("high");
    expect(detail.effort).toBeUndefined();
  });

  it("still lets an explicit session lock override the pin", async () => {
    const { before, effortState } = pinned();
    effortState.setEffortSync("s1", "low");
    const event = call("oc_delegate", { effort: "deep" });
    await before(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#low");
    expect(effortState.getWorkerDetails("s1")[0]!.effort).toBe("low");
  });
});

describe("Fix D: every direct subagent call is tracked", () => {
  it("tracks an explicit model without rewriting it", async () => {
    const { before, effortState } = delegation();
    effortState.setEffortSync("s1", "low");
    const event = call("subagent", { model: "openai/gpt-test#high" });
    await before(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#high");
    const detail = effortState.getWorkerDetails("s1")[0]!;
    expect(detail).toMatchObject({ model: "openai/gpt-test", variant: "high" });
    expect(detail.effort).toBeUndefined();
  });

  it("tracks an auto session without injecting a model", async () => {
    const { before, effortState } = delegation();
    const event = call("subagent", {});
    await before(event);
    expect(event.input).not.toHaveProperty("model");
    expect(effortState.getActiveWorkers("s1")).toHaveLength(1);
  });
});

describe("Fix G: schema and prompt contract", () => {
  it("describes every oc_delegate property", () => {
    const properties: Record<string, { description?: string }> = OC_DELEGATE_INPUT_SCHEMA.properties;
    for (const [name, property] of Object.entries(properties)) {
      expect(property.description, name).toBeTruthy();
    }
    expect(properties.sessionID!.description).toMatch(/revision/i);
    expect(properties.effort!.description).toMatch(/lock.*pin/i);
  });

  it("caps QA revisions in the director and guardian prompts", () => {
    for (const name of ["creative-director", "brand-guardian"]) {
      const prompt = readFileSync(new URL(`../prompts/${name}.md`, import.meta.url), "utf8");
      expect(prompt, name).toMatch(/at most 2 (QA )?revision rounds/i);
    }
  });
});
