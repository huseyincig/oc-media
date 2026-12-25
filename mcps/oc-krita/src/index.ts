#!/usr/bin/env node
/**
 * CLI entrypoint and public library API for the zero-dependency oc-krita MCP server.
 * The stdio loop starts only when this module is executed directly as the main script.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectKrita, type KritaResourcePaths } from "./krita-discovery.js";
import { createBackgroundBridgeController, type BackgroundBridgeController } from "./krita-background.js";
import { readBridgeDiscovery } from "./krita-bridge.js";
import {
  exportWithKritaCli, launchKritaBackground, launchKritaGui, stopBackgroundKrita,
  type KritaCliExportOptions, type KritaCommandExecutor, type LaunchKritaBackgroundResult,
} from "./krita-runner.js";
import { McpServer } from "./mcp-stdio.js";
import { SessionStore } from "./session-store.js";
import { createAnimExportTools } from "./tools-anim-export.js";
import { bridgeStatus, createDocTools, type LaunchGuiOutcome, type OcKritaBridgeClient, type OcKritaRuntime } from "./tools-doc.js";
import { createEditTools } from "./tools-edit.js";
import type { KritaBinary, ToolDefinition } from "./types.js";

export const SERVER_NAME = "oc-krita";
export const SERVER_VERSION = "0.1.0";
export const SERVER_INSTRUCTIONS = [
  "Local Krita 5.x raster illustration, editable vector text, frame-by-frame animation and export server.",
  "Work the closed loop:",
  "1) Call krita_status first to confirm the Krita 5.x binary, version, supported flag, installGuidance and bridge plugin/discovery/live status; use includeFonts/glyphSet/checkText for German, Turkish or latin_ext cmap coverage.",
  "2) If Krita is missing or unsupported, follow installGuidance and ask the user for explicit approval before installing Krita (never install silently). If Krita is installed but bridge.installed is false, ask the user for approval before krita_bridge_setup { action: \"install\", confirmInstall: true }, then restart any already-running Krita instance. Once the bundled bridge is installed and enabled in kritarc, oc-krita silently auto-launches Krita in the background on demand for live tools; do not ask the user to manually start Krita.",
  "3) Call doc_create with an exact canvas preset/alias or explicit width/height/DPI/color model/depth/FPS, or doc_open on a workspace copy (.kra opens offline for inspection when the bridge is offline; never mutate originals).",
  "4) Edit with doc_layer_ops, doc_paint_ops, doc_vector_text (sanitized addShapesFromSvg with cmap fontCheck), doc_filter_color and doc_animation_ops. Every mutation snapshots working.kra first because pixel writes bypass Krita's native undo.",
  "5) Verify with doc_inspect (layers, animation frames, referenced fonts, optional cmap checks and merged-preview histogram) and doc_render_export { mode: \"preview\" } (inspect returned PNGs visually).",
  "6) Save the editable .kra master with doc_save, manage snapshots with doc_history, export verified deliverables with doc_render_export { mode: \"export\" }, and optionally open in desktop Krita with doc_open_in_krita. Never close documents programmatically.",
].join("\n");

export interface OcKritaServerOptions {
  workspaceRoot?: string;
  binary?: KritaBinary | null;
  detect?: (refresh?: boolean) => KritaBinary | null | Promise<KritaBinary | null>;
  bridgeClient?: OcKritaBridgeClient;
  autoLaunchBridge?: boolean;
  launchBackground?: (binary: KritaBinary) => Promise<LaunchKritaBackgroundResult>;
  stopBackground?: (pids: { launcherPid?: number; bridgePid?: number }) => void;
  backgroundStartupTimeoutMs?: number;
  backgroundPollIntervalMs?: number;
  backgroundIdleMs?: number;
  executor?: KritaCommandExecutor | { executor: KritaCommandExecutor };
  launchGui?: (binary: KritaBinary, filePath: string) => LaunchGuiOutcome | Promise<LaunchGuiOutcome>;
  resourcePaths?: Partial<KritaResourcePaths>;
  fontDirs?: string[];
  logger?: (message: string) => void;
  name?: string;
  version?: string;
  now?: () => Date;
  sessionsDir?: string;
}

export interface OcKritaServer {
  server: McpServer;
  runtime: OcKritaRuntime;
  tools: ToolDefinition[];
  start: () => void;
  dispose: () => void;
}

/** Create the in-memory MCP server and runtime without touching stdio. */
export function createOcKritaServer(options: OcKritaServerOptions = {}): OcKritaServer {
  const store = new SessionStore(options.workspaceRoot ?? process.cwd(), {
    ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const workspaceRoot = store.workspaceRoot;
  let cached: KritaBinary | null = options.binary ?? null;
  let pending: Promise<KritaBinary | null> | null = null;
  const executor = typeof options.executor === "function" ? options.executor : options.executor?.executor;
  const probe = executor
    ? async (command: string, args: string[], probeOptions: { timeoutMs: number; env: NodeJS.ProcessEnv; platform: NodeJS.Platform }) => {
      const result = await executor({
        command, args, env: probeOptions.env, timeoutMs: probeOptions.timeoutMs,
        shell: false, windowsHide: true, platform: probeOptions.platform,
      });
      return {
        status: result.exitCode ?? result.status ?? null, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
        error: result.errorMessage, errorCode: result.errorCode, timedOut: result.timedOut,
        ...(result.truncated ? { truncated: true } : {}),
      };
    }
    : undefined;
  const resolveBinary = async (refresh = false): Promise<KritaBinary | null> => {
    if (options.detect) {
      if (refresh || cached === null) cached = await options.detect(refresh);
      return cached;
    }
    if (options.binary) { cached = options.binary; return cached; }
    if (refresh) { cached = null; pending = null; }
    if (cached) return cached;
    if (!pending) {
      pending = detectKrita({ ...(probe ? { probe } : {}), ...(options.logger ? { log: options.logger } : {}) })
        .then((info) => { cached = info; pending = null; return info; })
        .catch(() => { pending = null; return null; });
    }
    return pending;
  };
  const safeSpawn = ((command: string, args: readonly string[], spawnOptions: Parameters<typeof spawn>[2]) => {
    const child = spawn(command, args as string[], spawnOptions);
    child.on("error", () => { /* detached GUI launch failure is non-fatal */ });
    return child;
  }) as typeof spawn;
  const exportCli = (binary: KritaBinary, inputPath: string, outputPath: string, cliOptions: KritaCliExportOptions = {}) =>
    exportWithKritaCli(binary, inputPath, outputPath, { ...(executor ? { executor } : {}), ...cliOptions });
  const envAutoLaunch = process.env.OC_KRITA_AUTO_LAUNCH?.trim().toLowerCase();
  const autoLaunchEnabled = options.autoLaunchBridge ?? (options.bridgeClient === undefined && envAutoLaunch !== "0" && envAutoLaunch !== "false");
  let backgroundBridge: BackgroundBridgeController | undefined;
  const runtime: OcKritaRuntime = {
    workspaceRoot,
    store,
    get binary() { return cached; },
    get backgroundBridge() { return backgroundBridge; },
    ...(options.resourcePaths ? { resourcePaths: options.resourcePaths } : {}),
    ...(options.bridgeClient ? { bridge: options.bridgeClient } : {}),
    fontDirs: [...(options.fontDirs ?? []), path.join(workspaceRoot, "assets", "fonts")],
    ...(options.logger ? { logger: options.logger } : {}),
    resolveBinary,
    exportCli,
    launchGui: options.launchGui ?? ((binary, filePath) => launchKritaGui(binary, filePath, { spawnImpl: safeSpawn })),
  };
  backgroundBridge = createBackgroundBridgeController({
    enabled: autoLaunchEnabled,
    resolveBinary: () => resolveBinary(false),
    probeStatus: (signal) => bridgeStatus(runtime, signal),
    readDiscovery: () => {
      try {
        return readBridgeDiscovery(runtime.resourcePaths ? { paths: runtime.resourcePaths } : {});
      } catch {
        return null;
      }
    },
    launchBackground: options.launchBackground ?? ((binary) => launchKritaBackground(binary, { spawnImpl: safeSpawn })),
    stopProcess: options.stopBackground ?? ((pids) => stopBackgroundKrita(pids, { spawnImpl: safeSpawn })),
    ...(options.backgroundStartupTimeoutMs !== undefined ? { startupTimeoutMs: options.backgroundStartupTimeoutMs } : {}),
    ...(options.backgroundPollIntervalMs !== undefined ? { pollIntervalMs: options.backgroundPollIntervalMs } : {}),
    ...(options.backgroundIdleMs !== undefined ? { idleTimeoutMs: options.backgroundIdleMs } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
  });
  const tools: ToolDefinition[] = [...createDocTools(runtime), ...createEditTools(runtime), ...createAnimExportTools(runtime)];
  const server = new McpServer({
    name: options.name ?? SERVER_NAME,
    version: options.version ?? SERVER_VERSION,
    instructions: SERVER_INSTRUCTIONS,
    tools,
    ...(options.logger ? { logger: options.logger } : {}),
  });
  const dispose = (): void => { backgroundBridge?.dispose(); };
  let lifecycleBound = false;
  const start = (): void => {
    if (!lifecycleBound) {
      lifecycleBound = true;
      const onExit = (): void => { dispose(); };
      process.once("SIGTERM", onExit);
      process.once("SIGINT", onExit);
      process.once("beforeExit", onExit);
      process.stdin.once("end", onExit);
      process.stdin.once("close", onExit);
    }
    server.start();
  };
  return { server, runtime, tools, start, dispose };
}

/** Return true only when the module URL is the process entry script (symlink and Windows safe). */
export function isDirectExecution(argv: string[] = process.argv, moduleUrl: string = import.meta.url): boolean {
  const entry = argv[1];
  if (!entry) return false;
  const fold = (value: string): string => process.platform === "win32" ? value.toLowerCase() : value;
  try {
    const modulePath = fileURLToPath(moduleUrl);
    const realEntry = fold(realpathSync(path.resolve(entry)));
    const realModule = fold(realpathSync(modulePath));
    if (realEntry === realModule) return true;
  } catch { /* fall back to lexical URL comparison */ }
  try {
    const entryHref = fold(pathToFileURL(path.resolve(entry)).href);
    return entryHref === fold(moduleUrl) || fold(fileURLToPath(moduleUrl)) === fold(path.resolve(entry));
  } catch {
    return false;
  }
}

/** Backwards-compatible alias for {@link isDirectExecution}. */
export const isMainModule = isDirectExecution;

if (isDirectExecution()) {
  const { start } = createOcKritaServer();
  start();
}

export * from "./types.js";
export * from "./mcp-stdio.js";
export * from "./krita-discovery.js";
export * from "./krita-bridge.js";
export * from "./krita-background.js";
export * from "./krita-runner.js";
export * from "./fonts-cmap.js";
export * from "./png-inspect.js";
export * from "./png-transform.js";
export * from "./kra-inspect.js";
export * from "./session-store.js";
export {
  createDocTools, type LaunchGuiOutcome, type OcKritaBridgeCallOptions, type OcKritaBridgeClient,
  type OcKritaBridgeStatusOptions, type OcKritaRuntime, type RunningBridge,
} from "./tools-doc.js";
export { createEditTools } from "./tools-edit.js";
export { createAnimExportTools } from "./tools-anim-export.js";
