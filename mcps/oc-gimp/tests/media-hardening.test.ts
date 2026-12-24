import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { buildGimpBatchArgs, buildGimpPythonScript, createOcGimpServer, detectGimp, GIMP_CANVAS_PRESETS, PNG_SIGNATURE, SessionStore, type GimpBinary, type GimpCommandExecutor, type McpServer, type TextContent, type ToolResult } from "../src/index";
import { findPython3 } from "./python-probe";

const fakeGiRoot = fileURLToPath(new URL("./fake_gi", import.meta.url));
const python3Executable = findPython3();
const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function makeTempDir(): string { const dir = mkdtempSync(path.join(tmpdir(), "oc-gimp-media-")); tempDirs.push(dir); return dir; }

interface FakeCall { kind: string; [key: string]: unknown }
interface PythonResult { root: string; status: number | null; stderr: string; payload: { ok?: boolean; data?: Record<string, unknown>; error?: string | null } | null; calls: FakeCall[] }
function runPythonJob(job: Record<string, unknown>, extraEnv: Record<string, string> = {}): PythonResult {
  const root = makeTempDir(), scriptPath = path.join(root, "oc_gimp_job.py"), jobFile = path.join(root, "job.json"), resultFile = path.join(root, "result.json"), logFile = path.join(root, "calls.ndjson");
  const prepared = { ...job, workingXcfPath: job.workingXcfPath ?? path.join(root, "work.xcf"), ...(job.action === "export" && !job.outputPath ? { outputPath: path.join(root, "export-output.bin") } : {}) };
  writeFileSync(scriptPath, buildGimpPythonScript(), "utf8"); writeFileSync(jobFile, JSON.stringify(prepared), "utf8");
  const result = spawnSync(python3Executable ?? "python3", ["-B", scriptPath], {
    encoding: "utf8", timeout: 20000,
    env: { ...process.env, PYTHONPATH: fakeGiRoot, PYTHONDONTWRITEBYTECODE: "1", OC_GIMP_JOB_FILE: jobFile, OC_GIMP_RESULT_FILE: resultFile, FAKE_GIMP_LOG: logFile, ...extraEnv },
  });
  const payload = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) : null;
  const calls = existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as FakeCall) : [];
  return { root, status: result.status, stderr: result.stderr, payload, calls };
}
function callsOf(calls: FakeCall[], kind: string): FakeCall[] { return calls.filter((call) => call.kind === kind); }
function expectOk(run: PythonResult): asserts run is PythonResult & { payload: { ok: true; data: Record<string, unknown> } } {
  expect(run.status, run.stderr).toBe(0); expect(run.payload?.ok, `${run.stderr}\n${JSON.stringify(run.payload)}`).toBe(true);
}
function skipWithoutPython(ctx: { skip: (note?: string) => void }): boolean {
  if (python3Executable) return true; ctx.skip("Python 3 is not available on this host."); return false;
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
function testPng(width = 16, height = 16): Buffer {
  const rowBytes = width * 3, raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * (rowBytes + 1) + 1 + x * 3; raw[p] = (x * 17) % 256; raw[p + 1] = (y * 17) % 256; raw[p + 2] = 120;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}
const BINARY: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.0", guiPath: "/opt/mock/gimp-3.0", version: "3.0.4",
  versionParts: { major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4 (mock)" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.0.4 (mock)",
};
async function request(server: McpServer, method: string, params?: unknown): Promise<ToolResult> {
  const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) });
  if (!response || !("result" in response)) throw new Error(`RPC ${method} failed: ${JSON.stringify(response)}`);
  return response.result as ToolResult;
}
function textOf(result: ToolResult): string {
  return result.content.filter((item): item is TextContent => item.type === "text").map((item) => item.text).join("\n");
}

describe("GIMP export alpha and mask validation", () => {
  it("preserves alpha for png/webp/tiff and only flattens onto white for jpg/pdf or explicit flatten", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const png = runPythonJob({ action: "export", params: { format: "png" } }, { FAKE_EXTRA_LAYER: "1" });
    expectOk(png);
    expect(callsOf(png.calls, "image_flatten")).toHaveLength(0);
    expect(callsOf(png.calls, "context_set_background")).toHaveLength(0);
    expect(callsOf(png.calls, "image_merge_visible_layers")).toHaveLength(1);
    expect(String(callsOf(png.calls, "image_merge_visible_layers")[0].merge_type)).toContain("CLIP_TO_IMAGE");
    for (const format of ["webp", "tiff"]) {
      const run = runPythonJob({ action: "export", params: { format } }, { FAKE_EXTRA_LAYER: "1" });
      expectOk(run);
      expect(callsOf(run.calls, "image_flatten")).toHaveLength(0);
      expect(callsOf(run.calls, "context_set_background")).toHaveLength(0);
    }
    const jpg = runPythonJob({ action: "export", params: { format: "jpg" } });
    expectOk(jpg);
    expect(callsOf(jpg.calls, "image_flatten")).toHaveLength(1);
    expect(callsOf(jpg.calls, "context_set_background").map((call) => String(call.color).toLowerCase()).join(",")).toContain("ffffff");
    const pdf = runPythonJob({ action: "export", params: { format: "pdf" } });
    expectOk(pdf);
    expect(callsOf(pdf.calls, "image_flatten")).toHaveLength(1);
    const explicit = runPythonJob({ action: "export", params: { format: "png", flatten: true } }, { FAKE_EXTRA_LAYER: "1" });
    expectOk(explicit);
    expect(callsOf(explicit.calls, "image_flatten")).toHaveLength(1);
    expect(callsOf(explicit.calls, "image_merge_visible_layers")).toHaveLength(0);
  });

  it("rejects unknown Python maskType values instead of falling back to WHITE", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const invalid = runPythonJob({ action: "mask_ops", params: { ops: [{ kind: "add_mask", layer: "base", maskType: "bogus" }] } });
    expect(invalid.status, invalid.stderr).toBe(0);
    expect(invalid.payload?.ok).toBe(false);
    expect(String(invalid.payload?.error)).toContain("Unsupported maskType");
    expect(callsOf(invalid.calls, "mask_create")).toHaveLength(0);
    const valid = runPythonJob({ action: "mask_ops", params: { ops: [{ kind: "add_mask", layer: "base", maskType: "grayscale_copy" }] } });
    expectOk(valid);
    expect(callsOf(valid.calls, "mask_create")[0].mask_type).toContain("COPY");
  });

  it("constrains doc_mask_ops maskType in schema/handler and forwards export flatten faithfully", async () => {
    const root = makeTempDir(), jobs: Array<Record<string, any>> = [], png = testPng();
    const executor: GimpCommandExecutor = (invocation) => {
      const job = JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8"));
      jobs.push(job);
      if (job.action === "export") writeFileSync(String(job.outputPath), png);
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: job.action === "export" ? { outputPath: job.outputPath, format: job.params.format, width: 16, height: 16, sizeBytes: png.length } : { width: 16, height: 16 }, error: null, failedStep: null, steps: [], traceback: null }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcGimpServer({ workspaceRoot: root, binary: BINARY, executor });
    const session = runtime.store.createSession({ title: "mask-test", initialBuffer: Buffer.from("XCF-DATA") });
    const listed = await request(server, "tools/list") as unknown as { tools: Array<{ name: string; inputSchema: { properties: { maskType?: { enum?: string[] } } } }> };
    expect(listed.tools.find((tool) => tool.name === "doc_mask_ops")?.inputSchema.properties.maskType?.enum).toEqual(["white", "black", "alpha", "selection", "grayscale_copy"]);
    const invalid = await request(server, "tools/call", { name: "doc_mask_ops", arguments: { docId: session.id, op: "add_mask", maskType: "unknown" } });
    expect(invalid.isError).toBe(true);
    expect(textOf(invalid)).toMatch(/Unsupported maskType/);
    expect(jobs).toHaveLength(0);
    expect(runtime.store.listSnapshots(session.id)).toHaveLength(0);
    const flattened = await request(server, "tools/call", { name: "doc_export", arguments: { docId: session.id, format: "png", outputPath: "flat.png", flatten: true } });
    expect(flattened.isError).toBeUndefined();
    expect(jobs.at(-1)?.params.flatten).toBe(true);
    const alpha = await request(server, "tools/call", { name: "doc_export", arguments: { docId: session.id, format: "png", outputPath: "alpha.png" } });
    expect(alpha.isError).toBeUndefined();
    expect(jobs.at(-1)?.params.flatten).toBe(false);
  });
});

describe("GIMP Flatpak prefix and presets", () => {
  it("stores the probed Flatpak command prefix on GimpBinary and reuses it at run time", async () => {
    const probes: string[][] = [];
    const detected = await detectGimp({
      platform: "linux", env: { PATH: "" }, existsSync: (candidate) => candidate === "/usr/bin/flatpak",
      probe: (command, args) => { probes.push([command, ...args]); return { status: 0, stdout: "GIMP 3.2.8\n", stderr: "" }; },
    });
    expect(detected).toMatchObject({ source: "flatpak", cliPath: "/usr/bin/flatpak", flatpakPrefix: ["run", "--command=gimp-console-3.2", "org.gimp.GIMP"] });
    expect(probes[0]).toEqual(["/usr/bin/flatpak", "run", "--command=gimp-console-3.2", "org.gimp.GIMP", "--version"]);
    expect(buildGimpBatchArgs(detected!)).toEqual(["run", "--command=gimp-console-3.2", "org.gimp.GIMP", "-i", "--quit", "--batch-interpreter=python-fu-eval", "-b", "-"]);
    const mismatched: GimpBinary = { ...BINARY, source: "flatpak", flatpakPrefix: ["run", "--command=gimp-console-3.2", "org.gimp.GIMP"] };
    expect(buildGimpBatchArgs(mismatched).slice(0, 3)).toEqual(["run", "--command=gimp-console-3.2", "org.gimp.GIMP"]);
  });

  it("aligns shared social preset safe margins with oc-inkscape", () => {
    expect(GIMP_CANVAS_PRESETS.facebook_feed_ad.safeMarginPx).toBe(60);
    expect(GIMP_CANVAS_PRESETS.youtube_thumb.safeMarginPx).toBe(64);
    expect(GIMP_CANVAS_PRESETS.hd_16x9.safeMarginPx).toBe(96);
  });
});

describe("GIMP snapshot retention, rollback and preview pruning", () => {
  it("caps snapshots at 20 and removes the oldest snapshot files", () => {
    const root = makeTempDir(), store = new SessionStore(root), session = store.createSession({ title: "cap", initialBuffer: Buffer.from("XCF-CAP") });
    for (let index = 0; index < 25; index += 1) store.snapshotWorkingCopy(session.id, `snap-${index}`);
    const snapshots = store.listSnapshots(session.id);
    expect(snapshots).toHaveLength(20);
    expect(store.getSession(session.id).snapshotCount).toBe(20);
    expect(snapshots[0].id).toBe("0006");
    expect(snapshots.at(-1)?.id).toBe("0025");
    expect(existsSync(path.join(session.snapshotsDir, "0001.xcf"))).toBe(false);
    expect(existsSync(path.join(session.snapshotsDir, "0006.xcf"))).toBe(true);
  });

  it("deletes the unused pre-mutation snapshot when a GIMP batch mutation fails", async () => {
    const root = makeTempDir();
    const executor: GimpCommandExecutor = (invocation) => {
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: false, data: null, error: "boom", failedStep: "edit_batch[0]:crop", steps: [], traceback: null }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcGimpServer({ workspaceRoot: root, binary: BINARY, executor });
    const session = runtime.store.createSession({ title: "rollback", initialBuffer: Buffer.from("XCF-DATA") });
    const failed = await request(server, "tools/call", { name: "doc_edit_batch", arguments: { docId: session.id, ops: [{ kind: "crop", width: 8, height: 8 }] } });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toContain("boom");
    expect(runtime.store.listSnapshots(session.id)).toHaveLength(0);
    expect(runtime.store.getSession(session.id).snapshotCount).toBe(0);
    expect(readdirSync(path.join(session.sessionDir, "snapshots"))).toHaveLength(0);
  });

  it("prunes .oc-gimp/previews to the 40 newest PNG files", async () => {
    const root = makeTempDir(), previews = path.join(root, ".oc-gimp", "previews"), png = testPng();
    mkdirSync(previews, { recursive: true });
    for (let index = 0; index < 45; index += 1) {
      const file = path.join(previews, `old-${String(index).padStart(2, "0")}.png`), stamp = new Date(Date.now() - (100 - index) * 1000);
      writeFileSync(file, png); utimesSync(file, stamp, stamp);
    }
    const executor: GimpCommandExecutor = (invocation) => {
      const job = JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8"));
      writeFileSync(String(job.outputPath), png);
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: { outputPath: job.outputPath, format: "png", width: 16, height: 16, sizeBytes: png.length }, error: null, failedStep: null, steps: [], traceback: null }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcGimpServer({ workspaceRoot: root, binary: BINARY, executor });
    const session = runtime.store.createSession({ title: "preview-prune", initialBuffer: Buffer.from("XCF-DATA") });
    const result = await request(server, "tools/call", { name: "doc_render_preview", arguments: { docId: session.id, inlineImage: false } });
    expect(result.isError).toBeUndefined();
    const files = readdirSync(previews).filter((name) => name.endsWith(".png"));
    expect(files).toHaveLength(40);
    expect(existsSync(path.join(previews, "old-00.png"))).toBe(false);
    expect(existsSync(path.join(previews, "old-05.png"))).toBe(false);
    expect(existsSync(path.join(previews, "old-06.png"))).toBe(true);
    const created = (JSON.parse(textOf(result)) as { previewPath: string }).previewPath;
    expect(existsSync(created)).toBe(true);
  });
});
