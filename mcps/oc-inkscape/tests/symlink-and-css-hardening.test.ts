import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createOcInkscapeServer, PNG_SIGNATURE, SessionStore, type InkscapeCommandInvocation, type InkscapeInfo } from "../src/index";
import { parseSvg } from "../src/svg-xml";

const tempDirs: string[] = [];
function makeTempDir(): string { const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-inkscape-sec-"))); tempDirs.push(dir); return dir; }
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><rect width="5" height="5"/></svg>';

function setup() {
  const root = makeTempDir(), outside = makeTempDir(), store = new SessionStore(root);
  const session = store.createSession({ title: "sec", svg: SVG });
  store.writeWorkingCopy(session.id, SVG.replace('width="5"', 'width="6"'));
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
    [".oc-inkscape"], [".oc-inkscape/sessions"], ["session"], ["session/session.json"], ["session/working.svg"],
    ["session/original.svg"], ["session/snapshots"], ["session/snapshots/0001.svg"],
  ])("rejects a symlinked %s", (name) => {
    const { root, outside, store, session } = setup();
    const target = name.startsWith("session") ? path.join(session.sessionDir, name.slice("session".length)) : path.join(root, name);
    escape(path.resolve(target), outside);
    const before = readdirSync(outside, { recursive: true }).sort();
    expect(() => store.getSession(session.id)).toThrow(/symlink/);
    expect(() => store.readWorkingCopy(session.id)).toThrow(/symlink/);
    expect(() => store.writeWorkingCopy(session.id, SVG)).toThrow(/symlink/);
    expect(readdirSync(outside, { recursive: true }).sort()).toEqual(before);
  });

  it("does not sweep or create through a symlinked sessions directory", () => {
    const root = makeTempDir(), outside = makeTempDir(), stale = path.join(outside, ".x.1.abc.tmp");
    writeFileSync(stale, "keep");
    utimesSync(stale, new Date(0), new Date(0));
    mkdirSync(path.join(root, ".oc-inkscape"));
    symlinkSync(outside, path.join(root, ".oc-inkscape", "sessions"));
    let store: SessionStore | undefined;
    try { store = new SessionStore(root); } catch { /* an escaping link may be refused up front */ }
    if (store) expect(() => store.createSession({ title: "x", svg: SVG })).toThrow(/symlink/);
    expect(readdirSync(outside)).toEqual([".x.1.abc.tmp"]);
  });

  it("never unlinks a non-generated snapshot name from tampered metadata", () => {
    const { store, session } = setup();
    const metadata = path.join(session.sessionDir, "session.json"), parsed = JSON.parse(readFileSync(metadata, "utf8"));
    parsed.snapshots.unshift({ ...parsed.snapshots[0], id: "0000", number: 0, fileName: "../working.svg" });
    writeFileSync(metadata, JSON.stringify(parsed));
    for (let index = 0; index < 25; index += 1) store.writeWorkingCopy(session.id, SVG.replace('width="5"', `width="${index}"`));
    expect(existsSync(session.workingPath)).toBe(true);
  });
});

const BINARY: InkscapeInfo = {
  cliPath: "/opt/mock/inkscape", guiPath: "/opt/mock/inkscape-gui", platform: "linux", source: "env",
  version: "1.4.2", versionParts: [1, 4, 2], actions: [], actionListSupported: true, rawVersion: "Inkscape 1.4.2",
};

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  let value = 0xffffffff;
  for (const byte of body) { value ^= byte; for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) !== 0 ? 0xedb88320 : 0); }
  length.writeUInt32BE(data.length, 0); crc.writeUInt32BE((value ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
}
function testPng(): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(Buffer.from([0, 1, 2, 3]))), pngChunk("IEND", Buffer.alloc(0))]);
}

describe.skipIf(process.platform === "win32")("preview pruning symlink confinement", () => {
  it("does not prune through a symlinked previews directory", async () => {
    const root = makeTempDir(), assets = path.join(root, "assets");
    mkdirSync(assets);
    mkdirSync(path.join(root, ".oc-inkscape"));
    for (let index = 0; index < 45; index += 1) writeFileSync(path.join(assets, `keep-${index}.png`), "png");
    symlinkSync(assets, path.join(root, ".oc-inkscape", "previews"));
    const runner = (invocation: InkscapeCommandInvocation) => {
      const target = invocation.args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
      if (target) writeFileSync(target, testPng());
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    };
    const { server, runtime } = createOcInkscapeServer({ workspaceRoot: root, binary: BINARY, runner });
    const session = runtime.store.createSession({ title: "prune", svg: SVG });
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "doc_render_preview", arguments: { docId: session.id, inlineImage: false } } });
    expect((response as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    expect(readdirSync(assets).filter((name) => name.startsWith("keep-"))).toHaveLength(45);
  });
});

describe("SVG CSS image function rejection", () => {
  it.each([
    "image-set('https://evil.example/p.png' 1x)", "-webkit-image-set('https://evil.example/p.png' 1x)",
    "image('https://evil.example/p.png')", "cross-fade('https://evil.example/p.png', red, 50%)",
    "element(#secret)", "IMAGE-SET('//evil.example/p.png' 1x)",
  ])("rejects %s", (css) => {
    for (const svg of [
      `<svg><style>rect{fill:${css}}</style></svg>`,
      `<svg><rect style="fill:${css}"/></svg>`,
      `<svg><rect mask="${css}"/></svg>`,
      `<svg><set attributeName="fill" to="${css}"/></svg>`,
    ]) expect(() => parseSvg(svg), svg).toThrow(/Unsafe/);
  });
});
