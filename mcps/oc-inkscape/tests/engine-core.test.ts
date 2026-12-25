import {
  existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_VERSION, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND, McpServer, PARSE_ERROR,
  imageResult, textResult, toolError,
} from "../src/mcp-stdio";
import {
  clearDiscoveryCache, detectInkscape, pairCliAndGuiExecutable, parseActionList, parseVersionOutput,
} from "../src/inkscape-discovery";
import {
  InkscapeRunnerError, assertAllowedActionName, assertSafeActionParameter, buildActionChain,
  buildInkscapeEnv, exportWithInkscape, findFatalStderrMarker, launchInkscapeGui, queryAllGeometry,
  resetRunnerState, resolveTaskkillPath, runPathOps,
  type InkscapeCommandExecutor, type InkscapeCommandInvocation,
} from "../src/inkscape-runner";
import type { ExportFormat, InkscapeBinary, ToolDefinition } from "../src/types";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-core-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  clearDiscoveryCache();
  resetRunnerState();
});
const linuxBinary: InkscapeBinary = { cliPath: "/opt/fake/inkscape", guiPath: "/opt/fake/inkscape", platform: "linux", source: "env" };
const winBinary: InkscapeBinary = { cliPath: "C:\\Inkscape\\bin\\inkscape.com", guiPath: "C:\\Inkscape\\bin\\inkscape.exe", platform: "win32", source: "env" };
function outputArg(args: string[]): string | undefined {
  return args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
}
function writingExecutor(calls: InkscapeCommandInvocation[], content = "<svg>mock</svg>") {
  return (invocation: InkscapeCommandInvocation) => {
    calls.push(invocation);
    const target = outputArg(invocation.args);
    if (target) writeFileSync(target, content);
    return { exitCode: 0, stdout: "", stderr: "" };
  };
}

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
    const server = new McpServer({ name: "oc-inkscape-test", version: "1.2.3", instructions: "Use vector power.", tools, logger: () => {} });
    expect(server.name).toBe("oc-inkscape-test"); expect(server.getTool("echo_text")).toBe(tools[0]); expect(server.listTools()).toEqual(tools);
    expect(await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })).toMatchObject({
      id: 1, result: {
        protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "oc-inkscape-test", version: "1.2.3" }, instructions: "Use vector power.",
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
    const server = new McpServer({ name: "srv", version: "1.0.0", logger: () => {} });
    const input = new PassThrough(); const output = new PassThrough(); let written = "";
    output.on("data", (chunk: Buffer | string) => { written += chunk.toString(); });
    const served = server.serve(input, output);
    input.write("\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}\n");
    input.end(); await served;
    expect(written.trim().split("\n").map((line) => JSON.parse(line)))
      .toEqual([{ jsonrpc: "2.0", id: 1, result: {} }, { jsonrpc: "2.0", id: 2, result: { tools: [] } }]);
  });
});

describe("inkscape-discovery", () => {
  it("parses version output and action lists defensively", () => {
    expect(parseVersionOutput("Inkscape 1.4.2 (dc2aedaf03, 2025-05-15)")).toBe("1.4.2");
    expect(parseVersionOutput("\uFEFFInkscape 1.4")).toBe("1.4"); expect(parseVersionOutput("v1.3.2")).toBe("1.3.2");
    expect(parseVersionOutput("no version here")).toBeNull();
    expect(parseActionList([
      "Actions:", "path-union: Union selected paths", "object-to-path: Convert object to path",
      "# comment", "path-union: duplicate", "$bad action line", "export-text-to-path",
    ].join("\r\n"))).toEqual(["path-union", "object-to-path", "export-text-to-path"]);
  });
  it("pairs Windows CLI and GUI executables with fallback rules", () => {
    const com = "C:\\Program Files\\Inkscape\\bin\\inkscape.com";
    const exe = "C:\\Program Files\\Inkscape\\bin\\inkscape.exe";
    const both = (candidate: string) => candidate === com || candidate === exe;
    expect(pairCliAndGuiExecutable("/usr/bin/inkscape", "linux")).toEqual({ cliPath: "/usr/bin/inkscape", guiPath: "/usr/bin/inkscape" });
    expect(pairCliAndGuiExecutable("  ", "win32")).toBeNull();
    expect(pairCliAndGuiExecutable(`"${com}"`, "win32", both)).toEqual({ cliPath: com, guiPath: exe });
    expect(pairCliAndGuiExecutable(exe, "win32", both)).toEqual({ cliPath: com, guiPath: exe });
    expect(pairCliAndGuiExecutable(exe, "win32", (c) => c === exe)).toEqual({ cliPath: exe, guiPath: exe });
    expect(pairCliAndGuiExecutable(com, "win32", (c) => c === exe)).toEqual({ cliPath: exe, guiPath: exe });
    expect(pairCliAndGuiExecutable("C:\\Tools\\inkscape-custom.exe", "win32", () => true))
      .toEqual({ cliPath: "C:\\Tools\\inkscape-custom.exe", guiPath: "C:\\Tools\\inkscape-custom.exe" });
  });
  it("detects Inkscape via INKSCAPE_BIN with app-id-tag probe and env sanitization", async () => {
    const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv; platform: NodeJS.Platform }> = [];
    const info = await detectInkscape({
      platform: "win32",
      env: { INKSCAPE_BIN: "C:\\Inkscape\\bin\\inkscape.exe", PATH: "", LANG: "de_DE.UTF-8", LC_ALL: "C", ProgramFiles: "C:\\Program Files" },
      existsSync: (candidate) => candidate.endsWith("inkscape.exe") || candidate.endsWith("inkscape.com"),
      skipRegistry: true, probeTag: "fixed-tag",
      probe: (_command, args, options) => {
        calls.push({ args, env: options.env, platform: options.platform });
        return args.includes("--version")
          ? { status: 0, stdout: "Inkscape 1.4.1 (abc)", stderr: "" }
          : { status: 0, stdout: "path-union: Union\nobject-to-path: Path\n", stderr: "" };
      },
    });
    expect(info).toMatchObject({
      cliPath: "C:\\Inkscape\\bin\\inkscape.com", guiPath: "C:\\Inkscape\\bin\\inkscape.exe", platform: "win32",
      source: "env", version: "1.4.1", versionParts: [1, 4, 1], actions: ["path-union", "object-to-path"], actionListSupported: true,
    });
    expect(calls).toHaveLength(2);
    expect(calls[0].args).toEqual(["--app-id-tag=fixed-tag", "--version"]); expect(calls[1].args).toEqual(["--app-id-tag=fixed-tag", "--action-list"]);
    expect(calls[0].env.LANG).toBeUndefined(); expect(calls[0].env.LC_ALL).toBeUndefined();
    expect(calls[0].env.PATH).toBe(""); expect(calls[0].platform).toBe("win32");
  });
  it("retries without --app-id-tag when rejected and returns null gracefully when missing", async () => {
    const calls: string[][] = [];
    const info = await detectInkscape({
      platform: "linux", env: { INKSCAPE_BIN: "/custom/inkscape" }, existsSync: (candidate) => candidate === "/custom/inkscape",
      probe: (_command, args) => {
        calls.push(args);
        if (args.some((arg) => arg.startsWith("--app-id-tag="))) return { status: 1, stdout: "", stderr: "unrecognized option '--app-id-tag'" };
        if (args.includes("--version")) return { status: 0, stdout: "Inkscape 1.3.2", stderr: "" };
        return { status: 0, stdout: "export-png: PNG export\n", stderr: "" };
      },
    });
    expect(info).toMatchObject({ source: "env", version: "1.3.2", actions: ["export-png"], actionListSupported: true });
    expect(calls).toHaveLength(4);
    expect(calls[0].some((arg) => arg.startsWith("--app-id-tag="))).toBe(true); expect(calls[1]).toEqual(["--version"]);
    expect(calls[2].some((arg) => arg.startsWith("--app-id-tag="))).toBe(true); expect(calls[3]).toEqual(["--action-list"]);
    expect(await detectInkscape({
      platform: "linux", env: { PATH: "/nonexistent/bin" }, existsSync: () => false,
      skipRegistry: true, probe: () => { throw new Error("probe must not run"); },
    })).toBeNull();
  });
  it("skips failing WindowsApps candidates, logs the skip, and uses registry queries", async () => {
    const logs: string[] = [];
    const broken = "C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps\\inkscape.exe";
    const goodDir = "C:\\Tools\\Inkscape\\bin"; const good = `${goodDir}\\inkscape.com`; const goodExe = `${goodDir}\\inkscape.exe`;
    const pathInfo = await detectInkscape({
      platform: "win32", env: { INKSCAPE_BIN: broken, PATH: goodDir },
      existsSync: (candidate) => [broken, good, goodExe].some((entry) => entry.toLowerCase() === candidate.toLowerCase()),
      skipRegistry: true, probeTag: "tag-skip", log: (message) => logs.push(message),
      probe: (command, args) => {
        if (command === broken) return { status: 1, stdout: "", stderr: "permission denied" };
        return args.includes("--version") ? { status: 0, stdout: "Inkscape 1.4", stderr: "" } : { status: 0, stdout: "object-to-path\n", stderr: "" };
      },
    });
    expect(pathInfo?.cliPath.toLowerCase()).toBe(good.toLowerCase()); expect(pathInfo?.source).toBe("path");
    expect(logs.some((line) => line.includes("Skipping broken or sandboxed WindowsApps"))).toBe(true);
    const queried: string[] = []; const registryExe = "C:\\Program Files\\Inkscape\\bin\\inkscape.exe";
    const regInfo = await detectInkscape({
      platform: "win32", env: {}, skipRegistry: false,
      existsSync: (candidate) => [registryExe, registryExe.replace(/\.exe$/i, ".com")].some((entry) => entry.toLowerCase() === candidate.toLowerCase()),
      registryQuery: (key) => { queried.push(key); return key.includes("App Paths") ? registryExe : null; },
      probeTag: "tag-reg",
      probe: (_command, args) => args.includes("--version")
        ? { status: 0, stdout: "Inkscape 1.2.2", stderr: "" } : { status: 0, stdout: "path-union", stderr: "" },
    });
    expect(regInfo).toMatchObject({
      source: "registry", version: "1.2.2", cliPath: "C:\\Program Files\\Inkscape\\bin\\inkscape.com",
      guiPath: "C:\\Program Files\\Inkscape\\bin\\inkscape.exe",
    });
    expect(queried[0]).toContain("App Paths\\inkscape.exe");
  });
});

describe("inkscape-runner", () => {
  it("builds sanitized environments, resolves taskkill, and validates actions", () => {
    expect(buildInkscapeEnv("win32", { LANG: "de_DE", lc_all: "C", Path: "C:\\bin" })).toEqual({ Path: "C:\\bin" });
    expect(buildInkscapeEnv("linux", { PATH: "/usr/bin" })).toEqual({ PATH: "/usr/bin", DBUS_SESSION_BUS_ADDRESS: "disabled:" });
    expect(buildInkscapeEnv("darwin", { LANG: "en_US" })).toEqual({ LANG: "en_US" });
    expect(resolveTaskkillPath({ SystemRoot: "D:\\Windows" })).toBe("D:\\Windows\\System32\\taskkill.exe");
    expect(resolveTaskkillPath({ windir: "E:\\Win" })).toBe("E:\\Win\\System32\\taskkill.exe");
    expect(resolveTaskkillPath({})).toBe("C:\\Windows\\System32\\taskkill.exe");
    expect(findFatalStderrMarker("Could not find action foo")).toBe("could not find action");
    expect(findFatalStderrMarker("inkfileexportcmd::do_export exploded")).toBe("InkFileExportCmd::do_export");
    expect(findFatalStderrMarker("Emergency save completed")).toBe("Emergency save");
    expect(findFatalStderrMarker("Failed to load document")).toBe("Failed to load");
    expect(findFatalStderrMarker("normal warning")).toBeNull();
    expect(assertSafeActionParameter(42, "count")).toBe("42"); expect(assertSafeActionParameter("safe value-1")).toBe("safe value-1");
    for (const bad of ["a;b", "a\nb", "a\rb", "a\0b"]) expect(() => assertSafeActionParameter(bad, "target")).toThrow(/Unsafe target/);
    expect(assertAllowedActionName(" path-union ")).toBe("path-union");
    expect(() => assertAllowedActionName("text-convert-to-glyphs")).toThrow(/Forbidden Inkscape action/);
    expect(() => assertAllowedActionName("bad action")).toThrow(/Invalid Inkscape action name/);
    expect(buildActionChain([{ name: "select-by-id", args: ["a", "b"] }, { name: "path-union" }])).toBe("select-by-id:a,b;path-union");
    expect(() => buildActionChain([{ name: "select-by-id", args: ["safe;injected"] }])).toThrow(InkscapeRunnerError);
  });
  it("injects --app-id-tag, retries without it, and strips Windows locale env", async () => {
    const root = makeTempDir(); const outPath = path.join(root, "out.png"); const calls: InkscapeCommandInvocation[] = [];
    const executor: InkscapeCommandExecutor = (invocation) => {
      calls.push(invocation);
      if (invocation.args.some((arg) => arg.startsWith("--app-id-tag="))) return { exitCode: 1, stdout: "", stderr: "Error: unrecognized option '--app-id-tag'" };
      writeFileSync(outputArg(invocation.args) as string, "png-bytes");
      return { exitCode: 0, stdout: "exported", stderr: "" };
    };
    const result = await exportWithInkscape(winBinary, "C:\\designs\\card.svg", outPath, {
      executor, env: { LANG: "de_DE", LC_ALL: "C", CUSTOM_FLAG: "1" }, timeoutMs: 1234,
    });
    expect(result).toMatchObject({ outputPath: outPath, format: "png", sizeBytes: 9, stdout: "exported" });
    expect(calls).toHaveLength(2); expect(calls[0].args[0]).toMatch(/^--app-id-tag=oc-inkscape-/);
    expect(calls[1].args.some((arg) => arg.startsWith("--app-id-tag="))).toBe(false);
    expect(calls[0].env.LANG).toBeUndefined(); expect(calls[0].env.LC_ALL).toBeUndefined(); expect(calls[0].env.CUSTOM_FLAG).toBe("1");
    expect(calls[0]).toMatchObject({ command: winBinary.cliPath, shell: false, windowsHide: true, timeoutMs: 1234, platform: "win32" });
    const cachedCalls: InkscapeCommandInvocation[] = [];
    await exportWithInkscape(winBinary, "C:\\designs\\card.svg", path.join(root, "out2.png"), {
      executor: (invocation) => {
        cachedCalls.push(invocation);
        const target = outputArg(invocation.args); if (target) writeFileSync(target, "png-bytes-2");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(cachedCalls).toHaveLength(1); expect(cachedCalls[0].args.some((arg) => arg.startsWith("--app-id-tag="))).toBe(false);
  });
  it("preserves an existing output atomically on mid-export failure and defaults export timeout to 90s", async () => {
    const root = makeTempDir(), outPath = path.join(root, "atomic.png");
    writeFileSync(outPath, "good-old-output");
    const calls: InkscapeCommandInvocation[] = [];
    await expect(exportWithInkscape(linuxBinary, "/in.svg", outPath, {
      executor: (invocation) => {
        calls.push(invocation);
        writeFileSync(outputArg(invocation.args) as string, "partial-new");
        return { exitCode: 1, stdout: "", stderr: "boom" };
      },
    })).rejects.toThrow(/exited with code 1/);
    expect(readFileSync(outPath, "utf8")).toBe("good-old-output");
    expect(calls[0].timeoutMs).toBe(90_000);
    expect(readdirSync(root).filter((name) => name.includes(".tmp."))).toEqual([]);
    const explicit: InkscapeCommandInvocation[] = [];
    await exportWithInkscape(linuxBinary, "/in.svg", outPath, {
      timeoutMs: 1234,
      executor: (invocation) => {
        explicit.push(invocation);
        writeFileSync(outputArg(invocation.args) as string, "new-good");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(explicit[0].timeoutMs).toBe(1234);
    expect(readFileSync(outPath, "utf8")).toBe("new-good");
  });
  it("rejects fatal stderr even on exit 0 and converts --query-all geometry", async () => {
    const root = makeTempDir(); const svgPath = path.join(root, "scene.svg");
    writeFileSync(svgPath, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"480\" height=\"240\" viewBox=\"0 0 240 120\"></svg>");
    await expect(queryAllGeometry(linuxBinary, svgPath, { width: 240, height: 120 }, {
      executor: () => ({ exitCode: 0, stdout: "rect1,10,20,30,40\n", stderr: "Warning: Emergency save triggered" }),
    })).rejects.toThrow(/fatal stderr marker "Emergency save".*despite exit code 0/i);
    expect(await queryAllGeometry(linuxBinary, svgPath, "0 0 240 120", {
      executor: () => ({ exitCode: 0, stdout: "rect1,10,20,30,40\ncircle1,5.5,6.5,7,8\nignored\n", stderr: "" }),
    })).toEqual({
      rect1: { px: { x: 10, y: 20, width: 30, height: 40 }, user: { x: 5, y: 10, width: 15, height: 20 } },
      circle1: { px: { x: 5.5, y: 6.5, width: 7, height: 8 }, user: { x: 2.75, y: 3.25, width: 3.5, height: 4 } },
    });
    await expect(queryAllGeometry(linuxBinary, svgPath, "bad viewbox", {
      executor: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    })).rejects.toThrow(/Invalid viewBox/);
  });
  it("prepends object-to-path before boolean ops and supports page-fit-to-selection", async () => {
    const root = makeTempDir(); const svgPath = path.join(root, "work.svg"); writeFileSync(svgPath, "<svg>initial</svg>");
    const calls: InkscapeCommandInvocation[] = [];
    const executor: InkscapeCommandExecutor = (invocation) => {
      calls.push(invocation);
      const target = outputArg(invocation.args); expect(target).toBeTruthy();
      writeFileSync(target as string, "<svg>processed</svg>");
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    for (const [op, action] of [
      ["union", "path-union"], ["difference", "path-difference"], ["intersection", "path-intersection"],
      ["division", "path-division"], ["exclusion", "path-exclusion"],
    ] as const) {
      calls.length = 0;
      const result = await runPathOps(linuxBinary, svgPath, op, ["a", "b"], { executor });
      expect(result.op).toBe(op);
      expect(calls[0].args.find((arg) => arg.startsWith("--actions="))).toBe(`--actions=select-by-id:a,b;object-to-path;${action}`);
      expect(readFileSync(svgPath, "utf8")).toBe("<svg>processed</svg>"); expect(existsSync(result.tempPath)).toBe(false);
      expect(readdirSync(root).filter((name) => name.includes(".tmp.svg"))).toEqual([]);
    }
    calls.length = 0; await runPathOps(linuxBinary, svgPath, "fit_page_to_content", [], { executor });
    expect(calls[0].args.find((arg) => arg.startsWith("--actions="))).toBe("--actions=select-all;page-fit-to-selection");
    calls.length = 0; await runPathOps(linuxBinary, svgPath, "text_to_path", ["text1"], { executor });
    expect(calls[0].args.find((arg) => arg.startsWith("--actions="))).toBe("--actions=select-by-id:text1;object-to-path");
    await expect(runPathOps(linuxBinary, svgPath, "union", [], { executor })).rejects.toThrow(/requires at least one target id/);
    await expect(runPathOps(linuxBinary, svgPath, "unknown_op" as never, ["a"], { executor })).rejects.toThrow(/Unsupported path operation/);
    await expect(runPathOps(linuxBinary, svgPath, "union", ["a;b"], { executor })).rejects.toThrow(/Unsafe target id/);
    const failPath = path.join(root, "fail.svg"); writeFileSync(failPath, "original");
    await expect(runPathOps(linuxBinary, failPath, "union", ["a"], {
      executor: (invocation) => {
        const target = outputArg(invocation.args); if (target) writeFileSync(target, "partial");
        return { exitCode: 1, stdout: "", stderr: "failed" };
      },
    })).rejects.toThrow(/exited with code 1/);
    expect(readFileSync(failPath, "utf8")).toBe("original");
    expect(readdirSync(root).filter((name) => name.includes(".tmp.svg"))).toEqual([]);
  });
  it("builds flag-style export argv without --batch-process and verifies freshness", async () => {
    const root = makeTempDir(); const outPath = path.join(root, "hero.svg"); const calls: InkscapeCommandInvocation[] = [];
    const result = await exportWithInkscape(linuxBinary, "/designs/hero.svg", outPath, {
      dpi: 192, width: 1080, height: 1920, area: { x: 1, y: 2, width: 30, height: 40 },
      exportId: "hero-art", exportIdOnly: true, textToPath: true, plainSvg: true, background: "#ffffff", backgroundOpacity: 0.5,
      executor: writingExecutor(calls, "<svg>exported</svg>"),
    });
    expect(result).toMatchObject({ outputPath: outPath, format: "plain-svg", stdout: "", stderr: "" });
    const args = calls[0].args;
    const exportFilename = args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length) ?? "";
    expect(exportFilename).not.toBe(outPath);
    expect(path.dirname(exportFilename)).toBe(path.dirname(outPath));
    expect(path.basename(exportFilename)).toMatch(/^\.hero\.svg\.oc-\d+-\d+\.tmp\.svg$/);
    for (const expected of [
      "--export-type=svg", "--export-dpi=192", "--export-width=1080", "--export-height=1920",
      "--export-area=1:2:31:42", "--export-id=hero-art", "--export-id-only", "--export-text-to-path", "--export-plain-svg",
      "--export-background=#ffffff", "--export-background-opacity=0.5",
    ]) expect(args).toContain(expected);
    expect(args[args.length - 1]).toBe("/designs/hero.svg"); expect(args).not.toContain("--batch-process");
    expect(args.some((arg) => arg.startsWith("--app-id-tag="))).toBe(true);
    await expect(exportWithInkscape(linuxBinary, "/designs/hero.svg", outPath, {
      dpi: 0, executor: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    })).rejects.toThrow(/dpi must be a positive number/);
    await expect(exportWithInkscape(linuxBinary, "/designs/hero.svg", outPath, {
      exportId: "bad;id", executor: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    })).rejects.toThrow(/Unsafe export id/);
    await expect(exportWithInkscape(linuxBinary, "/in.svg", path.join(root, "missing.png"), {
      executor: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    })).rejects.toThrow(/was not created/);
    await expect(exportWithInkscape(linuxBinary, "/in.svg", path.join(root, "empty.png"), {
      executor: (invocation) => {
        const target = outputArg(invocation.args); if (target) writeFileSync(target, "");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    })).rejects.toThrow(/is empty/);
    const stale = path.join(root, "stale.png"); writeFileSync(stale, "old");
    const past = new Date(Date.now() - 60_000); utimesSync(stale, past, past);
    await expect(exportWithInkscape(linuxBinary, "/in.svg", stale, {
      executor: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    })).rejects.toThrow(/was not created/);
    expect(readFileSync(stale, "utf8")).toBe("old");
  });
  it("resolves export formats from extension and flags", async () => {
    const root = makeTempDir();
    const cases: Array<{ file: string; plainSvg?: boolean; expected: ExportFormat }> = [
      { file: "a.pdf", expected: "pdf" }, { file: "a.eps", expected: "eps" }, { file: "a.dxf", expected: "dxf" },
      { file: "a.svg", expected: "svg" }, { file: "a-plain.svg", plainSvg: true, expected: "plain-svg" }, { file: "a.bin", expected: "png" },
    ];
    for (const testCase of cases) {
      const calls: InkscapeCommandInvocation[] = []; const outPath = path.join(root, testCase.file);
      const result = await exportWithInkscape(linuxBinary, "/in.svg", outPath, {
        ...(testCase.plainSvg ? { plainSvg: true } : {}), executor: writingExecutor(calls, "data"),
      });
      expect(result.format).toBe(testCase.expected);
      const type = testCase.expected === "plain-svg" ? "svg" : testCase.expected;
      expect(calls[0].args).toContain(`--export-type=${type}`);
    }
  });
  it("launches the GUI detached with sanitized environment", async () => {
    const calls: Array<{ command: string; args: readonly string[]; options: Record<string, unknown> }> = [];
    let unrefCalled = false;
    const spawnImpl = ((command: string, args: readonly string[], options: Record<string, unknown>) => {
      calls.push({ command, args, options });
      return {
        pid: 4242,
        unref: () => { unrefCalled = true; },
        once: (event: string, cb: () => void) => { if (event === "spawn") queueMicrotask(cb); },
        removeListener: () => undefined,
      };
    }) as unknown as typeof import("node:child_process").spawn;
    const launched = await launchInkscapeGui(winBinary, "C:\\designs\\file.svg", {
      env: { LANG: "de_DE", LC_ALL: "C", PATH: "C:\\Windows" }, spawnImpl,
    });
    expect(launched).toMatchObject({ ok: true, pid: 4242, command: winBinary.guiPath, args: ["C:\\designs\\file.svg"] });
    expect(unrefCalled).toBe(true); expect(calls[0].command).toBe(winBinary.guiPath);
    expect(calls[0].options).toMatchObject({ shell: false, windowsHide: true, detached: true, stdio: "ignore" });
    const env = calls[0].options.env as NodeJS.ProcessEnv;
    expect(env.LANG).toBeUndefined(); expect(env.LC_ALL).toBeUndefined(); expect(env.PATH).toBe("C:\\Windows");
  });
});
