import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearDiscoveryCache, createOcInkscapeServer, detectInkscape, PNG_SIGNATURE, SessionStore,
  type InkscapeCommandInvocation, type InkscapeInfo, type McpServer, type TextContent, type ToolResult,
} from "../src/index";

const tempDirs: string[] = [];
function makeTempDir(): string { const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-media-")); tempDirs.push(dir); return dir; }
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); clearDiscoveryCache(); });

const BINARY: InkscapeInfo = {
  cliPath: "/opt/mock/inkscape", guiPath: "/opt/mock/inkscape-gui", platform: "linux", source: "env",
  version: "1.4.2", versionParts: [1, 4, 2], actions: ["object-to-path"], actionListSupported: true, rawVersion: "Inkscape 1.4.2",
};
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect id="r1" x="10" y="10" width="20" height="20" fill="#ff0000"/></svg>';

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0); crc.writeUInt32BE(crc32(body), 0); return Buffer.concat([length, body, crc]);
}
function pngBytes(width = 16, height = 16): Buffer {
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

describe("Inkscape Flatpak discovery", () => {
  const probeFor = (actions: string) => (command: string, args: readonly string[]) => {
    void command;
    return args.includes("--version") ? { status: 0, stdout: "Inkscape 1.4.1", stderr: "" } : { status: 0, stdout: actions, stderr: "" };
  };
  it("discovers the user Flatpak org.inkscape.Inkscape wrapper under HOME", async () => {
    const home = "/home/tester";
    const wrapper = path.posix.join(home, ".local", "share", "flatpak", "exports", "bin", "org.inkscape.Inkscape");
    const probed: string[] = [];
    const info = await detectInkscape({
      platform: "linux", skipRegistry: true, probeTag: "flatpak-home", env: { HOME: home, PATH: "" },
      existsSync: (candidate) => candidate === wrapper,
      probe: (command, args) => { probed.push(command); return probeFor("path-union: Union\n")(command, args); },
    });
    expect(info).toMatchObject({ cliPath: wrapper, source: "flatpak", version: "1.4.1", actions: ["path-union"] });
    expect(probed).toContain(wrapper);
  });
  it("discovers the system Flatpak org.inkscape.Inkscape wrapper", async () => {
    const wrapper = "/var/lib/flatpak/exports/bin/org.inkscape.Inkscape";
    const info = await detectInkscape({
      platform: "linux", skipRegistry: true, probeTag: "flatpak-system", env: { HOME: "/home/empty", PATH: "" },
      existsSync: (candidate) => candidate === wrapper, probe: probeFor("object-to-path\n"),
    });
    expect(info).toMatchObject({ cliPath: wrapper, source: "flatpak", version: "1.4.1" });
  });
});

describe("Inkscape snapshot retention, rollback and preview pruning", () => {
  it("caps snapshots at 20 and removes the oldest snapshot files", () => {
    const root = makeTempDir(), store = new SessionStore(root);
    const session = store.createSession({ title: "cap", svg: SVG });
    for (let index = 0; index < 25; index += 1) store.writeWorkingCopy(session.id, SVG.replace('fill="#ff0000"', `fill="#00${String(index).padStart(2, "0")}ff"`));
    const snapshots = store.listSnapshots(session.id);
    expect(snapshots).toHaveLength(20);
    expect(store.getSession(session.id).snapshotCount).toBe(20);
    expect(snapshots[0].id).toBe("0006");
    expect(snapshots.at(-1)?.id).toBe("0025");
    expect(existsSync(path.join(session.snapshotsDir, "0001.svg"))).toBe(false);
    expect(existsSync(path.join(session.snapshotsDir, "0006.svg"))).toBe(true);
  });

  it("deletes the unused pre-mutation snapshot when doc_path_ops fails", async () => {
    const root = makeTempDir();
    const runner = () => ({ exitCode: 1, signal: null, stdout: "", stderr: "path operation failed" });
    const { server, runtime } = createOcInkscapeServer({ workspaceRoot: root, binary: BINARY, runner });
    const session = runtime.store.createSession({ title: "rollback", svg: SVG });
    const failed = await callTool(server, "doc_path_ops", { docId: session.id, op: "object_to_path", targetIds: ["r1"] });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toMatch(/failed|error/i);
    expect(runtime.store.listSnapshots(session.id)).toHaveLength(0);
    expect(runtime.store.getSession(session.id).snapshotCount).toBe(0);
    expect(readdirSync(path.join(session.sessionDir, "snapshots"))).toHaveLength(0);
  });

  it("prunes .oc-inkscape/previews to the configured newest files", async () => {
    const root = makeTempDir(), previews = path.join(root, ".oc-inkscape", "previews"), png = pngBytes();
    mkdirSync(previews, { recursive: true });
    for (let index = 0; index < 30; index += 1) {
      const file = path.join(previews, `old-${String(index).padStart(2, "0")}.png`), stamp = new Date(Date.now() - (100 - index) * 1000);
      writeFileSync(file, png); utimesSync(file, stamp, stamp);
    }
    const runner = (invocation: InkscapeCommandInvocation) => {
      const target = invocation.args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
      if (!target) return { exitCode: 1, signal: null, stdout: "", stderr: "missing output" };
      writeFileSync(target, png);
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcInkscapeServer({ workspaceRoot: root, binary: BINARY, runner });
    const session = runtime.store.createSession({ title: "preview-prune", svg: SVG });
    const result = await callTool(server, "doc_render_preview", { docId: session.id, inlineImage: false });
    expect(result.isError).toBeUndefined();
    const files = readdirSync(previews).filter((name) => name.endsWith(".png"));
    expect(files).toHaveLength(25);
    expect(existsSync(path.join(previews, "old-00.png"))).toBe(false);
    expect(existsSync(path.join(previews, "old-05.png"))).toBe(false);
    expect(existsSync(path.join(previews, "old-06.png"))).toBe(true);
    const created = (JSON.parse(textOf(result)) as { previewPath: string }).previewPath;
    expect(existsSync(created)).toBe(true);
  });
});
