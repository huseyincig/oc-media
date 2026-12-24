import { deflateSync } from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcKritaServer, PNG_SIGNATURE, transformPngPreview,
  type KritaBinary, type KritaBridgeResponse, type KritaBridgeStatus, type KritaCommandExecutor,
  type OcKritaBridgeClient,
} from "../src/index";
import type { JsonObject } from "../src/types";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-krita-anim-"): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function makePng(width = 16, height = 16): Buffer {
  const rowBytes = width * 3, raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * (rowBytes + 1) + 1 + x * 3;
    raw[p] = (x * 17) % 256; raw[p + 1] = (y * 17) % 256; raw[p + 2] = 120;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}
const runningStatus: KritaBridgeStatus = {
  installed: true, enabledInKritaRc: true, running: true,
  pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop",
  kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json",
};
const offlineStatus: KritaBridgeStatus = { ...runningStatus, running: false };
const binary: KritaBinary = {
  executablePath: "/opt/krita/bin/krita", version: "5.2.9",
  versionParts: { major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" },
  platform: "linux", source: "env", supported: true, rawVersion: "krita 5.2.9",
};
function bridgeClient(status: KritaBridgeStatus, onCall: (op: string, args: JsonObject) => KritaBridgeResponse | Promise<KritaBridgeResponse>): OcKritaBridgeClient {
  return {
    status: async () => status,
    call: async (op, args) => onCall(op, args),
    install: async () => status,
    uninstall: async () => status,
  };
}
function parsePayload(result: { content: { type: string; text?: string }[] }): Record<string, unknown> {
  const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

describe("animation_frames_png, layers_png re-confinement and preview transforms", () => {
  it("routes animation_frames_png to bridge export_frame_sequence", async () => {
    const root = makeTempDir(), calls: Array<{ op: string; args: JsonObject }> = [];
    const client = bridgeClient(runningStatus, (op, args) => {
      calls.push({ op, args });
      return { ok: true, data: { frames: [{ frame: 0, path: "anim/frames/frame-0000.png" }], count: 1 } };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "anim", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    const result = await renderTool.handler({ docId: session.id, mode: "export", profile: "animation_frames_png", outputDir: "anim/frames", pattern: "frame-%04d.png" }, { requestId: 1 });
    expect(result.isError).toBeUndefined();
    expect(parsePayload(result)).toMatchObject({ ok: true, profile: "animation_frames_png", source: "bridge" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      op: "doc_animation_ops",
      args: {
        op: "export_frame_sequence", document: session.workingPath,
        outputDir: path.join(root, "anim", "frames"), pattern: "frame-%04d.png",
      },
    });
  });
  it("routes animation_frames_png to CLI --export-sequence when bridge is offline", async () => {
    const root = makeTempDir(), cliCalls: Parameters<KritaCommandExecutor>[0][] = [];
    const executor: KritaCommandExecutor = (invocation) => {
      cliCalls.push(invocation);
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(target, makePng(4, 4));
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const client = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient: client, executor });
    const session = runtime.store.createSession({ title: "anim-cli", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    const result = await renderTool.handler({ docId: session.id, mode: "export", profile: "animation_frames_png", outputDir: "anim/out", pattern: "frame-%04d.png" }, { requestId: 2 });
    const payload = parsePayload(result);
    expect(result.isError).toBeUndefined();
    expect(payload).toMatchObject({ ok: true, profile: "animation_frames_png", source: "krita-cli", exportSequence: true, verified: true });
    expect(payload.outputPath).toBe(path.join(root, "anim", "out", "frame-0000.png"));
    expect(cliCalls).toHaveLength(1);
    expect(cliCalls[0].args).toContain("--export-sequence");
    expect(cliCalls[0].args).toContain("--export");
    expect(cliCalls[0].args).toContain("--export-filename");
    expect(cliCalls[0].args).not.toContain("--export-pdf");
    expect(existsSync(String(payload.outputPath))).toBe(true);
  });
  it("re-confines bridge-returned layers_png paths through resolveSafeOutputPath before verification", async () => {
    const root = makeTempDir(), outside = makeTempDir("oc-krita-outside-");
    const outsidePng = path.join(outside, "escape.png"); writeFileSync(outsidePng, makePng(4, 4));
    let outputs: string[] = [outsidePng];
    const client = bridgeClient(runningStatus, async () => ({ ok: true, data: { outputs } }));
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "layers", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    await expect(renderTool.handler({ docId: session.id, mode: "export", profile: "layers_png", outputDir: "layers" }, { requestId: 3 }))
      .rejects.toThrow(/outside workspace root/i);
    mkdirSync(path.join(root, "exports"), { recursive: true });
    writeFileSync(path.join(root, "exports", "layer.png"), makePng(4, 4));
    outputs = ["exports/layer.png"];
    const ok = await renderTool.handler({ docId: session.id, mode: "export", profile: "layers_png", outputDir: "layers" }, { requestId: 4 });
    const payload = parsePayload(ok);
    expect(ok.isError).toBeUndefined();
    expect(payload).toMatchObject({
      ok: true, profile: "layers_png", verified: true,
      outputs: [expect.objectContaining({ relativePath: "exports/layer.png", width: 4, height: 4 })],
    });
  });
  it("reports transformed=false with actual dimensions when transformPngPreview cannot transform", () => {
    const root = makeTempDir(), file = path.join(root, "preview.png");
    writeFileSync(file, makePng(16, 16));
    const before = readFileSync(file);
    const unchanged = transformPngPreview(file, undefined, 64);
    expect(unchanged).toMatchObject({ transformed: false, width: 16, height: 16 });
    expect(unchanged.reason).toBeTruthy();
    expect(readFileSync(file).equals(before)).toBe(true);
    const scaled = transformPngPreview(file, undefined, 8);
    expect(scaled).toMatchObject({ transformed: true, width: 8, height: 8 });
    expect(readFileSync(file).subarray(0, 8)).toEqual(Buffer.from(PNG_SIGNATURE));
    const invalid = path.join(root, "not.png"); writeFileSync(invalid, "not png");
    expect(transformPngPreview(invalid, undefined, 4)).toMatchObject({ transformed: false, width: 0, height: 0 });
  });
});
