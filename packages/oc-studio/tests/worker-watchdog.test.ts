import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WATCHDOG_CONFIG,
  createDefaultConfig,
  loadConfig,
  resolveWatchdogConfig,
} from "../src/config.js";
import type { WatchdogConfig } from "../src/config.js";
import { releaseDelegatedWorker, trackDelegatedWorker } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import { SESSION_LIFECYCLE_EVENT_TYPES, watchSessionLifecycle } from "../src/lifecycle.js";
import {
  appendBoundedTail,
  createToolCallHistory,
  detectRepetitionLoop,
  recordToolCall,
} from "../src/worker-watchdog-detectors.js";
import type { ToolCallEntry, ToolCallHistory } from "../src/worker-watchdog-detectors.js";
import { WATCHDOG_RECOVERY_INSTRUCTION_KEY, WorkerWatchdog } from "../src/worker-watchdog.js";
import type {
  WorkerWatchdogContextLike,
  WorkerWatchdogUpdateEvent,
} from "../src/worker-watchdog.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempDirs: string[] = [];
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup();
    } catch {
      // Best-effort test cleanup.
    }
  }
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

interface PromptCall {
  sessionID: string;
  delivery?: string;
  text: string;
}

interface InstructionPutCall {
  sessionID: string;
  key: string;
  value: unknown;
}

interface InstructionRemoveCall {
  sessionID: string;
  key: string;
}

interface HarnessBehavior {
  interruptFailuresRemaining: number;
  putFailuresRemaining: number;
  getFailuresRemaining: number;
  getNullRemaining: number;
  getUndefinedRemaining: number;
  interruptAttempts: number;
  putAttempts: number;
  getCalls: number;
  interruptGate?: Promise<void>;
}

interface Harness {
  clock: { now: number };
  prompts: PromptCall[];
  interrupts: Array<{ sessionID: string }>;
  puts: InstructionPutCall[];
  removes: InstructionRemoveCall[];
  updates: WorkerWatchdogUpdateEvent[];
  emittedStates: string[];
  sessionInfo: Map<string, { parentID?: string; agent?: string }>;
  effortState: EffortStateManager;
  watchdog: WorkerWatchdog;
  behavior: HarnessBehavior;
}

async function settle(rounds = 12): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve();
  }
}

function createHarness(
  configOverrides: Partial<WatchdogConfig> = {},
  signal?: AbortSignal,
  getRoleHasFallback?: (roleId: string) => boolean,
): Harness {
  const clock = { now: 1_000_000 };
  const prompts: PromptCall[] = [];
  const interrupts: Array<{ sessionID: string }> = [];
  const puts: InstructionPutCall[] = [];
  const removes: InstructionRemoveCall[] = [];
  const updates: WorkerWatchdogUpdateEvent[] = [];
  const emittedStates: string[] = [];
  const sessionInfo = new Map<string, { parentID?: string; agent?: string }>();
  const effortState = new EffortStateManager();
  const behavior: HarnessBehavior = {
    interruptFailuresRemaining: 0,
    putFailuresRemaining: 0,
    getFailuresRemaining: 0,
    getNullRemaining: 0,
    getUndefinedRemaining: 0,
    interruptAttempts: 0,
    putAttempts: 0,
    getCalls: 0,
  };
  const ctx: WorkerWatchdogContextLike = {
    session: {
      get: async ({ sessionID }) => {
        behavior.getCalls += 1;
        if (behavior.getFailuresRemaining > 0) {
          behavior.getFailuresRemaining -= 1;
          throw new Error("transient session.get failure");
        }
        if (behavior.getNullRemaining > 0) {
          behavior.getNullRemaining -= 1;
          return null;
        }
        if (behavior.getUndefinedRemaining > 0) {
          behavior.getUndefinedRemaining -= 1;
          return undefined;
        }
        return sessionInfo.get(sessionID) ?? {};
      },
      prompt: async (input) => {
        prompts.push({
          sessionID: input.sessionID,
          ...(input.delivery ? { delivery: input.delivery } : {}),
          text: input.text,
        });
      },
      interrupt: async (input) => {
        behavior.interruptAttempts += 1;
        interrupts.push({ sessionID: input.sessionID });
        await behavior.interruptGate;
        if (behavior.interruptFailuresRemaining > 0) {
          behavior.interruptFailuresRemaining -= 1;
          throw new Error("transient interrupt failure");
        }
      },
      instructions: {
        entry: {
          put: async (input) => {
            behavior.putAttempts += 1;
            if (behavior.putFailuresRemaining > 0) {
              behavior.putFailuresRemaining -= 1;
              throw new Error("transient instructions.put failure");
            }
            puts.push({ sessionID: input.sessionID, key: input.key, value: input.value });
          },
          remove: async (input) => {
            removes.push({ sessionID: input.sessionID, key: input.key });
          },
        },
      },
    },
  };
  const watchdog = new WorkerWatchdog({
    ctx,
    config: {
      ...DEFAULT_WATCHDOG_CONFIG,
      checkIntervalMs: 120_000,
      ...configOverrides,
    },
    effortState,
    now: () => clock.now,
    ...(signal ? { signal } : {}),
    ...(getRoleHasFallback ? { getRoleHasFallback } : {}),
    onWorkerChange: (event) => {
      updates.push(event);
    },
    emitState: (sessionID) => {
      emittedStates.push(sessionID);
    },
  });
  cleanups.push(() => watchdog.dispose());
  return {
    clock,
    prompts,
    interrupts,
    puts,
    removes,
    updates,
    emittedStates,
    sessionInfo,
    effortState,
    watchdog,
    behavior,
  };
}

async function emit(
  harness: Harness,
  type: string,
  data: Record<string, unknown>,
): Promise<void> {
  await harness.watchdog.handleEvent({ type, data });
}

async function startChild(
  harness: Harness,
  options: { child?: string; parent?: string; agent?: string } = {},
): Promise<string> {
  const child = options.child ?? "child-1";
  const parent = options.parent ?? "root-1";
  const agent = options.agent ?? "copywriter";
  harness.sessionInfo.set(child, { parentID: parent, agent });
  await emit(harness, "session.created", { sessionID: child, parentID: parent, agent });
  await emit(harness, "session.execution.started", { sessionID: child });
  return child;
}

/** Generates distinct reasoning text with no repeated >=36-char clause/block. */
function distinctReasoning(index: number): string {
  const tag = `${index.toString(36)}x${(index * 7).toString(36)}y${(index * 13).toString(36)}`;
  return `Step ${tag}: inspect ${tag} panel ${tag} lighting ${tag} layout ${tag} and record ${tag}.`;
}

describe("worker watchdog detectors", () => {
  it("bounds rolling tails while preserving recent deltas", () => {
    expect(appendBoundedTail("abc", "def")).toBe("abcdef");
    expect(appendBoundedTail("abcdef", "ghij", 5)).toBe("fghij");
    expect(appendBoundedTail("abc", "0123456789", 4)).toBe("6789");
  });

  it("detects repeated clauses and repeated 48-char blocks without false positives", () => {
    const clause = "I need to verify the render pipeline again before continuing.";
    const repeated = Array.from({ length: 4 }, () => clause).join(" ");
    const clauseResult = detectRepetitionLoop(repeated, 4);
    expect(clauseResult.detected).toBe(true);
    expect(clauseResult.count).toBeGreaterThanOrEqual(4);
    expect(clauseResult.sample).toContain("render pipeline");

    expect(detectRepetitionLoop(Array.from({ length: 3 }, () => clause).join(" "), 4).detected).toBe(
      false,
    );

    const block = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL";
    const repeatedBlock = Array.from({ length: 4 }, () => block).join("");
    const blockResult = detectRepetitionLoop(repeatedBlock, 4);
    expect(blockResult.detected).toBe(true);
    expect(blockResult.count).toBeGreaterThanOrEqual(4);

    const clean = [
      "# Plan",
      "## Step 1: inspect project brief and gather target audience constraints.",
      "## Step 2: compare palette contrast against accessibility requirements.",
      "## Step 3: draft three alternative headline directions for review.",
      "```json",
      '{"layout":"split","ratio":"4:5","headline":"Launch soon"}',
      "```",
      "## Step 4: render a contact sheet and verify typography hierarchy.",
    ].join("\n");
    expect(detectRepetitionLoop(clean, 4).detected).toBe(false);
  });

  it("flags consecutive identical tool calls and repeated tool errors", () => {
    const history: ToolCallHistory = createToolCallHistory();
    const entry = (inputHash: string, failed = false, errorSig?: string): ToolCallEntry => ({
      tool: "read",
      inputHash,
      failed,
      ...(errorSig ? { errorSig } : {}),
    });
    expect(recordToolCall(history, entry("same"), 4).detected).toBe(false);
    expect(recordToolCall(history, entry("same"), 4).detected).toBe(false);
    expect(recordToolCall(history, entry("same"), 4).detected).toBe(false);
    const identical = recordToolCall(history, entry("same"), 4);
    expect(identical).toMatchObject({
      detected: true,
      kind: "identical_tool_call",
      tool: "read",
      count: 4,
    });

    for (let index = 0; index < 12; index += 1) {
      recordToolCall(history, { tool: "write", inputHash: `path-${index}`, failed: false }, 4);
    }
    expect(history.entries).toHaveLength(10);

    const errorHistory = createToolCallHistory();
    for (let index = 0; index < 3; index += 1) {
      const result = recordToolCall(
        errorHistory,
        { tool: "shell", inputHash: `cmd-${index}`, failed: true, errorSig: "EPERM denied" },
        4,
      );
      expect(result.detected).toBe(false);
    }
    const repeatedError = recordToolCall(
      errorHistory,
      { tool: "shell", inputHash: "cmd-3", failed: true, errorSig: "EPERM denied" },
      4,
    );
    expect(repeatedError).toMatchObject({
      detected: true,
      kind: "repeated_tool_error",
      tool: "shell",
      count: 4,
    });

    const distinctHistory = createToolCallHistory();
    for (let index = 0; index < 8; index += 1) {
      const result = recordToolCall(
        distinctHistory,
        { tool: index % 2 === 0 ? "read" : "write", inputHash: `unique-${index}`, failed: false },
        4,
      );
      expect(result.detected).toBe(false);
    }
    const arrayHistory: ToolCallEntry[] = [];
    for (let index = 0; index < 4; index += 1) {
      recordToolCall(arrayHistory, entry("array-same"), 4);
    }
    expect(arrayHistory).toHaveLength(4);
  });
});

describe("watchdog config", () => {
  it("exposes validated defaults, clamps layers, and warns on invalid values", () => {
    expect(DEFAULT_WATCHDOG_CONFIG).toEqual({
      enabled: true,
      checkIntervalMs: 15_000,
      silentWarnMs: 90_000,
      graceAfterNudgeMs: 60_000,
      activeToolMultiplier: 4,
      maxIdenticalToolCalls: 4,
      maxRepeatedClauses: 4,
      maxInterruptAttempts: 2,
      maxAlternationRepeats: 5,
    });
    expect(createDefaultConfig().global.watchdog).toBeUndefined();
    expect(resolveWatchdogConfig(undefined)).toEqual(DEFAULT_WATCHDOG_CONFIG);
    expect(
      resolveWatchdogConfig({
        enabled: false,
        checkIntervalMs: 1,
        activeToolMultiplier: 99,
        maxIdenticalToolCalls: 0,
      }),
    ).toMatchObject({
      enabled: false,
      checkIntervalMs: 1_000,
      activeToolMultiplier: 10,
      maxIdenticalToolCalls: 2,
    });

    const workspaceDir = makeTempDir("oc-studio-watchdog-ws-");
    const userConfigDir = makeTempDir("oc-studio-watchdog-user-");
    writeJson(join(userConfigDir, "oc-studio.json"), {
      global: {
        watchdog: {
          checkIntervalMs: 500,
          silentWarnMs: "nope",
          graceAfterNudgeMs: 70_000,
          maxRepeatedClauses: 100,
        },
      },
    });
    writeJson(join(workspaceDir, ".opencode", "oc-studio.json"), {
      global: {
        watchdog: {
          silentWarnMs: 120_000,
          activeToolMultiplier: 0,
        },
      },
    });
    const loaded = loadConfig({
      workspaceDir,
      packageRoot,
      userConfigDir,
      pluginOptions: {
        global: { watchdog: { enabled: false, maxIdenticalToolCalls: 1 } },
      },
    });
    expect(loaded.config.global.watchdog).toEqual({
      enabled: false,
      checkIntervalMs: 1_000,
      silentWarnMs: 120_000,
      graceAfterNudgeMs: 70_000,
      activeToolMultiplier: 1,
      maxIdenticalToolCalls: 2,
      maxRepeatedClauses: 20,
      maxInterruptAttempts: 2,
      maxAlternationRepeats: 5,
    });
    expect(loaded.warnings.join(" ")).toContain("watchdog");
    expect(loaded.warnings.join(" ")).toContain("invalid");

    const defaultsLoaded = loadConfig({
      workspaceDir: makeTempDir("oc-studio-watchdog-default-ws-"),
      packageRoot,
      userConfigDir: makeTempDir("oc-studio-watchdog-default-user-"),
    });
    expect(defaultsLoaded.config.global.watchdog).toEqual(DEFAULT_WATCHDOG_CONFIG);
    expect(defaultsLoaded.warnings).toEqual([]);

    writeJson(join(userConfigDir, "oc-studio.json"), { global: { watchdog: "broken" } });
    const invalidShape = loadConfig({
      workspaceDir: makeTempDir("oc-studio-watchdog-shape-ws-"),
      packageRoot,
      userConfigDir,
    });
    expect(invalidShape.config.global.watchdog).toEqual(DEFAULT_WATCHDOG_CONFIG);
    expect(invalidShape.warnings.join(" ")).toContain("watchdog");
  });

  it("respects enabled: false and performs no supervision", async () => {
    const harness = createHarness({ enabled: false });
    const child = await startChild(harness);
    await emit(harness, "session.reasoning.started", { sessionID: child });
    harness.clock.now += 1_000_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.puts).toHaveLength(0);
  });
});

describe("WorkerWatchdog liveness supervision", () => {
  it("never nudges or interrupts healthy deep reasoning over 15+ minutes", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    for (let step = 0; step < 180; step += 1) {
      harness.clock.now += 5_000;
      await emit(harness, "session.reasoning.delta", {
        sessionID: child,
        delta: distinctReasoning(step),
      });
      harness.watchdog.check();
      expect(harness.prompts).toHaveLength(0);
      expect(harness.interrupts).toHaveLength(0);
    }
    const detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail?.health).toBe("healthy");
    expect(detail?.phase).toBe("thinking");
    expect(detail?.reasoningChars).toBeGreaterThan(0);
    expect(harness.updates.some((event) => event.health === "stalled_warning")).toBe(false);
  });

  it("extends the quiet window for active shell/tool work and never Stage-2 interrupts active long renders", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    harness.clock.now += 5_000;
    await emit(harness, "session.shell.started", {
      sessionID: child,
      shell: { id: "sh-1", command: "ffmpeg -i input.mp4 output.mp4" },
    });
    harness.clock.now += 300_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    expect(harness.interrupts).toHaveLength(0);
    harness.clock.now += 59_999;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    harness.clock.now += 1;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(1);
    expect(harness.interrupts).toHaveLength(0);
    const warned = harness.effortState.getWorkerDetails("root-1")[0];
    expect(warned).toMatchObject({ status: "stalled", health: "stalled_warning", phase: "shell" });

    // Active shell work may legitimately run >15 minutes with zero progress events.
    harness.clock.now += 540_000;
    harness.watchdog.check();
    await settle();
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.prompts).toHaveLength(1);
    harness.clock.now += 600_000;
    harness.watchdog.check();
    await settle();
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.puts).toHaveLength(0);

    const toolChild = await startChild(harness, {
      child: "tool-child",
      parent: "root-tool",
      agent: "renderer",
    });
    await emit(harness, "session.tool.called", {
      sessionID: toolChild,
      id: "call-ffmpeg",
      tool: "ffmpeg",
      input: { args: "-i source.mp4 out.mp4" },
    });
    harness.clock.now += 1_000_000;
    harness.watchdog.check();
    await settle();
    expect(harness.interrupts.some((call) => call.sessionID === toolChild)).toBe(false);
  });

  it("escalates a silent frozen stream from soft steer to one interrupt and parent recovery", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.reasoning.started", { sessionID: child });
    harness.clock.now += 89_999;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    harness.clock.now += 1;
    harness.watchdog.check();

    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]).toMatchObject({ sessionID: child, delivery: "steer" });
    expect(harness.prompts[0]!.text).toContain("[OC-Studio Watchdog] No progress detected for 90s.");
    expect(harness.prompts[0]!.text).toContain(
      "Immediately execute your next concrete tool call or return your current result/blocker.",
    );
    let detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail).toMatchObject({
      status: "stalled",
      health: "stalled_warning",
      childSessionID: child,
    });
    expect(detail?.stallReason).toContain("No progress");
    expect(harness.effortState.getActivity("root-1").some((entry) => entry.label.includes("nudge"))).toBe(
      true,
    );

    harness.clock.now += 30_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(1);
    expect(harness.interrupts).toHaveLength(0);

    harness.clock.now += 29_999;
    harness.watchdog.check();
    expect(harness.interrupts).toHaveLength(0);

    harness.clock.now += 1;
    harness.watchdog.check();
    await settle();
    expect(harness.interrupts).toEqual([{ sessionID: child }]);
    detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail).toMatchObject({
      status: "interrupted",
      health: "interrupted_stall",
    });
    expect(harness.puts).toHaveLength(1);
    const put = harness.puts[0]!;
    expect(put).toMatchObject({
      sessionID: "root-1",
      key: WATCHDOG_RECOVERY_INSTRUCTION_KEY,
    });
    expect(put.value).toMatchObject({
      agent: "copywriter",
      childSessionID: child,
      phase: "thinking",
      reasoningChars: 0,
      outputChars: 0,
      toolCount: 0,
      lastTool: "none",
    });
    const recovery = put.value as Record<string, unknown>;
    expect(recovery.elapsedSec).toBe(150);
    expect(recovery.lastEventAgeSec).toBe(150);
    expect(String(recovery.reason)).toContain("Silent stall persisted");
    expect(String(recovery.instruction)).toContain("at most 1 fresh delegation");
    expect(String(recovery.instruction)).toContain("WITHOUT reusing");
    expect(String(recovery.instruction)).toContain(child);

    harness.clock.now += 60_000;
    harness.watchdog.check();
    expect(harness.interrupts).toHaveLength(1);
    expect(harness.puts).toHaveLength(1);

    await emit(harness, "session.execution.succeeded", { sessionID: "root-1" });
    expect(harness.removes).toEqual([
      { sessionID: "root-1", key: WATCHDOG_RECOVERY_INSTRUCTION_KEY },
    ]);
  });

  it("self-heals after Stage 1 when genuine new progress arrives", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.reasoning.started", { sessionID: child });
    harness.clock.now += 90_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(1);

    harness.clock.now += 5_000;
    await emit(harness, "session.reasoning.delta", {
      sessionID: child,
      delta: distinctReasoning(42),
    });
    const detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail?.health).toBe("healthy");
    expect(detail?.status).toBe("running");
    expect(detail?.stallReason).toBeUndefined();
    expect(detail?.reasoningChars).toBe(distinctReasoning(42).length);

    harness.clock.now += 120_000;
    harness.watchdog.check();
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.puts).toHaveLength(0);
  });

  it("detects reasoning repetition loops, steers once, and interrupts persistent loops", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    const clause = "I must check the render output again and verify every frame carefully.";
    for (let repeat = 0; repeat < 3; repeat += 1) {
      harness.clock.now += 2_000;
      await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
      expect(harness.prompts).toHaveLength(0);
    }
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.delivery).toBe("steer");
    expect(harness.prompts[0]!.text).toContain("[OC-Studio Watchdog] Repetition/tool loop detected");
    expect(harness.prompts[0]!.text).toContain("Stop repeating, switch approach immediately");
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      status: "stalled",
      health: "loop_detected",
    });

    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    expect(harness.interrupts).toHaveLength(0);
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    await settle();
    expect(harness.interrupts).toEqual([{ sessionID: child }]);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      status: "interrupted",
      health: "interrupted_loop",
    });
    expect(harness.puts).toHaveLength(1);
    expect(harness.puts[0]!.sessionID).toBe("root-1");
  });

  it("clears a repetition nudge only after substantial clean output", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    const clause = "The same caption line is being drafted over and over without any new detail.";
    for (let repeat = 0; repeat < 4; repeat += 1) {
      harness.clock.now += 2_000;
      await emit(harness, "session.text.delta", { sessionID: child, delta: clause });
    }
    expect(harness.prompts).toHaveLength(1);
    harness.clock.now += 2_000;
    await emit(harness, "session.text.delta", {
      sessionID: child,
      delta: "Short",
    });
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      health: "loop_detected",
      status: "stalled",
    });
    harness.clock.now += 2_000;
    const clean = Array.from({ length: 8 }, (_, index) => distinctReasoning(index + 20)).join(" ");
    expect(clean.length).toBeGreaterThanOrEqual(200);
    await emit(harness, "session.text.delta", { sessionID: child, delta: clean });
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      health: "healthy",
      status: "running",
      phase: "streaming",
    });
    harness.clock.now += 200_000;
    harness.watchdog.check();
    expect(harness.interrupts).toHaveLength(0);
  });

  it("handles identical tool call loops and repeated tool error loops without flagging distinct calls", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    for (let call = 1; call <= 4; call += 1) {
      harness.clock.now += 500;
      await emit(harness, "session.tool.called", {
        sessionID: child,
        id: `call-${call}`,
        tool: "read",
        input: { path: "assets/logo.png" },
      });
      if (call < 4) expect(harness.prompts).toHaveLength(0);
    }
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.text).toContain("identical tool call");
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      status: "stalled",
      health: "loop_detected",
      toolCount: 4,
      lastTool: "read",
    });
    harness.clock.now += 500;
    await emit(harness, "session.tool.called", {
      sessionID: child,
      id: "call-5",
      tool: "read",
      input: { path: "assets/logo.png" },
    });
    expect(harness.interrupts).toHaveLength(0);
    harness.clock.now += 500;
    await emit(harness, "session.tool.called", {
      sessionID: child,
      id: "call-6",
      tool: "read",
      input: { path: "assets/logo.png" },
    });
    await settle();
    expect(harness.interrupts).toEqual([{ sessionID: child }]);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      status: "interrupted",
      health: "interrupted_loop",
    });

    const errorHarness = createHarness();
    const errorChild = await startChild(errorHarness);
    for (let call = 1; call <= 4; call += 1) {
      errorHarness.clock.now += 500;
      await emit(errorHarness, "session.tool.called", {
        sessionID: errorChild,
        id: `err-${call}`,
        tool: "shell",
        input: { command: `node script-${call}.js` },
      });
      await emit(errorHarness, "session.tool.failed", {
        sessionID: errorChild,
        id: `err-${call}`,
        error: { message: "EPERM permission denied" },
      });
    }
    expect(errorHarness.prompts).toHaveLength(1);
    expect(errorHarness.prompts[0]!.text).toContain("repeated tool error");
    errorHarness.clock.now += 500;
    await emit(errorHarness, "session.tool.called", {
      sessionID: errorChild,
      id: "err-5",
      tool: "shell",
      input: { command: "node script-5.js" },
    });
    await emit(errorHarness, "session.tool.failed", {
      sessionID: errorChild,
      id: "err-5",
      error: { message: "EPERM permission denied" },
    });
    expect(errorHarness.interrupts).toHaveLength(0);
    errorHarness.clock.now += 500;
    await emit(errorHarness, "session.tool.called", {
      sessionID: errorChild,
      id: "err-6",
      tool: "shell",
      input: { command: "node script-6.js" },
    });
    await emit(errorHarness, "session.tool.failed", {
      sessionID: errorChild,
      id: "err-6",
      error: { message: "EPERM permission denied" },
    });
    await settle();
    expect(errorHarness.interrupts).toEqual([{ sessionID: errorChild }]);

    const distinctHarness = createHarness();
    const distinctChild = await startChild(distinctHarness);
    for (let call = 1; call <= 10; call += 1) {
      distinctHarness.clock.now += 500;
      await emit(distinctHarness, "session.tool.called", {
        sessionID: distinctChild,
        id: `distinct-${call}`,
        tool: call % 2 === 0 ? "read" : "write",
        input: { path: `file-${call}.txt` },
      });
      await emit(distinctHarness, "session.tool.success", {
        sessionID: distinctChild,
        id: `distinct-${call}`,
      });
    }
    expect(distinctHarness.prompts).toHaveLength(0);
    expect(distinctHarness.interrupts).toHaveLength(0);
  });

  it("never nudges or interrupts root user sessions or ses_aut_* automation sessions", async () => {
    const harness = createHarness();
    const root = "root-1";
    harness.sessionInfo.set(root, { agent: "creative-director" });
    await emit(harness, "session.created", { sessionID: root, agent: "creative-director" });
    await emit(harness, "session.execution.started", { sessionID: root });
    await emit(harness, "session.reasoning.started", { sessionID: root });
    harness.clock.now += 600_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.effortState.getWorkerDetails(root)).toHaveLength(0);

    const automation = "ses_aut_abc123";
    await emit(harness, "session.created", { sessionID: automation, agent: "automation" });
    await emit(harness, "session.execution.started", { sessionID: automation });
    await emit(harness, "session.reasoning.started", { sessionID: automation });
    await emit(harness, "session.created", {
      sessionID: "child-of-automation",
      parentID: automation,
      agent: "copywriter",
    });
    await emit(harness, "session.execution.started", { sessionID: "child-of-automation" });
    harness.clock.now += 600_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.puts).toHaveLength(0);
  });

  it("links tracked workerKey details and throttles progress telemetry updates", async () => {
    const harness = createHarness();
    harness.effortState.upsertWorkerDetail("root-1", {
      id: "copywriter:call-abc",
      roleId: "copywriter",
      label: "Copywriter",
      status: "running",
      taskSummary: "Write launch copy",
      model: "test/model",
    });
    const child = await startChild(harness);
    let detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail).toMatchObject({
      id: "copywriter:call-abc",
      taskSummary: "Write launch copy",
      model: "test/model",
      childSessionID: child,
      phase: "starting",
      health: "healthy",
    });
    const startUpdates = harness.updates.length;

    harness.clock.now += 500;
    await emit(harness, "session.reasoning.delta", {
      sessionID: child,
      delta: distinctReasoning(1),
    });
    expect(harness.updates.length).toBe(startUpdates + 1);
    expect(harness.updates.at(-1)).toMatchObject({
      workerId: "copywriter:call-abc",
      phase: "thinking",
      health: "healthy",
    });

    harness.clock.now += 500;
    await emit(harness, "session.text.delta", { sessionID: child, delta: "Drafting headline." });
    const streamingUpdates = harness.updates.length;
    expect(harness.updates.at(-1)).toMatchObject({ phase: "streaming" });

    harness.clock.now += 500;
    await emit(harness, "session.text.delta", { sessionID: child, delta: " Another line." });
    expect(harness.updates.length).toBe(streamingUpdates);

    harness.clock.now += 2_000;
    await emit(harness, "session.text.delta", { sessionID: child, delta: " Final line." });
    expect(harness.updates.length).toBe(streamingUpdates + 1);
    detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail?.outputChars).toBeGreaterThan(0);
    expect(detail?.health).toBe("healthy");
    expect(detail?.phase).toBe("streaming");

    harness.clock.now += 500;
    await emit(harness, "session.tool.called", {
      sessionID: child,
      id: "call-1",
      tool: "write",
      input: { path: "copy.md" },
    });
    detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail).toMatchObject({
      id: "copywriter:call-abc",
      phase: "tool",
      toolCount: 1,
      lastTool: "write",
    });
  });
});

describe("lifecycle watchdog wiring and disposal", () => {
  it("subscribes to watchdog telemetry and forwards events with optional watchdog compatibility", async () => {
    const events = [
      { type: "session.created", data: { sessionID: "child-1", parentID: "root-1", agent: "copywriter" } },
      { type: "session.execution.started", data: { sessionID: "child-1" } },
      { type: "session.reasoning.delta", data: { sessionID: "child-1", delta: "hello" } },
      { type: "session.execution.succeeded", data: { sessionID: "child-1" } },
    ];
    let subscribedTypes: string[] = [];
    const ctx = {
      event: {
        subscribe: (options: { types?: readonly string[] }) => {
          subscribedTypes = [...(options.types ?? [])];
          return (async function* () {
            for (const event of events) yield event;
          })();
        },
      },
    } as unknown as Parameters<typeof watchSessionLifecycle>[0];
    const seen: string[] = [];
    const emitted: string[] = [];
    const effortState = new EffortStateManager();
    await watchSessionLifecycle(ctx, {
      signal: new AbortController().signal,
      effortState,
      emitState: async (sessionID) => {
        emitted.push(sessionID);
      },
      watchdog: {
        handleEvent: async (event) => {
          seen.push((event as { type: string }).type);
        },
      },
    });
    expect(subscribedTypes).toEqual(expect.arrayContaining([...SESSION_LIFECYCLE_EVENT_TYPES]));
    expect(subscribedTypes).toEqual(
      expect.arrayContaining([
        "session.reasoning.delta",
        "session.text.delta",
        "session.tool.called",
        "session.shell.started",
        "session.compaction.started",
        "session.retry.scheduled",
      ]),
    );
    expect(seen).toEqual(events.map((event) => event.type));
    expect(emitted).toContain("child-1");

    const legacyEmitted: string[] = [];
    await watchSessionLifecycle(ctx, {
      signal: new AbortController().signal,
      effortState: new EffortStateManager(),
      emitState: async (sessionID) => {
        legacyEmitted.push(sessionID);
      },
    });
    expect(legacyEmitted).toContain("child-1");
  });

  it("clears timers on dispose and signal abort with no leaked handles", () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const abortedHarness = createHarness({ checkIntervalMs: 1_000 }, controller.signal);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    expect(vi.getTimerCount()).toBe(0);
    abortedHarness.watchdog.dispose();
    expect(vi.getTimerCount()).toBe(0);

    const disposedHarness = createHarness({ checkIntervalMs: 1_000 });
    expect(vi.getTimerCount()).toBe(1);
    disposedHarness.watchdog.dispose();
    expect(vi.getTimerCount()).toBe(0);
    disposedHarness.watchdog.dispose();
    expect(vi.getTimerCount()).toBe(0);

    createHarness({ enabled: false, checkIntervalMs: 1_000 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not block lifecycle terminal cleanup on a slow watchdog", async () => {
    const events = [
      { type: "session.reasoning.delta", data: { sessionID: "child-1", delta: "hello" } },
      { type: "session.execution.succeeded", data: { sessionID: "child-1" } },
    ];
    const ctx = {
      event: {
        subscribe: () =>
          (async function* () {
            for (const event of events) yield event;
          })(),
      },
    } as unknown as Parameters<typeof watchSessionLifecycle>[0];
    const effortState = new EffortStateManager();
    effortState.addWorker("child-1", "worker-1");
    const emitted: string[] = [];
    const never = new Promise<void>(() => undefined);
    await watchSessionLifecycle(ctx, {
      signal: new AbortController().signal,
      effortState,
      emitState: async (sessionID) => {
        emitted.push(sessionID);
      },
      watchdog: {
        handleEvent: () => never,
      },
    });
    expect(effortState.getActiveWorkers("child-1")).toHaveLength(0);
    expect(emitted).toContain("child-1");
  });
});

describe("watchdog false-positive and telemetry regressions", () => {
  it("treats streaming tool input as progress", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.tool.input.started", { sessionID: child });
    for (let chunk = 0; chunk < 5; chunk += 1) {
      harness.clock.now += 60_000;
      await emit(harness, "session.tool.input.delta", { sessionID: child, delta: "<div>hero</div>" });
      harness.watchdog.check();
    }
    expect(harness.prompts).toHaveLength(0);
    expect(harness.interrupts).toHaveLength(0);
    expect(SESSION_LIFECYCLE_EVENT_TYPES).toEqual(
      expect.arrayContaining(["session.tool.input.delta", "session.step.started"]),
    );
  });

  it("ignores divider and table-border runs but not repeated prose", () => {
    for (const run of ["-".repeat(400), "=".repeat(400), "| --- | --- |\n".repeat(30), " \n".repeat(200)]) {
      expect(detectRepetitionLoop(run, 4).detected).toBe(false);
    }
    expect(detectRepetitionLoop("render the frame again now. ".repeat(20), 4).detected).toBe(true);
  });

  it("batches repetition scans until enough text or time has passed", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    const clause = "I must check the render output again and verify every frame carefully. ";
    await emit(harness, "session.text.delta", { sessionID: child, delta: clause });
    for (let repeat = 0; repeat < 3; repeat += 1) {
      await emit(harness, "session.text.delta", { sessionID: child, delta: clause });
    }
    expect(harness.prompts).toHaveLength(0);
    harness.clock.now += 2_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(1);
  });

  it("emits state only on transitions and records the terminal status", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    const states = harness.emittedStates.length;
    const updates = harness.updates.length;
    harness.clock.now += 5_000;
    await emit(harness, "session.text.delta", { sessionID: child, delta: distinctReasoning(1) });
    harness.clock.now += 5_000;
    await emit(harness, "session.text.delta", { sessionID: child, delta: distinctReasoning(2) });
    expect(harness.updates.length).toBeGreaterThan(updates);
    // Only the phase changed, so no full state refresh is requested.
    expect(harness.emittedStates).toHaveLength(states);

    await emit(harness, "session.execution.failed", { sessionID: child });
    expect(harness.updates.at(-1)).toMatchObject({ sessionID: "root-1", status: "failed" });
    expect(harness.emittedStates.at(-1)).toBe("root-1");
    expect(harness.effortState.getWorkerHistory("root-1")[0]?.status).toBe("failed");
  });

  it("removes a lingering recovery instruction on dispose", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.reasoning.started", { sessionID: child });
    harness.clock.now += 90_000;
    harness.watchdog.check();
    harness.clock.now += 60_000;
    harness.watchdog.check();
    await settle(20);
    expect(harness.puts).toHaveLength(1);
    harness.watchdog.dispose();
    await settle();
    expect(harness.removes).toContainEqual({ sessionID: "root-1", key: WATCHDOG_RECOVERY_INSTRUCTION_KEY });
  });
});

describe("watchdog interrupt races, healing and reconnect", () => {
  async function stallToInterrupt(harness: Harness): Promise<string> {
    const child = await startChild(harness);
    await emit(harness, "session.reasoning.started", { sessionID: child });
    harness.clock.now += 90_000;
    harness.watchdog.check();
    harness.clock.now += 60_000;
    harness.watchdog.check();
    await settle();
    return child;
  }

  function gatedHarness(): { harness: Harness; release: () => void } {
    const harness = createHarness();
    let release!: () => void;
    harness.behavior.interruptGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { harness, release };
  }

  it("ignores an interrupt that resolves after its turn ended", async () => {
    const { harness, release } = gatedHarness();
    const child = await stallToInterrupt(harness);
    await emit(harness, "session.execution.succeeded", { sessionID: child });
    const updates = harness.updates.length;
    release();
    await settle(20);
    expect(harness.puts).toHaveLength(0);
    expect(harness.updates).toHaveLength(updates);
    expect(harness.effortState.getWorkerHistory("root-1")[0]?.status).toBe("completed");
  });

  it("records the stall once when the interrupted event beats interrupt()", async () => {
    const { harness, release } = gatedHarness();
    const child = await stallToInterrupt(harness);
    await emit(harness, "session.execution.interrupted", { sessionID: child });
    release();
    await settle(20);
    expect(harness.puts).toHaveLength(1);
    expect(harness.effortState.getWorkerHistory("root-1")[0]).toMatchObject({
      status: "interrupted",
      health: "interrupted_stall",
      stallReason: expect.stringContaining("Silent stall"),
    });
  });

  it.each([
    ["session.tool.success", { id: "unmatched" }],
    ["session.shell.ended", { shellID: "sh-1" }],
    ["session.compaction.ended", {}],
  ])("clears a silent warning when %s finishes", async (type, data) => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.compaction.started", { sessionID: child });
    harness.clock.now += 400_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(1);
    if (type !== "session.compaction.ended") {
      await emit(harness, "session.compaction.ended", { sessionID: child });
    }
    await emit(harness, type, { sessionID: child, ...data });
    harness.watchdog.check();
    await settle();
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.effortState.getWorkerDetails("root-1")[0]?.health).toBe("healthy");
  });

  it("applies a replaced live config without being recreated", async () => {
    let current: Partial<WatchdogConfig> = { silentWarnMs: 90_000, checkIntervalMs: 120_000 };
    const clock = { now: 0 };
    const prompts: unknown[] = [];
    const watchdog = new WorkerWatchdog({
      ctx: { session: { prompt: async (input) => { prompts.push(input); } } },
      getConfig: () => current,
      now: () => clock.now,
    });
    cleanups.push(() => watchdog.dispose());
    await watchdog.handleEvent({ type: "session.created", data: { sessionID: "c", parentID: "r" } });
    await watchdog.handleEvent({ type: "session.execution.started", data: { sessionID: "c" } });
    current = { silentWarnMs: 200_000, checkIntervalMs: 120_000 };
    clock.now = 100_000;
    watchdog.check();
    expect(prompts).toHaveLength(0);
    clock.now = 200_000;
    watchdog.check();
    expect(prompts).toHaveLength(1);
  });

  it("suspends stall ticks across a dropped event stream and resubscribes", async () => {
    const harness = createHarness();
    const controller = new AbortController();
    let subscriptions = 0;
    let reconnected!: () => void;
    const second = new Promise<void>((resolve) => { reconnected = resolve; });
    let dropped!: () => void;
    const drop = new Promise<void>((resolve) => { dropped = resolve; });
    const ctx = {
      event: {
        subscribe: () => (async function* () {
          subscriptions += 1;
          if (subscriptions === 1) {
            yield { type: "session.created", data: { sessionID: "c", parentID: "r", agent: "copywriter" } };
            yield { type: "session.execution.started", data: { sessionID: "c" } };
            await drop;
            throw new Error("transport reset");
          }
          reconnected();
          await new Promise<void>((resolve) => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
        })(),
      },
    } as unknown as Parameters<typeof watchSessionLifecycle>[0];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.useFakeTimers();
    const done = watchSessionLifecycle(ctx, {
      signal: controller.signal,
      effortState: harness.effortState,
      emitState: async () => undefined,
      watchdog: harness.watchdog,
      reconnect: { initialDelayMs: 10, settleMs: 20 },
    });
    await vi.advanceTimersByTimeAsync(0);
    dropped();
    await vi.advanceTimersByTimeAsync(0);
    harness.clock.now += 600_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(30);
    await second;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(0);
    harness.clock.now += 90_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("transport reset"));
    controller.abort();
    await done;
    warn.mockRestore();
  });

  it("closes running history entries when a session's workers are cleared", () => {
    const state = new EffortStateManager();
    state.upsertWorkerDetail("s1", { id: "a", status: "running" });
    state.upsertWorkerDetail("s1", { id: "b", status: "stalled" });
    state.clearWorkers("s1", "completed");
    expect(state.getWorkerHistory("s1").map((entry) => entry.status)).toEqual(["completed", "completed"]);
    state.upsertWorkerDetail("s1", { id: "c", status: "running" });
    state.clearWorkers("s1");
    expect(state.getWorkerHistory("s1")[0]).toMatchObject({ id: "c", status: "cancelled" });
  });
});

describe("watchdog review regressions", () => {
  it("keeps repetition loop hits and tails intact across interleaved one-character growth", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    const clause = "I must check the render output again and verify every frame carefully.";
    for (let repeat = 0; repeat < 4; repeat += 1) {
      harness.clock.now += 2_000;
      await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    }
    expect(harness.prompts).toHaveLength(1);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      health: "loop_detected",
      status: "stalled",
    });

    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: "a" });
    expect(harness.effortState.getWorkerDetails("root-1")[0]?.health).toBe("loop_detected");

    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    expect(harness.interrupts).toHaveLength(0);

    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: "a" });
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    await settle();
    expect(harness.interrupts).toEqual([{ sessionID: child }]);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      health: "interrupted_loop",
      status: "interrupted",
    });
  });

  it("does not let one-character drips bypass silent-stall Stage 2", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.reasoning.started", { sessionID: child });
    harness.clock.now += 90_000;
    harness.watchdog.check();
    expect(harness.prompts).toHaveLength(1);

    harness.clock.now += 10_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: "x" });
    expect(harness.effortState.getWorkerDetails("root-1")[0]?.health).toBe("stalled_warning");
    harness.clock.now += 50_000;
    harness.watchdog.check();
    await settle();
    expect(harness.interrupts).toEqual([{ sessionID: child }]);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      status: "interrupted",
      health: "interrupted_stall",
    });
  });

  it("heals a silent nudge only after substantial progress and escalates repeated stalls", async () => {
    const healed = createHarness();
    const child = await startChild(healed);
    await emit(healed, "session.reasoning.started", { sessionID: child });
    healed.clock.now += 90_000;
    healed.watchdog.check();
    expect(healed.prompts).toHaveLength(1);
    healed.clock.now += 5_000;
    await emit(healed, "session.reasoning.delta", {
      sessionID: child,
      delta: "a".repeat(24),
    });
    expect(healed.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      health: "healthy",
      status: "running",
    });
    healed.clock.now += 120_000;
    healed.watchdog.check();
    await settle();
    expect(healed.interrupts).toHaveLength(0);

    const repeated = createHarness();
    const repeatChild = await startChild(repeated);
    await emit(repeated, "session.reasoning.started", { sessionID: repeatChild });
    for (let episode = 1; episode <= 2; episode += 1) {
      repeated.clock.now += 90_000;
      repeated.watchdog.check();
      expect(repeated.prompts).toHaveLength(episode);
      repeated.clock.now += 5_000;
      await emit(repeated, "session.reasoning.delta", {
        sessionID: repeatChild,
        delta: distinctReasoning(episode + 10),
      });
      expect(repeated.effortState.getWorkerDetails("root-1")[0]?.health).toBe("healthy");
    }
    repeated.clock.now += 90_000;
    repeated.watchdog.check();
    await settle();
    expect(repeated.prompts).toHaveLength(2);
    expect(repeated.interrupts).toEqual([{ sessionID: repeatChild }]);
    expect(repeated.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      status: "interrupted",
      health: "interrupted_stall",
    });
  });

  it("never heals a tool_loop on success of the same looping tool", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    for (let call = 1; call <= 4; call += 1) {
      harness.clock.now += 500;
      await emit(harness, "session.tool.called", {
        sessionID: child,
        id: `loop-${call}`,
        tool: "shell",
        input: { command: `node run-${call}.js` },
      });
      await emit(harness, "session.tool.failed", {
        sessionID: child,
        id: `loop-${call}`,
        error: { message: "persistent failure" },
      });
    }
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.text).toContain("repeated tool error");
    harness.clock.now += 500;
    await emit(harness, "session.tool.called", {
      sessionID: child,
      id: "loop-5",
      tool: "shell",
      input: { command: "node run-5.js" },
    });
    await emit(harness, "session.tool.success", { sessionID: child, id: "loop-5" });
    await settle();
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      health: "loop_detected",
      status: "stalled",
    });
    expect(harness.prompts).toHaveLength(1);
  });

  it("parses resilient delta/tool payload shapes and skips unknown-tool loop detection", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    harness.clock.now += 500;
    await emit(harness, "session.reasoning.delta", {
      sessionID: child,
      content: "content-fallback-reasoning",
    });
    harness.clock.now += 500;
    await emit(harness, "session.text.delta", {
      sessionID: child,
      text: "text-fallback-output",
    });
    let detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail?.reasoningChars).toBe("content-fallback-reasoning".length);
    expect(detail?.outputChars).toBe("text-fallback-output".length);

    for (let call = 1; call <= 6; call += 1) {
      harness.clock.now += 2_500;
      await emit(harness, "session.tool.called", {
        sessionID: child,
        id: `unknown-${call}`,
        input: { path: "same/input" },
      });
    }
    await settle();
    expect(harness.prompts).toHaveLength(0);
    expect(harness.interrupts).toHaveLength(0);
    detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail?.lastTool).toBeUndefined();
    expect(detail?.toolCount).toBe(6);

    harness.clock.now += 2_500;
    await emit(harness, "session.tool.called", {
      sessionID: child,
      id: "call-shape",
      call: { name: "render-alpha" },
      input: { frame: 1 },
    });
    harness.clock.now += 2_500;
    await emit(harness, "session.tool.called", {
      sessionID: child,
      id: "meta-shape",
      metadata: { tool: "render-beta" },
      input: { frame: 2 },
    });
    detail = harness.effortState.getWorkerDetails("root-1")[0];
    expect(detail?.lastTool).toBe("render-beta");

    for (let call = 1; call <= 4; call += 1) {
      harness.clock.now += 2_500;
      await emit(harness, "session.tool.called", {
        sessionID: child,
        id: `render-${call}`,
        metadata: { tool: "render-beta" },
        input: { frame: 99 },
      });
      if (call < 4) expect(harness.prompts).toHaveLength(0);
    }
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.text).toContain('identical tool call "render-beta"');
  });

  it("handles parallel same-role telemetry without ghost fallback details", async () => {
    const harness = createHarness();
    harness.effortState.upsertWorkerDetail("root-1", {
      id: "copywriter:call-a",
      roleId: "copywriter",
      label: "Copywriter",
      status: "running",
    });
    harness.effortState.upsertWorkerDetail("root-1", {
      id: "copywriter:call-b",
      roleId: "copywriter",
      label: "Copywriter",
      status: "running",
    });
    const childA = await startChild(harness, {
      child: "child-a",
      parent: "root-1",
      agent: "copywriter",
    });
    const childB = await startChild(harness, {
      child: "child-b",
      parent: "root-1",
      agent: "copywriter",
    });
    let details = harness.effortState.getWorkerDetails("root-1");
    // Both children are ambiguous between the two tracked entries: no third or fourth entry.
    expect(details.map((detail) => detail.id).sort()).toEqual(["copywriter:call-a", "copywriter:call-b"]);

    const trackerA = details.find((detail) => detail.id === "copywriter:call-a")!;
    harness.effortState.upsertWorkerDetail("root-1", {
      ...trackerA,
      childSessionID: childA,
    });
    harness.clock.now += 500;
    await emit(harness, "session.reasoning.delta", {
      sessionID: childA,
      delta: distinctReasoning(3),
    });
    await settle();
    details = harness.effortState.getWorkerDetails("root-1");
    expect(details.some((detail) => detail.id === "copywriter:child-a")).toBe(false);
    expect(details.find((detail) => detail.id === "copywriter:call-a")?.childSessionID).toBe(
      childA,
    );
    expect(harness.updates.at(-1)?.workerId).toBe("copywriter:call-a");

    await emit(harness, "session.execution.succeeded", { sessionID: childB });
    await settle();
    details = harness.effortState.getWorkerDetails("root-1");
    expect(details.some((detail) => detail.id === "copywriter:child-b")).toBe(false);
    expect(details.some((detail) => detail.childSessionID === childB)).toBe(false);
  });

  it("walks parent chains to publish depth>=2 telemetry and recovery to the root session", async () => {
    const harness = createHarness();
    harness.sessionInfo.set("root-1", { agent: "creative-director" });
    harness.sessionInfo.set("mid-2", { parentID: "root-1", agent: "copywriter" });
    harness.sessionInfo.set("grand-3", { parentID: "mid-2", agent: "copywriter" });
    const grand = "grand-3";
    await emit(harness, "session.created", {
      sessionID: grand,
      parentID: "mid-2",
      agent: "copywriter",
    });
    await emit(harness, "session.execution.started", { sessionID: grand });
    await settle(50);

    expect(harness.effortState.getWorkerDetails("mid-2")).toHaveLength(0);
    expect(
      harness.effortState
        .getWorkerDetails("root-1")
        .some((detail) => detail.childSessionID === grand),
    ).toBe(true);
    expect(harness.updates.at(-1)?.sessionID).toBe("root-1");

    const clause = "The grandchild worker keeps repeating the same retry reasoning line.";
    for (let repeat = 0; repeat < 4; repeat += 1) {
      harness.clock.now += 2_000;
      await emit(harness, "session.reasoning.delta", { sessionID: grand, delta: clause });
    }
    expect(harness.prompts).toHaveLength(1);
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: grand, delta: clause });
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: grand, delta: clause });
    await settle();
    expect(harness.interrupts).toEqual([{ sessionID: grand }]);
    expect(harness.puts).toHaveLength(1);
    expect(harness.puts[0]!.sessionID).toBe("root-1");
    expect(harness.puts[0]!.value).toMatchObject({ childSessionID: grand });
    expect(harness.effortState.getActivity("root-1").length).toBeGreaterThan(0);
    expect(harness.effortState.getActivity("mid-2")).toHaveLength(0);
  });

  it("does not poison session metadata on transient lookup failures", async () => {
    for (const mode of ["throw", "null", "undefined"] as const) {
      const harness = createHarness();
      const child = `child-${mode}`;
      harness.sessionInfo.set(child, { parentID: "root-1", agent: "copywriter" });
      if (mode === "throw") harness.behavior.getFailuresRemaining = 1;
      if (mode === "null") harness.behavior.getNullRemaining = 1;
      if (mode === "undefined") harness.behavior.getUndefinedRemaining = 1;
      await emit(harness, "session.execution.started", { sessionID: child });
      await settle();
      expect(harness.behavior.getCalls).toBe(1);
      harness.clock.now += 4_999;
      await emit(harness, "session.execution.started", { sessionID: child });
      await settle();
      expect(harness.behavior.getCalls).toBe(1);
      harness.clock.now += 2;
      await emit(harness, "session.reasoning.started", { sessionID: child });
      await settle(30);
      expect(harness.behavior.getCalls).toBeGreaterThanOrEqual(2);
      harness.clock.now += 90_000;
      harness.watchdog.check();
      expect(harness.prompts).toHaveLength(1);
    }
  });

  it("keeps session.created, execution.started, and starting exemption idempotent", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", {
      sessionID: child,
      delta: distinctReasoning(4),
    });
    const before = harness.effortState.getWorkerDetails("root-1")[0]!;
    expect(before.reasoningChars).toBeGreaterThan(0);
    await emit(harness, "session.created", {
      sessionID: child,
      parentID: "root-1",
      agent: "copywriter",
    });
    const afterCreated = harness.effortState.getWorkerDetails("root-1")[0]!;
    expect(afterCreated.reasoningChars).toBe(before.reasoningChars);
    expect(afterCreated.phase).toBe("thinking");

    const clause = "The worker repeats this exact reasoning sentence over and over again now.";
    for (let repeat = 0; repeat < 4; repeat += 1) {
      harness.clock.now += 2_000;
      await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    }
    expect(harness.prompts).toHaveLength(1);
    await emit(harness, "session.execution.started", { sessionID: child });
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      health: "loop_detected",
      status: "stalled",
    });
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    harness.clock.now += 2_000;
    await emit(harness, "session.reasoning.delta", { sessionID: child, delta: clause });
    await settle();
    expect(harness.interrupts).toEqual([{ sessionID: child }]);

    const starting = createHarness();
    const startingChild = "child-starting";
    starting.sessionInfo.set(startingChild, { parentID: "root-1", agent: "copywriter" });
    await emit(starting, "session.created", {
      sessionID: startingChild,
      parentID: "root-1",
      agent: "copywriter",
    });
    starting.clock.now += 1_000_000;
    starting.watchdog.check();
    await settle();
    expect(starting.prompts).toHaveLength(0);
    expect(starting.interrupts).toHaveLength(0);
    await emit(starting, "session.execution.started", { sessionID: startingChild });
    starting.clock.now += 90_000;
    starting.watchdog.check();
    expect(starting.prompts).toHaveLength(1);
  });

  it("bounds and synchronizes activeToolIds with pendingTools", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    for (let call = 1; call <= 80; call += 1) {
      harness.clock.now += 10;
      await emit(harness, "session.tool.called", {
        sessionID: child,
        id: `bounded-${call}`,
        tool: "read",
        input: { path: `file-${call}.txt` },
      });
    }
    const internals = harness.watchdog as unknown as {
      workers: Map<
        string,
        {
          activeToolIds: Set<string>;
          pendingTools: Map<string, { activeId: string }>;
        }
      >;
    };
    const state = internals.workers.get(child)!;
    expect(internals.workers.size).toBe(1);
    expect(state.activeToolIds.size).toBeLessThanOrEqual(64);
    expect(state.pendingTools.size).toBeLessThanOrEqual(64);
    const pendingActiveIds = new Set(
      [...state.pendingTools.values()].map((pending) => pending.activeId),
    );
    expect(state.activeToolIds).toEqual(pendingActiveIds);
    const activeBefore = new Set(state.activeToolIds);
    const oldestActive = activeBefore.values().next().value as string;

    await emit(harness, "session.tool.success", { sessionID: child, tool: "read" });
    expect(state.activeToolIds.has(oldestActive)).toBe(false);
    expect(state.activeToolIds.size).toBe(63);
    expect(state.pendingTools.size).toBe(63);
  });

  it("retries a failed interrupt once on the next check and only tracks recovery after put resolves", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const retry = createHarness();
      const child = await startChild(retry);
      await emit(retry, "session.reasoning.started", { sessionID: child });
      retry.clock.now += 90_000;
      retry.watchdog.check();
      expect(retry.prompts).toHaveLength(1);
      retry.behavior.interruptFailuresRemaining = 1;
      retry.clock.now += 60_000;
      retry.watchdog.check();
      await settle();
      expect(retry.behavior.interruptAttempts).toBe(1);
      expect(retry.puts).toHaveLength(0);
      expect(retry.effortState.getWorkerDetails("root-1")[0]?.status).not.toBe("interrupted");
      retry.clock.now += 15_000;
      retry.watchdog.check();
      await settle();
      expect(retry.behavior.interruptAttempts).toBe(2);
      expect(retry.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
        status: "interrupted",
        health: "interrupted_stall",
      });
      expect(retry.puts).toHaveLength(1);
      retry.clock.now += 15_000;
      retry.watchdog.check();
      await settle();
      expect(retry.behavior.interruptAttempts).toBe(2);

      const putFailure = createHarness();
      const putChild = await startChild(putFailure);
      await emit(putFailure, "session.reasoning.started", { sessionID: putChild });
      putFailure.clock.now += 90_000;
      putFailure.watchdog.check();
      putFailure.behavior.putFailuresRemaining = 1;
      putFailure.clock.now += 60_000;
      putFailure.watchdog.check();
      await settle(20);
      expect(putFailure.behavior.putAttempts).toBe(1);
      expect(putFailure.puts).toHaveLength(0);
      expect(putFailure.effortState.getWorkerDetails("root-1")[0]?.status).toBe("interrupted");
      await emit(putFailure, "session.execution.succeeded", { sessionID: "root-1" });
      await settle();
      expect(putFailure.removes).toHaveLength(0);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("normalizes volatile error signatures and preserves watchdog config layers", () => {
    const history = createToolCallHistory();
    const errors = [
      "HTTP 429 request_id=req-aaa111 at 2026-12-25T10:00:01Z uuid 123e4567-e89b-12d3-a456-426614174000 epoch 1735123456789",
      "HTTP 429 request_id=req-bbb222 at 2026-12-25T10:00:11Z uuid 123e4567-e89b-12d3-a456-426614174001 epoch 1735123467890",
      "HTTP 429 request_id=req-ccc333 at 2026-12-25T10:00:21Z uuid 123e4567-e89b-12d3-a456-426614174002 epoch 1735123478901",
      "HTTP 429 request_id=req-ddd444 at 2026-12-25T10:00:31Z uuid 123e4567-e89b-12d3-a456-426614174003 epoch 1735123489012",
    ];
    for (let index = 0; index < errors.length; index += 1) {
      recordToolCall(
        history,
        { tool: "fetch", inputHash: `attempt-${index}`, failed: true, errorSig: errors[index] },
        4,
      );
    }
    const last = recordToolCall(
      history,
      { tool: "fetch", inputHash: "attempt-4", failed: true, errorSig: errors[0] },
      4,
    );
    expect(last).toMatchObject({ detected: true, kind: "repeated_tool_error", count: 5 });

    const workspaceDir = makeTempDir("oc-studio-watchdog-layer-ws-");
    const userConfigDir = makeTempDir("oc-studio-watchdog-layer-user-");
    writeJson(join(userConfigDir, "oc-studio.json"), {
      global: {
        watchdog: {
          enabled: false,
          silentWarnMs: 120_000,
        },
      },
    });
    writeJson(join(workspaceDir, ".opencode", "oc-studio.json"), {
      global: { watchdog: "not-an-object" },
    });
    const loaded = loadConfig({
      workspaceDir,
      packageRoot,
      userConfigDir,
      pluginOptions: {
        global: { watchdog: { enabled: "not-a-boolean" } },
      },
    });
    expect(loaded.config.global.watchdog).toEqual({
      ...DEFAULT_WATCHDOG_CONFIG,
      enabled: false,
      silentWarnMs: 120_000,
    });
    expect(loaded.warnings.join(" ")).toContain("preserving previous");
  });
});

async function interruptChild(harness: Harness, child: string): Promise<void> {
  harness.clock.now += 90_001;
  harness.watchdog.check();
  harness.clock.now += 60_001;
  harness.watchdog.check();
  await settle();
  await emit(harness, "session.execution.interrupted", { sessionID: child });
}

describe("watchdog child reuse state", () => {
  it("remembers interrupted children until they complete a later turn", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await interruptChild(harness, child);
    expect(harness.watchdog.getChildReuseState(child)).toEqual({
      interrupted: true,
      deleted: false,
      active: false,
    });
    await emit(harness, "session.execution.started", { sessionID: child });
    expect(harness.watchdog.getChildReuseState(child)).toMatchObject({ active: true });
    await emit(harness, "session.execution.succeeded", { sessionID: child });
    expect(harness.watchdog.getChildReuseState(child)).toMatchObject({ interrupted: false });
  });

  it("reports deleted children and forgets everything on dispose", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await interruptChild(harness, child);
    await emit(harness, "session.deleted", { sessionID: child });
    expect(harness.watchdog.getChildReuseState(child)).toMatchObject({ deleted: true });
    harness.watchdog.dispose();
    expect(harness.watchdog.getChildReuseState(child)).toEqual({
      interrupted: false,
      deleted: false,
      active: false,
    });
  });
});

describe("watchdog failure classification", () => {
  it("tells the director not to retry a user-actionable failure", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.execution.failed", {
      sessionID: child,
      error: { status: 401, message: "secret-token" },
    });
    await settle();
    expect(harness.puts.at(-1)?.value).toMatchObject({ failureClass: "auth", childSessionID: child });
    expect(JSON.stringify(harness.puts.at(-1)?.value)).toContain("Do NOT retry");
    expect(JSON.stringify(harness.puts)).not.toContain("secret-token");
    expect(harness.effortState.getWorkerHistory("root-1")[0]?.failureClass).toBe("auth");
  });

  it("offers a deprecated model's fallback once per role", async () => {
    const harness = createHarness({}, undefined, (roleId) => roleId === "copywriter");
    const error = { status: 410, type: "provider.invalid-request", message: "ModelDeprecated" };
    const fail = async (child: string, agent = "copywriter") => {
      await startChild(harness, { child, agent });
      await emit(harness, "session.execution.failed", { sessionID: child, error });
      await settle();
      const value = harness.puts.at(-1)?.value as { childSessionID: string; instruction: string };
      expect(value.childSessionID).toBe(child);
      return value.instruction;
    };
    expect(await fail("child-1")).toContain("start one fresh oc_delegate call");
    expect(await fail("child-2")).toContain("Do NOT retry");
    expect(await fail("child-3", "art-director")).not.toContain("start one fresh oc_delegate call for this role");
  });

  it("leaves ordinary failures and the interrupt retry budget alone", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    await emit(harness, "session.execution.failed", { sessionID: child, error: "script failed" });
    await settle();
    expect(harness.puts).toEqual([]);
    const second = await startChild(harness, { child: "child-2" });
    await emit(harness, "session.execution.failed", { sessionID: second, error: { status: 402 } });
    const third = await startChild(harness, { child: "child-3" });
    await interruptChild(harness, third);
    await settle();
    expect(JSON.stringify(harness.puts.at(-1)?.value)).toContain("Start at most 1 fresh delegation");
  });
});

describe("watchdog frame review and worker identity regressions", () => {
  const framePath = (index: number, root = "/opt/projects/2026-12-25-video/research/frames"): string =>
    `${root}/f_${String(index).padStart(3, "0")}.jpg`;

  it("does not treat a shared long path prefix with distinct suffixes as a repetition loop", async () => {
    for (const root of [undefined, "/home/studio/client-acme-corporation/campaign-v1.2/frames"]) {
      for (const separator of ["\n", " ", ", "]) {
        const listing = Array.from({ length: 12 }, (_, index) => framePath(index + 1, root)).join(separator);
        expect(detectRepetitionLoop(listing, 4).detected).toBe(false);
      }
    }
    const harness = createHarness();
    const child = await startChild(harness);
    for (let index = 1; index <= 8; index += 1) {
      harness.clock.now += 2_000;
      await emit(harness, "session.text.delta", { sessionID: child, delta: `${framePath(index)}\n` });
    }
    expect(harness.prompts).toHaveLength(0);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({ health: "healthy" });
    // The same path spinning verbatim is still a loop.
    expect(detectRepetitionLoop(`${framePath(1)} `.repeat(4), 4).detected).toBe(true);
  });

  it("does not re-fire a cleared repetition warning from the stale tail", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    const clause = "The same caption line is being drafted over and over without any new detail. ";
    for (let repeat = 0; repeat < 4; repeat += 1) {
      harness.clock.now += 2_000;
      await emit(harness, "session.text.delta", { sessionID: child, delta: clause });
    }
    expect(harness.prompts).toHaveLength(1);
    // Too small and too soon to be scanned before the tool call clears the warning.
    await emit(harness, "session.text.delta", { sessionID: child, delta: clause });
    await emit(harness, "session.tool.called", {
      sessionID: child,
      id: "call-read",
      tool: "read",
      input: { filePath: framePath(1) },
    });
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({ health: "healthy" });
    harness.clock.now += 2_000;
    await emit(harness, "session.text.delta", { sessionID: child, delta: distinctReasoning(7) });
    expect(harness.prompts).toHaveLength(1);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({ health: "healthy" });
  });

  it("records tool.called after an early tool.progress and ignores only true duplicates", async () => {
    const harness = createHarness();
    const child = await startChild(harness);
    for (let index = 1; index <= 37; index += 1) {
      harness.clock.now += 150;
      const id = `frame-${index}`;
      const called = { sessionID: child, id, input: { filePath: framePath(index) }, executed: false };
      await emit(harness, "session.tool.input.started", { sessionID: child, id, name: "read" });
      await emit(harness, "session.tool.progress", { sessionID: child, id, metadata: {} });
      await emit(harness, "session.tool.called", called);
      await emit(harness, "session.tool.called", { ...called, executed: true });
      await emit(harness, "session.tool.success", { sessionID: child, id });
    }
    expect(harness.prompts).toHaveLength(0);
    expect(harness.interrupts).toHaveLength(0);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({
      status: "running",
      health: "healthy",
      toolCount: 37,
      lastTool: "read",
    });

    for (let index = 1; index <= 4; index += 1) {
      const id = `same-${index}`;
      await emit(harness, "session.tool.input.started", { sessionID: child, id, name: "read" });
      await emit(harness, "session.tool.progress", { sessionID: child, id, metadata: {} });
      await emit(harness, "session.tool.called", { sessionID: child, id, input: { filePath: framePath(1) } });
    }
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.text).toContain("identical tool call");
  });

  it("tags delegation and watchdog activity entries with the worker id", async () => {
    const harness = createHarness();
    const workerKey = trackDelegatedWorker(
      harness.effortState,
      { sessionID: "root-1", callID: "delegate-1" },
      "copywriter",
      "child-1",
    );
    const child = await startChild(harness);
    await emit(harness, "session.reasoning.started", { sessionID: child });
    harness.clock.now += 90_000;
    harness.watchdog.check();
    releaseDelegatedWorker(harness.effortState, {
      sessionID: "root-1",
      callID: "delegate-1",
      status: "completed",
    });
    const entries = harness.effortState.getActivity("root-1").filter((entry) => entry.kind === "delegation");
    expect(entries.map((entry) => entry.label)).toEqual([
      "Delegation completed: copywriter",
      "Watchdog nudge (silent stall): copywriter",
      "Delegated to copywriter",
    ]);
    expect(workerKey).toBeTruthy();
    expect(entries.map((entry) => entry.workerId)).toEqual([workerKey, workerKey, workerKey]);
  });
});

describe("watchdog parallel council seats", () => {
  const SEAT = "creative-lab-seat";

  function trackSeats(harness: Harness, models: string[]): string[] {
    return models.map((model, index) =>
      trackDelegatedWorker(
        harness.effortState,
        { sessionID: "root-1", callID: `seat-${index}` },
        SEAT,
        undefined,
        { model, seatRound: "ideation", seatLabel: `Seat ${index}` },
      )!,
    );
  }

  async function createSeat(harness: Harness, child: string, providerID: string, id: string): Promise<void> {
    await emit(harness, "session.created", {
      sessionID: child,
      parentID: "root-1",
      agent: SEAT,
      model: { providerID, id, variant: "high" },
    });
  }

  const childOf = (harness: Harness, id: string) =>
    harness.effortState.getWorkerDetails("root-1").find((detail) => detail.id === id)?.childSessionID;

  it("binds three parallel seats to their workers by bare model", async () => {
    const harness = createHarness();
    const keys = trackSeats(harness, ["a/x", "b/y", "c/z"]);
    await createSeat(harness, "child-c", "C", "z");
    await createSeat(harness, "child-a", "a", "x");
    await createSeat(harness, "child-b", "b", "y");
    expect(keys.map((key) => childOf(harness, key))).toEqual(["child-a", "child-b", "child-c"]);
    expect(harness.effortState.getWorkerDetails("root-1")).toHaveLength(3);
    expect(harness.effortState.getWorkerDetails("root-1")[0]).toMatchObject({ label: "Seat 0", seatRound: "ideation" });
  });

  async function startSeat(harness: Harness, child: string, providerID: string): Promise<void> {
    await createSeat(harness, child, providerID, "x");
    await emit(harness, "session.execution.started", { sessionID: child });
  }

  async function stallUntilInterrupted(harness: Harness): Promise<void> {
    harness.clock.now += 90_000;
    harness.watchdog.check();
    harness.clock.now += 60_000;
    harness.watchdog.check();
    await settle();
  }

  const recoveryNote = (harness: Harness) =>
    harness.puts.at(-1)!.value as {
      childSessionID: string;
      instruction: string;
      additionalWorkers?: Array<{ childSessionID: string }>;
    };

  const instructionFor = (harness: Harness, child: string) =>
    recoveryNote(harness)
      .instruction.split("Worker ")
      .find((part) => part.includes(`(${child})`));

  it("keeps recovery guidance and retry budget per seat model", async () => {
    const harness = createHarness();
    await startSeat(harness, "seat-a", "a");
    await startSeat(harness, "seat-b", "b");
    await stallUntilInterrupted(harness);
    expect(recoveryNote(harness).additionalWorkers).toHaveLength(1);

    await startSeat(harness, "seat-a2", "a");
    await settle();
    expect(recoveryNote(harness).childSessionID).toBe("seat-b");
    expect(recoveryNote(harness).additionalWorkers).toBeUndefined();
    expect(recoveryNote(harness).instruction).toContain("at most 1 fresh delegation");

    await startSeat(harness, "critique", "c");
    await stallUntilInterrupted(harness);
    expect(instructionFor(harness, "seat-a2")).toContain("Do NOT start another delegation");
    expect(instructionFor(harness, "critique")).toContain("at most 1 fresh delegation");
  });

  it("restores only the successful seat model's retry budget", async () => {
    const harness = createHarness();
    await startSeat(harness, "seat-a", "a");
    await startSeat(harness, "seat-b", "b");
    await stallUntilInterrupted(harness);

    await startSeat(harness, "seat-a2", "a");
    await emit(harness, "session.execution.succeeded", { sessionID: "seat-a2" });
    await startSeat(harness, "seat-a3", "a");
    await stallUntilInterrupted(harness);
    expect(instructionFor(harness, "seat-a3")).toContain("at most 1 fresh delegation");

    await startSeat(harness, "seat-b2", "b");
    await stallUntilInterrupted(harness);
    expect(instructionFor(harness, "seat-b2")).toContain("Do NOT start another delegation");
  });

  it("leaves two seats on the same bare model ambiguous", async () => {
    const harness = createHarness();
    const keys = trackSeats(harness, ["a/x", "a/x"]);
    await createSeat(harness, "child-1", "a", "x");
    expect(keys.map((key) => childOf(harness, key))).toEqual([undefined, undefined]);
    expect(harness.effortState.getWorkerDetails("root-1")).toHaveLength(2);
  });
});
