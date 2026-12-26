import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { OcStudioRpc } from "../src/rpc.js";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, cache = new Map<string, any>(), fromDir = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => loadGui(id, cache, dirname(resolved)),
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

describe("getState schema bounds", () => {
  const method = OcStudioRpc.methods.getState as unknown as { input: any; output: any };

  it("bounds the project slug", () => {
    expect(method.input.properties.projectSlug.maxLength).toBe(256);
  });

  it("bounds the Creative Lab decision", () => {
    const { properties } = method.output.properties.creativeLabDecision;
    expect(properties.path.maxLength).toBe(1024);
    expect(properties.title.maxLength).toBe(160);
    expect(properties.excerpt.maxLength).toBe(4000);
    expect(properties.mediaPaths.maxItems).toBe(6);
  });

  it.each(["workerDetails", "workerHistory"])("bounds %s result excerpts", (key) => {
    expect(method.output.properties[key].items.properties.resultExcerpt.maxLength).toBe(2000);
  });
});

describe.each(["rpc-helpers.js", "shell/rpc-helpers.js"])("%s getState", (entry) => {
  it("forwards only a real project scope", async () => {
    const inputs: any[] = [];
    const rpc = loadGui(entry).createRpc({
      RpcAsync: async (_id: string, _method: string, input: any) => {
        inputs.push({ ...input });
        return { ok: true, json: {} };
      },
    });
    await rpc.getState("s1", "launch");
    await rpc.getState("s1", "__brand__");
    await rpc.getState("s1", "all");
    await rpc.getState("s1");
    expect(inputs).toEqual([
      { sessionID: "s1", projectSlug: "launch" },
      { sessionID: "s1", projectSlug: "__brand__" },
      { sessionID: "s1" },
      { sessionID: "s1" },
    ]);
  });
});

describe("state refresh with projectSlug", () => {
  function controller(getState: (sid: string, slug?: string) => Promise<any>, refreshedAt = 0) {
    const cache = new Map<string, any>();
    const state = loadGui("shell/rpc-helpers.js", cache).createInitialState();
    Object.assign(state, { sessionId: "s1", activeProject: "launch", refreshedAt });
    const ctrl = loadGui("shell/studio-refresh.js", cache).createRefreshController({
      state, rpc: { getState }, svc: () => ({ Now: () => 1234 }), t: (key: string) => key,
      fire: () => undefined, ensureSession: () => undefined,
    });
    return { state, refresh: () => ctrl.refresh("s1", "", "", { includeAssets: false }) };
  }

  it.each([0, 100])("retries without projectSlug on an older server (refreshedAt %s)", async (refreshedAt) => {
    const slugs: Array<string | undefined> = [];
    const { state, refresh } = controller(async (_sid, slug) => {
      slugs.push(slug);
      if (slug) throw new Error("Invalid input: unexpected additional property projectSlug");
      return {};
    }, refreshedAt);
    await refresh();
    expect(slugs).toEqual(["launch", ""]);
    expect(state.error).toBe("");
    expect(state.stale).toBe(false);
    expect(state.refreshedAt).toBe(1234);
  });

  it("does not drop the scope for unrelated failures", async () => {
    const slugs: Array<string | undefined> = [];
    const { state, refresh } = controller(async (_sid, slug) => {
      slugs.push(slug);
      throw new Error("permission denied");
    }, 100);
    await refresh();
    expect(slugs).toEqual(["launch"]);
    expect(state.stale).toBe(true);
  });
});
