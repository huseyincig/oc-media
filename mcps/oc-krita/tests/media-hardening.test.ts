import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcKritaServer, DEFAULT_PROTOCOL_VERSION, PNG_SIGNATURE, SessionStore, SUPPORTED_PROTOCOL_VERSIONS,
  type JsonObject, type KritaBinary, type KritaBridgeResponse, type KritaBridgeStatus, type KritaCommandExecutor,
  type McpServer, type OcKritaBridgeClient, type TextContent, type ToolResult,
} from "../src/index";

const tempDirs: string[] = [];
function makeTempDir(): string { const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-media-"))); tempDirs.push(dir); return dir; }
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const runningStatus: KritaBridgeStatus = {
  installed: true, enabledInKritaRc: true, running: true,
  pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop",
  kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json",
};
const offlineStatus: KritaBridgeStatus = { ...runningStatus, running: false };
const BINARY: KritaBinary = {
  executablePath: "/opt/krita/bin/krita", version: "5.2.9",
  versionParts: { major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" },
  platform: "linux", source: "env", supported: true, rawVersion: "krita 5.2.9",
};
function bridgeClient(status: KritaBridgeStatus, call: (op: string, args: JsonObject) => KritaBridgeResponse | Promise<KritaBridgeResponse>): OcKritaBridgeClient {
  return { status: async () => status, call: async (op, args) => call(op, args), install: async () => status, uninstall: async () => status };
}
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0); crc.writeUInt32BE(crc32(body), 0); return Buffer.concat([length, body, crc]);
}
function makePng(width = 16, height = 16): Buffer {
  const rows = width * 3, raw = Buffer.alloc(height * (rows + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * (rows + 1) + 1 + x * 3; raw[p] = (x * 17) % 256; raw[p + 1] = (y * 17) % 256; raw[p + 2] = 120;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}
async function callTool(server: McpServer, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  if (!response || !("result" in response)) throw new Error(`RPC failed: ${JSON.stringify(response)}`);
  return response.result as ToolResult;
}
function textOf(result: ToolResult): string {
  return result.content.filter((item): item is TextContent => item.type === "text").map((item) => item.text).join("\n");
}
function payloadOf(result: ToolResult): Record<string, any> { return JSON.parse(textOf(result)); }

describe("Krita protocol, snapshots and preview pruning", () => {
  it("advertises truthful MCP protocol versions without unimplemented server/discover versions", () => {
    expect(SUPPORTED_PROTOCOL_VERSIONS).toEqual(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]);
    expect(SUPPORTED_PROTOCOL_VERSIONS).not.toContain("2026-07-28");
    expect(DEFAULT_PROTOCOL_VERSION).toBe("2025-06-18");
  });

  it("caps snapshots at 20 and removes the oldest snapshot files", () => {
    const root = makeTempDir(), store = new SessionStore(root), session = store.createSession({ title: "cap", initialBuffer: Buffer.from("KRA-CAP") });
    for (let index = 0; index < 25; index += 1) store.snapshotWorkingCopy(session.id, `snap-${index}`);
    const snapshots = store.listSnapshots(session.id);
    expect(snapshots).toHaveLength(20);
    expect(store.getSession(session.id).snapshotCount).toBe(20);
    expect(snapshots[0].id).toBe("0006");
    expect(snapshots.at(-1)?.id).toBe("0025");
    expect(existsSync(path.join(session.snapshotsDir, "0001.kra"))).toBe(false);
    expect(existsSync(path.join(session.snapshotsDir, "0006.kra"))).toBe(true);
  });

  it("deletes the unused pre-mutation snapshot when a bridge mutation fails", async () => {
    const root = makeTempDir();
    const client = bridgeClient(runningStatus, async () => ({ ok: false, code: "OP_FAILED", error: "boom" }));
    const { server, runtime } = createOcKritaServer({ workspaceRoot: root, bridgeClient: client });
    const session = runtime.store.createSession({ title: "rollback", initialBuffer: Buffer.from("KRA-DATA") });
    const failed = await callTool(server, "doc_vector_text", { docId: session.id, svg: "<svg><text>hello</text></svg>" });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toContain("boom");
    expect(runtime.store.listSnapshots(session.id)).toHaveLength(0);
    expect(runtime.store.getSession(session.id).snapshotCount).toBe(0);
    expect(readdirSync(path.join(session.sessionDir, "snapshots"))).toHaveLength(0);
  });

  it("prunes .oc-krita/previews to the 40 newest PNG files", async () => {
    const root = makeTempDir(), previews = path.join(root, ".oc-krita", "previews"), png = makePng();
    mkdirSync(previews, { recursive: true });
    for (let index = 0; index < 45; index += 1) {
      const file = path.join(previews, `old-${String(index).padStart(2, "0")}.png`), stamp = new Date(Date.now() - (100 - index) * 1000);
      writeFileSync(file, png); utimesSync(file, stamp, stamp);
    }
    const client = bridgeClient(runningStatus, async (op, args) => {
      if (op === "doc_render_export" && typeof args.outputPath === "string") writeFileSync(args.outputPath, png);
      return { ok: true, data: { outputPath: args.outputPath } };
    });
    const { server, runtime } = createOcKritaServer({ workspaceRoot: root, bridgeClient: client });
    const session = runtime.store.createSession({ title: "preview-prune", initialBuffer: Buffer.from("KRA-DATA") });
    const result = await callTool(server, "doc_render_export", { docId: session.id, mode: "preview", inlineImage: false });
    expect(result.isError).toBeUndefined();
    const files = readdirSync(previews).filter((name) => name.endsWith(".png"));
    expect(files).toHaveLength(40);
    expect(existsSync(path.join(previews, "old-00.png"))).toBe(false);
    expect(existsSync(path.join(previews, "old-05.png"))).toBe(false);
    expect(existsSync(path.join(previews, "old-06.png"))).toBe(true);
    expect(existsSync(payloadOf(result).outputPath)).toBe(true);
  });
});

describe("Krita CLI frame sequence scanning", () => {
  const executor: KritaCommandExecutor = (invocation) => {
    const target = invocation.args[invocation.args.indexOf("--export-filename") + 1], prefix = target.slice(0, -8);
    for (let frame = 0; frame < 3; frame += 1) writeFileSync(`${prefix}${String(frame).padStart(4, "0")}.png`, makePng(4, 4));
    return { exitCode: 0, stdout: "ok", stderr: "" };
  };
  it("reports the real count and file list for doc_animation_ops export_frame_sequence", async () => {
    const root = makeTempDir();
    const client = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const { server, runtime } = createOcKritaServer({ workspaceRoot: root, binary: BINARY, bridgeClient: client, executor });
    const session = runtime.store.createSession({ title: "anim-cli", initialBuffer: Buffer.from("KRA-DATA") });
    const result = await callTool(server, "doc_animation_ops", { docId: session.id, op: "export_frame_sequence", outputDir: "anim/frames", pattern: "frame-%04d.png" });
    expect(result.isError).toBeUndefined();
    const payload = payloadOf(result);
    expect(payload).toMatchObject({ ok: true, op: "export_frame_sequence", mode: "krita-cli", verified: true, count: 3 });
    expect(payload.frames.map((frame: { frame: number }) => frame.frame)).toEqual([0, 1, 2]);
    expect(payload.files).toEqual([0, 1, 2].map((frame) => path.join(root, "anim", "frames", `frame-000${frame}.png`)));
    expect(payload.frames.map((frame: { relativePath: string }) => frame.relativePath)).toEqual(["anim/frames/frame-0000.png", "anim/frames/frame-0001.png", "anim/frames/frame-0002.png"]);
  });
  it("reports the real count and file list for doc_render_export animation_frames_png", async () => {
    const root = makeTempDir();
    const client = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const { server, runtime } = createOcKritaServer({ workspaceRoot: root, binary: BINARY, bridgeClient: client, executor });
    const session = runtime.store.createSession({ title: "anim-profile", initialBuffer: Buffer.from("KRA-DATA") });
    const result = await callTool(server, "doc_render_export", { docId: session.id, mode: "export", profile: "animation_frames_png", outputDir: "anim/out", pattern: "frame-%04d.png" });
    expect(result.isError).toBeUndefined();
    const payload = payloadOf(result);
    expect(payload).toMatchObject({ ok: true, profile: "animation_frames_png", source: "krita-cli", verified: true, count: 3 });
    expect(payload.outputPath).toBe(path.join(root, "anim", "out", "frame-0000.png"));
    expect(payload.files).toHaveLength(3);
    expect(payload.outputs.map((frame: { relativePath: string }) => frame.relativePath)).toEqual(["anim/out/frame-0000.png", "anim/out/frame-0001.png", "anim/out/frame-0002.png"]);
  });
});
