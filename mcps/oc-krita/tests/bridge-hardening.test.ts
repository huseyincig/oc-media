import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createOcKritaServer } from "../src/index";
import { getBridgeStatus, isBridgeRunning } from "../src/krita-bridge";
import {
  bridgeStatus, callBridgeChecked, type OcKritaBridgeCallOptions, type OcKritaBridgeClient,
} from "../src/tools-runtime";
import type { JsonObject, KritaBridgeResponse, KritaBridgeStatus } from "../src/types";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-krita-bridge-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const runningStatus: KritaBridgeStatus = {
  installed: true, enabledInKritaRc: true, running: true,
  pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop",
  kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json",
};
function mockClient(options: {
  status?: OcKritaBridgeClient["status"];
  call?: OcKritaBridgeClient["call"];
} = {}): OcKritaBridgeClient {
  return {
    status: options.status ?? (async () => runningStatus),
    call: options.call ?? (async () => ({ ok: true, data: {} })),
    install: async () => runningStatus,
    uninstall: async () => runningStatus,
  };
}
function abortError(): Error {
  const error = new Error("cancelled"); error.name = "AbortError"; return error;
}
function abortedSignal(): AbortSignal {
  const controller = new AbortController(); controller.abort(abortError()); return controller.signal;
}

describe("bridge timeout, retry and abort hardening", () => {
  it("retries bounded BRIDGE_BUSY with backoff inside the caller deadline", async () => {
    const calls: Array<{ op: string; args: JsonObject; options?: OcKritaBridgeCallOptions }> = [];
    let count = 0;
    const client = mockClient({
      call: async (op, args, callOptions) => {
        calls.push({ op, args, options: callOptions }); count += 1;
        if (count <= 2) return { ok: false, code: "BRIDGE_BUSY", error: "busy" } satisfies KritaBridgeResponse;
        return { ok: true, data: { answer: 42 } };
      },
    });
    const { runtime } = createOcKritaServer({ workspaceRoot: makeTempDir(), bridgeClient: client });
    const result = await callBridgeChecked(runtime, client, "doc_inspect", { docId: "d1" });
    expect(result).toEqual({ answer: 42 });
    expect(calls).toHaveLength(3);
    expect(calls[0].options?.allowedRoot).toBe(runtime.workspaceRoot);
    expect(calls[0].options?.timeoutMs).toBeGreaterThan(0);
    expect(calls.every((entry) => entry.op === "doc_inspect")).toBe(true);
  });
  it("keeps retrying BRIDGE_BUSY past the old ~625ms window until aborted", async () => {
    let attempts = 0;
    const busyClient = mockClient({
      call: async () => { attempts += 1; return { ok: false, code: "BRIDGE_BUSY", error: "busy" }; },
    });
    const { runtime } = createOcKritaServer({ workspaceRoot: makeTempDir(), bridgeClient: busyClient });
    const controller = new AbortController();
    const pending = callBridgeChecked(runtime, busyClient, "doc_inspect", {}, controller.signal);
    setTimeout(() => controller.abort(abortError()), 900);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(attempts).toBeGreaterThanOrEqual(5);

    const delayController = new AbortController();
    let retryAttempts = 0;
    const slowBusy = mockClient({
      call: async () => {
        retryAttempts += 1;
        setTimeout(() => delayController.abort(abortError()), 5);
        return { ok: false, code: "BRIDGE_BUSY", error: "busy" };
      },
    });
    await expect(callBridgeChecked(runtime, slowBusy, "doc_inspect", {}, delayController.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(retryAttempts).toBe(1);
  });
  it("calls touch on every live bridge path so idle-stop cannot fire mid-export", async () => {
    const root = makeTempDir();
    const { runtime, tools } = createOcKritaServer({
      workspaceRoot: root,
      bridgeClient: mockClient(),
      autoLaunchBridge: true,
      launchBackground: async () => ({ ok: true, pid: 9100, mode: "xvfb" }),
      backgroundPollIntervalMs: 25,
      backgroundStartupTimeoutMs: 1000,
    });
    const controller = runtime.backgroundBridge!;
    let touches = 0;
    controller.touch = () => { touches += 1; };
    const session = runtime.store.createSession({ title: "touch", initialBuffer: Buffer.from("KRA") });
    const inspect = tools.find((tool) => tool.name === "doc_inspect")!;
    await inspect.handler({ docId: session.id }, { requestId: 1 });
    expect(touches).toBeGreaterThanOrEqual(2);
    const before = touches;
    const render = tools.find((tool) => tool.name === "doc_render_export")!;
    await render.handler({ docId: session.id, mode: "export", profile: "animation_frames_png", outputDir: "frames" }, { requestId: 2 });
    expect(touches).toBeGreaterThan(before);
    const anim = tools.find((tool) => tool.name === "doc_animation_ops")!;
    const beforeAnim = touches;
    await anim.handler({ docId: session.id, op: "configure_timeline", fps: 12 }, { requestId: 3 });
    expect(touches).toBeGreaterThan(beforeAnim);
  });
  it("keeps rollback snapshots when a bridge mutation succeeded but working-copy persistence failed", async () => {
    const root = makeTempDir();
    const client = mockClient({
      call: async (op) => {
        if (op === "doc_save") return { ok: false, code: "SAVE_FAILED", error: "disk full" } satisfies KritaBridgeResponse;
        return { ok: true, data: { ok: true } };
      },
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, bridgeClient: client });
    const session = runtime.store.createSession({ title: "snapshots", initialBuffer: Buffer.from("KRA") });
    const cases: Array<[string, JsonObject]> = [
      ["doc_layer_ops", { docId: session.id, op: "add_paint_layer", name: "Extra" }],
      ["doc_paint_ops", { docId: session.id, op: "paint_stroke", points: [[0, 0], [1, 1]], color: "#ff0000", size: 1 }],
      ["doc_vector_text", { docId: session.id, svg: "<svg><text>Hi</text></svg>" }],
      ["doc_filter_color", { docId: session.id, op: "invert" }],
      ["doc_animation_ops", { docId: session.id, op: "configure_timeline", fps: 12 }],
    ];
    for (const [name, args] of cases) {
      const before = runtime.store.getSession(session.id).snapshotCount;
      const tool = tools.find((candidate) => candidate.name === name)!;
      await expect(tool.handler(args, { requestId: 1 })).rejects.toThrow(/SAVE_FAILED/);
      expect(runtime.store.getSession(session.id).snapshotCount).toBe(before + 1);
    }
  });
  it("reports applied batch operations and the pre-batch snapshotId when a later batch operation fails", async () => {
    const cases: Array<{ tool: string; ops: JsonObject[]; failedOp: string }> = [
      {
        tool: "doc_layer_ops",
        failedOp: "add_paint_layer",
        ops: [{ op: "add_paint_layer", name: "One" }, { op: "add_paint_layer", name: "Two" }],
      },
      {
        tool: "doc_paint_ops",
        failedOp: "paint_stroke",
        ops: [
          { op: "paint_stroke", points: [[0, 0], [1, 1]], color: "#ff0000", size: 1 },
          { op: "paint_stroke", points: [[0, 0], [1, 1]], color: "#ff0000", size: 1 },
        ],
      },
    ];
    for (const testCase of cases) {
      const root = makeTempDir();
      let batchCalls = 0;
      const client = mockClient({
        call: async (op) => {
          if (op === "doc_save") return { ok: true, data: { ok: true } };
          batchCalls += 1;
          if (batchCalls === 2) return { ok: false, code: "OP_FAILED", error: "second op boom" } satisfies KritaBridgeResponse;
          return { ok: true, data: { ok: true } };
        },
      });
      const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, bridgeClient: client });
      const session = runtime.store.createSession({ title: "batch-failure", initialBuffer: Buffer.from("KRA") });
      const tool = tools.find((candidate) => candidate.name === testCase.tool)!;
      let caught: unknown;
      try {
        await tool.handler({ docId: session.id, ops: testCase.ops }, { requestId: 1 });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      const message = (caught as Error).message;
      const snapshots = runtime.store.listSnapshots(session.id);
      expect(snapshots).toHaveLength(1);
      expect(message).toMatch(/applied 1\/2 operation/);
      expect(message).toContain(testCase.failedOp);
      expect(message).toContain(`snapshotId=${snapshots[0]!.id}`);
      expect(message).toContain("second op boom");
    }
  });
  it("rethrows abort immediately in bridgeStatus, isBridgeRunning, getBridgeStatus, doc_open and doc_save", async () => {
    const root = makeTempDir(), signal = abortedSignal();
    const statusClient = mockClient();
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: statusClient });
    await expect(bridgeStatus(runtime, signal)).rejects.toMatchObject({ name: "AbortError" });
    await expect(getBridgeStatus({ signal })).rejects.toMatchObject({ name: "AbortError" });
    await expect(isBridgeRunning({ signal, discoveryPath: path.join(root, "missing.json") })).rejects.toMatchObject({ name: "AbortError" });
    const open = tools.find((tool) => tool.name === "doc_open")!;
    await expect(open.handler({ path: "missing.kra" }, { requestId: 1, signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(runtime.store.listSessions()).toHaveLength(0);
    const save = tools.find((tool) => tool.name === "doc_save")!;
    const session = runtime.store.createSession({ title: "abort-save", initialBuffer: Buffer.from("KRA-A") });
    const workingBefore = readFileSync(session.workingPath);
    await expect(save.handler({ docId: session.id }, { requestId: 2, signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(runtime.store.getSession(session.id).snapshotCount).toBe(0);
    expect(readFileSync(session.workingPath).equals(workingBefore)).toBe(true);
  });
  it("propagates in-flight cancellation during doc_save bridge synchronization without saving", async () => {
    const root = makeTempDir(), controller = new AbortController();
    const pendingClient = mockClient({
      status: async () => runningStatus,
      call: async (_op, _args, callOptions) => new Promise<KritaBridgeResponse>((_resolve, reject) => {
        callOptions?.signal?.addEventListener("abort", () => reject(abortError()), { once: true });
      }),
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: pendingClient });
    const session = runtime.store.createSession({ title: "in-flight", initialBuffer: Buffer.from("KRA-A") });
    const save = tools.find((tool) => tool.name === "doc_save")!;
    const pending = save.handler({ docId: session.id, path: "out.kra" }, { requestId: 3, signal: controller.signal });
    setTimeout(() => controller.abort(abortError()), 10);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(runtime.store.getSession(session.id).snapshotCount).toBe(0);
    expect(runtime.store.getSession(session.id).savedPath).toBeNull();
  });
  it("keeps font discovery forceRefresh and comma-separated fallback list behavior", async () => {
    const root = makeTempDir(), fontsDir = path.join(root, "fonts");
    const { discoverSystemFonts } = await import("../src/fonts-cmap");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(fontsDir, { recursive: true });
    // Minimal invalid font files are surfaced as records; forceRefresh must re-scan a new directory file.
    writeFileSync(path.join(fontsDir, "A.ttf"), "bad");
    const first = discoverSystemFonts([fontsDir], { forceRefresh: true });
    writeFileSync(path.join(fontsDir, "B.ttf"), "bad");
    const cached = discoverSystemFonts([fontsDir]);
    const refreshed = discoverSystemFonts([fontsDir], { forceRefresh: true });
    expect(cached.length).toBeGreaterThan(first.length);
    expect(refreshed.length).toBe(cached.length);
  });
});
