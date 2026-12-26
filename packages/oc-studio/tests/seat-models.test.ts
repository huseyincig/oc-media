import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { createSeatModelSource, formatSeatSummary } from "../src/seat-models.js";

function makeConfig(roles: OcStudioConfig["roles"]): OcStudioConfig {
  return { ...createDefaultConfig(), roles };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

function harness(
  get: ((input: { agentID: string }) => unknown) | undefined,
  config = makeConfig({ copywriter: {} }),
) {
  const reload = vi.fn(async () => {});
  const controller = new AbortController();
  const ctx = { agent: get ? { get } : {}, tool: { reload } };
  const state = { config };
  const source = createSeatModelSource(ctx, () => state.config, controller.signal);
  return { source, reload, controller, state };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("formatSeatSummary", () => {
  it("prefers the configured model with its variant, then native without variant, then inherit", () => {
    const config = makeConfig({
      "creative-director": { model: "p/director" },
      "art-director": { model: "p/m#high" },
      "brand-guardian": {},
      "brand-strategist": { model: "p/off", disabled: true },
      copywriter: {},
      "motion-designer": {},
    });
    const native = new Map<string, string | null>([
      ["art-director", "q/native"],
      ["brand-guardian", "q/n#low"],
      ["copywriter", null],
    ]);
    expect(formatSeatSummary(config, native)).toBe(
      "Seat models: art-director=p/m#high; brand-guardian=q/n; copywriter=inherit; " +
        "motion-designer=unknown. (inherit = parent session model)",
    );
  });

  it("is byte-identical when role keys are shuffled", () => {
    const native = new Map([["b", "p/b"]]);
    const one = formatSeatSummary(makeConfig({ a: { model: "p/a" }, b: {} }), native);
    const two = formatSeatSummary(makeConfig({ b: {}, a: { model: "p/a" } }), native);
    expect(two).toBe(one);
  });

  it("caps each model ref at 80 characters", () => {
    const summary = formatSeatSummary(
      makeConfig({ a: { model: `p/${"x".repeat(200)}` } }),
      new Map(),
    );
    expect(summary).toContain(`a=p/${"x".repeat(78)}. (`);
  });

  it("skips unsafe role ids and strips separators from model refs", () => {
    const config = makeConfig({
      ok_1: { model: "p r\n/m;\u0007 x\u2028y#hi;gh\t" },
      "bad id": { model: "p/a" },
      "bad;id": { model: "p/b" },
      ["x".repeat(65)]: { model: "p/c" },
      blank: {},
    });
    expect(formatSeatSummary(config, new Map([["blank", "p/;"]]))).toBe(
      "Seat models: blank=unknown; ok_1=pr/mxy#high. (inherit = parent session model)",
    );
  });

  it("returns an empty string without enabled non-director roles", () => {
    const config = makeConfig({ "creative-director": {}, a: { disabled: true } });
    expect(formatSeatSummary(config, new Map())).toBe("");
  });
});

describe("council models", () => {
  const config = () => makeConfig({ "creative-director": {}, copywriter: { model: "p/copy#high" }, "art-director": {} });

  it("counts the director's native model and appends one stable line to the summary", async () => {
    const { source } = harness(({ agentID }) => (agentID === "creative-director" ? { model: "p/lead#low" } : {}), config());
    await source.refresh();
    expect(source.councilModels()).toEqual(["p/copy", "p/lead"]);
    expect(source.summary()).toBe(
      "Seat models: art-director=inherit; copywriter=p/copy#high. (inherit = parent session model) " +
        "Council models (2 distinct): p/copy; p/lead.",
    );
  });

  it("points to single-model ideation below two distinct models", async () => {
    const { source } = harness(() => ({}), config());
    await source.refresh();
    expect(source.summary()).toMatch(/Council models: fewer than 2 distinct; use single-model ideation\.$/);
  });
});

describe("createSeatModelSource", () => {
  it("normalizes object and string native models", async () => {
    const config = makeConfig({ a: {}, b: {}, c: {} });
    const { source } = harness(({ agentID }) => {
      if (agentID === "a") return { data: { model: { providerID: "p", modelID: "m", variant: "high" } } };
      if (agentID === "b") return { model: "p/s#low" };
      return { data: {} };
    }, config);
    await source.refresh();
    expect(source.summary()).toContain("a=p/m; b=p/s; c=inherit.");
  });

  it.each([
    ["the getter is missing", undefined],
    ["the getter throws", () => { throw new Error("boom"); }],
    ["the getter rejects", async () => { throw new Error("boom"); }],
    ["the agent is not found", () => undefined],
  ])("reports unknown, never inherit, when %s", async (_name, get) => {
    const { source } = harness(get);
    await source.refresh();
    expect(source.summary()).toContain("copywriter=unknown.");
  });

  it("bounds a hanging native read to 1000 ms", async () => {
    vi.useFakeTimers();
    const { source } = harness(() => new Promise(() => {}));
    let done = false;
    const pending = source.refresh().then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(source.summary()).toContain("copywriter=unknown.");
  });

  it("reloads tools exactly once on change and never when unchanged", async () => {
    let model = "p/one";
    const { source, reload } = harness(() => ({ model }));
    await source.refresh();
    source.summary();
    source.scheduleRefresh();
    await flush();
    expect(reload).toHaveBeenCalledTimes(0);

    model = "p/two";
    source.scheduleRefresh();
    source.scheduleRefresh();
    source.scheduleRefresh();
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(source.summary()).toContain("copywriter=p/two.");
  });

  it("reloads when only the live config changed since the summary was published", async () => {
    const { source, reload, state } = harness(() => ({}));
    await source.refresh();
    source.summary();
    state.config = makeConfig({ copywriter: { model: "p/pinned" } });
    source.scheduleRefresh();
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("retries a rejected reload, even after the replay read the new summary", async () => {
    let model = "p/one";
    const { source, reload } = harness(() => ({ model }));
    let replayed = "";
    reload.mockImplementationOnce(async () => {
      replayed = source.summary();
      throw new Error("nope");
    });
    await source.refresh();
    source.summary();
    model = "p/two";
    source.scheduleRefresh();
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(replayed).toContain("copywriter=p/two.");

    source.scheduleRefresh();
    await flush();
    expect(reload).toHaveBeenCalledTimes(2);

    source.scheduleRefresh();
    await flush();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("keeps the last known model across a timeout without reloading", async () => {
    vi.useFakeTimers();
    let hang = false;
    const { source, reload } = harness(() => (hang ? new Promise(() => {}) : { model: "p/one" }));
    await source.refresh();
    source.summary();

    for (const next of [true, false]) {
      hang = next;
      source.scheduleRefresh();
      await vi.advanceTimersByTimeAsync(1000);
      expect(source.summary()).toContain("copywriter=p/one.");
    }
    expect(reload).not.toHaveBeenCalled();
  });

  it("replaces the cached model on an explicit null", async () => {
    let model: string | null = "p/one";
    const { source } = harness(() => ({ model }));
    await source.refresh();
    model = null;
    await source.refresh();
    expect(source.summary()).toContain("copywriter=inherit.");
  });

  it("stops on abort, including an in-flight read", async () => {
    const get = vi.fn(() => new Promise(() => {}));
    const { source, reload, controller } = harness(get);
    source.summary();
    source.scheduleRefresh();
    await flush();
    controller.abort();
    await flush();
    source.scheduleRefresh();
    await source.refresh();
    expect(get).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
