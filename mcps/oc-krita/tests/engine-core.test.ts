import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_VERSION, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND, McpServer, PARSE_ERROR,
  imageResult, textResult, toolError,
} from "../src/mcp-stdio";
import {
  buildKritaInstallGuidance, detectKrita, parseKritaVersion, resolveKritaResourcePaths,
} from "../src/krita-discovery";
import {
  KRITA_BRIDGE_TOKEN_HEADER, KritaBridgeError, callKritaBridge, installBridgePlugin, readBridgeDiscovery,
  uninstallBridgePlugin,
} from "../src/krita-bridge";
import {
  KritaRunnerError, buildKritaEnv, exportWithKritaCli, launchKritaGui,
  type KritaCommandExecutor, type KritaCommandInvocation,
} from "../src/krita-runner";
import type { KritaBinary, KritaBridgeDiscovery, ToolDefinition } from "../src/types";
import { findPython3 } from "./python-probe";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-krita-core-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const linuxBinary: KritaBinary = { executablePath: "/opt/krita/bin/krita", version: "5.2.9", versionParts: { major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" }, platform: "linux", source: "env", supported: true, rawVersion: "krita 5.2.9" };
const winBinary: KritaBinary = { ...linuxBinary, executablePath: "C:\\Program Files\\Krita (x64)\\bin\\krita.exe", platform: "win32" };
const discoveryFor = (root: string): KritaBridgeDiscovery => ({ url: "http://127.0.0.1:19797", port: 19797, token: "a".repeat(32), pid: 4242, discoveryPath: path.join(root, "d.json") });
type FakeResponse = { ok?: boolean; status?: number; text?: () => Promise<string> };
const asFetch = (impl: (url: string, init: RequestInit) => Promise<FakeResponse>): typeof fetch => impl as unknown as typeof fetch;

describe("mcp-stdio", () => {
  const tools: ToolDefinition[] = [
    {
      name: "echo_text", description: "Echo text back", inputSchema: { type: "object", properties: { text: { type: "string" } } },
      handler: (args, context) => textResult(`${String(args.text)}:${String(context.requestId)}`),
    },
    { name: "render_image", description: "Return an image", inputSchema: { type: "object" }, handler: () => imageResult("iVBORw0KGgo=", "image/png", "preview") },
  ];
  it("handles initialize, ping, tools/list and text/image tools/call", async () => {
    const server = new McpServer({ name: "oc-krita-test", version: "1.2.3", instructions: "Use Krita power.", tools, logger: () => {} });
    expect(server.name).toBe("oc-krita-test");
    expect(server.getTool("echo_text")).toBe(tools[0]);
    expect(server.listTools()).toEqual(tools);
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })).toMatchObject({
      id: 1, result: {
        protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "oc-krita-test", version: "1.2.3" }, instructions: "Use Krita power.",
      },
    });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: "i2", method: "initialize" })).toMatchObject({ result: { protocolVersion: DEFAULT_PROTOCOL_VERSION } });
    const pingLine = await server.handleLine("\uFEFF{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"ping\"}\r");
    expect(JSON.parse(pingLine ?? "")).toEqual({ jsonrpc: "2.0", id: 7, result: {} });
    expect(await server.handleLine("   ")).toBeNull();
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).toEqual({
      jsonrpc: "2.0", id: 2, result: { tools: [
        { name: "echo_text", description: "Echo text back", inputSchema: tools[0].inputSchema },
        { name: "render_image", description: "Return an image", inputSchema: tools[1].inputSchema },
      ] },
    });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "echo_text", arguments: { text: "hi" } } }))
      .toEqual({ jsonrpc: "2.0", id: 10, result: { content: [{ type: "text", text: "hi:10" }] } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "render_image" } })).toEqual({
      jsonrpc: "2.0", id: 11, result: { content: [
        { type: "text", text: "preview" }, { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
      ] },
    });
    expect(imageResult("abc")).toEqual({ content: [{ type: "image", data: "abc", mimeType: "image/png" }] });
    expect(toolError("boom")).toEqual({ content: [{ type: "text", text: "boom" }], isError: true });
  });
  it("returns errors, validates options and cancels in-flight calls", async () => {
    const server = new McpServer({ name: "srv", version: "1.0.0", tools, logger: () => {} });
    expect(JSON.parse((await server.handleLine("{not json")) ?? "")).toEqual({
      jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: expect.stringContaining("Parse error") },
    });
    expect(await server.handleMessage({ jsonrpc: "1.0", id: 1, method: "ping" })).toEqual({ jsonrpc: "2.0", id: 1, error: { code: INVALID_REQUEST, message: "Invalid Request." } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "unknown/method" })).toEqual({ jsonrpc: "2.0", id: 2, error: { code: METHOD_NOT_FOUND, message: "Method not found: unknown/method" } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "missing" } })).toEqual({ jsonrpc: "2.0", id: 3, error: { code: INVALID_PARAMS, message: "Unknown tool: missing" } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { arguments: {} } })).toMatchObject({ id: 4, error: { code: INVALID_PARAMS } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "echo_text", arguments: ["nope"] } })).toMatchObject({ id: 5, error: { code: INVALID_PARAMS } });
    expect(() => new McpServer({ name: "", version: "1" })).toThrow(/non-empty `name`/);
    expect(() => new McpServer({ name: "x", version: "" })).toThrow(/non-empty `version`/);
    expect(() => new McpServer({ name: "x", version: "1", tools: [{ ...tools[0] }, { ...tools[0] }] })).toThrow(/Duplicate tool name/);
    let observedSignal: AbortSignal | undefined;
    const logs: string[] = [];
    const abortServer = new McpServer({
      name: "srv", version: "1.0.0", logger: (message) => logs.push(message),
      tools: [
        { name: "throws", description: "throws", inputSchema: {}, handler: () => { throw new Error("kaput"); } },
        {
          name: "slow", description: "slow", inputSchema: {},
          handler: (_args, context) => new Promise((_resolve, reject) => {
            observedSignal = context.signal;
            context.signal?.addEventListener("abort", () => reject(new Error("aborted by test")));
          }),
        },
      ],
    });
    expect(await abortServer.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "throws" } }))
      .toEqual({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "Tool \"throws\" failed: kaput" }], isError: true } });
    const pending = abortServer.handleMessage({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "slow" } });
    expect(observedSignal).toBeDefined();
    expect(await abortServer.handleMessage({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 99, reason: "user" } })).toBeNull();
    expect(await pending).toEqual({ jsonrpc: "2.0", id: 99, result: { content: [{ type: "text", text: "Tool \"slow\" was cancelled." }], isError: true } });
    expect(observedSignal?.aborted).toBe(true);
    expect(logs.some((entry) => entry.includes("cancelled: aborted by test"))).toBe(true);
    expect(await abortServer.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await abortServer.handleMessage({ jsonrpc: "2.0", method: "unknown/notification" })).toBeNull();
    expect(abortServer.abortRequest(12345)).toBe(false);
  });
  it("serves queued newline-delimited JSON over streams", async () => {
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {}, tools: [{
        name: "slow", description: "slow", inputSchema: {},
        handler: async () => { await new Promise((resolve) => setTimeout(resolve, 10)); return textResult("done"); },
      }],
    });
    const input = new PassThrough();
    const output = new PassThrough();
    let written = "";
    output.on("data", (chunk: Buffer | string) => { written += chunk.toString(); });
    const served = server.serve(input, output);
    input.write("\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"slow\"}}\n{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/list\"}\n");
    input.end();
    await served;
    expect(written.trim().split("\n").map((line) => JSON.parse(line))).toEqual([
      { jsonrpc: "2.0", id: 1, result: {} },
      { jsonrpc: "2.0", id: 3, result: { tools: [{ name: "slow", description: "slow", inputSchema: {} }] } },
      { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "done" }] } },
    ]);
  });
});

describe("krita-discovery", () => {
  it("parses Krita versions, detects via KRITA_BIN, flags legacy 4.x and returns null when missing", async () => {
    expect(parseKritaVersion("krita 5.2.9")).toMatchObject({ major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" });
    expect(parseKritaVersion("Krita version 5.3.2.1")).toMatchObject({ major: 5, minor: 3, patch: 2 });
    expect(parseKritaVersion("Krita 4.4.8")).toMatchObject({ major: 4, minor: 4, patch: 8 });
    expect(parseKritaVersion("not a version")).toBeNull();
    const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv; platform: NodeJS.Platform }> = [];
    const found = await detectKrita({
      platform: "linux",
      env: { KRITA_BIN: "/opt/krita/bin/krita", PATH: "/nonexistent", GITHUB_TOKEN: "secret", MY_API_KEY: "k", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus" },
      existsSync: (candidate) => candidate === "/opt/krita/bin/krita",
      probe: (command, args, options) => {
        calls.push({ command, args, env: options.env, platform: options.platform });
        return { status: 0, stdout: "krita 5.2.9\n", stderr: "" };
      },
    });
    expect(found).toMatchObject({
      executablePath: "/opt/krita/bin/krita", platform: "linux", source: "env", version: "5.2.9",
      versionParts: { major: 5, minor: 2, patch: 9 }, supported: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(["--version"]);
    expect(calls[0].env.GITHUB_TOKEN).toBeUndefined();
    expect(calls[0].env.MY_API_KEY).toBeUndefined();
    expect(calls[0].env.DBUS_SESSION_BUS_ADDRESS).toBe("disabled:");
    expect(calls[0].env.QT_QPA_PLATFORM).toBe("offscreen");
    const probeEnvs: NodeJS.ProcessEnv[] = [];
    const probeWithEnv = (env: NodeJS.ProcessEnv, result: { status: number; stdout: string; stderr: string }) => detectKrita({
      platform: "linux", env: { KRITA_BIN: "/opt/krita/bin/krita", ...env },
      existsSync: (candidate) => candidate === "/opt/krita/bin/krita",
      probe: (_command, _args, options) => { probeEnvs.push(options.env); return result; },
    });
    expect(await probeWithEnv({ DISPLAY: ":99" }, { status: 0, stdout: "krita 5.2.9\n", stderr: "" })).toMatchObject({ version: "5.2.9" });
    expect(probeEnvs[0].QT_QPA_PLATFORM).toBe("offscreen");
    expect(await probeWithEnv({ QT_QPA_PLATFORM: "xcb" }, { status: 0, stdout: "krita 5.2.9\n", stderr: "" })).toMatchObject({ version: "5.2.9" });
    expect(probeEnvs[1].QT_QPA_PLATFORM).toBe("xcb");
    expect(await probeWithEnv({}, { status: 1, stdout: "", stderr: "krita 5.2.9\nFrom 6.5.0, xcb-cursor0 is needed" })).toBeNull();
    const legacy = await detectKrita({
      platform: "linux", env: { KRITA_BIN: "/opt/krita4/krita" },
      existsSync: (candidate) => candidate === "/opt/krita4/krita",
      probe: () => ({ status: 0, stdout: "Krita 4.4.8\n", stderr: "" }),
    });
    expect(legacy).toMatchObject({ version: "4.4.8", supported: false, source: "env" });
    expect(await detectKrita({
      platform: "linux", env: { PATH: "/nonexistent" }, existsSync: () => false,
      probe: () => { throw new Error("probe must not run without candidates"); },
    })).toBeNull();
  });
  it("resolves Krita resource paths on win32, darwin and linux", () => {
    const win = resolveKritaResourcePaths("win32", { APPDATA: "C:\\Users\\Ada\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\Ada\\AppData\\Local" }, "C:\\Users\\Ada");
    expect(win).toEqual({
      dataDir: "C:\\Users\\Ada\\AppData\\Roaming\\krita", pykritaDir: "C:\\Users\\Ada\\AppData\\Roaming\\krita\\pykrita",
      pluginDir: "C:\\Users\\Ada\\AppData\\Roaming\\krita\\pykrita\\oc_krita_bridge",
      desktopFilePath: "C:\\Users\\Ada\\AppData\\Roaming\\krita\\pykrita\\oc_krita_bridge.desktop",
      kritaRcPath: "C:\\Users\\Ada\\AppData\\Local\\kritarc", discoveryPath: "C:\\Users\\Ada\\AppData\\Roaming\\krita\\oc_krita_bridge.json",
    });
    const mac = resolveKritaResourcePaths("darwin", {}, "/Users/ada");
    expect(mac).toEqual({
      dataDir: "/Users/ada/Library/Application Support/krita",
      pykritaDir: "/Users/ada/Library/Application Support/krita/pykrita",
      pluginDir: "/Users/ada/Library/Application Support/krita/pykrita/oc_krita_bridge",
      desktopFilePath: "/Users/ada/Library/Application Support/krita/pykrita/oc_krita_bridge.desktop",
      kritaRcPath: "/Users/ada/Library/Preferences/kritarc", discoveryPath: "/Users/ada/Library/Application Support/krita/oc_krita_bridge.json",
    });
    const linux = resolveKritaResourcePaths("linux", { XDG_DATA_HOME: "/srv/data", XDG_CONFIG_HOME: "/srv/config" }, "/home/ada");
    expect(linux).toEqual({
      dataDir: "/srv/data/krita", pykritaDir: "/srv/data/krita/pykrita",
      pluginDir: "/srv/data/krita/pykrita/oc_krita_bridge",
      desktopFilePath: "/srv/data/krita/pykrita/oc_krita_bridge.desktop",
      kritaRcPath: "/srv/config/kritarc", discoveryPath: "/srv/data/krita/oc_krita_bridge.json",
    });
  });
  it("builds install guidance with user approval and legacy upgrade hints", () => {
    const win = buildKritaInstallGuidance("win32");
    expect(win).toMatchObject({
      required: true, requiresUserApproval: true, platform: "win32",
      recommendedCommand: "winget install --id KDE.Krita -e", downloadUrl: "https://krita.org/en/download/",
    });
    expect(win.availableWithoutKrita).toEqual(expect.arrayContaining(["krita_status", "doc_open", "doc_inspect", "doc_save", "doc_history", "doc_render_export"]));
    expect(win.requiresKrita).toEqual(expect.arrayContaining(["doc_create", "doc_layer_ops", "doc_paint_ops", "doc_vector_text"]));
    expect(win.requiresKrita).not.toContain("doc_open");
    expect(win.requiresKrita).not.toContain("doc_save");
    expect(win.requiresKrita).not.toContain("doc_render_export");
    expect(buildKritaInstallGuidance("darwin")).toMatchObject({ recommendedCommand: "brew install --cask krita", requiresUserApproval: true });
    expect(buildKritaInstallGuidance("linux")).toMatchObject({ recommendedCommand: "flatpak install flathub org.kde.krita", requiresUserApproval: true });
    const legacy = buildKritaInstallGuidance("win32", "4.4.8");
    expect(legacy.detectedLegacyVersion).toBe("4.4.8");
    expect(String(legacy.nextStep)).toContain("legacy Krita 4.4.8");
    expect(String(legacy.nextStep)).toContain("winget install --id KDE.Krita -e");
    expect(String(legacy.nextStep)).toMatch(/explicit user approval/i);
  });
});

describe("krita-bridge", () => {
  it("reads discovery files strictly and rejects non-loopback hosts or short tokens", () => {
    const root = makeTempDir();
    const discoveryPath = path.join(root, "discovery.json");
    const valid = { url: "http://127.0.0.1:19797", port: 19797, token: "t".repeat(32), pid: 123 };
    writeFileSync(discoveryPath, JSON.stringify(valid));
    expect(readBridgeDiscovery(discoveryPath)).toMatchObject({
      url: "http://127.0.0.1:19797", port: 19797, token: "t".repeat(32), pid: 123, discoveryPath,
    });
    expect(readBridgeDiscovery(path.join(root, "missing.json"))).toBeNull();
    writeFileSync(discoveryPath, JSON.stringify({ ...valid, url: "http://192.168.1.5:19797" }));
    expect(() => readBridgeDiscovery(discoveryPath)).toThrow(/loopback host 127\.0\.0\.1/);
    writeFileSync(discoveryPath, JSON.stringify({ ...valid, token: "short" }));
    expect(() => readBridgeDiscovery(discoveryPath)).toThrow(/at least 32 characters/);
  });
  it("calls the bridge with X-OC-Krita-Token and maps timeout, HTTP and network errors", async () => {
    const root = makeTempDir();
    const discovery = discoveryFor(root);
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = asFetch(async (url, init) => {
      seen.push({ url, init });
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, data: { pong: true } }) };
    });
    const response = await callKritaBridge(discovery, "ping", {}, { fetchImpl });
    expect(response).toEqual({ ok: true, data: { pong: true } });
    expect(seen[0].url).toBe("http://127.0.0.1:19797/v1/rpc");
    expect(seen[0].init.method).toBe("POST");
    expect((seen[0].init.headers as Record<string, string>)[KRITA_BRIDGE_TOKEN_HEADER]).toBe(discovery.token);
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ op: "ping", args: {}, timeoutMs: 30000 });
    await expect(callKritaBridge(discovery, "ping", {}, {
      fetchImpl: asFetch(() => new Promise(() => {})), timeoutMs: 25,
    })).rejects.toMatchObject({ code: "BRIDGE_TIMEOUT" });
    await expect(callKritaBridge(discovery, "ping", {}, {
      fetchImpl: asFetch(async () => ({ ok: false, status: 503, text: async () => "" })), timeoutMs: 500,
    })).rejects.toMatchObject({ code: "BRIDGE_HTTP_ERROR", status: 503 });
    await expect(callKritaBridge(discovery, "ping", {}, {
      fetchImpl: asFetch(async () => { throw new Error("connection refused"); }), timeoutMs: 500,
    })).rejects.toMatchObject({ code: "BRIDGE_UNREACHABLE" });
  });
  it("sends a best-effort cancel notice with the same request ID when the caller aborts", async () => {
    const discovery = discoveryFor(makeTempDir());
    const seen: Array<{ url: string; id: string }> = [];
    const controller = new AbortController();
    const fetchImpl = asFetch((url, init) => {
      seen.push({ url, id: (init.headers as Record<string, string>)["X-OC-Request-Id"] });
      if (url.endsWith("/v1/cancel")) return Promise.reject(new Error("unreachable"));
      queueMicrotask(() => controller.abort());
      return new Promise(() => {});
    });
    await expect(callKritaBridge(discovery, "doc_render_export", {}, { fetchImpl, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(seen.map((call) => call.url)).toEqual(["http://127.0.0.1:19797/v1/rpc", "http://127.0.0.1:19797/v1/cancel"]);
    expect(seen[0].id).toBeTruthy();
    expect(seen[1].id).toBe(seen[0].id);
  });
  it("installs/uninstalls the plugin with confirmation and preserves kritarc sections", () => {
    const root = makeTempDir();
    const home = path.join(root, "krita-home");
    const pluginDir = path.join(home, "pykrita", "oc_krita_bridge");
    const paths = {
      dataDir: home, pykritaDir: path.join(home, "pykrita"), pluginDir,
      desktopFilePath: path.join(home, "pykrita", "oc_krita_bridge.desktop"),
      kritaRcPath: path.join(home, "kritarc"), discoveryPath: path.join(home, "oc_krita_bridge.json"),
    };
    mkdirSync(home, { recursive: true });
    writeFileSync(paths.kritaRcPath, "[General]\nfoo=bar\n\n[python]\nexisting=1\n");
    expect(() => installBridgePlugin({ paths })).toThrow(KritaBridgeError);
    expect(() => installBridgePlugin({ paths })).toThrow(/confirmInstall: true/);
    expect(existsSync(paths.desktopFilePath)).toBe(false);
    const installed = installBridgePlugin({ paths, confirmInstall: true });
    expect(installed).toMatchObject({
      ok: true, installed: true, enabledInKritaRc: true, running: false, restartRequired: true,
      pluginDir, desktopFilePath: paths.desktopFilePath, kritaRcPath: paths.kritaRcPath,
    });
    expect(existsSync(paths.desktopFilePath)).toBe(true);
    for (const name of ["__init__.py", "bridge_server.py", "ops.py", "ops_paint.py", "ops_selection.py"]) {
      expect(existsSync(path.join(pluginDir, name))).toBe(true);
      expect(installed.files).toContain(path.join(pluginDir, name));
    }
    expect(installed.files).toContain(paths.desktopFilePath);
    const rc = readFileSync(paths.kritaRcPath, "utf8");
    expect(rc).toContain("[General]\nfoo=bar");
    expect(rc).toContain("existing=1");
    expect(rc).toMatch(/\[python\][\s\S]*enable_oc_krita_bridge=true/);
    writeFileSync(paths.discoveryPath, "{}");
    expect(() => uninstallBridgePlugin({ paths })).toThrow(/confirmInstall: true/);
    const removed = uninstallBridgePlugin({ paths, confirmInstall: true });
    expect(removed).toMatchObject({ ok: true, installed: false, enabledInKritaRc: false });
    expect(removed.removed).toEqual(expect.arrayContaining([pluginDir, paths.desktopFilePath, paths.discoveryPath]));
    expect(existsSync(pluginDir)).toBe(false);
    expect(existsSync(paths.desktopFilePath)).toBe(false);
    expect(readFileSync(paths.kritaRcPath, "utf8")).toContain("enable_oc_krita_bridge=false");
    expect(readFileSync(paths.kritaRcPath, "utf8")).toContain("[General]");
  });
});

describe("krita-runner", () => {
  it("exports through Krita CLI with safe flags, scrubbed env and distinct fresh outputs", async () => {
    expect(buildKritaEnv("win32", { LANG: "de_DE", LC_ALL: "C", Path: "C:\\bin", GITHUB_TOKEN: "x", SECRET_KEY: "y", KEEP: "1" }))
      .toEqual({ Path: "C:\\bin", KEEP: "1" });
    expect(buildKritaEnv("darwin", { DATABASE_URL: "a", REDIS_URL: "b", MYSQL_PWD: "c", DB_PASS: "d", OLDPWD: "/tmp" })).toEqual({ OLDPWD: "/tmp" });
    expect(buildKritaEnv("linux", { PATH: "/usr/bin", API_KEY: "x" })).toEqual({ PATH: "/usr/bin", DBUS_SESSION_BUS_ADDRESS: "disabled:" });
    const root = makeTempDir();
    const inputPath = path.join(root, "input.kra");
    const calls: KritaCommandInvocation[] = [];
    const writer: KritaCommandExecutor = (invocation) => {
      calls.push(invocation);
      const outputPath = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(outputPath, `bytes:${path.basename(outputPath)}`);
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const pngPath = path.join(root, "case-export-a.png");
    const pngResult = await exportWithKritaCli(winBinary, inputPath, pngPath, {
      executor: writer, env: { CUSTOM_FLAG: "1", LANG: "de_DE", LC_ALL: "C", MY_TOKEN: "secret" },
    });
    expect(pngResult).toMatchObject({
      outputPath: pngPath, format: "png", sequence: false, pdf: false,
      command: winBinary.executablePath, args: [inputPath, "--export", "--export-filename", pngPath],
    });
    expect(pngResult.sizeBytes).toBeGreaterThan(0);
    expect(calls[0]).toMatchObject({ shell: false, windowsHide: true, platform: "win32", command: winBinary.executablePath });
    expect(calls[0].env.CUSTOM_FLAG).toBe("1");
    expect(calls[0].env.LANG).toBeUndefined();
    expect(calls[0].env.LC_ALL).toBeUndefined();
    expect(calls[0].env.MY_TOKEN).toBeUndefined();

    const seqPath = path.join(root, "case-sequence-b.png");
    const seqResult = await exportWithKritaCli(linuxBinary, inputPath, seqPath, { executor: writer, exportSequence: true });
    expect(seqResult).toMatchObject({ outputPath: seqPath, format: "png", sequence: true, pdf: false });
    expect(seqResult.args).toContain("--export-sequence");
    expect(seqResult.args).not.toContain("--export-pdf");
    expect(calls[calls.length - 1].env.DBUS_SESSION_BUS_ADDRESS).toBe("disabled:");

    const headlessCalls: KritaCommandInvocation[] = [];
    const captureEnv: KritaCommandExecutor = (invocation) => {
      headlessCalls.push(invocation);
      writeFileSync(invocation.args[invocation.args.indexOf("--export-filename") + 1], "ok");
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    await exportWithKritaCli(linuxBinary, inputPath, path.join(root, "case-headless-i.png"), {
      env: { DISPLAY: "", WAYLAND_DISPLAY: "", QT_QPA_PLATFORM: "" }, executor: captureEnv,
    });
    expect(headlessCalls[0].env.QT_QPA_PLATFORM).toBe("offscreen");
    await exportWithKritaCli(linuxBinary, inputPath, path.join(root, "case-display-j.png"), {
      env: { DISPLAY: ":99", WAYLAND_DISPLAY: "", QT_QPA_PLATFORM: "" }, executor: captureEnv,
    });
    expect(headlessCalls[1].env.QT_QPA_PLATFORM).toBeFalsy();

    const pdfPath = path.join(root, "case-document-c.pdf");
    const pdfResult = await exportWithKritaCli(linuxBinary, inputPath, pdfPath, { executor: writer, exportPdf: true });
    expect(pdfResult).toMatchObject({ outputPath: pdfPath, format: "pdf", sequence: false, pdf: true });
    expect(pdfResult.args).toContain("--export");
    expect(pdfResult.args).toContain("--export-filename");
    expect(pdfResult.args[pdfResult.args.indexOf("--export-filename") + 1]).toBe(pdfPath);
    expect(pdfResult.args).not.toContain("--export-pdf");

    await expect(exportWithKritaCli(linuxBinary, "-danger", path.join(root, "case-bad-d.png"), { executor: writer })).rejects.toThrow(/Invalid inputPath/);
    await expect(exportWithKritaCli(linuxBinary, inputPath, path.join(root, "case-missing-e.png"), {
      executor: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    })).rejects.toThrow(KritaRunnerError);
    await expect(exportWithKritaCli(linuxBinary, inputPath, path.join(root, "case-fail-f.png"), {
      executor: () => ({ exitCode: 1, stdout: "", stderr: "boom" }),
    })).rejects.toThrow(/exited with code 1: boom/);

    const preAborted = new AbortController();
    preAborted.abort();
    let abortedCalls = 0;
    await expect(exportWithKritaCli(linuxBinary, inputPath, path.join(root, "case-abort-g.png"), {
      signal: preAborted.signal, executor: () => { abortedCalls += 1; return { exitCode: 0, stdout: "", stderr: "" }; },
    })).rejects.toMatchObject({ name: "AbortError" });
    expect(abortedCalls).toBe(0);
    const inFlight = new AbortController();
    await expect(exportWithKritaCli(linuxBinary, inputPath, path.join(root, "case-abort-h.png"), {
      signal: inFlight.signal,
      executor: (invocation) => {
        expect(invocation.signal).toBe(inFlight.signal);
        inFlight.abort();
        return Promise.reject(new Error("terminated"));
      },
    })).rejects.toMatchObject({ name: "AbortError" });
  });
  it("launches the GUI detached with sanitized env and flatpak arguments", async () => {
    const spawnCalls: Array<{ command: string; args: readonly string[]; options: Record<string, unknown> }> = [];
    let unrefCalled = false;
    const spawnImpl = ((command: string, args: readonly string[], options: Record<string, unknown>) => {
      spawnCalls.push({ command, args, options });
      return {
        pid: 4242, unref: () => { unrefCalled = true; },
        once: (event: string, cb: () => void) => { if (event === "spawn") queueMicrotask(cb); },
        removeListener: () => undefined,
      };
    }) as unknown as typeof import("node:child_process").spawn;
    const launched = await launchKritaGui(winBinary, "C:\\designs\\poster.kra", {
      env: { LANG: "de_DE", LC_ALL: "C", PATH: "C:\\Windows", GITHUB_TOKEN: "tok" }, spawnImpl,
    });
    expect(launched).toMatchObject({ ok: true, pid: 4242, command: winBinary.executablePath, args: ["C:\\designs\\poster.kra"] });
    expect(unrefCalled).toBe(true);
    expect(spawnCalls[0].options).toMatchObject({ shell: false, windowsHide: true, detached: true, stdio: "ignore" });
    const env = spawnCalls[0].options.env as NodeJS.ProcessEnv;
    expect(env.LANG).toBeUndefined();
    expect(env.LC_ALL).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.PATH).toBe("C:\\Windows");
    const flatpakBinary: KritaBinary = { ...linuxBinary, executablePath: "/usr/bin/flatpak", source: "flatpak" };
    const flatpak = await launchKritaGui(flatpakBinary, "/workspace/poster.kra", { spawnImpl });
    expect(flatpak).toMatchObject({ ok: true, pid: 4242, args: ["run", "org.kde.krita", "/workspace/poster.kra"] });
    await expect(launchKritaGui(winBinary, "relative/file.kra", {
      spawnImpl: (() => { throw new Error("must not spawn"); }) as unknown as typeof import("node:child_process").spawn,
    })).rejects.toThrow(/Invalid filePath/);
  });
  it("compiles the bundled PyKrita plugin without writing __pycache__ into the repo", (ctx) => {
    const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pykrita/oc_krita_bridge");
    const files = ["__init__.py", "bridge_server.py", "ops.py", "ops_extra.py", "ops_errors.py", "ops_svg.py", "ops_paint.py", "ops_selection.py"].map((name) => path.join(pluginDir, name));
    const python = findPython3();
    if (!python) { ctx.skip("Python 3 is not available on this host."); return; }
    const cacheDir = path.join(makeTempDir(), "pycache");
    mkdirSync(cacheDir, { recursive: true });
    const compiled = spawnSync(python, ["-B", "-m", "py_compile", ...files], {
      encoding: "utf8",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: cacheDir },
    });
    expect(compiled.status, compiled.stderr).toBe(0);
    const pycachePath = path.join(pluginDir, "__pycache__");
    rmSync(pycachePath, { recursive: true, force: true });
    expect(existsSync(pycachePath)).toBe(false);
    const ops = readFileSync(files[2], "utf8");
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/\beval\s*\(/);
      expect(source).not.toMatch(/\bexec\s*\(/);
      expect(source).not.toMatch(/Document\.close\s*\(/);
    }
    expect(ops).toContain("def dispatch_op(");
  });
});
