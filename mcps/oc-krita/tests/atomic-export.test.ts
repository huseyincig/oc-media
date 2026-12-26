import { deflateSync } from "node:zlib";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcKritaServer, PNG_SIGNATURE,
  type KritaBinary, type KritaBridgeStatus, type KritaCommandExecutor, type OcKritaBridgeClient,
} from "../src/index";

const tempDirs: string[] = [];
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
function makePng(size: number): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}

const OLD = makePng(3), NEW = makePng(5);
const binary: KritaBinary = {
  executablePath: "/opt/krita/bin/krita", version: "5.2.9",
  versionParts: { major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" },
  platform: "linux", source: "env", supported: true, rawVersion: "krita 5.2.9",
};
const status: KritaBridgeStatus = {
  installed: true, enabledInKritaRc: true, running: true,
  pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop",
  kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json",
};

/** `bridge` and `cli` receive the path they were asked to write. */
function setup(bridge: (target: string) => void, cli: (target: string) => number) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-atomic-")));
  tempDirs.push(root);
  const targets: string[] = [];
  const bridgeClient: OcKritaBridgeClient = {
    status: async () => status, install: async () => status, uninstall: async () => status,
    call: async (_op, args) => { const target = String(args.outputPath); targets.push(target); bridge(target); return { ok: true, data: {} }; },
  };
  const executor: KritaCommandExecutor = (invocation) => {
    const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
    targets.push(target);
    return { exitCode: cli(target), stdout: "", stderr: "boom" };
  };
  const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient, executor });
  const session = runtime.store.createSession({ title: "atomic", initialBuffer: Buffer.from("KRA") });
  const render = tools.find((tool) => tool.name === "doc_render_export")!;
  mkdirSync(path.join(root, "exports"), { recursive: true });
  const final = path.join(root, "exports", "art.png");
  writeFileSync(final, OLD);
  const run = async (args: Record<string, unknown>) => {
    const result = await render.handler({ docId: session.id, outputPath: "exports/art.png", overwrite: true, inlineImage: false, ...args }, { requestId: 1 });
    const text = result.content.find((item) => item.type === "text");
    return JSON.parse(text && "text" in text ? String(text.text) : "{}") as Record<string, unknown>;
  };
  const leftovers = () => readdirSync(path.dirname(final)).filter((name) => name !== "art.png");
  return { root, final, targets, run, leftovers };
}

const nothing = (): void => {};

describe.each(["export", "preview"])("oc-krita atomic %s", (mode) => {
  it("does not accept the old file when the bridge writes nothing", async () => {
    const t = setup(nothing, (target) => { writeFileSync(target, NEW); return 0; });
    const payload = await t.run({ mode });
    expect(payload).toMatchObject({ ok: true, source: "krita-cli", outputPath: t.final });
    expect(readFileSync(t.final)).toEqual(NEW);
    expect(t.targets).toHaveLength(2);
    expect(t.targets).not.toContain(t.final);
    for (const target of t.targets) expect(path.extname(target)).toBe(".png");
    expect(t.leftovers()).toEqual([]);
  });

  it("publishes bridge output under the final path", async () => {
    const t = setup((target) => writeFileSync(target, NEW), () => 1);
    const payload = await t.run({ mode });
    expect(payload).toMatchObject({ ok: true, source: "bridge", outputPath: t.final });
    expect(readFileSync(t.final)).toEqual(NEW);
    expect(t.leftovers()).toEqual([]);
  });

  it.each([
    ["the CLI fails after a partial write", 1, Buffer.from("partial")],
    ["the CLI writes invalid bytes", 0, Buffer.from("not a png at all, sorry....")],
    ["the CLI writes nothing", 0, undefined],
  ])("keeps the original when %s", async (_label, exitCode, bytes) => {
    const t = setup(nothing, (target) => { if (bytes) writeFileSync(target, bytes); return exitCode; });
    await expect(t.run({ mode })).rejects.toThrow();
    expect(readFileSync(t.final)).toEqual(OLD);
    expect(t.leftovers()).toEqual([]);
  });

  it("discards a partial bridge file before the fallback", async () => {
    const t = setup((target) => { writeFileSync(target, "partial"); throw new Error("bridge died"); }, () => 0);
    await expect(t.run({ mode })).rejects.toThrow(/not created/);
    expect(readFileSync(t.final)).toEqual(OLD);
    expect(t.leftovers()).toEqual([]);
  });
});
