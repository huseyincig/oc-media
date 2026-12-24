import { spawnSync } from "node:child_process";
import {
  mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { findPython3 } from "./python-probe";
import {
  DEFAULT_PROTOCOL_VERSION, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND, McpServer, PARSE_ERROR,
  imageResult, textResult, toolError,
} from "../src/mcp-stdio";
import {
  buildGimpInstallGuidance, detectGimp, pairCliAndGuiExecutable, parseGimpVersion,
} from "../src/gimp-discovery";
import { buildGimpPythonScript } from "../src/gimp-python-gen";
import {
  GimpRunnerError, buildGimpBatchArgs, buildGimpEnv, launchGimpGui, parseGimpJobResult,
  runGimpJob, verifyFreshOutput, type GimpCommandExecutor, type GimpCommandInvocation,
} from "../src/gimp-runner";
import type { GimpBinary, ToolDefinition } from "../src/types";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-gimp-core-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const linuxBinary: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.0", guiPath: "/opt/mock/gimp-3.0", version: "3.0.4",
  versionParts: { major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.0.4",
};
const winBinary: GimpBinary = {
  ...linuxBinary, cliPath: "C:\\GIMP 3\\bin\\gimp-console-3.0.exe",
  guiPath: "C:\\GIMP 3\\bin\\gimp-3.0.exe", platform: "win32",
};

describe("mcp-stdio", () => {
  const tools: ToolDefinition[] = [
    {
      name: "echo_text", description: "Echo text back",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      handler: (args, context) => textResult(`${String(args.text)}:${String(context.requestId)}`),
    },
    {
      name: "render_image", description: "Return an image", inputSchema: { type: "object" },
      handler: () => imageResult("iVBORw0KGgo=", "image/png", "preview"),
    },
  ];
  it("handles initialize, ping, tools/list and JSON line framing", async () => {
    const server = new McpServer({ name: "oc-gimp-test", version: "1.2.3", instructions: "Use raster power.", tools, logger: () => {} });
    expect(server.name).toBe("oc-gimp-test"); expect(server.getTool("echo_text")).toBe(tools[0]); expect(server.listTools()).toEqual(tools);
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })).toMatchObject({
      id: 1, result: {
        protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "oc-gimp-test", version: "1.2.3" }, instructions: "Use raster power.",
      },
    });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: "i2", method: "initialize" })).toMatchObject({ result: { protocolVersion: DEFAULT_PROTOCOL_VERSION } });
    const pingLine = await server.handleLine("\uFEFF{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"ping\"}\r");
    expect(JSON.parse(pingLine ?? "")).toEqual({ jsonrpc: "2.0", id: 7, result: {} }); expect(await server.handleLine("   ")).toBeNull();
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).toEqual({
      jsonrpc: "2.0", id: 2, result: { tools: [
        { name: "echo_text", description: "Echo text back", inputSchema: tools[0].inputSchema },
        { name: "render_image", description: "Return an image", inputSchema: tools[1].inputSchema },
      ] },
    });
  });
  it("returns text and image content from tools/call with request context", async () => {
    const server = new McpServer({ name: "srv", version: "1.0.0", tools, logger: () => {} });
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
  it("returns JSON-RPC errors for malformed input, unknown methods and bad params", async () => {
    const server = new McpServer({ name: "srv", version: "1.0.0", tools, logger: () => {} });
    expect(JSON.parse((await server.handleLine("{not json")) ?? "")).toEqual({
      jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: expect.stringContaining("Parse error") },
    });
    expect(await server.handleMessage({ jsonrpc: "1.0", id: 1, method: "ping" })).toEqual({ jsonrpc: "2.0", id: 1, error: { code: INVALID_REQUEST, message: "Invalid Request." } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "unknown/method" })).toEqual({ jsonrpc: "2.0", id: 2, error: { code: METHOD_NOT_FOUND, message: "Method not found: unknown/method" } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "missing" } })).toEqual({ jsonrpc: "2.0", id: 3, error: { code: INVALID_PARAMS, message: "Unknown tool: missing" } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { arguments: {} } })).toMatchObject({ id: 4, error: { code: INVALID_PARAMS } });
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "echo_text", arguments: ["nope"] } })).toMatchObject({ id: 5, error: { code: INVALID_PARAMS } });
  });
  it("validates server options and the tool registry", () => {
    expect(() => new McpServer({ name: "", version: "1" })).toThrow(/non-empty `name`/);
    expect(() => new McpServer({ name: "x", version: "" })).toThrow(/non-empty `version`/);
    expect(() => new McpServer({ name: "x", version: "1", tools: [{ ...tools[0] }, { ...tools[0] }] })).toThrow(/Duplicate tool name/);
    expect(() => new McpServer({ name: "x", version: "1", tools: [{ ...tools[0], name: "" }] })).toThrow(/non-empty name/);
  });
  it("wraps tool failures and supports aborting an in-flight call", async () => {
    let observedSignal: AbortSignal | undefined; const logs: string[] = [];
    const server = new McpServer({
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
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "throws" } }))
      .toEqual({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "Tool \"throws\" failed: kaput" }], isError: true } });
    const pending = server.handleMessage({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "slow" } });
    expect(observedSignal).toBeDefined();
    expect(await server.handleMessage({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 99, reason: "user" } })).toBeNull();
    expect(await pending).toEqual({ jsonrpc: "2.0", id: 99, result: { content: [{ type: "text", text: "Tool \"slow\" was cancelled." }], isError: true } });
    expect(observedSignal?.aborted).toBe(true); expect(logs.some((entry) => entry.includes("cancelled: aborted by test"))).toBe(true);
    expect(await server.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await server.handleMessage({ jsonrpc: "2.0", method: "unknown/notification" })).toBeNull();
    expect(server.abortRequest(12345)).toBe(false);
  });
  it("serves queued newline-delimited JSON over streams", async () => {
    const server = new McpServer({
      name: "srv", version: "1.0.0", logger: () => {}, tools: [{
        name: "slow", description: "slow", inputSchema: {},
        handler: async () => { await new Promise((resolve) => setTimeout(resolve, 10)); return textResult("done"); },
      }],
    });
    const input = new PassThrough(); const output = new PassThrough(); let written = "";
    output.on("data", (chunk: Buffer | string) => { written += chunk.toString(); });
    const served = server.serve(input, output);
    input.write("\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"slow\"}}\n{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/list\"}\n");
    input.end(); await served;
    expect(written.trim().split("\n").map((line) => JSON.parse(line))).toEqual([
      { jsonrpc: "2.0", id: 1, result: {} },
      { jsonrpc: "2.0", id: 3, result: { tools: [{ name: "slow", description: "slow", inputSchema: {} }] } },
      { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "done" }] } },
    ]);
  });
});

describe("gimp-discovery", () => {
  it("parses GIMP 3.x and 2.x versions and flags legacy 2.10 as unsupported", async () => {
    expect(parseGimpVersion("GIMP 3.0.4")).toMatchObject({ major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4" });
    expect(parseGimpVersion("GNU Image Manipulation Program v3.2.4\n...")).toMatchObject({ major: 3, minor: 2, patch: 4 });
    expect(parseGimpVersion("\uFEFFGIMP version 2.10.38")).toMatchObject({ major: 2, minor: 10, patch: 38 });
    expect(parseGimpVersion("version 3.0\n")).toMatchObject({ major: 3, minor: 0, patch: 0 });
    expect(parseGimpVersion("no version here")).toBeNull();
    const legacy = await detectGimp({
      platform: "linux", env: { GIMP_BIN: "/opt/gimp2/gimp-console-2.10" },
      existsSync: (candidate) => candidate === "/opt/gimp2/gimp-console-2.10",
      probe: (_command, args) => args.includes("--version")
        ? { status: 0, stdout: "GIMP version 2.10.38\n", stderr: "" }
        : { status: 1, stdout: "", stderr: "unexpected" },
    });
    expect(legacy).toMatchObject({ version: "2.10.38", supported: false, pythonFuAvailable: false, source: "env" });
  });
  it("parses localized GNU version lines and rejects empty or crash garbage", async () => {
    expect(parseGimpVersion("GNU Görüntü İşleme Programı sürüm 3.2.8")).toMatchObject({ major: 3, minor: 2, patch: 8 });
    expect(parseGimpVersion("GNU-Bildbearbeitungsprogramm Version 3.2.8")).toMatchObject({ major: 3, minor: 2, patch: 8 });
    expect(parseGimpVersion("Görüntü İşleme Programı sürüm 3.2.8")).toMatchObject({ major: 3, minor: 2, patch: 8 });
    expect(parseGimpVersion("")).toBeNull();
    expect(parseGimpVersion("no version here")).toBeNull();
    expect(parseGimpVersion("Segmentation fault (core dumped)")).toBeNull();
    const cli = "C:\\Program Files\\GIMP 3\\bin\\gimp-console-3.2.exe";
    const gui = "C:\\Program Files\\GIMP 3\\bin\\gimp-3.2.exe";
    const lower = (value: string) => value.toLowerCase();
    const baseOptions = {
      platform: "win32" as const, skipRegistry: true,
      env: { GIMP_BIN: cli, PATH: "", ProgramFiles: "C:\\Program Files" },
      existsSync: (candidate: string) => [cli, gui].some((entry) => lower(entry) === lower(candidate)),
    };
    const detected = await detectGimp({
      ...baseOptions,
      probe: (_command, _args, options) => {
        expect(options.env.LANG).toBe("C"); expect(options.env.LC_ALL).toBe("C"); expect(options.env.LANGUAGE).toBe("en");
        return { status: 0, stdout: "GNU Görüntü İşleme Programı sürüm 3.2.8\n", stderr: "" };
      },
    });
    expect(detected).toMatchObject({ version: "3.2.8", supported: true, source: "env" });
    const crashed = await detectGimp({
      ...baseOptions,
      probe: () => ({ status: 1, stdout: "", stderr: "GNU Görüntü İşleme Programı sürüm 3.2.8\nSegmentation fault\n" }),
    });
    expect(crashed).toBeNull();
  });
  it("pairs Windows CLI and GUI executables with versioned and plain fallbacks", () => {
    const dir = "C:\\Program Files\\GIMP 3\\bin";
    const cli30 = `${dir}\\gimp-console-3.0.exe`, gui30 = `${dir}\\gimp-3.0.exe`, guiPlain = `${dir}\\gimp.exe`;
    const lower = (value: string) => value.toLowerCase();
    expect(pairCliAndGuiExecutable("/usr/bin/gimp-console-3.0", "linux")).toEqual({ cliPath: "/usr/bin/gimp-console-3.0", guiPath: "/usr/bin/gimp-console-3.0" });
    expect(pairCliAndGuiExecutable("   ", "win32")).toBeNull();
    const hasBoth = (candidate: string) => [cli30, gui30].some((entry) => lower(entry) === lower(candidate));
    expect(pairCliAndGuiExecutable(cli30, "win32", hasBoth)).toEqual({ cliPath: cli30, guiPath: gui30 });
    expect(pairCliAndGuiExecutable(gui30, "win32", hasBoth)).toEqual({ cliPath: cli30, guiPath: gui30 });
    expect(pairCliAndGuiExecutable(`"${cli30}"`, "win32", (candidate) => lower(candidate) === lower(guiPlain))).toEqual({ cliPath: cli30, guiPath: guiPlain });
    expect(pairCliAndGuiExecutable(guiPlain, "win32", (candidate) => lower(candidate) === lower(cli30))).toEqual({ cliPath: cli30, guiPath: guiPlain });
    expect(pairCliAndGuiExecutable("C:\\Tools\\gimp-custom.exe", "win32", () => true)).toEqual({ cliPath: "C:\\Tools\\gimp-custom.exe", guiPath: "C:\\Tools\\gimp-custom.exe" });
  });
  it("detects GIMP via GIMP_BIN with sanitized probe env and returns null when missing", async () => {
    const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv; platform: NodeJS.Platform }> = [];
    const linux = await detectGimp({
      platform: "linux",
      env: { GIMP_BIN: "/opt/gimp/bin/gimp-console-3.0", PATH: "/nonexistent", GITHUB_TOKEN: "secret", MY_API_KEY: "k", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus" },
      existsSync: (candidate) => candidate === "/opt/gimp/bin/gimp-console-3.0",
      probe: (command, args, options) => {
        calls.push({ command, args, env: options.env, platform: options.platform });
        return { status: 0, stdout: "GIMP 3.2.4\n", stderr: "" };
      },
    });
    expect(linux).toMatchObject({
      cliPath: "/opt/gimp/bin/gimp-console-3.0", guiPath: "/opt/gimp/bin/gimp-console-3.0", platform: "linux",
      source: "env", version: "3.2.4", versionParts: { major: 3, minor: 2, patch: 4 }, supported: true, pythonFuAvailable: true,
    });
    expect(calls).toHaveLength(1); expect(calls[0].args).toEqual(["--version"]);
    expect(calls[0].env.GITHUB_TOKEN).toBeUndefined(); expect(calls[0].env.MY_API_KEY).toBeUndefined();
    expect(calls[0].env.LANG).toBe("C"); expect(calls[0].env.LC_ALL).toBe("C"); expect(calls[0].env.LANGUAGE).toBe("en");
    expect(calls[0].env.DBUS_SESSION_BUS_ADDRESS).toBe("disabled:");

    const winCli = "C:\\Program Files\\GIMP 3\\bin\\gimp-console-3.0.exe";
    const winGui = "C:\\Program Files\\GIMP 3\\bin\\gimp-3.0.exe";
    const lower = (value: string) => value.toLowerCase();
    const winCalls: string[][] = [];
    const win = await detectGimp({
      platform: "win32", skipRegistry: true,
      env: { GIMP_BIN: winCli, PATH: "", LANG: "de_DE.UTF-8", LC_ALL: "C", ACCESS_TOKEN: "tok", SECRET_KEY: "s", ProgramFiles: "C:\\Program Files" },
      existsSync: (candidate) => [winCli, winGui].some((entry) => lower(entry) === lower(candidate)),
      probe: (_command, args, options) => {
        winCalls.push(args);
        expect(options.env.LANG).toBe("C"); expect(options.env.LC_ALL).toBe("C"); expect(options.env.LANGUAGE).toBe("en");
        expect(options.env.ACCESS_TOKEN).toBeUndefined(); expect(options.env.SECRET_KEY).toBeUndefined();
        return { status: 0, stdout: "GIMP 3.0.4\n", stderr: "" };
      },
    });
    expect(win).toMatchObject({ cliPath: winCli, guiPath: winGui, platform: "win32", source: "env", version: "3.0.4", supported: true });
    expect(winCalls).toEqual([["--version"]]);

    expect(await detectGimp({
      platform: "linux", env: { PATH: "/nonexistent" }, existsSync: () => false,
      probe: () => { throw new Error("probe must not run when no candidate exists"); },
    })).toBeNull();
  });
  it("builds platform-specific install guidance with approval and legacy upgrade hints", () => {
    const win = buildGimpInstallGuidance("win32");
    expect(win).toMatchObject({
      required: true, requiresUserApproval: true, platform: "win32",
      recommendedCommand: "winget install --id GIMP.GIMP.3 -e", downloadUrl: "https://www.gimp.org/downloads/",
    });
    expect(win.availableWithoutGimp).toEqual(expect.arrayContaining(["gimp_status", "doc_history", "doc_save"]));
    expect(win.requiresGimp).toEqual(expect.arrayContaining(["doc_create", "doc_render_preview"]));
    expect(buildGimpInstallGuidance("darwin")).toMatchObject({ platform: "darwin", recommendedCommand: "brew install --cask gimp", requiresUserApproval: true });
    expect(buildGimpInstallGuidance("linux")).toMatchObject({ platform: "linux", recommendedCommand: "flatpak install flathub org.gimp.GIMP", requiresUserApproval: true });
    const legacy = buildGimpInstallGuidance("win32", "2.10.38");
    expect(legacy.detectedLegacyVersion).toBe("2.10.38");
    expect(String(legacy.nextStep)).toContain("legacy GIMP 2.10.38");
    expect(String(legacy.nextStep)).toContain("winget install --id GIMP.GIMP.3 -e");
    expect(String(legacy.nextStep)).toMatch(/explicit user approval/i);
  });
});

describe("gimp-python-gen", () => {
  it("generates a static GIMP 3.x script that reads job files, writes results and has no eval/exec", (ctx) => {
    const script = buildGimpPythonScript();
    expect(buildGimpPythonScript()).toBe(script);
    expect(script).toMatch(/gi\.require_version\(["']Gimp["'],\s*["']3\.0["']\)/);
    expect(script).toMatch(/gi\.require_version\(["']Gegl["'],\s*["']0\.4["']\)/);
    expect(script).toContain('os.environ.get("OC_GIMP_JOB_FILE"');
    expect(script).toContain('os.environ.get("OC_GIMP_RESULT_FILE"');
    expect(script).toContain("json.load(");
    expect(script).toMatch(/\n_main\(\)\s*$/);
    expect(script).not.toMatch(/\beval\s*\(/);
    expect(script).not.toMatch(/\bexec\s*\(/);
    expect(script).not.toMatch(/subprocess|os\.system|\bexecfile\s*\(/);
    const python = findPython3();
    if (!python) { ctx.skip("Python 3 is not available on this host."); return; }
    const root = makeTempDir();
    const scriptPath = path.join(root, "oc_gimp_job.py");
    writeFileSync(scriptPath, script, "utf8");
    const compiled = spawnSync(python, ["-m", "py_compile", scriptPath], { encoding: "utf8" });
    expect(compiled.status, compiled.stderr).toBe(0);
  });
});

describe("gimp-runner", () => {
  it("sanitizes environments, builds batch args and passes executor invocations safely", async () => {
    expect(buildGimpEnv("win32", { LANG: "de_DE", lc_all: "C", Path: "C:\\bin", GITHUB_TOKEN: "ghp", my_secret: "x", OPENAI_API_KEY: "k", KEEP: "1" }, { EXTRA_SECRET: "y", OK: "2" }))
      .toEqual({ Path: "C:\\bin", KEEP: "1", OK: "2" });
    expect(buildGimpEnv("linux", { PATH: "/usr/bin", LANG: "de_DE", API_KEY: "x" })).toEqual({ PATH: "/usr/bin", LANG: "de_DE", DBUS_SESSION_BUS_ADDRESS: "disabled:" });
    expect(buildGimpEnv("darwin", { LANG: "en_US", TOKEN: "t" })).toEqual({ LANG: "en_US" });
    expect(buildGimpBatchArgs(linuxBinary)).toEqual(["-i", "--quit", "--batch-interpreter=python-fu-eval", "-b", "-"]);
    expect(buildGimpBatchArgs({ ...linuxBinary, source: "flatpak" })).toEqual(["run", "--command=gimp-console-3.0", "org.gimp.GIMP", "-i", "--quit", "--batch-interpreter=python-fu-eval", "-b", "-"]);
    const root = makeTempDir(); const calls: GimpCommandInvocation[] = [];
    const result = await runGimpJob(winBinary, { action: "inspect", workingXcfPath: path.join(root, "work.xcf"), params: {} }, {
      timeoutMs: 4321, cwd: root, env: { CUSTOM_FLAG: "1", LANG: "de_DE", LC_ALL: "C", MY_TOKEN: "secret" },
      executor: (invocation) => {
        calls.push(invocation);
        writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: { width: 10, height: 20 }, error: null, failedStep: null, steps: [], traceback: null }));
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
    });
    expect(result).toMatchObject({ ok: true, data: { width: 10, height: 20 }, stdout: "ok", stderr: "" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      command: winBinary.cliPath, args: buildGimpBatchArgs(winBinary), cwd: root, timeoutMs: 4321,
      platform: "win32", shell: false, windowsHide: true,
    });
    expect(calls[0].env.CUSTOM_FLAG).toBe("1"); expect(calls[0].env.LANG).toBeUndefined();
    expect(calls[0].env.LC_ALL).toBeUndefined(); expect(calls[0].env.MY_TOKEN).toBeUndefined();
    expect(calls[0].env.OC_GIMP_JOB_FILE).toBeTruthy(); expect(calls[0].env.OC_GIMP_RESULT_FILE).toBeTruthy();
    expect(calls[0].input).toContain('gi.require_version("Gimp", "3.0")');
    expect(calls[0].input).toContain("OC_GIMP_JOB_FILE");
  });
  it("rejects invalid jobs, parses results and fails when no fresh result file is produced", async () => {
    const root = makeTempDir();
    expect(parseGimpJobResult(JSON.stringify({ ok: true, data: { a: 1 } }), "out", "err")).toMatchObject({ ok: true, data: { a: 1 }, stdout: "out", stderr: "err" });
    expect(parseGimpJobResult(JSON.stringify({ ok: false, error: "bad", failedStep: "edit_batch[0]:crop" }))).toMatchObject({ ok: false, error: "bad (failed step: edit_batch[0]:crop)" });
    expect(() => parseGimpJobResult("{nope")).toThrow(GimpRunnerError);
    await expect(runGimpJob(linuxBinary, { action: "nope" as never, workingXcfPath: "/tmp/x.xcf", params: {} }, {
      executor: () => { throw new Error("must not run"); },
    })).rejects.toThrow(/Unsupported GIMP action/);
    await expect(runGimpJob(linuxBinary, { action: "inspect", workingXcfPath: path.join(root, "missing.xcf"), params: {} }, {
      executor: () => ({ exitCode: 1, stdout: "", stderr: "boom" }),
    })).rejects.toThrow(/did not produce a fresh result file.*exit code 1: boom/s);
  });
  it("verifies fresh outputs with distinct filenames per case", async () => {
    const root = makeTempDir(), started = Date.now();
    const freshPath = path.join(root, "fresh-case-a.txt"); writeFileSync(freshPath, "hello");
    expect(await verifyFreshOutput(freshPath, null, started)).toBe(5);
    const updatedPath = path.join(root, "updated-case-b.txt"); writeFileSync(updatedPath, "new");
    expect(await verifyFreshOutput(updatedPath, started - 5000, started)).toBe(3);
    await expect(verifyFreshOutput(path.join(root, "missing-case-c.txt"), null, started)).rejects.toThrow(/was not created/);
    const emptyPath = path.join(root, "empty-case-d.txt"); writeFileSync(emptyPath, "");
    await expect(verifyFreshOutput(emptyPath, null, started)).rejects.toThrow(/is empty/);
    const stalePath = path.join(root, "stale-case-e.txt"); writeFileSync(stalePath, "old");
    const past = new Date(Date.now() - 60_000); utimesSync(stalePath, past, past);
    await expect(verifyFreshOutput(stalePath, Date.now(), started)).rejects.toThrow(/mtime was not updated/);
    const predatePath = path.join(root, "predate-case-f.txt"); writeFileSync(predatePath, "old");
    utimesSync(predatePath, past, past);
    await expect(verifyFreshOutput(predatePath, null, Date.now())).rejects.toThrow(/predates the run/);
    const dirPath = path.join(root, "dir-case-g"); mkdirSync(dirPath);
    await expect(verifyFreshOutput(dirPath, null, started)).rejects.toThrow(/not a regular file/);
  });
  it("handles pre-aborted and in-flight AbortSignal cancellations", async () => {
    const controller = new AbortController(); controller.abort();
    let executorCalls = 0;
    const abortedExecutor: GimpCommandExecutor = () => { executorCalls += 1; return { exitCode: 0, stdout: "", stderr: "" }; };
    await expect(runGimpJob(linuxBinary, { action: "inspect", workingXcfPath: "/workspace/file.xcf", params: {} }, {
      executor: abortedExecutor, signal: controller.signal,
    })).rejects.toMatchObject({ name: "AbortError" });
    expect(executorCalls).toBe(0);
    const inFlight = new AbortController();
    await expect(runGimpJob(linuxBinary, { action: "inspect", workingXcfPath: "/workspace/file.xcf", params: {} }, {
      signal: inFlight.signal,
      executor: (invocation) => {
        expect(invocation.signal).toBe(inFlight.signal);
        inFlight.abort();
        return Promise.reject(new Error("terminated"));
      },
    })).rejects.toMatchObject({ name: "AbortError" });
  });
  it("launches the GUI detached with sanitized env and rejects unsafe paths", async () => {
    const calls: Array<{ command: string; args: readonly string[]; options: Record<string, unknown> }> = [];
    let unrefCalled = false;
    const spawnImpl = ((command: string, args: readonly string[], options: Record<string, unknown>) => {
      calls.push({ command, args, options });
      return {
        pid: 4242, unref: () => { unrefCalled = true; },
        once: (event: string, cb: () => void) => { if (event === "spawn") queueMicrotask(cb); },
        removeListener: () => undefined,
      };
    }) as unknown as typeof import("node:child_process").spawn;
    const launched = await launchGimpGui(winBinary, "C:\\designs\\poster.xcf", {
      env: { LANG: "de_DE", LC_ALL: "C", PATH: "C:\\Windows", GITHUB_TOKEN: "t" }, spawnImpl,
    });
    expect(launched).toMatchObject({ ok: true, pid: 4242, command: winBinary.guiPath, args: ["C:\\designs\\poster.xcf"] });
    expect(unrefCalled).toBe(true); expect(calls[0].command).toBe(winBinary.guiPath);
    expect(calls[0].args).toEqual(["C:\\designs\\poster.xcf"]);
    expect(calls[0].options).toMatchObject({ shell: false, windowsHide: true, detached: true, stdio: "ignore" });
    const env = calls[0].options.env as NodeJS.ProcessEnv;
    expect(env.LANG).toBeUndefined(); expect(env.LC_ALL).toBeUndefined(); expect(env.GITHUB_TOKEN).toBeUndefined(); expect(env.PATH).toBe("C:\\Windows");
    const bad = await launchGimpGui(winBinary, "relative/file.xcf", {
      spawnImpl: (() => { throw new Error("must not spawn"); }) as unknown as typeof import("node:child_process").spawn,
    });
    expect(bad.ok).toBe(false); expect(bad.error).toMatch(/Invalid filePath/);
    expect((await launchGimpGui({ ...linuxBinary, guiPath: "" }, "/tmp/x.xcf")).error).toMatch(/guiPath is required/);
  });
});
