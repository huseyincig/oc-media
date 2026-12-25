import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createOcGimpServer, PNG_SIGNATURE, SessionStore, type GimpBinary, type GimpCommandExecutor } from "../src/index";

const tempDirs: string[] = [];
function makeTempDir(): string { const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-gimp-sec-"))); tempDirs.push(dir); return dir; }
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const root = makeTempDir(), outside = makeTempDir(), store = new SessionStore(root);
  const session = store.createSession({ title: "sec", initialBuffer: Buffer.from("XCF-V1") });
  store.snapshotWorkingCopy(session.id, "first");
  return { root, outside, store, session };
}
/** Move `target` outside the workspace and leave a symlink to it behind. */
function escape(target: string, outside: string): string {
  const moved = path.join(outside, path.basename(target));
  renameSync(target, moved);
  symlinkSync(moved, target);
  return moved;
}

describe.skipIf(process.platform === "win32")("session store symlink confinement", () => {
  it.each([
    [".oc-gimp"], [".oc-gimp/sessions"], ["session"], ["session/session.json"], ["session/working.xcf"],
    ["session/original.xcf"], ["session/snapshots"], ["session/snapshots/0001.xcf"],
  ])("rejects a symlinked %s", (name) => {
    const { root, outside, store, session } = setup();
    const target = name.startsWith("session") ? path.join(session.sessionDir, name.slice("session".length)) : path.join(root, name);
    escape(path.resolve(target), outside);
    const before = readdirSync(outside, { recursive: true }).sort();
    expect(() => store.getSession(session.id)).toThrow(/symlink/);
    expect(() => store.readWorkingCopy(session.id)).toThrow(/symlink/);
    expect(() => store.snapshotWorkingCopy(session.id, "again")).toThrow(/symlink/);
    expect(() => store.undo(session.id, 1)).toThrow(/symlink/);
    expect(readdirSync(outside, { recursive: true }).sort()).toEqual(before);
  });

  it("does not sweep or create through a symlinked sessions directory", () => {
    const root = makeTempDir(), outside = makeTempDir(), stale = path.join(outside, ".x.1.abc.tmp");
    writeFileSync(stale, "keep");
    utimesSync(stale, new Date(0), new Date(0));
    mkdirSync(path.join(root, ".oc-gimp"));
    symlinkSync(outside, path.join(root, ".oc-gimp", "sessions"));
    let store: SessionStore | undefined;
    try { store = new SessionStore(root); } catch { /* an escaping link may be refused up front */ }
    if (store) expect(() => store.createSession({ title: "x", initialBuffer: Buffer.from("XCF") })).toThrow(/symlink/);
    expect(readdirSync(outside)).toEqual([".x.1.abc.tmp"]);
  });

  it("never unlinks a non-generated snapshot name from tampered metadata", () => {
    const { store, session } = setup();
    const metadata = path.join(session.sessionDir, "session.json"), parsed = JSON.parse(readFileSync(metadata, "utf8"));
    parsed.snapshots.unshift({ ...parsed.snapshots[0], id: "0000", number: 0, fileName: "../working.xcf" });
    writeFileSync(metadata, JSON.stringify(parsed));
    for (let index = 0; index < 25; index += 1) store.snapshotWorkingCopy(session.id, `s${index}`);
    expect(existsSync(session.workingPath)).toBe(true);
  });
});

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  let value = 0xffffffff;
  for (const byte of body) { value ^= byte; for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) !== 0 ? 0xedb88320 : 0); }
  length.writeUInt32BE(data.length, 0); crc.writeUInt32BE((value ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
}
function testPng(): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(Buffer.from([0, 1, 2, 3]))), pngChunk("IEND", Buffer.alloc(0))]);
}
const BINARY: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.0", guiPath: "/opt/mock/gimp-3.0", version: "3.0.4",
  versionParts: { major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4 (mock)" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.0.4 (mock)",
};

describe.skipIf(process.platform === "win32")("preview pruning symlink confinement", () => {
  it("does not prune through a symlinked previews directory", async () => {
    const root = makeTempDir(), assets = path.join(root, "assets"), png = testPng();
    mkdirSync(assets);
    mkdirSync(path.join(root, ".oc-gimp"));
    for (let index = 0; index < 45; index += 1) writeFileSync(path.join(assets, `keep-${index}.png`), png);
    symlinkSync(assets, path.join(root, ".oc-gimp", "previews"));
    const executor: GimpCommandExecutor = (invocation) => {
      const job = JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8"));
      writeFileSync(String(job.outputPath), png);
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: { outputPath: job.outputPath, format: "png", width: 1, height: 1, sizeBytes: png.length }, error: null, failedStep: null, steps: [], traceback: null }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcGimpServer({ workspaceRoot: root, binary: BINARY, executor });
    const session = runtime.store.createSession({ title: "prune", initialBuffer: Buffer.from("XCF") });
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "doc_render_preview", arguments: { docId: session.id, inlineImage: false } } });
    expect((response as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    expect(readdirSync(assets).filter((name) => name.startsWith("keep-"))).toHaveLength(45);
  });
});
