import { describe, expect, it, vi } from "vitest";
import {
  formatModelRef,
  getAvailableVariantIds,
  loadModelCatalog,
  parseModelRef,
  resolveEffortVariant,
  resolveVariantForModel,
} from "../src/variants.js";
import type { ModelInfoLike } from "../src/variants.js";

function modelWith(variants: string[], defaultVariant?: string): ModelInfoLike {
  return {
    id: "test-model",
    modelID: "test-model",
    providerID: "openai",
    variants: variants.map((id) => ({ id })),
    ...(defaultVariant ? { experimental: { defaultVariant } } : {}),
  };
}

describe("resolveVariantForModel ladders", () => {
  it("resolves OpenAI-style variants for every tier", () => {
    const model = modelWith(["none", "minimal", "low", "medium", "high", "xhigh"]);
    expect(resolveVariantForModel(model, "low")).toBe("low");
    expect(resolveVariantForModel(model, "balanced")).toBe("medium");
    expect(resolveVariantForModel(model, "deep")).toBe("xhigh");
  });

  it("falls through the low ladder to minimal and none", () => {
    expect(resolveVariantForModel(modelWith(["none", "medium"]), "low")).toBe("none");
    expect(resolveVariantForModel(modelWith(["minimal"]), "low")).toBe("minimal");
    expect(resolveVariantForModel(modelWith(["medium", "high"]), "low")).toBeUndefined();
  });

  it("resolves DeepSeek-style thinking variants only for deep effort", () => {
    const thinking = modelWith(["thinking"]);
    expect(resolveVariantForModel(thinking, "deep")).toBe("thinking");
    expect(resolveVariantForModel(thinking, "balanced")).toBeUndefined();
    expect(resolveVariantForModel(thinking, "low")).toBeUndefined();

    const highOnly = modelWith(["high"]);
    expect(resolveVariantForModel(highOnly, "deep")).toBe("high");
    expect(resolveVariantForModel(highOnly, "balanced")).toBeUndefined();
  });

  it("prefers max over xhigh and high for deep effort", () => {
    const model = modelWith(["high", "xhigh", "max"]);
    expect(resolveVariantForModel(model, "deep")).toBe("max");
  });

  it("never invents variants for toggle-style models", () => {
    const toggle = modelWith(["on", "off"]);
    expect(resolveVariantForModel(toggle, "low")).toBeUndefined();
    expect(resolveVariantForModel(toggle, "balanced")).toBeUndefined();
    expect(resolveVariantForModel(toggle, "deep")).toBeUndefined();
  });

  it("returns undefined for empty or missing variant information", () => {
    expect(resolveVariantForModel(modelWith([]), "deep")).toBeUndefined();
    expect(resolveVariantForModel({}, "balanced")).toBeUndefined();
    expect(resolveVariantForModel(undefined, "low")).toBeUndefined();
    expect(resolveVariantForModel(null, "deep")).toBeUndefined();
    expect(getAvailableVariantIds(undefined)).toEqual([]);
  });

  it("accepts string and record variant shapes", () => {
    expect(resolveVariantForModel({ variants: ["low", "medium"] }, "balanced")).toBe("medium");
    expect(
      resolveVariantForModel({ variants: { low: {}, medium: {}, high: {} } }, "deep"),
    ).toBe("high");
  });

  it("treats auto as balanced", () => {
    expect(resolveVariantForModel(modelWith(["medium", "high"]), "auto")).toBe("medium");
  });
});

describe("balanced default variant handling", () => {
  it("uses the experimental default variant when medium is unavailable", () => {
    const model = modelWith(["low", "high"], "high");
    expect(resolveVariantForModel(model, "balanced")).toBe("high");
  });

  it("ignores a default variant the model does not list", () => {
    const model = modelWith(["low", "high"], "medium");
    expect(resolveVariantForModel(model, "balanced")).toBeUndefined();
  });
});

describe("persistent variant exclusion", () => {
  it("never selects the persistent variant from the ladders", () => {
    const model = modelWith(["persistent", "medium", "high"]);
    expect(resolveVariantForModel(model, "balanced")).toBe("medium");
    expect(resolveVariantForModel(model, "low")).toBeUndefined();
    expect(resolveVariantForModel(modelWith(["persistent"]), "deep")).toBeUndefined();
  });

  it("never selects persistent as the balanced fallback", () => {
    const model = modelWith(["persistent", "high"], "persistent");
    expect(resolveVariantForModel(model, "balanced")).toBeUndefined();
  });
});

describe("custom variantsByEffort mapping", () => {
  it("prefers a valid custom variant over the ladder", () => {
    const model = modelWith(["max", "high", "medium"]);
    expect(resolveVariantForModel(model, "deep", { deep: "high" })).toBe("high");
    expect(resolveVariantForModel(model, "low", { low: "medium" })).toBe("medium");
  });

  it("ignores invalid, unavailable, or persistent custom variants", () => {
    const model = modelWith(["max", "persistent", "medium"]);
    expect(resolveVariantForModel(model, "deep", { deep: "ultra" })).toBe("max");
    expect(resolveVariantForModel(model, "deep", { deep: "persistent" })).toBe("max");
    expect(resolveVariantForModel(model, "balanced", { balanced: "persistent" })).toBe(
      "medium",
    );
  });
});

describe("resolveEffortVariant", () => {
  const tiers = (variants: string[], map?: Record<string, string>) =>
    (["low", "balanced", "deep"] as const).map((tier) => resolveEffortVariant(modelWith(variants), tier, map));

  it("omits the variant for a model that advertises none", () => {
    expect(tiers([], { balanced: "high" })).toEqual([undefined, undefined, undefined]);
  });

  it("maps binary toggles onto the tiers", () => {
    expect(tiers(["on", "off"])).toEqual(["off", "on", "on"]);
    expect(tiers(["none", "thinking", "persistent"])).toEqual(["none", "thinking", "thinking"]);
  });

  it("prefers an advertised custom mapping over the toggle rule", () => {
    expect(tiers(["on", "off"], { balanced: "off", deep: "max" })).toEqual(["off", "off", "on"]);
  });

  it("does not treat none/high as a toggle", () => {
    expect(tiers(["none", "high"])).toEqual(["none", undefined, "high"]);
    expect(tiers(["none", "high"], { balanced: "high" })).toEqual(["none", "high", "high"]);
  });

  it("otherwise follows the ladder and never selects persistent", () => {
    expect(tiers(["low", "medium", "high"], { deep: "persistent" })).toEqual(["low", "medium", "high"]);
  });
});

describe("model reference parsing and formatting", () => {
  it("parses provider/model#variant references", () => {
    expect(parseModelRef("openai/gpt-5#high")).toEqual({
      providerID: "openai",
      modelID: "gpt-5",
      variant: "high",
    });
    expect(parseModelRef("anthropic/claude-sonnet")).toEqual({
      providerID: "anthropic",
      modelID: "claude-sonnet",
    });
  });

  it("keeps slashes inside the model id", () => {
    expect(parseModelRef("openrouter/openai/gpt-5#low")).toEqual({
      providerID: "openrouter",
      modelID: "openai/gpt-5",
      variant: "low",
    });
  });

  it("rejects empty references", () => {
    expect(parseModelRef("")).toBeUndefined();
    expect(parseModelRef("   ")).toBeUndefined();
    expect(parseModelRef(undefined)).toBeUndefined();
    expect(parseModelRef("/model-only")).toBeUndefined();
  });

  it("formats references with and without a variant", () => {
    expect(formatModelRef("openai", "gpt-5")).toBe("openai/gpt-5");
    expect(formatModelRef("openai", "gpt-5", "deep")).toBe("openai/gpt-5#deep");
    expect(formatModelRef("openai", "gpt-5", "")).toBe("openai/gpt-5");
    expect(parseModelRef(formatModelRef("openai", "gpt-5", "high"))).toEqual({
      providerID: "openai",
      modelID: "gpt-5",
      variant: "high",
    });
  });
});

describe("loadModelCatalog", () => {
  it("accepts a plain array response", async () => {
    const ctx = { model: { list: async () => [{ id: "a" }, { id: "b" }] } };
    await expect(loadModelCatalog(ctx)).resolves.toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("accepts a { data } envelope and record payloads", async () => {
    const envelope = { model: { list: async () => ({ data: [{ id: "x" }] }) } };
    await expect(loadModelCatalog(envelope)).resolves.toEqual([{ id: "x" }]);
    const record = {
      model: { list: async () => ({ data: { one: { id: "one" }, two: { id: "two" } } }) },
    };
    await expect(loadModelCatalog(record)).resolves.toEqual([{ id: "one" }, { id: "two" }]);
  });

  it("defensively returns an empty catalog on failure or absence", async () => {
    const failing = {
      model: {
        list: async () => {
          throw new Error("boom");
        },
      },
    };
    await expect(loadModelCatalog(failing)).resolves.toEqual([]);
    await expect(loadModelCatalog({})).resolves.toEqual([]);
    await expect(loadModelCatalog(undefined)).resolves.toEqual([]);
    await expect(loadModelCatalog({ model: { list: async () => null } })).resolves.toEqual([]);
  });

  it("caches results for 5 seconds with in-flight deduplication per model instance", async () => {
    let calls = 0;
    let resolveList: ((value: unknown) => void) | undefined;
    const model = {
      list: () => {
        calls += 1;
        return new Promise((resolve) => {
          resolveList = resolve;
        });
      },
    };
    const first = loadModelCatalog({ model });
    const second = loadModelCatalog({ model });
    expect(calls).toBe(1);
    resolveList?.([{ id: "cached" }]);
    await expect(first).resolves.toEqual([{ id: "cached" }]);
    await expect(second).resolves.toEqual([{ id: "cached" }]);
    await expect(loadModelCatalog({ model })).resolves.toEqual([{ id: "cached" }]);
    expect(calls).toBe(1);

    const freshModel = { list: async () => [{ id: "fresh" }] };
    await expect(loadModelCatalog({ model: freshModel })).resolves.toEqual([{ id: "fresh" }]);
    expect(calls).toBe(1);

    const failing = { list: async () => { throw new Error("boom"); } };
    await expect(loadModelCatalog({ model: failing })).resolves.toEqual([]);
    await expect(loadModelCatalog({ model: failing })).resolves.toEqual([]);
  });

  it("refreshes the catalog cache after its TTL expires", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      let calls = 0;
      const model = { list: async () => [{ id: `v${++calls}` }] };
      await expect(loadModelCatalog({ model })).resolves.toEqual([{ id: "v1" }]);
      await expect(loadModelCatalog({ model })).resolves.toEqual([{ id: "v1" }]);
      vi.advanceTimersByTime(5_001);
      await expect(loadModelCatalog({ model })).resolves.toEqual([{ id: "v2" }]);
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
