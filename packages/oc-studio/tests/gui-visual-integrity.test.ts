import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, overrides: Record<string, unknown> = {}, cache: Map<string, unknown> = new Map(), fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      if (id.startsWith("./") || id.startsWith("../")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
const ui: any = new Proxy({}, {
  get: (_target, kind: string) => (first: any, second?: any) =>
    kind === "text" || kind === "icon" ? { kind, props: { ...(second || {}), value: first }, children: [] } : { kind, props: first || {}, children: second || [] },
});
function findNode(root: any, key: string): any {
  if (!root || typeof root !== "object") return undefined;
  if (!Array.isArray(root) && root.props?.key === key) return root;
  for (const child of Array.isArray(root) ? root : [root.children]) {
    const found = findNode(child, key);
    if (found) return found;
  }
  return undefined;
}

describe("Studio visual integrity and media lifecycle", () => {
  it("offers Stop for the playing Compare audio pane and labels quick pairs by filename", () => {
    let stopped = 0;
    const state: any = {
      compareA: "audio/mix.wav", compareB: "audio/other.wav", audioPlaying: true, audioPath: "audio/mix.wav",
      assets: [{ path: "out/a-very-long-campaign-hero-v1.png" }, { path: "out/a-very-long-campaign-hero-v2.png" }],
    };
    const compare = loadGui("modules/compare-module.js", { "@opencode/ui": ui });
    const tree = compare.renderCompare({}, { state, t: (key: string) => key, stopAudio: () => { stopped += 1; }, svc: () => null }, "s1", { width: 600 });
    findNode(tree, "compare-audio-stop-A").props.onPress();
    expect(stopped).toBe(1);
    expect(findNode(tree, "compare-audio-stop-B")).toBeUndefined();
    const pair = findNode(tree, "compare-pair-0").props;
    expect(pair.text).toBe("a-very-l…ro-v1.png ↔ a-very-l…ro-v2.png");
    expect(pair.label).toBe("a-very-long-campaign-hero-v1.png ↔ a-very-long-campaign-hero-v2.png");
  });

  it("clears the asset search and kind filter on session reset", () => {
    const { resetSessionFields } = loadGui("shell/studio-session-reset.js");
    let search = "hero";
    const state: any = { assetKind: "video" };
    resetSessionFields(state, { search: { SetText: (value: string) => { search = value; } } });
    expect(state.assetKind).toBe("all");
    expect(search).toBe("");
  });

  it("keeps local paths and loopback URLs out of extension snapshots", () => {
    const { redactSnapshot } = loadGui("shell/studio-registry-redact.js", { "@opencode/ui": ui });
    const snap = redactSnapshot({
      workspaceRoot: "/ws", sessionDirectory: "/ws",
      embedUrl: "http://localhost:3000/editor",
      toolEmbedMeta: { hyperframes: { url: "http://127.0.0.1:4000" } },
      toolSurfaces: [{ id: "hyperframes", url: "http://127.0.0.1:4000", embedUrl: "http://127.0.0.1:4000" }],
      previewPath: "/ws/out/hero.png",
      compareA: "/home/u/private.png",
      recentPreviews: [
        { path: "/ws/out/a.png", compareWith: "/elsewhere/b.png" },
        { path: "http://localhost:5173/" },
        { path: "C:\\Users\\u\\c.png" },
        { path: "https://example.com/d.png" },
      ],
      inspectTabs: { "asset:/ws/out/e.png": "details", "asset:/home/u/f.png": "details" },
      activity: [
        { path: "/ws/out/hero.png", text: "Preview requested: /ws/out/hero.png", detail: "http://127.0.0.1:4173/live" },
        { path: "/home/u/secret.png", text: "Preview requested: /home/u/secret.png" },
      ],
    });
    expect(snap.previewPath).toBe("out/hero.png");
    expect(snap.compareA).toBe("");
    expect(snap.recentPreviews).toEqual([{ path: "out/a.png", compareWith: "" }, { path: "https://example.com/d.png" }]);
    expect(Object.keys(snap.inspectTabs)).toEqual(["asset:out/e.png"]);
    expect(snap.activity[0].text).toBe("Preview requested: out/hero.png");
    expect(snap.activity[1].text).toBe("Preview requested: [redacted]");
    expect(snap.toolEmbedMeta).toBeUndefined();
    expect(snap.embedUrl).toBeUndefined();
    expect(JSON.stringify(snap)).not.toMatch(/\/ws|\/home|localhost|127\.0\.0\.1|Users/);
  });
});
