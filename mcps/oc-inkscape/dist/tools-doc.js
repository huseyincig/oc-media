/** Document lifecycle and inspection MCP tools for oc-inkscape: status, create, open, inspect, save, history and desktop GUI launch. */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { errorMessage, textResult } from "./mcp-stdio.js";
import { queryAllGeometry } from "./inkscape-runner.js";
import { clearDiscoveryCache } from "./inkscape-discovery.js";
import { checkGlyphCoverage, discoverSystemFonts, findFontFamily, NAMED_GLYPH_SETS } from "./fonts-cmap.js";
import { resolveSafeOutputPath, resolveWorkspacePath } from "./session-store.js";
import { parseSvg, pruneUnusedDefs, serializeSvg } from "./svg-xml.js";
import { CANVAS_PRESETS, createDocumentSvg, resolveCanvasPreset, resolvePresetAlias } from "./svg-builders.js";
import { auditSvgDocument, extractDocumentSummary } from "./svg-audit.js";
const GLYPH_SET_NAMES = ["german", "turkish", "latin_ext"];
const PRESETS = ["ig_post_4x5", "ig_square_1x1", "ig_story_9x16", "facebook_feed_ad", "fb_ad", "youtube_thumb", "logo_1024", "a4_portrait", "a4_landscape", "a4_print", "hd_16x9", "custom"];
const MAX_OPEN_SVG_BYTES = 10 * 1024 * 1024;
const INKSCAPE_DOWNLOAD_URL = "https://inkscape.org/release/";
const CAPABILITIES_WITHOUT_INKSCAPE = [
    "doc_create", "doc_open", "doc_edit_batch", "doc_write_svg", "doc_align_distribute",
    "doc_lpe", "doc_save", "doc_history", "doc_inspect (DOM + cmap font audit)",
];
const CAPABILITIES_REQUIRING_INKSCAPE = [
    "doc_render_preview", "doc_export", "doc_path_ops",
    "doc_inspect (includeGeometry: true)", "doc_open_in_inkscape",
];
export function buildInkscapeInstallGuidance(platform = process.platform) {
    const recommendedCommand = platform === "win32" ? "winget install --id Inkscape.Inkscape -e"
        : platform === "darwin" ? "brew install --cask inkscape"
            : "sudo apt install -y inkscape";
    const alternativeCommands = platform === "win32" ? ["choco install inkscape -y", "scoop install extras/inkscape"]
        : platform === "darwin" ? []
            : ["flatpak install flathub org.inkscape.Inkscape", "sudo dnf install -y inkscape"];
    return {
        required: true,
        requiresUserApproval: true,
        platform,
        recommendedCommand,
        alternativeCommands,
        downloadUrl: INKSCAPE_DOWNLOAD_URL,
        availableWithoutInkscape: [...CAPABILITIES_WITHOUT_INKSCAPE],
        requiresInkscape: [...CAPABILITIES_REQUIRING_INKSCAPE],
        nextStep: `Inform the user that Inkscape is not installed on this machine and offer to install it with "${recommendedCommand}" after explicit user approval (never install silently), or share ${INKSCAPE_DOWNLOAD_URL}. After installation, call inkscape_status with { refresh: true }.`,
    };
}
function argString(args, key) { return typeof args[key] === "string" ? args[key] : undefined; }
function reqString(args, key) {
    const value = argString(args, key);
    if (!value || !value.trim())
        throw new Error(`Missing required string argument "${key}".`);
    return value;
}
function argNumber(args, key) {
    const value = args[key];
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
        return Number(value);
    return undefined;
}
function argBool(args, key) { return typeof args[key] === "boolean" ? args[key] : undefined; }
function parseGlyphSet(value) {
    if (value === undefined)
        return undefined;
    if (!GLYPH_SET_NAMES.includes(value))
        throw new Error(`Unsupported glyphSet "${value}". Use german, turkish or latin_ext.`);
    return value;
}
function jsonResult(payload) { return textResult(JSON.stringify(payload, null, 2)); }
function localName(name) { return name.includes(":") ? name.split(":").pop() ?? name : name; }
function inferPreset(width, height) { return Object.values(CANVAS_PRESETS).find((preset) => preset.width === width && preset.height === height)?.name; }
function mergeGlyphTarget(glyphSet, text) {
    if (!glyphSet)
        return text;
    let combined = NAMED_GLYPH_SETS[glyphSet];
    for (const char of Array.from(text))
        if (!combined.includes(char))
            combined += char;
    return combined;
}
function snapshotMatch(snapshots, reference) {
    const needle = reference.trim(), lower = needle.toLowerCase();
    if (lower === "latest") {
        const latest = [...snapshots].sort((a, b) => a.number - b.number).pop();
        if (!latest)
            throw new Error("No snapshots available.");
        return latest;
    }
    const match = snapshots.find((snapshot) => snapshot.id === needle || snapshot.fileName === needle || String(snapshot.number) === needle || `snapshot-${snapshot.id}` === lower || `snapshot-${snapshot.number}` === lower);
    if (!match)
        throw new Error(`Snapshot not found: ${reference}`);
    return match;
}
function describeSnapshot(snapshot) {
    return { id: snapshot.id, number: snapshot.number, label: snapshot.label, fileName: snapshot.fileName, path: snapshot.path, createdAt: snapshot.createdAt, sizeBytes: snapshot.sizeBytes };
}
function normalizeRestoreResult(result) {
    if (result && typeof result === "object" && "session" in result) {
        const raw = result;
        if (raw.session && typeof raw.session === "object" && "snapshots" in raw.session)
            return {
                session: raw.session,
                ...(raw.restoredSnapshot ? { restoredSnapshot: raw.restoredSnapshot } : {}),
                ...(raw.preRestoreSnapshot ? { preRestoreSnapshot: raw.preRestoreSnapshot } : {}),
            };
    }
    return { session: result };
}
/** Build the seven document tools bound to one runtime. */
export function createDocTools(runtime) {
    const status = {
        name: "inkscape_status",
        description: "Probe local Inkscape version/platform and optionally inspect installed system fonts and cmap coverage.",
        inputSchema: { type: "object", properties: { refresh: { type: "boolean" }, fontQuery: { type: "string" }, checkText: { type: "string" }, includeFonts: { type: "boolean" }, glyphSet: { type: "string", enum: GLYPH_SET_NAMES } } },
        async handler(args) {
            const refresh = argBool(args, "refresh") === true;
            if (refresh)
                clearDiscoveryCache();
            const info = await runtime.resolveBinary(refresh), glyphSet = parseGlyphSet(argString(args, "glyphSet")), checkText = argString(args, "checkText");
            const query = (argString(args, "fontQuery") ?? "").trim().toLowerCase();
            const wantFonts = argBool(args, "includeFonts") === true || query.length > 0 || glyphSet !== undefined || checkText !== undefined;
            const platform = info?.platform ?? process.platform;
            const payload = { installed: info !== null, available: info !== null, binary: info, platform };
            if (info)
                Object.assign(payload, { cliPath: info.cliPath, guiPath: info.guiPath, version: info.version, versionParts: info.versionParts, source: info.source, actions: info.actions, actionListSupported: info.actionListSupported, rawVersion: info.rawVersion });
            else
                payload.installGuidance = buildInkscapeInstallGuidance(platform);
            if (wantFonts) {
                const all = discoverSystemFonts(runtime.fontDirs ?? [], { forceRefresh: refresh }), text = checkText ?? (glyphSet ? NAMED_GLYPH_SETS[glyphSet] : ""), wantsCheck = checkText !== undefined || glyphSet !== undefined;
                const matched = query ? all.filter((font) => [font.family, font.subfamily, font.fullName, font.postScriptName, font.fileName, font.path].some((value) => typeof value === "string" && value.toLowerCase().includes(query))) : all;
                const fonts = matched.map((font) => {
                    const entry = { family: font.family, subfamily: font.subfamily, fullName: font.fullName, postScriptName: font.postScriptName, path: font.path, filePath: font.filePath, fileName: font.fileName, format: font.format, glyphCount: font.glyphCount, sizeBytes: font.sizeBytes };
                    if (font.error)
                        entry.error = font.error;
                    if (wantsCheck) {
                        const result = checkGlyphCoverage(font, mergeGlyphTarget(glyphSet, text));
                        entry.glyphCheck = result;
                        entry.missing = result.missing;
                        entry.complete = result.complete;
                    }
                    return entry;
                });
                const families = [...new Set(matched.map((font) => font.family).filter((name) => typeof name === "string" && name.length > 0))].sort();
                payload.fonts = fonts;
                payload.fontFamilies = families;
                payload.fontCount = fonts.length;
                payload.totalFontFiles = all.length;
                if (wantsCheck)
                    payload.glyphCheck = { glyphSet: glyphSet ?? null, text, matchedFonts: fonts.length, completeFonts: fonts.filter((entry) => entry.complete === true).length, incompleteFonts: fonts.filter((entry) => entry.complete === false).length };
            }
            return jsonResult(payload);
        },
    };
    const create = {
        name: "doc_create",
        description: "Create a new Inkscape-ready SVG document from an exact canvas preset, alias, or custom width/height.",
        inputSchema: { type: "object", properties: { preset: { type: "string", enum: PRESETS }, width: { type: "number" }, height: { type: "number" }, background: { type: "string" }, backgroundOpacity: { type: "number" }, title: { type: "string" }, viewBox: { type: "string" } } },
        async handler(args) {
            const rawPreset = argString(args, "preset")?.trim();
            if (rawPreset && rawPreset.toLowerCase() !== "custom" && !resolveCanvasPreset(rawPreset))
                throw new Error(`Unknown canvas preset: ${rawPreset}. Use one of ${PRESETS.join(", ")}.`);
            const resolved = rawPreset && rawPreset.toLowerCase() !== "custom" ? resolveCanvasPreset(rawPreset) : undefined;
            const width = argNumber(args, "width") ?? resolved?.width ?? 1080, height = argNumber(args, "height") ?? resolved?.height ?? 1080;
            if (!(width > 0) || !(height > 0))
                throw new Error("Canvas width and height must be positive numbers.");
            const presetKey = rawPreset ? resolvePresetAlias(rawPreset) : "custom", title = argString(args, "title")?.trim() || resolved?.label || "Untitled";
            const background = argString(args, "background"), opacity = argNumber(args, "backgroundOpacity"), viewBox = argString(args, "viewBox");
            const svg = createDocumentSvg({
                ...(rawPreset && rawPreset.toLowerCase() !== "custom" ? { preset: rawPreset } : {}), width, height, title,
                ...(background !== undefined ? { background } : {}), ...(opacity !== undefined ? { backgroundOpacity: opacity } : {}), ...(viewBox ? { viewBox } : {}),
            });
            const summary = extractDocumentSummary(svg), session = runtime.store.createSession({ title, svg });
            return jsonResult({ docId: session.id, title: session.title, width, height, preset: presetKey, layers: summary.layers, layerIds: summary.layers.map((layer) => layer.id), viewBox: summary.viewBox, workingPath: session.workingPath, originalPath: session.originalPath });
        },
    };
    const open = {
        name: "doc_open",
        description: "Open an existing workspace SVG as an editable session with an immutable original copy.",
        inputSchema: { type: "object", properties: { path: { type: "string" }, filePath: { type: "string" }, title: { type: "string" } }, required: ["path"] },
        async handler(args) {
            const target = argString(args, "path") ?? argString(args, "filePath");
            if (!target)
                throw new Error('Missing required string argument "path".');
            const resolved = resolveWorkspacePath(runtime.workspaceRoot, target), stats = statSync(resolved.absolutePath);
            if (!stats.isFile())
                throw new Error(`Document path is not a regular file: ${resolved.relativePath}`);
            if (stats.size > MAX_OPEN_SVG_BYTES)
                throw new Error(`SVG file exceeds maximum of 10 MiB (${MAX_OPEN_SVG_BYTES} bytes): ${resolved.relativePath}`);
            const raw = readFileSync(resolved.absolutePath, "utf8"), root = parseSvg(raw);
            if (localName(root.name).toLowerCase() !== "svg")
                throw new Error(`Document root must be <svg>: ${resolved.relativePath}`);
            const svg = serializeSvg(root), summary = extractDocumentSummary(svg);
            const titleNode = root.children.find((child) => child.type === "element" && localName(child.name).toLowerCase() === "title");
            const embeddedTitle = titleNode?.children.map((child) => child.text).join("").trim();
            const title = argString(args, "title")?.trim() || embeddedTitle || path.basename(resolved.absolutePath, path.extname(resolved.absolutePath));
            const session = runtime.store.createSession({ title, svg });
            return jsonResult({ docId: session.id, title: session.title, summary, workingPath: session.workingPath, originalPath: session.originalPath, sourcePath: resolved.relativePath.split(path.sep).join("/") });
        },
    };
    const inspect = {
        name: "doc_inspect",
        description: "Inspect layers, IDs, counts, text, live bounds, TrueType/OpenType glyph coverage, safe zones and contrast audits.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, includeGeometry: { type: "boolean" }, preset: { type: "string" }, glyphSet: { type: "string", enum: GLYPH_SET_NAMES }, checkFonts: { type: "boolean" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), svg = runtime.store.readWorkingCopy(docId), summary = extractDocumentSummary(svg);
            const glyphSet = parseGlyphSet(argString(args, "glyphSet")), shouldCheckFonts = argBool(args, "checkFonts") === true || glyphSet !== undefined;
            let geometry, geometryError, geometrySkipped;
            if (argBool(args, "includeGeometry") === true) {
                const binary = await runtime.resolveBinary();
                if (!binary)
                    geometrySkipped = "Inkscape binary not available";
                else {
                    try {
                        geometry = await queryAllGeometry(binary, session.workingPath, summary.viewBox, runtime.runOptions(context?.signal));
                    }
                    catch (error) {
                        geometryError = errorMessage(error);
                    }
                }
            }
            let checkGlyphs;
            const fontChecks = [];
            if (shouldCheckFonts) {
                const fonts = discoverSystemFonts(runtime.fontDirs ?? []), cache = new Map();
                checkGlyphs = (family, text) => {
                    const font = findFontFamily(fonts, family), cleaned = text.replace(/[\r\n]+/g, "");
                    if (!font)
                        return undefined;
                    const key = `${family}::${cleaned}`, cached = cache.get(key);
                    if (cached)
                        return cached;
                    const result = checkGlyphCoverage(font, mergeGlyphTarget(glyphSet, cleaned));
                    cache.set(key, result);
                    return result;
                };
                const families = new Set();
                for (const entry of summary.texts)
                    if (entry.fontFamily)
                        families.add(entry.fontFamily);
                for (const family of families) {
                    const font = findFontFamily(fonts, family);
                    if (!font) {
                        fontChecks.push({ family, installed: false });
                        continue;
                    }
                    const familyText = summary.texts.filter((entry) => entry.fontFamily === family).map((entry) => entry.text.replace(/[\r\n]+/g, "")).join("");
                    const result = checkGlyphCoverage(font, mergeGlyphTarget(glyphSet, familyText));
                    fontChecks.push({ family, installed: true, fontPath: font.path, format: font.format, glyphCount: font.glyphCount, complete: result.complete, missing: result.missing, missingCodePoints: result.missingCodePoints, coverage: result.coverage, glyphCheck: result, ...(glyphSet ? { glyphSet } : {}) });
                }
            }
            const preset = argString(args, "preset") ?? inferPreset(summary.width, summary.height);
            const audit = auditSvgDocument({
                svgXml: svg, filePath: session.workingPath, ...(preset ? { preset } : {}), ...(geometry ? { boxes: geometry } : {}),
                ...(glyphSet ? { glyphSet } : {}), ...(checkGlyphs ? { checkGlyphs } : {}),
            });
            const payload = { docId, workingPath: session.workingPath, summary, audit, issues: audit.issues, passed: audit.passed };
            if (argBool(args, "includeGeometry") === true) {
                payload.geometry = geometry ?? null;
                if (geometrySkipped)
                    payload.geometrySkipped = geometrySkipped;
                if (geometryError)
                    payload.geometryError = geometryError;
            }
            if (shouldCheckFonts) {
                payload.fontChecks = fontChecks;
                if (glyphSet)
                    payload.glyphSet = glyphSet;
            }
            return jsonResult(payload);
        },
    };
    const save = {
        name: "doc_save",
        description: "Atomically save the working SVG to a workspace-confined path. Repeat saves to the session-owned savedPath need no overwrite; other existing files require overwrite: true.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, path: { type: "string" }, outputPath: { type: "string", description: "Optional alias for path: workspace-confined destination SVG path." }, pruneDefs: { type: "boolean" }, overwrite: { type: "boolean" } }, required: ["docId"] },
        async handler(args) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId);
            const svg = runtime.store.readWorkingCopy(docId);
            let prunedDefs = 0;
            if (argBool(args, "pruneDefs") === true) {
                const root = parseSvg(svg);
                prunedDefs = pruneUnusedDefs(root);
                if (prunedDefs > 0)
                    runtime.store.writeWorkingCopy(docId, serializeSvg(root), { label: "doc_save:pruneDefs" });
            }
            const chosen = argString(args, "path") ?? argString(args, "outputPath") ?? session.savedPath ?? `${session.id}.svg`;
            const overwrite = argBool(args, "overwrite") === true;
            const candidate = resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, chosen, { allowExisting: true });
            const relativePosix = candidate.relativePath.split(path.sep).join("/");
            const sessionOwned = session.savedPath !== null && relativePosix === session.savedPath;
            if (!sessionOwned)
                resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, chosen, { overwrite });
            const saved = runtime.store.save(docId, candidate.relativePath);
            return jsonResult({ ok: true, docId, savedPath: saved.path, relativePath: saved.relativePath.split(path.sep).join("/"), sizeBytes: saved.sizeBytes, prunedDefs, workingPath: saved.session.workingPath, savedAt: saved.session.updatedAt });
        },
    };
    const history = {
        name: "doc_history",
        description: "List snapshots, create a checkpoint, undo or restore snapshots, or diff two states for side-by-side comparison.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, action: { type: "string", enum: ["list", "snapshot", "undo", "restore", "diff"] }, steps: { type: "number" }, snapshotId: { type: "string" }, label: { type: "string" }, fromSnapshotId: { type: "string" }, toSnapshotId: { type: "string" } }, required: ["docId", "action"] },
        async handler(args) {
            const docId = reqString(args, "docId"), action = reqString(args, "action");
            if (action === "list") {
                const session = runtime.store.getSession(docId);
                return jsonResult({ docId, action, count: session.snapshots.length, snapshots: session.snapshots.map(describeSnapshot), workingPath: session.workingPath });
            }
            if (action === "snapshot") {
                const session = runtime.store.writeWorkingCopy(docId, runtime.store.readWorkingCopy(docId), { label: argString(args, "label") ?? "manual snapshot" });
                const created = session.snapshots[session.snapshots.length - 1];
                if (!created)
                    throw new Error("Snapshot creation did not produce a snapshot record.");
                return jsonResult({ docId, action, snapshotId: created.id, snapshot: describeSnapshot(created), count: session.snapshots.length, workingPath: session.workingPath });
            }
            if (action === "undo") {
                const steps = argNumber(args, "steps") ?? 1, outcome = normalizeRestoreResult(runtime.store.undo(docId, steps));
                const restored = outcome.restoredSnapshot ?? outcome.session.snapshots[outcome.session.snapshots.length - steps] ?? outcome.session.snapshots[outcome.session.snapshots.length - 1];
                return jsonResult({
                    docId, action, steps, snapshotId: restored?.id ?? null, restoredSnapshotId: restored?.id ?? null,
                    ...(restored ? { restoredSnapshot: describeSnapshot(restored) } : {}),
                    ...(outcome.preRestoreSnapshot ? { preRestoreSnapshot: describeSnapshot(outcome.preRestoreSnapshot) } : {}),
                    count: outcome.session.snapshots.length, workingPath: outcome.session.workingPath,
                });
            }
            if (action === "restore") {
                const reference = argString(args, "snapshotId") ?? "latest", target = snapshotMatch(runtime.store.listSnapshots(docId), reference);
                const outcome = normalizeRestoreResult(runtime.store.restore(docId, target.id)), restored = outcome.restoredSnapshot ?? target;
                return jsonResult({
                    docId, action, snapshotId: restored.id, restoredSnapshotId: restored.id, restoredSnapshot: describeSnapshot(restored), snapshot: describeSnapshot(restored),
                    ...(outcome.preRestoreSnapshot ? { preRestoreSnapshot: describeSnapshot(outcome.preRestoreSnapshot) } : {}),
                    count: outcome.session.snapshots.length, workingPath: outcome.session.workingPath,
                });
            }
            if (action === "diff") {
                const session = runtime.store.getSession(docId), snapshots = runtime.store.listSnapshots(docId);
                const fromRef = argString(args, "fromSnapshotId") ?? argString(args, "snapshotId") ?? argString(args, "baseSnapshotId") ?? argString(args, "from");
                const toRef = argString(args, "toSnapshotId") ?? argString(args, "compareSnapshotId") ?? argString(args, "targetSnapshotId") ?? argString(args, "to");
                const workingText = runtime.store.readWorkingCopy(docId);
                let beforeSnap, afterSnap, beforeText, afterText;
                if (!fromRef) {
                    if (!snapshots.length)
                        throw new Error("No snapshots available for diff.");
                    beforeSnap = snapshotMatch(snapshots, "latest");
                    beforeText = readFileSync(beforeSnap.path, "utf8");
                    afterSnap = toRef ? snapshotMatch(snapshots, toRef) : undefined;
                    afterText = afterSnap ? readFileSync(afterSnap.path, "utf8") : workingText;
                }
                else if (!toRef) {
                    beforeSnap = snapshotMatch(snapshots, fromRef);
                    beforeText = readFileSync(beforeSnap.path, "utf8");
                    afterText = workingText;
                }
                else {
                    beforeSnap = snapshotMatch(snapshots, fromRef);
                    afterSnap = snapshotMatch(snapshots, toRef);
                    beforeText = readFileSync(beforeSnap.path, "utf8");
                    afterText = readFileSync(afterSnap.path, "utf8");
                }
                const beforePath = beforeSnap?.path ?? session.workingPath, afterPath = afterSnap?.path ?? session.workingPath;
                const beforeSummary = extractDocumentSummary(beforeText), afterSummary = extractDocumentSummary(afterText);
                const countKeys = new Set([...Object.keys(beforeSummary.counts), ...Object.keys(afterSummary.counts)]), countDelta = {};
                for (const key of [...countKeys].sort()) {
                    const before = beforeSummary.counts[key] ?? 0, after = afterSummary.counts[key] ?? 0;
                    countDelta[key] = { before, after, delta: after - before };
                }
                const delta = { elementCount: afterSummary.elementCount - beforeSummary.elementCount, textCount: afterSummary.texts.length - beforeSummary.texts.length, layerCount: afterSummary.layers.length - beforeSummary.layers.length, paletteCount: afterSummary.palette.length - beforeSummary.palette.length, counts: countDelta };
                return jsonResult({
                    docId, action, changed: beforeText !== afterText, beforePath, afterPath, paths: { before: beforePath, after: afterPath },
                    before: { snapshotId: beforeSnap?.id ?? "working", label: beforeSnap?.label ?? "current working copy", path: beforePath },
                    after: { snapshotId: afterSnap?.id ?? "working", label: afterSnap?.label ?? "current working copy", path: afterPath },
                    delta, summaryDelta: delta,
                });
            }
            throw new Error(`Unsupported doc_history action: ${action}`);
        },
    };
    const openGui = {
        name: "doc_open_in_inkscape",
        description: "Launch the session working SVG or saved file in the detached desktop Inkscape GUI.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, useSaved: { type: "boolean" }, path: { type: "string" } }, required: ["docId"] },
        async handler(args) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId);
            let filePath = session.workingPath;
            const explicitPath = argString(args, "path");
            if (argBool(args, "useSaved") === true || argBool(args, "saved") === true) {
                if (!session.savedPath)
                    throw new Error("Session has no saved file yet. Call doc_save first.");
                filePath = resolveWorkspacePath(runtime.workspaceRoot, session.savedPath).absolutePath;
            }
            else if (explicitPath)
                filePath = resolveWorkspacePath(runtime.workspaceRoot, explicitPath).absolutePath;
            if (!existsSync(filePath))
                throw new Error(`SVG file not found: ${filePath}`);
            const binary = await runtime.resolveBinary();
            if (!binary)
                throw new Error("Inkscape binary not found. Run inkscape_status for platform install guidance and ask the user for approval before installing Inkscape.");
            let launched;
            try {
                launched = await runtime.launchGui(binary, filePath);
            }
            catch (error) {
                throw new Error(`Failed to launch Inkscape GUI: ${errorMessage(error)}`);
            }
            if ("ok" in launched && launched.ok === false)
                throw new Error(`Failed to launch Inkscape GUI: ${launched.error ?? "unknown spawn error"}`);
            const pid = launched.pid ?? null;
            return jsonResult({ ok: true, docId, filePath, guiPath: binary.guiPath, pid, command: launched.command ?? binary.guiPath, args: launched.args ?? [filePath] });
        },
    };
    return [status, create, open, inspect, save, history, openGui];
}
//# sourceMappingURL=tools-doc.js.map