import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_WATCHDOG_CONFIG, createDefaultConfig } from "../src/config.js";
import { createAfterExecuteHook } from "../src/delegation.js";
import { releaseBackgroundChild, releaseDelegatedWorker, trackDelegatedWorker } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import { resultExcerptOf } from "../src/result-excerpt.js";
import { OcStudioRpc } from "../src/rpc.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("resultExcerptOf", () => {
  it.each(["think", "thinking", "reasoning", "analysis", "ThInKiNg"])("strips closed <%s> blocks", (tag) => {
    expect(resultExcerptOf(`<${tag}>secret</${tag.toLowerCase()}>Answer`)).toBe("Answer");
  });

  it("drops everything after an unclosed opening tag", () => {
    expect(resultExcerptOf("Visible\n<Thinking>secret\nmore secret")).toBe("Visible");
    expect(resultExcerptOf("<reasoning>only secret")).toBeUndefined();
  });

  it("does not leak through nested or dangling tags", () => {
    expect(resultExcerptOf("<think>a<think>b</think>secret</think>ok")).toBe("ok");
    expect(resultExcerptOf("<think><reasoning>a</reasoning>secret</think>ok")).toBe("ok");
    expect(resultExcerptOf("secret preamble</think>ok")).toBe("ok");
  });

  it("drops the remainder after a crossing or mismatched closer", () => {
    expect(resultExcerptOf("<think><reasoning>SECRET</think>LEAK")).toBeUndefined();
    expect(resultExcerptOf("Public <think><reasoning>SECRET</think>LEAK</reasoning>LEAK")).toBe("Public");
    expect(resultExcerptOf("<think>a</analysis>secret</think>LEAK")).toBeUndefined();
  });

  it.each([
    "ok <think\nSECRET",
    'ok <reasoning attr="<" secret',
    "ok <analysis",
    "ok <ThInKiNg/ SECRET",
    'ok <think a="<"> SECRET',
    "ok <thi<think></think>nk SECRET",
    "<task_result>ok <think\nSECRET",
  ])("fails closed at a private tag that never closes: %j", (input) => {
    expect(resultExcerptOf(input)).toBe("ok");
  });

  it("keeps lookalike tags and text after a delimited block", () => {
    expect(resultExcerptOf("use <thinker and <analysis-tool")).toBe("use <thinker and <analysis-tool");
    expect(resultExcerptOf('<reasoning attr="<">SECRET</reasoning>ok')).toBe("ok");
  });

  it("strips bidi, format and line separator characters", () => {
    expect(resultExcerptOf("a\u202Eb\u2066c\u200Bd\u2028e\u2029f\uFEFF\n\tg")).toBe("abcdef\n\tg");
    expect(resultExcerptOf("<th\u200Bink>SECRET</think>ok")).toBe("ok");
    expect(resultExcerptOf("ok<th\u202Eink>SECRET")).toBe("ok");
  });

  it("unwraps a host <task_result> wrapper", () => {
    const wrapped = '<task id="ses_1" state="completed">\n<task_result>\nDone.\n</task_result>\n</task>';
    expect(resultExcerptOf(wrapped)).toBe("Done.");
    expect(resultExcerptOf("<task_result><think>x</think>Done.</task_result>")).toBe("Done.");
    expect(resultExcerptOf("<task_result>Cut off")).toBe("Cut off");
    expect(resultExcerptOf("<think><task_result>secret</task_result></think>Public")).toBe("Public");
  });

  it("strips control characters but keeps newlines and tabs", () => {
    expect(resultExcerptOf("  a\u0000\u001b\r\n\tb  ")).toBe("a\n\tb");
  });

  it("caps at 2000 characters without splitting a surrogate pair", () => {
    expect(resultExcerptOf("a".repeat(5000))).toHaveLength(2000);
    expect(resultExcerptOf(`${"a".repeat(1999)}😀tail`)).toBe("a".repeat(1999));
  });

  it("returns undefined for empty or non-string input", () => {
    for (const input of ["", "   ", "<think>x</think>", undefined, 12, null]) {
      expect(resultExcerptOf(input)).toBeUndefined();
    }
  });
});

function tracked(callID: string) {
  const effortState = new EffortStateManager();
  const input = { agent: "copywriter", description: "Write", prompt: "Write." };
  trackDelegatedWorker(effortState, { sessionID: "root", id: callID, input }, "copywriter");
  return { effortState, input };
}

const historyOf = (effortState: EffortStateManager) => effortState.getWorkerHistory("root")[0]!;

describe("foreground result excerpt", () => {
  async function finish(event: Record<string, unknown>) {
    const root = mkdtempSync(join(tmpdir(), "oc-studio-excerpt-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "projects", "p"), { recursive: true });
    writeFileSync(join(root, "projects", "p", "a.md"), "x");
    const { effortState, input } = tracked("c1");
    const hook = createAfterExecuteHook({
      effortState,
      ctx: { location: { directory: root }, session: { get: async () => ({}) } } as never,
      config: createDefaultConfig(),
    });
    const full = { tool: "subagent", sessionID: "root", id: "c1", input, ...event };
    await hook(full as never);
    return { effortState, event: full as Record<string, any> };
  }

  it("records the reply without the claim receipt or private reasoning", async () => {
    const { effortState, event } = await finish({
      status: "completed",
      result: { content: [{ type: "text", text: "<think>secret</think>Saved `projects/p/a.md`." }] },
    });
    expect(JSON.stringify(event.result)).toContain("Receipt:");
    expect(historyOf(effortState).resultExcerpt).toBe("Saved `projects/p/a.md`.");
  });

  it.each([
    { status: "error", error: new Error("boom"), result: { content: "partial" } },
    { status: "completed", result: { content: "partial", isError: true } },
    { status: "completed", result: { content: "partial", metadata: { status: "failed" } } },
  ])("records nothing for a failed call", async (event) => {
    const { effortState } = await finish(event);
    expect(historyOf(effortState).resultExcerpt).toBeUndefined();
  });

  it("omits durationMs when the start time cannot be parsed", () => {
    const effortState = new EffortStateManager();
    const realDate = globalThis.Date;
    class BrokenDate extends realDate {
      override toISOString(): string {
        return "not-a-date";
      }
    }
    globalThis.Date = BrokenDate as DateConstructor;
    try {
      trackDelegatedWorker(effortState, { sessionID: "root", id: "c1" }, "copywriter");
    } finally {
      globalThis.Date = realDate;
    }
    releaseDelegatedWorker(effortState, { sessionID: "root", id: "c1" });
    expect(historyOf(effortState)).not.toHaveProperty("durationMs");
  });
});

describe("background result excerpt", () => {
  async function run(events: Array<[string, Record<string, unknown>]>, terminal = "succeeded") {
    const { effortState } = tracked("c1");
    const watchdog = new WorkerWatchdog({
      ctx: { session: { get: async () => ({}) } },
      config: { ...DEFAULT_WATCHDOG_CONFIG, checkIntervalMs: 120_000 },
      effortState,
    });
    cleanups.push(() => watchdog.dispose());
    const emit = (type: string, data: Record<string, unknown> = {}) =>
      watchdog.handleEvent({ type, data: { sessionID: "child", ...data } });
    await emit("session.created", { parentID: "root", agent: "copywriter" });
    await emit("session.execution.started");
    for (const [type, data] of events) await emit(`session.${type}`, data);
    await emit(`session.execution.${terminal}`);
    releaseBackgroundChild(effortState, "child", "completed");
    return effortState.getWorkerDetails("root")[0] ?? historyOf(effortState);
  }

  const text = (value: string): Array<[string, Record<string, unknown>]> => [
    ["text.started", {}],
    ["text.delta", { delta: value }],
    ["text.ended", { text: value }],
  ];

  it("keeps the last text segment and discards pre-tool commentary", async () => {
    const detail = await run([
      ...text("Let me look first."),
      ["tool.called", { callID: "t1", tool: "read", input: {} }],
      ["tool.success", { callID: "t1" }],
      ["text.started", {}],
      ["text.delta", { delta: "Final " }],
      ["text.delta", { delta: "answer." }],
    ]);
    expect(detail.resultExcerpt).toBe("Final answer.");
  });

  it("drops commentary when a tool call is the last thing that happened", async () => {
    const detail = await run([...text("Checking."), ["tool.called", { callID: "t1", tool: "read", input: {} }]]);
    expect(detail.resultExcerpt).toBeUndefined();
  });

  it("lets a non-empty text.ended replace the deltas and never reads reasoning", async () => {
    const detail = await run([
      ["reasoning.delta", { delta: "secret" }],
      ["reasoning.ended", { text: "secret" }],
      ["text.started", {}],
      ["text.delta", { delta: "draft" }],
      ["text.ended", { text: "Replaced." }],
      ["text.ended", { text: "" }],
    ]);
    expect(detail.resultExcerpt).toBe("Replaced.");
  });

  it("caps the tracked text and keeps an unclosed thinking block private", async () => {
    const detail = await run([["text.delta", { delta: "<think>" }], ["text.delta", { delta: "s".repeat(20_000) }]]);
    expect(detail.resultExcerpt).toBeUndefined();
  });

  it.each(["failed", "interrupted"])("publishes nothing when the run %s", async (terminal) => {
    const detail = await run(text("Partial."), terminal);
    expect(detail.resultExcerpt).toBeUndefined();
  });

  it("is part of the closed worker detail schema", () => {
    const output = OcStudioRpc.methods.getState.output as unknown as {
      properties: Record<string, { items: { properties: Record<string, unknown> } }>;
    };
    for (const key of ["workerDetails", "workerHistory"]) {
      expect(output.properties[key]!.items.properties).toHaveProperty("resultExcerpt");
    }
  });
});
