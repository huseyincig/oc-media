#!/usr/bin/env node
/**
 * CLI entrypoint and public library API for the zero-dependency oc-gimp MCP server.
 * The stdio loop starts only when this module is executed directly as the main script.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectGimp } from "./gimp-discovery.js";
import { launchGimpGui } from "./gimp-runner.js";
import { McpServer } from "./mcp-stdio.js";
import { SessionStore } from "./session-store.js";
import { createDocTools } from "./tools-doc.js";
import { createEditTools } from "./tools-edit.js";
import { createExportTools } from "./tools-export.js";
export const SERVER_NAME = "oc-gimp";
export const SERVER_VERSION = "0.1.0";
export const SERVER_INSTRUCTIONS = [
    "Local GIMP 3.x raster design server. Work the closed loop:",
    "1) Call gimp_status first to confirm the binary, version, supported flag and fonts (use glyphSet/checkText for German, Turkish or latin_ext coverage).",
    "2) Call doc_create with an exact canvas preset or width/height/DPI, or doc_open on a workspace copy of an existing raster/XCF.",
    "3) Edit with doc_edit_batch (1..64 typed ops), doc_mask_ops, doc_selection_ops, doc_color_grade or doc_filter_ops. Every mutation snapshots working.xcf first.",
    "4) Verify with doc_inspect (layers, masks, TextLayers, NDE filters, optional cmap/German checks and histogram) and doc_render_preview. Inspect returned PNGs.",
    "5) Save and deliver with doc_save, doc_history (snapshots/undo/restore/diff), doc_export (formats and profiles) and optionally doc_open_in_gimp for human review.",
].join("\n");
/** Create the in-memory MCP server and runtime without touching stdio. */
export function createOcGimpServer(options = {}) {
    const store = new SessionStore(path.resolve(options.workspaceRoot ?? process.cwd()), {
        ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {}),
        ...(options.now ? { now: options.now } : {}),
    });
    const workspaceRoot = store.workspaceRoot;
    let cached = options.binary ?? null;
    let pending = null;
    const executor = typeof options.executor === "function" ? options.executor : options.executor?.executor;
    const probe = executor
        ? async (command, args, probeOptions) => {
            const result = await executor({
                command, args, env: probeOptions.env, timeoutMs: probeOptions.timeoutMs,
                shell: false, windowsHide: true, platform: probeOptions.platform, stdin: "",
            });
            return {
                status: result.exitCode ?? null, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
                error: result.errorMessage, errorCode: result.errorCode, timedOut: result.timedOut,
            };
        }
        : undefined;
    const resolveBinary = async (refresh = false) => {
        if (options.detect) {
            if (refresh || cached === null)
                cached = await options.detect(refresh);
            return cached;
        }
        if (options.binary) {
            cached = options.binary;
            return cached;
        }
        if (refresh) {
            cached = null;
            pending = null;
        }
        if (cached)
            return cached;
        if (!pending) {
            pending = detectGimp({ ...(probe ? { probe } : {}), ...(options.logger ? { log: options.logger } : {}) })
                .then((info) => { cached = info; pending = null; return info; })
                .catch(() => { pending = null; return null; });
        }
        return pending;
    };
    const safeSpawn = ((command, args, spawnOptions) => {
        const child = spawn(command, args, spawnOptions);
        child.on("error", () => { });
        return child;
    });
    const runtime = {
        workspaceRoot,
        store,
        get binary() { return cached; },
        resolveBinary,
        runOptions: (signal) => ({
            ...(executor ? { executor } : {}),
            ...(signal ? { signal } : {}),
        }),
        launchGui: options.launchGui ?? ((binary, filePath) => launchGimpGui(binary, filePath, { spawnImpl: safeSpawn })),
        fontDirs: [...(options.fontDirs ?? []), path.join(workspaceRoot, "assets", "fonts")],
        ...(options.logger ? { logger: options.logger } : {}),
    };
    const tools = [...createDocTools(runtime), ...createEditTools(runtime), ...createExportTools(runtime)];
    const server = new McpServer({
        name: options.name ?? SERVER_NAME,
        version: options.version ?? SERVER_VERSION,
        instructions: SERVER_INSTRUCTIONS,
        tools,
        ...(options.logger ? { logger: options.logger } : {}),
    });
    const start = () => { server.start(); };
    return { server, runtime, tools, start };
}
/** Return true only when the module URL is the process entry script (symlink and Windows safe). */
export function isDirectExecution(argv = process.argv, moduleUrl = import.meta.url) {
    const entry = argv[1];
    if (!entry)
        return false;
    const fold = (value) => process.platform === "win32" ? value.toLowerCase() : value;
    try {
        const modulePath = fileURLToPath(moduleUrl);
        const realEntry = fold(realpathSync(path.resolve(entry)));
        const realModule = fold(realpathSync(modulePath));
        if (realEntry === realModule)
            return true;
    }
    catch { /* fall back to lexical URL comparison */ }
    try {
        const entryHref = fold(pathToFileURL(path.resolve(entry)).href);
        return entryHref === fold(moduleUrl) || fold(fileURLToPath(moduleUrl)) === fold(path.resolve(entry));
    }
    catch {
        return false;
    }
}
/** Backwards-compatible alias for {@link isDirectExecution}. */
export const isMainModule = isDirectExecution;
if (isDirectExecution()) {
    const { start } = createOcGimpServer();
    start();
}
export * from "./types.js";
export * from "./mcp-stdio.js";
export * from "./gimp-discovery.js";
export * from "./gimp-runner.js";
export * from "./fonts-cmap.js";
export * from "./png-inspect.js";
export * from "./session-store.js";
export * from "./gimp-python-gen.js";
export * from "./gimp-python-ops.js";
export { createDocTools } from "./tools-doc.js";
export { createEditTools } from "./tools-edit.js";
export { createExportTools } from "./tools-export.js";
//# sourceMappingURL=index.js.map