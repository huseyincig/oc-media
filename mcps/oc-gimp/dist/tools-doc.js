/** Document lifecycle and inspection MCP tools for oc-gimp: status, create, open, inspect, save, history and desktop GUI launch. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { GIMP_CANVAS_PRESETS, MAX_DIM, PRESET_ALIASES } from "./types.js";
import { errorMessage, isObject, textResult } from "./mcp-stdio.js";
import { buildGimpInstallGuidance } from "./gimp-discovery.js";
import { runGimpJob } from "./gimp-runner.js";
import { checkGlyphCoverage, discoverSystemFonts, findFontFamily, fontFamilyCandidates, NAMED_GLYPH_SETS } from "./fonts-cmap.js";
import { resolveWorkspacePath } from "./session-store.js";
import { inspectPngFile } from "./png-inspect.js";
export { buildGimpInstallGuidance };
const GLYPH_SET_NAMES = ["german", "turkish", "latin_ext"];
const MAX_PIXELS = 64_000_000;
const PRESETS = [...Object.keys(GIMP_CANVAS_PRESETS), ...Object.keys(PRESET_ALIASES), "custom"];
const OPEN_EXTENSIONS = new Set([".xcf", ".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp", ".gif", ".psd", ".tga", ".ora"]);
let tempSequence = 0;
function argString(args, key) { return typeof args[key] === "string" ? args[key] : undefined; }
function reqString(args, key) { const value = argString(args, key); if (!value || !value.trim())
    throw new Error(`Missing required string argument "${key}".`); return value; }
function argNumber(args, key) {
    const value = args[key];
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : undefined;
}
function argBool(args, key) { return typeof args[key] === "boolean" ? args[key] : undefined; }
function parseGlyphSet(value) {
    if (value === undefined)
        return undefined;
    if (!GLYPH_SET_NAMES.includes(value))
        throw new Error(`Unsupported glyphSet "${value}". Use german, turkish or latin_ext.`);
    return value;
}
function parseSamples(value) {
    if (value === undefined)
        return undefined;
    if (!Array.isArray(value) || value.length > 16)
        throw new Error("`samples` must be an array of at most 16 points.");
    return value.map((sample, index) => {
        if (!isObject(sample) || !Number.isInteger(sample.x) || !Number.isInteger(sample.y))
            throw new Error(`samples[${index}] requires integer x and y.`);
        const { radius, layer } = sample;
        if (radius !== undefined && !(typeof radius === "number" && radius >= 0 && radius <= 50))
            throw new Error(`samples[${index}].radius must be a number from 0 to 50.`);
        if (layer !== undefined && typeof layer !== "string" && typeof layer !== "number")
            throw new Error(`samples[${index}].layer must be a layer name or id.`);
        return sample;
    });
}
function jsonResult(payload) { return textResult(JSON.stringify(payload, null, 2)); }
function toPosix(value) { return value.split(path.sep).join("/"); }
function describeSnapshot(snapshot) {
    return { id: snapshot.id, number: snapshot.number, fileName: snapshot.fileName, path: snapshot.path, label: snapshot.label, createdAt: snapshot.createdAt, sizeBytes: snapshot.sizeBytes };
}
function snapshotMatch(snapshots, reference) {
    const needle = reference.trim(), lower = needle.toLowerCase();
    if (lower === "latest") {
        const latest = [...snapshots].sort((a, b) => a.number - b.number).pop();
        if (!latest)
            throw new Error("No snapshots available for diff.");
        return latest;
    }
    const match = snapshots.find((snapshot) => snapshot.id === needle || snapshot.fileName === needle || String(snapshot.number) === needle || `snapshot-${snapshot.id}` === lower || `snapshot-${snapshot.number}` === lower);
    if (!match)
        throw new Error(`Snapshot not found: ${reference}`);
    return match;
}
function mergeGlyphTarget(glyphSet, text) {
    if (!glyphSet)
        return text;
    let combined = NAMED_GLYPH_SETS[glyphSet];
    for (const char of Array.from(text))
        if (!combined.includes(char))
            combined += char;
    return combined;
}
/** Resolve a GIMP 3.x binary or fail with actionable gimp_status/install guidance. */
export async function requireGimpBinary(runtime) {
    const info = await runtime.resolveBinary();
    if (info && info.supported)
        return info;
    const guidance = buildGimpInstallGuidance(info?.platform ?? process.platform, info?.version);
    throw new Error(`GIMP 3.x binary is missing or unsupported. Run gimp_status for platform install guidance and ask the user for explicit approval before installing GIMP 3.x (never install silently). ${String(guidance.nextStep ?? "")}`.trim());
}
function runOptions(runtime, signal) {
    return runtime.runOptions ? runtime.runOptions(signal) : (signal ? { signal } : {});
}
async function executeJob(runtime, binary, job, signal) {
    const result = await runGimpJob(binary, job, runOptions(runtime, signal));
    if (!result.ok)
        throw new Error(result.error ?? `GIMP ${job.action} failed.`);
    return result.data ?? {};
}
function longGermanCompounds(text) {
    const found = new Set(), isLetter = (ch) => /[A-Za-zÄÖÜäöüßẞ]/i.test(ch);
    for (const raw of text.split(/\s+/)) {
        const token = raw.replace(/^[^A-Za-zÄÖÜäöüßẞ0-9-]+|[^A-Za-zÄÖÜäöüßẞ0-9-]+$/g, "");
        if (!token)
            continue;
        const letters = Array.from(token).filter(isLetter).length, parts = token.split("-").filter((part) => Array.from(part).filter(isLetter).length >= 3);
        if (letters >= 16 || (token.includes("-") && parts.length >= 2 && letters >= 12))
            found.add(token);
    }
    return [...found];
}
function buildFontAudit(runtime, data, glyphSet) {
    const fonts = discoverSystemFonts(runtime.fontDirs ?? []), fontChecks = [], warnings = [];
    const rawLayers = Array.isArray(data.layers) ? data.layers : [];
    for (const rawLayer of rawLayers) {
        if (!isObject(rawLayer) || (rawLayer.isText !== true && typeof rawLayer.text !== "string"))
            continue;
        const layer = rawLayer, family = typeof layer.font === "string" ? layer.font.trim() : "", text = typeof layer.text === "string" ? layer.text : "";
        const layerId = typeof layer.id === "number" || typeof layer.id === "string" ? layer.id : null, layerName = typeof layer.name === "string" ? layer.name : "";
        if (!family) {
            fontChecks.push({ layerId, layerName, layer: layerName, family, installed: false, complete: false, ok: false, missing: [], missingCodePoints: [] });
            warnings.push({ code: "font_not_installed", severity: "error", layer: layerName, layerId, message: `Text layer "${layerName}" has no font family assigned.` });
            continue;
        }
        let font = findFontFamily(fonts, family);
        if (!font) {
            for (const candidate of fontFamilyCandidates(family)) {
                const needle = candidate.toLowerCase();
                font = fonts.find((item) => item.fullName.trim().toLowerCase() === needle || item.postScriptName.trim().toLowerCase() === needle);
                if (font)
                    break;
            }
        }
        if (!font) {
            fontChecks.push({ layerId, layerName, layer: layerName, family, installed: false, complete: false, ok: false, missing: [], missingCodePoints: [] });
            warnings.push({ code: "font_not_installed", severity: "error", layer: layerName, layerId, family, message: `Font family "${family}" is not installed on this host.` });
            continue;
        }
        const cleaned = text.replace(/[\r\n]+/g, ""), coverage = checkGlyphCoverage(font, mergeGlyphTarget(glyphSet, cleaned));
        fontChecks.push({ layerId, layerName, layer: layerName, family, installed: true, fontPath: font.path, format: font.format, glyphCount: font.glyphCount,
            ...(glyphSet ? { glyphSet } : {}), text: cleaned, coverage: coverage.coverage, complete: coverage.complete, ok: coverage.ok,
            missing: coverage.missing, missingCodePoints: coverage.missingCodePoints, glyphCheck: coverage });
        if (!coverage.complete)
            warnings.push({ code: "missing_glyphs", severity: "error", layer: layerName, layerId, family, missing: coverage.missing, missingCodePoints: coverage.missingCodePoints, message: `Font "${family}" is missing glyphs for layer "${layerName}": ${coverage.missing.join(" ")}` });
        const language = typeof layer.language === "string" ? layer.language.toLowerCase() : "", compounds = longGermanCompounds(text);
        const german = glyphSet === "german" || language.startsWith("de") || /[äöüÄÖÜßẞ]/.test(text)
            || compounds.some((token) => token.includes("-") || /(?:ung|keit|heit|schaft|versprechen|angebote|garantie|service)$/i.test(token));
        if (german) {
            for (const token of compounds)
                warnings.push({ code: "german_komposita", severity: "warning", layer: layerName, layerId, family, token, message: `Long German Kompositum "${token}" may overflow narrow canvases; verify margins/safe zones and hyphenate only at morpheme boundaries.` });
        }
    }
    return { fontChecks, warnings };
}
/** Build the seven document tools bound to one runtime. */
export function createDocTools(runtime) {
    const status = {
        name: "gimp_status",
        description: "Probe local GIMP 3.x binary/version/platform, report install guidance when missing or unsupported, and optionally inspect system fonts and cmap coverage.",
        inputSchema: { type: "object", properties: { refresh: { type: "boolean" }, includeFonts: { type: "boolean" }, fontQuery: { type: "string" }, glyphSet: { type: "string", enum: GLYPH_SET_NAMES }, checkText: { type: "string" } } },
        async handler(args) {
            const refresh = argBool(args, "refresh");
            const info = await runtime.resolveBinary(refresh === true), glyphSet = parseGlyphSet(argString(args, "glyphSet")), checkText = argString(args, "checkText");
            const query = (argString(args, "fontQuery") ?? "").trim().toLowerCase();
            const wantFonts = argBool(args, "includeFonts") === true || query.length > 0 || glyphSet !== undefined || checkText !== undefined;
            const platform = info?.platform ?? process.platform;
            const payload = { installed: info !== null, available: info !== null && info.supported === true, supported: info?.supported === true, binary: info, platform };
            if (info)
                Object.assign(payload, { cliPath: info.cliPath, guiPath: info.guiPath, version: info.version, versionParts: info.versionParts, source: info.source, pythonFuAvailable: info.pythonFuAvailable, rawVersion: info.rawVersion });
            if (!info || !info.supported)
                payload.installGuidance = buildGimpInstallGuidance(platform, info?.version);
            if (wantFonts) {
                const all = discoverSystemFonts(runtime.fontDirs ?? [], { forceRefresh: refresh === true }), text = checkText ?? (glyphSet ? NAMED_GLYPH_SETS[glyphSet] : "");
                const wantsCheck = checkText !== undefined || glyphSet !== undefined;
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
        description: "Create a new editable GIMP XCF session from an exact canvas preset/alias or explicit width/height/DPI/background, with semantic layers by default.",
        inputSchema: { type: "object", properties: { preset: { type: "string", enum: PRESETS }, width: { type: "number" }, height: { type: "number" }, dpi: { type: "number" }, background: { type: "string" }, title: { type: "string" }, semanticLayers: { type: "boolean" }, backgroundLayerName: { type: "string" } } },
        async handler(args, context) {
            const rawPreset = argString(args, "preset")?.trim().toLowerCase();
            let presetKey, spec;
            if (rawPreset && rawPreset !== "custom") {
                presetKey = PRESET_ALIASES[rawPreset] ?? rawPreset;
                spec = GIMP_CANVAS_PRESETS[presetKey];
                if (!spec)
                    throw new Error(`Unknown canvas preset: ${rawPreset}. Use one of ${PRESETS.join(", ")}.`);
            }
            else if (rawPreset === "custom")
                presetKey = "custom";
            const width = argNumber(args, "width") ?? spec?.width ?? 1080, height = argNumber(args, "height") ?? spec?.height ?? 1080, dpi = argNumber(args, "dpi") ?? spec?.dpi ?? 72;
            if (!(width > 0) || !(height > 0))
                throw new Error("Canvas width and height must be positive numbers.");
            if (width > MAX_DIM || height > MAX_DIM)
                throw new Error(`Canvas width and height must not exceed ${MAX_DIM}px.`);
            if (width * height > MAX_PIXELS)
                throw new Error(`Canvas area must not exceed ${MAX_PIXELS} pixels.`);
            if (!(dpi > 0))
                throw new Error("Canvas dpi must be a positive number.");
            const title = argString(args, "title")?.trim() || spec?.label || "Untitled", background = argString(args, "background")?.trim() || "#ffffff";
            const semanticLayers = argBool(args, "semanticLayers") ?? argBool(args, "semantic_layers") ?? true, backgroundLayerName = argString(args, "backgroundLayerName");
            const binary = await requireGimpBinary(runtime), session = runtime.store.createSession({ title });
            const params = { width, height, dpi, title, background, semanticLayers,
                ...(presetKey ? { preset: presetKey } : {}), ...(backgroundLayerName ? { backgroundLayerName } : {}), ...(args.layers !== undefined ? { layers: args.layers } : {}) };
            const data = await executeJob(runtime, binary, { action: "create", workingXcfPath: session.workingPath, params: params }, context?.signal);
            const inspectWidth = typeof data.width === "number" ? data.width : width, inspectHeight = typeof data.height === "number" ? data.height : height;
            return jsonResult({ docId: session.id, title: session.title, width: inspectWidth, height: inspectHeight, dpi, preset: presetKey ?? "custom",
                semanticLayers, background, workingPath: session.workingPath, originalPath: session.originalPath, inspect: data,
                ...(Array.isArray(data.layers) ? { layers: data.layers } : {}), ...(typeof data.layerCount === "number" ? { layerCount: data.layerCount } : {}) });
        },
    };
    const open = {
        name: "doc_open",
        description: "Open an existing workspace raster or XCF file into a managed session without mutating the client original, producing a working XCF copy.",
        inputSchema: { type: "object", properties: { path: { type: "string" }, filePath: { type: "string" }, title: { type: "string" } }, required: ["path"] },
        async handler(args, context) {
            const target = argString(args, "path") ?? argString(args, "filePath");
            if (!target)
                throw new Error('Missing required string argument "path".');
            const resolved = resolveWorkspacePath(runtime.workspaceRoot, target), stats = statSync(resolved.absolutePath);
            if (!stats.isFile())
                throw new Error(`Source path is not a regular file: ${resolved.relativePath}`);
            const ext = path.extname(resolved.absolutePath).toLowerCase();
            if (!OPEN_EXTENSIONS.has(ext))
                throw new Error(`Unsupported image format "${ext || "(none)"}". Open a raster image or .xcf file.`);
            const title = argString(args, "title")?.trim() || path.basename(resolved.absolutePath, path.extname(resolved.absolutePath));
            const binary = await requireGimpBinary(runtime), session = runtime.store.createSession({ title, sourcePath: resolved.relativePath });
            const data = await executeJob(runtime, binary, { action: "open", workingXcfPath: session.workingPath, sourcePath: resolved.absolutePath, params: {} }, context?.signal);
            return jsonResult({ docId: session.id, title: session.title, sourcePath: toPosix(resolved.relativePath), workingPath: session.workingPath, originalPath: session.originalPath, inspect: data });
        },
    };
    const inspect = {
        name: "doc_inspect",
        description: "Inspect dimensions, DPI, precision, color profile, layers, masks, TextLayers, NDE filters and selection; optionally sample sRGB pixel colors, verify font cmap coverage, German Komposita warnings and PNG histogram diagnostics.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, checkFonts: { type: "boolean" }, glyphSet: { type: "string", enum: GLYPH_SET_NAMES }, includeHistogram: { type: "boolean" }, samples: { type: "array", maxItems: 16, items: { type: "object", properties: { x: { type: "integer" }, y: { type: "integer" }, layer: { oneOf: [{ type: "string" }, { type: "number" }] }, radius: { type: "number", minimum: 0, maximum: 50 } }, required: ["x", "y"] } } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), glyphSet = parseGlyphSet(argString(args, "glyphSet"));
            const samples = parseSamples(args.samples);
            const shouldCheckFonts = argBool(args, "checkFonts") === true || glyphSet !== undefined, binary = await requireGimpBinary(runtime);
            const data = await executeJob(runtime, binary, { action: "inspect", workingXcfPath: session.workingPath, params: samples ? { samples } : {} }, context?.signal);
            const payload = { ...data, docId, workingPath: session.workingPath, inspect: data, snapshotCount: session.snapshotCount, snapshots: session.snapshots.map(describeSnapshot) };
            if (shouldCheckFonts) {
                const audit = buildFontAudit(runtime, data, glyphSet);
                payload.fontChecks = audit.fontChecks;
                payload.warnings = audit.warnings;
                if (glyphSet)
                    payload.glyphSet = glyphSet;
            }
            if (argBool(args, "includeHistogram") === true) {
                const tempPath = path.join(session.sessionDir, `.inspect-${process.pid}-${Date.now()}-${++tempSequence}.png`);
                try {
                    await executeJob(runtime, binary, { action: "render_preview", workingXcfPath: session.workingPath, outputPath: tempPath, params: { format: "png" } }, context?.signal);
                    payload.histogram = inspectPngFile(tempPath);
                }
                finally {
                    try {
                        unlinkSync(tempPath);
                    }
                    catch { /* temporary preview may not exist */ }
                }
            }
            return jsonResult(payload);
        },
    };
    const save = {
        name: "doc_save",
        description: "Atomically save the working XCF to a workspace-confined .xcf path and return its POSIX relativePath.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, path: { type: "string" }, outputPath: { type: "string" } }, required: ["docId"] },
        async handler(args) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId);
            const chosen = argString(args, "path") ?? argString(args, "outputPath") ?? session.savedPath ?? `${session.id}.xcf`;
            const saved = runtime.store.save(docId, chosen);
            return jsonResult({ ok: true, docId, savedPath: saved.path, path: saved.path, relativePath: toPosix(saved.relativePath), sizeBytes: saved.sizeBytes,
                workingPath: saved.session.workingPath, savedAt: saved.session.updatedAt, snapshotCount: saved.session.snapshotCount });
        },
    };
    const history = {
        name: "doc_history",
        description: "List snapshots, create a checkpoint, undo steps, restore a snapshot, or diff two binary XCF states using reversible snapshots.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, action: { type: "string", enum: ["list", "snapshot", "undo", "restore", "diff"] }, steps: { type: "number" }, snapshotId: { type: "string" }, label: { type: "string" }, fromSnapshotId: { type: "string" }, toSnapshotId: { type: "string" } }, required: ["docId", "action"] },
        async handler(args) {
            const docId = reqString(args, "docId"), action = reqString(args, "action");
            if (action === "list") {
                const session = runtime.store.getSession(docId);
                return jsonResult({ docId, action, count: session.snapshots.length, snapshots: session.snapshots.map(describeSnapshot), workingPath: session.workingPath });
            }
            if (action === "snapshot") {
                const created = runtime.store.snapshotWorkingCopy(docId, argString(args, "label") ?? "manual snapshot"), session = runtime.store.getSession(docId);
                return jsonResult({ docId, action, snapshotId: created.id, snapshot: describeSnapshot(created), count: session.snapshots.length, workingPath: session.workingPath });
            }
            if (action === "undo") {
                const steps = argNumber(args, "steps") ?? 1, outcome = runtime.store.undo(docId, steps);
                return jsonResult({ docId, action, steps, snapshotId: outcome.restoredSnapshot.id, restoredSnapshotId: outcome.restoredSnapshot.id,
                    restoredSnapshot: describeSnapshot(outcome.restoredSnapshot), preRestoreSnapshot: describeSnapshot(outcome.preRestoreSnapshot), count: outcome.session.snapshots.length, workingPath: outcome.session.workingPath });
            }
            if (action === "restore") {
                const outcome = runtime.store.restore(docId, argString(args, "snapshotId") ?? "latest");
                return jsonResult({ docId, action, snapshotId: outcome.restoredSnapshot.id, restoredSnapshotId: outcome.restoredSnapshot.id,
                    restoredSnapshot: describeSnapshot(outcome.restoredSnapshot), snapshot: describeSnapshot(outcome.restoredSnapshot),
                    preRestoreSnapshot: describeSnapshot(outcome.preRestoreSnapshot), count: outcome.session.snapshots.length, workingPath: outcome.session.workingPath });
            }
            if (action === "diff") {
                const session = runtime.store.getSession(docId), snapshots = runtime.store.listSnapshots(docId);
                const fromRef = argString(args, "fromSnapshotId") ?? argString(args, "snapshotId") ?? argString(args, "baseSnapshotId") ?? argString(args, "from");
                const toRef = argString(args, "toSnapshotId") ?? argString(args, "compareSnapshotId") ?? argString(args, "targetSnapshotId") ?? argString(args, "to");
                let beforeSnap, afterSnap, before, after;
                if (!fromRef) {
                    if (!snapshots.length)
                        throw new Error("No snapshots available for diff.");
                    beforeSnap = snapshotMatch(snapshots, "latest");
                    before = readFileSync(beforeSnap.path);
                    afterSnap = toRef ? snapshotMatch(snapshots, toRef) : undefined;
                    after = afterSnap ? readFileSync(afterSnap.path) : readFileSync(session.workingPath);
                }
                else if (!toRef) {
                    beforeSnap = snapshotMatch(snapshots, fromRef);
                    before = readFileSync(beforeSnap.path);
                    after = readFileSync(session.workingPath);
                }
                else {
                    beforeSnap = snapshotMatch(snapshots, fromRef);
                    afterSnap = snapshotMatch(snapshots, toRef);
                    before = readFileSync(beforeSnap.path);
                    after = readFileSync(afterSnap.path);
                }
                const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
                const beforePath = beforeSnap?.path ?? session.workingPath, afterPath = afterSnap?.path ?? session.workingPath;
                return jsonResult({ docId, action, changed: !before.equals(after), beforePath, afterPath, paths: { before: beforePath, after: afterPath },
                    before: { snapshotId: beforeSnap?.id ?? "working", label: beforeSnap?.label ?? "current working copy", path: beforePath, sizeBytes: before.length, sha256: hash(before) },
                    after: { snapshotId: afterSnap?.id ?? "working", label: afterSnap?.label ?? "current working copy", path: afterPath, sizeBytes: after.length, sha256: hash(after) },
                    delta: { sizeBytes: after.length - before.length } });
            }
            throw new Error(`Unsupported doc_history action: ${action}`);
        },
    };
    const openGui = {
        name: "doc_open_in_gimp",
        description: "Launch the session working XCF or saved .xcf file in the detached desktop GIMP GUI.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, useSaved: { type: "boolean" }, path: { type: "string" } }, required: ["docId"] },
        async handler(args) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), explicitPath = argString(args, "path");
            let filePath = session.workingPath;
            if (argBool(args, "useSaved") === true || argBool(args, "saved") === true) {
                if (!session.savedPath)
                    throw new Error("Session has no saved file yet. Call doc_save first.");
                filePath = resolveWorkspacePath(runtime.workspaceRoot, session.savedPath).absolutePath;
            }
            else if (explicitPath)
                filePath = resolveWorkspacePath(runtime.workspaceRoot, explicitPath).absolutePath;
            if (!existsSync(filePath))
                throw new Error(`XCF file not found: ${filePath}`);
            const binary = await requireGimpBinary(runtime);
            let launched;
            try {
                launched = await runtime.launchGui(binary, filePath);
            }
            catch (error) {
                throw new Error(`Failed to launch GIMP GUI: ${errorMessage(error)}`);
            }
            if (launched.ok === false)
                throw new Error(`Failed to launch GIMP GUI: ${launched.error ?? "unknown spawn error"}`);
            return jsonResult({ ok: true, docId, filePath, guiPath: binary.guiPath, pid: launched.pid ?? null, command: launched.command ?? binary.guiPath, args: launched.args ?? [filePath] });
        },
    };
    return [status, create, open, inspect, save, history, openGui];
}
//# sourceMappingURL=tools-doc.js.map