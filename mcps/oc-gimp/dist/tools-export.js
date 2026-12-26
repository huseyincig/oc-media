/** Preview rendering and verified export MCP tools for oc-gimp with safe output confinement, overwrite guards and PNG dimension checks. */
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, realpathSync, renameSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { MAX_DIM } from "./types.js";
import { imageResult, isObject, textResult } from "./mcp-stdio.js";
import { runGimpJob } from "./gimp-runner.js";
import { inspectPngFile, PNG_SIGNATURE } from "./png-inspect.js";
import { resolveSafeOutputPath, resolveWorkspacePath } from "./session-store.js";
import { lstatConfined } from "./session-guard.js";
import { requireGimpBinary } from "./tools-doc.js";
const PROFILES = {
    social_png_2x: { format: "png" },
    social_jpg_web: { format: "jpg" },
    social_webp: { format: "webp" },
    print_tiff_300dpi: { format: "tiff", dpi: 300 },
    print_pdf_300dpi: { format: "pdf", dpi: 300 },
    layers_png: { format: "png" },
};
const EXPORT_FORMATS = ["png", "jpg", "jpeg", "webp", "tiff", "pdf", "xcf"];
const MAX_PIXELS = 64_000_000, MAX_PREVIEW_FILES = 40;
let previewSequence = 0, exportTempSequence = 0;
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
function argLayer(args) {
    const value = args.layer;
    return typeof value === "string" || typeof value === "number" ? value : undefined;
}
function jsonResult(payload) { return textResult(JSON.stringify(payload, null, 2)); }
function toPosix(value) { return value.split(path.sep).join("/"); }
function ensureDir(dirPath) { mkdirSync(dirPath, { recursive: true }); return dirPath; }
function assertDimensions(record, label) {
    for (const name of ["width", "height"]) {
        const value = record[name];
        if (value === undefined)
            continue;
        if (!Number.isFinite(value) || value <= 0)
            throw new Error(`\`${label} ${name}\` must be a positive finite number.`);
        if (value > MAX_DIM)
            throw new Error(`\`${label} ${name}\` must not exceed ${MAX_DIM}px.`);
    }
    if (record.width !== undefined && record.height !== undefined && record.width * record.height > MAX_PIXELS) {
        throw new Error(`\`${label}\` must not exceed ${MAX_PIXELS} pixels.`);
    }
}
function parseRegion(value) {
    if (value === undefined || value === null)
        return undefined;
    if (!isObject(value))
        throw new Error("`region` must be an object with x, y, width, height.");
    const x = Number(value.x), y = Number(value.y), width = Number(value.width), height = Number(value.height);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
        throw new Error("`region` requires finite x, y and positive width, height.");
    assertDimensions({ width, height }, "region");
    return { x, y, width, height };
}
function inferFormat(rawTarget, filename) {
    const ext = path.extname((rawTarget ?? filename ?? "").toLowerCase()).replace(/^\./, "");
    if (ext === "tif")
        return "tiff";
    return EXPORT_FORMATS.includes(ext) ? ext : "png";
}
function resolveSingleOutput(runtime, rawTarget, outputDir, filename, defaultName, overwrite) {
    let candidate = rawTarget?.trim();
    if (!candidate)
        candidate = path.join(outputDir?.trim() || "exports", filename?.trim() || defaultName);
    else if (/[\\/]$/.test(candidate))
        candidate = path.join(candidate, filename?.trim() || defaultName);
    else {
        try {
            const resolved = resolveWorkspacePath(runtime.workspaceRoot, candidate);
            if (statSync(resolved.absolutePath).isDirectory())
                candidate = path.join(candidate, filename?.trim() || defaultName);
        }
        catch { /* new file or unsafe path; resolveSafeOutputPath enforces safety */ }
    }
    const safe = resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, candidate, { overwrite });
    ensureDir(path.dirname(safe.absolutePath));
    return safe;
}
function readHeader(filePath, length) {
    const header = Buffer.alloc(length);
    let bytes = 0, fd;
    try {
        fd = openSync(filePath, "r");
        bytes = readSync(fd, header, 0, length, 0);
    }
    finally {
        if (fd !== undefined)
            closeSync(fd);
    }
    return bytes >= length ? header : header.subarray(0, bytes);
}
function assertMagicBytes(header, format, filePath) {
    const startsWith = (...bytes) => header.length >= bytes.length && bytes.every((value, index) => header[index] === value);
    let ok = false;
    if (format === "png")
        ok = header.length >= 8 && PNG_SIGNATURE.every((value, index) => header[index] === value);
    else if (format === "jpg" || format === "jpeg")
        ok = startsWith(0xff, 0xd8, 0xff);
    else if (format === "webp")
        ok = header.length >= 12 && header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP";
    else if (format === "pdf")
        ok = header.length >= 5 && header.toString("ascii", 0, 5) === "%PDF-";
    else if (format === "tiff")
        ok = startsWith(0x49, 0x49, 0x2a, 0x00) || startsWith(0x4d, 0x4d, 0x00, 0x2a);
    else if (format === "xcf")
        ok = header.length >= 9 && header.toString("ascii", 0, 9) === "gimp xcf ";
    else
        throw new Error(`Unsupported export format for verification: ${format}`);
    if (!ok)
        throw new Error(`Export output does not match the ${format.toUpperCase()} file signature: ${filePath}`);
}
function verifyOutput(filePath, format) {
    let stats;
    try {
        stats = statSync(filePath);
    }
    catch {
        throw new Error(`Export output was not created: ${filePath}`);
    }
    if (!stats.isFile())
        throw new Error(`Export output is not a regular file: ${filePath}`);
    if (stats.size <= 0)
        throw new Error(`Export output is empty: ${filePath}`);
    if (format !== "png") {
        const header = readHeader(filePath, format === "webp" ? 12 : format === "xcf" ? 9 : format === "pdf" ? 5 : 4);
        assertMagicBytes(header, format, filePath);
        return { sizeBytes: stats.size };
    }
    const header = readHeader(filePath, 24);
    if (header.length < 24 || header.readUInt32BE(8) !== 13 || header.toString("ascii", 12, 16) !== "IHDR") {
        throw new Error(`Export output is not a valid PNG with IHDR: ${filePath}`);
    }
    assertMagicBytes(header, "png", filePath);
    const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
    if (!(width > 0 && height > 0))
        throw new Error(`Export PNG has invalid IHDR dimensions (${width}x${height}): ${filePath}`);
    if (width > MAX_DIM || height > MAX_DIM || width * height > MAX_PIXELS) {
        throw new Error(`Export PNG dimensions exceed ${MAX_DIM}px / ${MAX_PIXELS} pixel limits (${width}x${height}): ${filePath}`);
    }
    return { sizeBytes: stats.size, width, height };
}
function scanLayerFiles(outPath) {
    try {
        if (statSync(outPath).isDirectory()) {
            return readdirSync(outPath).filter((name) => /\.png$/i.test(name)).sort().map((name) => path.join(outPath, name));
        }
    }
    catch { /* not an existing directory */ }
    const base = path.extname(outPath).toLowerCase() === ".png" ? outPath.slice(0, -4) : outPath;
    const dir = path.dirname(base), prefix = `${path.basename(base)}-`;
    try {
        return readdirSync(dir).filter((name) => name.startsWith(prefix) && /\.png$/i.test(name)).sort().map((name) => path.join(dir, name));
    }
    catch {
        return [];
    }
}
function prunePreviews(workspaceRoot, currentPath) {
    let root, dirPath, entries;
    try {
        root = realpathSync(workspaceRoot);
        dirPath = path.join(root, ".oc-gimp", "previews");
        if (!lstatConfined(root, dirPath, "directory"))
            return;
        entries = readdirSync(dirPath, { withFileTypes: true });
    }
    catch {
        return;
    }
    const items = entries.filter((entry) => entry.isFile() && /\.png$/i.test(entry.name)).map((entry) => {
        const full = path.join(dirPath, entry.name);
        try {
            return { full, name: entry.name, mtime: statSync(full).mtimeMs };
        }
        catch {
            return null;
        }
    }).filter((item) => item !== null);
    items.sort((a, b) => (b.mtime - a.mtime) || (a.full === currentPath ? -1 : b.full === currentPath ? 1 : a.name.localeCompare(b.name)));
    for (const item of items.slice(MAX_PREVIEW_FILES)) {
        try {
            if (lstatConfined(root, item.full, "file", dirPath))
                unlinkSync(item.full);
        }
        catch { /* best effort retention cleanup */ }
    }
}
function stagedExportPath(targetPath, extension) {
    const ext = extension.startsWith(".") ? extension : `.${extension}`;
    return path.join(path.dirname(targetPath), `.${path.basename(targetPath)}.oc-${process.pid}-${Date.now()}-${++exportTempSequence}.tmp${ext}`);
}
function removeIfExists(filePath) {
    try {
        unlinkSync(filePath);
    }
    catch { /* already removed or absent */ }
}
/** Build preview and export tools bound to one runtime. */
export function createExportTools(runtime) {
    const renderPreview = {
        name: "doc_render_preview",
        description: "Render a PNG preview of the working XCF (full canvas, layer or region zoom) with optional grid/safe-zone overlays, clipping/luma diagnostics and inline base64 image.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, layer: { oneOf: [{ type: "string" }, { type: "number" }] }, region: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } } }, maxDimension: { type: "number" }, grid: { type: "boolean" }, safeZone: { oneOf: [{ type: "boolean" }, { type: "string" }] }, preset: { type: "string" }, outputPath: { type: "string" }, path: { type: "string" }, overwrite: { type: "boolean" }, inlineImage: { type: "boolean" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), binary = await requireGimpBinary(runtime);
            const layer = argLayer(args), region = parseRegion(args.region);
            const maxDimension = argNumber(args, "maxDimension") ?? 1280;
            if (!(maxDimension > 0))
                throw new Error("`maxDimension` must be a positive number.");
            if (maxDimension > MAX_DIM)
                throw new Error(`\`maxDimension\` must not exceed ${MAX_DIM}px.`);
            const requested = argString(args, "outputPath") ?? argString(args, "path"), overwrite = argBool(args, "overwrite") === true;
            let previewPath;
            if (requested) {
                previewPath = resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, requested, { overwrite }).absolutePath;
            }
            else {
                previewPath = resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, path.join(".oc-gimp", "previews", `${session.id}-${Date.now()}-${++previewSequence}.png`), { overwrite: true }).absolutePath;
            }
            ensureDir(path.dirname(previewPath));
            const grid = argBool(args, "grid") === true;
            const safeRaw = args.safeZone;
            const safeZone = typeof safeRaw === "string" || typeof safeRaw === "boolean" ? safeRaw : false;
            const preset = argString(args, "preset");
            const params = { format: "png", maxDimension, grid, safeZone };
            if (layer !== undefined)
                params.layer = layer;
            if (region)
                params.region = region;
            if (preset)
                params.preset = preset;
            const options = runtime.runOptions ? runtime.runOptions(context?.signal) : (context?.signal ? { signal: context.signal } : {});
            const stagedPath = stagedExportPath(previewPath, ".png");
            let inspection;
            let effectiveRegion;
            try {
                const result = await runGimpJob(binary, { action: "render_preview", workingXcfPath: session.workingPath, outputPath: stagedPath, params: params }, options);
                if (!result.ok)
                    throw new Error(result.error ?? "GIMP render_preview failed.");
                effectiveRegion = result.data?.effectiveRegion;
                inspection = inspectPngFile(stagedPath);
                renameSync(stagedPath, previewPath);
            }
            catch (error) {
                removeIfExists(stagedPath);
                throw error;
            }
            prunePreviews(runtime.workspaceRoot, previewPath);
            const metadata = {
                docId, previewPath, relativePath: toPosix(path.relative(runtime.workspaceRoot, previewPath)), ...inspection,
                layer: layer ?? null, region: region ?? null, ...(effectiveRegion ? { effectiveRegion } : {}), maxDimension, grid, safeZone: typeof safeZone === "string" ? safeZone : safeZone === true,
                preset: preset ?? null, mimeType: "image/png",
            };
            const text = JSON.stringify(metadata, null, 2);
            if (argBool(args, "inlineImage") === false)
                return textResult(text);
            return imageResult(readFileSync(previewPath).toString("base64"), "image/png", text);
        },
    };
    const exportTool = {
        name: "doc_export",
        description: "Export verified PNG, JPG, WebP, TIFF, PDF or XCF deliverables via six named profiles, confining every output path inside the workspace and verifying files on disk. layers_png exports one PNG per visible top-level layer only; colliding sanitized names get numeric suffixes.",
        inputSchema: { type: "object", properties: { docId: { type: "string" }, format: { type: "string", enum: EXPORT_FORMATS }, profile: { type: "string", enum: Object.keys(PROFILES) }, outputPath: { type: "string" }, path: { type: "string" }, outputDir: { type: "string" }, filename: { type: "string" }, overwrite: { type: "boolean" }, quality: { type: "number" }, dpi: { type: "number" }, width: { type: "number" }, height: { type: "number" }, flatten: { type: "boolean" } }, required: ["docId"] },
        async handler(args, context) {
            const docId = reqString(args, "docId"), session = runtime.store.getSession(docId), binary = await requireGimpBinary(runtime);
            const formatArg = argString(args, "format"), profileArg = argString(args, "profile");
            if (formatArg && !EXPORT_FORMATS.includes(formatArg))
                throw new Error(`Unsupported export format: ${formatArg}`);
            const profile = profileArg ? PROFILES[profileArg] : undefined;
            if (profileArg && !profile)
                throw new Error(`Unsupported export profile: ${profileArg}`);
            const rawTarget = argString(args, "outputPath") ?? argString(args, "path"), filenameArg = argString(args, "filename");
            const format = profile?.format ?? formatArg ?? inferFormat(rawTarget, filenameArg);
            const overwrite = argBool(args, "overwrite") === true, flatten = argBool(args, "flatten") === true;
            const dpi = argNumber(args, "dpi") ?? profile?.dpi, quality = argNumber(args, "quality");
            const width = argNumber(args, "width"), height = argNumber(args, "height");
            assertDimensions({ ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) }, "export");
            const extension = format === "jpeg" ? "jpg" : format;
            const defaultName = `${session.id}.${extension}`;
            const safe = resolveSingleOutput(runtime, rawTarget, argString(args, "outputDir"), filenameArg, defaultName, overwrite);
            const outPath = safe.absolutePath;
            const params = {
                format, flatten, ...(profileArg ? { profile: profileArg } : {}),
                ...(quality !== undefined ? { quality } : {}), ...(dpi !== undefined ? { dpi } : {}),
                ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}),
            };
            const options = runtime.runOptions ? runtime.runOptions(context?.signal) : (context?.signal ? { signal: context.signal } : {});
            if (profileArg === "layers_png") {
                const finalBase = path.extname(outPath).toLowerCase() === ".png" ? outPath.slice(0, -4) : outPath;
                const stagedOutPath = stagedExportPath(outPath, ".png");
                const stagedBase = stagedOutPath.slice(0, -4);
                const stagedPrefix = `${path.basename(stagedBase)}-`;
                const stagedPaths = new Set([stagedOutPath]);
                try {
                    const result = await runGimpJob(binary, { action: "export", workingXcfPath: session.workingPath, outputPath: stagedOutPath, params: params }, options);
                    if (!result.ok)
                        throw new Error(result.error ?? `GIMP export (${format}) failed.`);
                    const data = result.data ?? {};
                    const rawFiles = Array.isArray(data.files) ? data.files.filter((value) => typeof value === "string" && value.length > 0) : [];
                    const filePaths = rawFiles.length > 0 ? rawFiles : scanLayerFiles(stagedOutPath);
                    if (filePaths.length === 0)
                        throw new Error("layers_png export produced no output files.");
                    const planned = filePaths.map((filePath) => {
                        const confined = resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, filePath, { overwrite: true });
                        const verified = verifyOutput(confined.absolutePath, "png");
                        stagedPaths.add(confined.absolutePath);
                        const stagedName = path.basename(confined.absolutePath);
                        const suffix = stagedName.startsWith(stagedPrefix) ? stagedName.slice(stagedPrefix.length) : stagedName.replace(/^[.-]+/, "");
                        const target = resolveSafeOutputPath(runtime.workspaceRoot, runtime.store.sessionsDir, path.join(path.dirname(finalBase), `${path.basename(finalBase)}-${suffix}`), { overwrite });
                        return { stagedPath: confined.absolutePath, target, verified };
                    });
                    const outputs = [];
                    for (const item of planned) {
                        renameSync(item.stagedPath, item.target.absolutePath);
                        stagedPaths.delete(item.stagedPath);
                        outputs.push({ outputPath: item.target.absolutePath, relativePath: toPosix(item.target.relativePath), ...item.verified });
                    }
                    for (const leftover of [stagedOutPath, ...scanLayerFiles(stagedOutPath)]) {
                        removeIfExists(leftover);
                        stagedPaths.delete(leftover);
                    }
                    for (const leftover of stagedPaths)
                        removeIfExists(leftover);
                    return jsonResult({
                        ...data, docId, ok: true, format: "png", profile: "layers_png", outputPath: outPath,
                        relativePath: toPosix(path.relative(runtime.workspaceRoot, outPath)), outputs,
                        files: outputs.map((entry) => entry.outputPath), relativePaths: outputs.map((entry) => entry.relativePath),
                        count: outputs.length, verified: true, ...(dpi !== undefined ? { dpi } : {}),
                    });
                }
                catch (error) {
                    for (const leftover of [stagedOutPath, ...scanLayerFiles(stagedOutPath), ...stagedPaths])
                        removeIfExists(leftover);
                    throw error;
                }
            }
            const verifyFormat = format === "jpeg" ? "jpg" : format;
            const stagedPath = stagedExportPath(outPath, `.${verifyFormat}`);
            let verified;
            let data;
            try {
                const result = await runGimpJob(binary, { action: "export", workingXcfPath: session.workingPath, outputPath: stagedPath, params: params }, options);
                if (!result.ok)
                    throw new Error(result.error ?? `GIMP export (${format}) failed.`);
                verified = verifyOutput(stagedPath, verifyFormat);
                renameSync(stagedPath, outPath);
                data = result.data ?? {};
            }
            catch (error) {
                removeIfExists(stagedPath);
                throw error;
            }
            const entry = { outputPath: outPath, relativePath: toPosix(safe.relativePath), ...verified };
            return jsonResult({
                ...data, docId, ok: true, format, ...(profileArg ? { profile: profileArg } : {}),
                outputPath: outPath, path: outPath, relativePath: entry.relativePath, sizeBytes: verified.sizeBytes,
                ...(verified.width !== undefined ? { width: verified.width, height: verified.height } : {}),
                ...(dpi !== undefined ? { dpi } : {}), ...(quality !== undefined ? { quality } : {}), ...(flatten ? { flatten: true } : {}),
                verified: true, outputs: [entry], files: [outPath], relativePaths: [entry.relativePath],
            });
        },
    };
    return [renderPreview, exportTool];
}
//# sourceMappingURL=tools-export.js.map