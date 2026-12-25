#!/usr/bin/env node
/**
 * CLI entrypoint and public library API for the zero-dependency oc-inkscape MCP server.
 * The stdio loop starts only when this module is executed directly as the main script.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { clearDiscoveryCache, detectInkscape } from "./inkscape-discovery.js";
import { launchInkscapeGui } from "./inkscape-runner.js";
import { McpServer } from "./mcp-stdio.js";
import { SessionStore } from "./session-store.js";
import { createDocTools } from "./tools-doc.js";
import { createEditTools } from "./tools-edit.js";
import { createExportTools } from "./tools-export.js";
export const SERVER_NAME = "oc-inkscape";
export const SERVER_VERSION = "0.1.0";
export const SERVER_INSTRUCTIONS = [
    "Local Inkscape vector design server. Work the closed loop:",
    "1) Call inkscape_status first to confirm the binary, version and fonts (use glyphSet/checkText for German, Turkish or latin_ext coverage).",
    "2) Call doc_create with an exact canvas preset or width/height, or doc_open on a workspace copy of an existing SVG.",
    "3) Edit with doc_edit_batch (atomic typed ops, $0/$1 intra-batch ids), doc_write_svg, doc_align_distribute, doc_path_ops or doc_lpe. Every mutation snapshots the working copy first.",
    "4) Verify with doc_inspect (layers, text, audits, optional geometry/glyph checks) and doc_render_preview. Always inspect the returned PNG; request grid/safeZone overlays and region zoom crops for detail.",
    "5) Save and deliver with doc_save, doc_history (compare/restore snapshots), doc_export (formats, textToPath export copies, icon_pack, layers_png) and optionally doc_open_in_inkscape for human review.",
].join("\n");
/** Create the in-memory MCP server and runtime without touching stdio. */
export function createOcInkscapeServer(options = {}) {
    const requestedWorkspaceRoot = path.resolve(options.workspaceRoot ?? process.cwd());
    const store = new SessionStore(requestedWorkspaceRoot, {
        ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {}),
        ...(options.now ? { now: options.now } : {}),
    });
    const workspaceRoot = store.workspaceRoot;
    let cached = options.binary ?? null;
    let pending = null;
    const executor = typeof options.runner === "function" ? options.runner : options.runner?.executor;
    const probe = executor
        ? async (command, args, probeOptions) => {
            const result = await executor({
                command, args, env: probeOptions.env, timeoutMs: probeOptions.timeoutMs,
                shell: false, windowsHide: true, platform: probeOptions.platform,
            });
            return {
                status: result.exitCode, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
                error: result.errorMessage, errorCode: result.errorCode, timedOut: result.timedOut,
            };
        }
        : undefined;
    const resolveBinary = async (refresh = false) => {
        if (refresh)
            clearDiscoveryCache();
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
            pending = detectInkscape({ ...(probe ? { probe } : {}) })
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
        launchGui: options.launchGui ?? ((binary, svgPath) => launchInkscapeGui(binary, svgPath, { spawnImpl: safeSpawn })),
        fontDirs: [...(options.fontDirs ?? []), path.join(workspaceRoot, "assets", "fonts")],
        ...(options.logger ? { logger: options.logger } : {}),
    };
    const tools = [...createDocTools(runtime), ...createEditTools(runtime), ...createExportTools(runtime)];
    const server = new McpServer({
        name: SERVER_NAME,
        version: SERVER_VERSION,
        instructions: SERVER_INSTRUCTIONS,
        tools,
        ...(options.logger ? { logger: options.logger } : {}),
    });
    return { server, runtime, tools };
}
/** Return true only when the module URL is the process entry script (symlink and Windows safe). */
export function isMainModule(argv = process.argv, moduleUrl = import.meta.url) {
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
        return entryHref === fold(moduleUrl) ||
            fold(fileURLToPath(moduleUrl)) === fold(path.resolve(entry));
    }
    catch {
        return false;
    }
}
if (isMainModule()) {
    const { server } = createOcInkscapeServer();
    server.start();
}
export * from "./types.js";
export * from "./mcp-stdio.js";
export * from "./inkscape-discovery.js";
export * from "./inkscape-runner.js";
export * from "./fonts-cmap.js";
export * from "./png-inspect.js";
export * from "./session-store.js";
export * from "./workspace-paths.js";
export * from "./svg-xml.js";
export * from "./svg-builders.js";
export * from "./svg-edit.js";
export * from "./svg-id-refs.js";
export * from "./svg-audit.js";
export * from "./svg-color.js";
export * from "./svg-path-bounds.js";
export { createDocTools } from "./tools-doc.js";
export { createEditTools } from "./tools-edit.js";
export { createExportTools } from "./tools-export.js";
//# sourceMappingURL=index.js.map