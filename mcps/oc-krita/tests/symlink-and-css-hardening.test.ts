import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createOcKritaServer, PNG_SIGNATURE, SessionStore, type KritaBridgeStatus, type OcKritaBridgeClient } from "../src/index";
import { sanitizeKritaSvg } from "../src/svg-sanitize";
import { findPython3 } from "./python-probe";

const python3 = findPython3();
const tempDirs: string[] = [];
function makeTempDir(): string { const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-sec-"))); tempDirs.push(dir); return dir; }
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const root = makeTempDir(), outside = makeTempDir(), store = new SessionStore(root);
  const session = store.createSession({ title: "sec", initialBuffer: Buffer.from("KRA-V1") });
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
    [".oc-krita"], [".oc-krita/sessions"], ["session"], ["session/session.json"], ["session/working.kra"],
    ["session/original.kra"], ["session/snapshots"], ["session/snapshots/0001.kra"],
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
    mkdirSync(path.join(root, ".oc-krita"));
    symlinkSync(outside, path.join(root, ".oc-krita", "sessions"));
    let store: SessionStore | undefined;
    try { store = new SessionStore(root); } catch { /* an escaping link may be refused up front */ }
    if (store) expect(() => store.createSession({ title: "x", initialBuffer: Buffer.from("KRA") })).toThrow(/symlink/);
    expect(readdirSync(outside)).toEqual([".x.1.abc.tmp"]);
  });

  it("never unlinks a non-generated snapshot name from tampered metadata", () => {
    const { store, session } = setup();
    const metadata = path.join(session.sessionDir, "session.json"), parsed = JSON.parse(readFileSync(metadata, "utf8"));
    parsed.snapshots.unshift({ ...parsed.snapshots[0], id: "0000", number: 0, fileName: "../working.kra" });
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
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(Buffer.from([0, 1, 2, 3]))), pngChunk("IEND", Buffer.alloc(0))]);
}

describe.skipIf(process.platform === "win32")("preview pruning symlink confinement", () => {
  it("does not prune through a symlinked previews directory", async () => {
    const root = makeTempDir(), assets = path.join(root, "assets");
    mkdirSync(assets);
    mkdirSync(path.join(root, ".oc-krita"));
    for (let index = 0; index < 45; index += 1) writeFileSync(path.join(assets, `keep-${index}.png`), "png");
    symlinkSync(assets, path.join(root, ".oc-krita", "previews"));
    const status: KritaBridgeStatus = {
      installed: true, enabledInKritaRc: true, running: true, pluginDir: "/mock/plugin",
      desktopFilePath: "/mock/plugin.desktop", kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json",
    };
    const bridgeClient: OcKritaBridgeClient = {
      status: async () => status, install: async () => status, uninstall: async () => status,
      call: async (_op, args) => { writeFileSync(String(args.outputPath), testPng()); return { ok: true, data: {} }; },
    };
    const { server, runtime } = createOcKritaServer({ workspaceRoot: root, bridgeClient });
    const session = runtime.store.createSession({ title: "prune", initialBuffer: Buffer.from("KRA") });
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "doc_render_export", arguments: { docId: session.id, mode: "preview", inlineImage: false } } });
    expect((response as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    expect(readdirSync(assets).filter((name) => name.startsWith("keep-"))).toHaveLength(45);
  });
});

const HOSTILE_CSS = [
  "image-set('https://evil.example/p.png' 1x)", "-webkit-image-set(\"https://evil.example/p.png\" 1x)",
  "image('https://evil.example/p.png')", "cross-fade('https://evil.example/p.png', red, 50%)",
  "element(#secret)", "IMAGE-SET('//evil.example/p.png' 1x)",
];
const hostileSvgs = (css: string): string[] => {
  const attr = css.replace(/"/g, "&quot;");
  return [
    `<svg><style>rect{fill:${css}}</style></svg>`,
    `<svg><rect style="fill:${attr}"/></svg>`,
    `<svg><rect mask="${attr}"/></svg>`,
    `<svg><set attributeName="fill" to="${attr}"/></svg>`,
  ];
};

describe("SVG CSS image function rejection", () => {
  it.each(HOSTILE_CSS)("strips %s in the TypeScript sanitizer", (css) => {
    for (const svg of hostileSvgs(css)) expect(sanitizeKritaSvg(svg), svg).not.toMatch(/evil\.example|element\(/i);
  });

  it.skipIf(!python3)("strips the same values in the Python sanitizer", () => {
    const script = [
      "import json, sys", "sys.path.insert(0, sys.argv[1])", "import ops_svg",
      "print(json.dumps([ops_svg.sanitize_svg(s) for s in json.load(sys.stdin)]))",
    ].join("\n");
    const bridge = fileURLToPath(new URL("../pykrita/oc_krita_bridge", import.meta.url));
    const result = spawnSync(python3!, ["-B", "-c", script, bridge], {
      input: JSON.stringify(HOSTILE_CSS.flatMap(hostileSvgs)), encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    for (const clean of JSON.parse(result.stdout) as string[]) expect(clean).not.toMatch(/evil\.example|element\(/i);
  });
});
