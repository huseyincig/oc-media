/** Local media library with strict URL validation, atomic storage and workspace exports. */
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, unlinkSync, writeSync } from "node:fs";
import path from "node:path";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "./config.js";
import { attribution, attributionNotice } from "./projections.js";
import { abortDownloadError, assertRealConfined, atomicRename, atomicWriteFile, exportToWorkspace, isInsideOrEqual, resolveWorkspaceTarget, sweepStaleTempFiles, } from "./workspace.js";
export const ENTRY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MANIFEST_MAX_BYTES = 10 * 1024 * 1024;
const MIME_EXTENSIONS = {
    image: {
        "image/jpeg": ".jpg",
        "image/jpg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif",
        "image/svg+xml": ".svg",
        "image/avif": ".avif",
    },
    video: {
        "video/mp4": ".mp4",
        "video/webm": ".webm",
        "video/quicktime": ".mov",
        "video/x-matroska": ".mkv",
    },
};
/** Validate that a download URL is an HTTPS Pixabay URL without credentials or custom ports. */
export function validateDownloadUrl(raw) {
    if (raw.includes("\0"))
        throw new Error("Download URL must not contain NUL bytes.");
    let parsed;
    try {
        parsed = new URL(raw);
    }
    catch {
        throw new Error("Invalid download URL.");
    }
    if (parsed.protocol !== "https:")
        throw new Error("Download URL must use HTTPS.");
    const hostname = parsed.hostname.toLowerCase();
    if (hostname !== "pixabay.com" && !hostname.endsWith(".pixabay.com")) {
        throw new Error(`Download URL host is not allowed: ${hostname || "(empty)"}.`);
    }
    if (parsed.username !== "" || parsed.password !== "") {
        throw new Error("Download URL must not contain credentials.");
    }
    if (parsed.port !== "")
        throw new Error("Download URL must use the standard HTTPS port.");
    return parsed;
}
function normalizeMime(contentType) {
    return contentType.split(";")[0].trim().toLowerCase();
}
function extensionFor(contentType, kind) {
    const mime = normalizeMime(contentType);
    const ext = MIME_EXTENSIONS[kind][mime];
    if (!ext)
        throw new Error(`Unsupported ${kind} Content-Type: ${mime || "(missing)"}.`);
    return ext;
}
function isLibraryEntry(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const entry = value;
    return (typeof entry.entry_id === "string" &&
        typeof entry.path === "string" &&
        typeof entry.kind === "string" &&
        typeof entry.size === "string");
}
export class Library {
    libraryDir;
    manifestPath;
    timeoutMs;
    fetchImpl;
    constructor(libraryDir, manifestPath, fetchImpl, options = {}) {
        this.libraryDir = path.resolve(libraryDir);
        this.manifestPath = path.resolve(manifestPath);
        this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
        this.timeoutMs = typeof options === "number" ? options : (options.timeoutMs ?? 60_000);
        this.sweepTempFiles();
    }
    sweepTempFiles() {
        sweepStaleTempFiles(path.join(this.libraryDir, "files"));
    }
    quarantineCorruptManifest() {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const backupPath = `${this.manifestPath}.${stamp}.corrupt`;
        try {
            atomicRename(this.manifestPath, backupPath);
        }
        catch {
            try {
                unlinkSync(this.manifestPath);
            }
            catch { /* best effort recovery */ }
        }
    }
    loadManifest() {
        let stats;
        try {
            stats = statSync(this.manifestPath);
        }
        catch (error) {
            if (error.code === "ENOENT")
                return { version: 1, entries: [] };
            throw error;
        }
        if (!stats.isFile() || stats.size > MANIFEST_MAX_BYTES) {
            throw new Error(`Invalid library manifest: ${this.manifestPath}`);
        }
        let raw;
        try {
            raw = readFileSync(this.manifestPath, "utf8");
        }
        catch (error) {
            if (error.code === "ENOENT")
                return { version: 1, entries: [] };
            throw error;
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            this.quarantineCorruptManifest();
            return { version: 1, entries: [] };
        }
        if (Array.isArray(parsed))
            return { version: 1, entries: parsed.filter(isLibraryEntry) };
        if (typeof parsed === "object" && parsed !== null && Array.isArray(parsed.entries)) {
            return { version: 1, entries: (parsed.entries).filter(isLibraryEntry) };
        }
        this.quarantineCorruptManifest();
        return { version: 1, entries: [] };
    }
    saveManifest(manifest) {
        atomicWriteFile(this.manifestPath, `${JSON.stringify({ version: 1, entries: manifest.entries }, null, 2)}\n`);
    }
    isConfinedLibraryPath(candidate) {
        const resolved = path.resolve(candidate);
        if (!isInsideOrEqual(this.libraryDir, resolved) || resolved === this.libraryDir)
            return false;
        try {
            assertRealConfined(realpathSync(this.libraryDir), resolved);
            return true;
        }
        catch {
            return false;
        }
    }
    isExistingLibraryFile(entry) {
        const resolved = path.isAbsolute(entry.path) ? path.resolve(entry.path) : path.resolve(this.libraryDir, entry.path);
        if (!this.isConfinedLibraryPath(resolved))
            return false;
        try {
            return statSync(resolved).isFile();
        }
        catch {
            return false;
        }
    }
    async fetchWithRedirects(rawUrl, signal) {
        let current = validateDownloadUrl(rawUrl);
        let redirects = 0;
        while (true) {
            if (signal?.aborted)
                throw abortDownloadError(signal);
            let response;
            try {
                response = await this.fetchImpl(current.href, { redirect: "manual", ...(signal ? { signal } : {}) });
            }
            catch (error) {
                if (signal?.aborted)
                    throw abortDownloadError(signal);
                throw new Error(`Download request failed: ${error instanceof Error ? error.message : String(error)}`);
            }
            if ([301, 302, 303, 307, 308].includes(response.status)) {
                const location = response.headers.get("location");
                try {
                    await response.body?.cancel();
                }
                catch {
                    // Cancelling a redirect body is best-effort.
                }
                if (!location)
                    throw new Error(`Redirect (HTTP ${response.status}) is missing a Location header.`);
                if (redirects >= 3)
                    throw new Error("Download exceeded the maximum of 3 redirects.");
                let resolved;
                try {
                    resolved = new URL(location, current).href;
                }
                catch {
                    throw new Error("Redirect Location is not a valid URL.");
                }
                current = validateDownloadUrl(resolved);
                redirects += 1;
                continue;
            }
            return { response, finalUrl: current };
        }
    }
    async downloadToTemp(rawUrl, kind, maxBytes, timeoutMs, callerSignal) {
        const controller = new AbortController();
        let timedOut = false;
        const timeoutError = () => {
            const error = new Error(`Download timeout: timed out after ${timeoutMs}ms.`);
            error.name = "TimeoutError";
            return error;
        };
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort(new Error(`Download timeout: timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
        const onCallerAbort = () => controller.abort(callerSignal?.reason ?? new Error("Download aborted."));
        callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
        if (callerSignal?.aborted)
            onCallerAbort();
        const signal = controller.signal;
        try {
            const { response, finalUrl } = await this.fetchWithRedirects(rawUrl, signal);
            if (response.status < 200 || response.status >= 300) {
                try {
                    await response.body?.cancel();
                }
                catch {
                    // Ignore cleanup errors.
                }
                throw new Error(`Download failed with HTTP ${response.status}.`);
            }
            const contentType = normalizeMime(response.headers.get("content-type") ?? "");
            extensionFor(contentType, kind);
            const contentLength = response.headers.get("content-length");
            if (contentLength !== null && contentLength.trim() !== "") {
                const advertised = Number(contentLength);
                if (Number.isFinite(advertised) && advertised > maxBytes) {
                    try {
                        await response.body?.cancel();
                    }
                    catch {
                        // Ignore cleanup errors.
                    }
                    throw new Error(`Download exceeds the ${maxBytes}-byte limit.`);
                }
            }
            const reader = response.body?.getReader();
            if (!reader)
                throw new Error("Download response has no body.");
            const filesDir = path.join(this.libraryDir, "files");
            mkdirSync(filesDir, { recursive: true });
            const tempPath = path.join(filesDir, `.tmp.${randomBytes(8).toString("hex")}`);
            let fd = null;
            let closed = false;
            const closeFd = () => {
                if (fd !== null && !closed) {
                    closed = true;
                    try {
                        closeSync(fd);
                    }
                    catch {
                        // Ignore close errors during cleanup.
                    }
                }
            };
            const onStreamAbort = () => {
                void reader.cancel().catch(() => { });
            };
            signal.addEventListener("abort", onStreamAbort, { once: true });
            try {
                fd = openSync(tempPath, "wx");
                let total = 0;
                while (true) {
                    if (signal.aborted)
                        throw timedOut ? timeoutError() : abortDownloadError(callerSignal);
                    const { done, value } = await reader.read();
                    if (done)
                        break;
                    if (!value || value.byteLength === 0)
                        continue;
                    total += value.byteLength;
                    if (total > maxBytes)
                        throw new Error(`Download exceeds the ${maxBytes}-byte limit.`);
                    const buffer = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
                    let offset = 0;
                    while (offset < buffer.length)
                        offset += writeSync(fd, buffer, offset, buffer.length - offset);
                }
                closeFd();
                if (signal.aborted)
                    throw timedOut ? timeoutError() : abortDownloadError(callerSignal);
                if (total === 0)
                    throw new Error("Download response body is empty.");
                return { tempPath, bytes: total, contentType, finalUrl: finalUrl.href };
            }
            catch (error) {
                closeFd();
                try {
                    unlinkSync(tempPath);
                }
                catch {
                    // Temp file may not exist yet.
                }
                try {
                    await reader.cancel();
                }
                catch {
                    // Ignore stream cancellation errors.
                }
                throw error;
            }
            finally {
                signal.removeEventListener("abort", onStreamAbort);
            }
        }
        catch (error) {
            if (timedOut)
                throw timeoutError();
            if (callerSignal?.aborted)
                throw abortDownloadError(callerSignal);
            throw error;
        }
        finally {
            clearTimeout(timer);
            callerSignal?.removeEventListener("abort", onCallerAbort);
        }
    }
    async download(hit, size, url, kind, options = {}) {
        if (kind !== "image" && kind !== "video")
            throw new Error(`Unsupported media kind: ${kind}`);
        const entryId = `${kind}-${hit.id}-${size}`;
        if (!ENTRY_ID_PATTERN.test(entryId))
            throw new Error("Invalid library entry id.");
        validateDownloadUrl(url);
        this.sweepTempFiles();
        const existing = this.loadManifest().entries.find((entry) => entry.entry_id === entryId);
        if (existing && existing.kind === kind && this.isExistingLibraryFile(existing)) {
            let workspacePath;
            if (options.saveToWorkspace === true) {
                const ext = extensionFor(existing.content_type, existing.kind);
                const target = resolveWorkspaceTarget(existing.kind, existing.hit_id, existing.size, ext, options);
                workspacePath = exportToWorkspace({ ...existing, path: path.resolve(existing.path) }, target);
            }
            const storedPath = path.isAbsolute(existing.path) ? path.resolve(existing.path) : path.resolve(this.libraryDir, existing.path);
            return {
                ...existing,
                path: storedPath,
                deduped: true,
                ...(workspacePath !== undefined ? { workspace_path: workspacePath } : {}),
            };
        }
        if (options.saveToWorkspace === true && options.workspacePath !== undefined) {
            resolveWorkspaceTarget(kind, hit.id, size, ".bin", options);
        }
        const maxBytes = kind === "image" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
        const timeoutMs = options.timeoutMs ?? this.timeoutMs;
        const downloaded = await this.downloadToTemp(url, kind, maxBytes, timeoutMs, options.signal);
        let finalPath = null;
        let persisted = false;
        try {
            const ext = extensionFor(downloaded.contentType, kind);
            const target = options.saveToWorkspace === true ? resolveWorkspaceTarget(kind, hit.id, size, ext, options) : null;
            const filesDir = path.join(this.libraryDir, "files");
            mkdirSync(filesDir, { recursive: true });
            finalPath = path.join(filesDir, `${entryId}${ext}`);
            atomicRename(downloaded.tempPath, finalPath);
            const entry = {
                entry_id: entryId,
                hit_id: hit.id,
                kind,
                size,
                path: finalPath,
                bytes: downloaded.bytes,
                content_type: downloaded.contentType,
                source_url: downloaded.finalUrl,
                by: hit.user,
                page_url: hit.pageURL,
                attribution: attribution(hit),
                attribution_notice: attributionNotice(hit),
                downloaded_at: new Date().toISOString(),
            };
            const manifest = this.loadManifest();
            const index = manifest.entries.findIndex((candidate) => candidate.entry_id === entryId);
            if (index >= 0)
                manifest.entries[index] = entry;
            else
                manifest.entries.push(entry);
            this.saveManifest(manifest);
            persisted = true;
            let workspacePath;
            if (target)
                workspacePath = exportToWorkspace(entry, target);
            return { ...entry, deduped: false, ...(workspacePath !== undefined ? { workspace_path: workspacePath } : {}) };
        }
        catch (error) {
            if (!persisted && finalPath !== null) {
                try {
                    unlinkSync(finalPath);
                }
                catch {
                    // File may not have been moved yet.
                }
            }
            try {
                unlinkSync(downloaded.tempPath);
            }
            catch {
                // Temp file was already moved or never existed.
            }
            throw error;
        }
    }
    list() {
        this.sweepTempFiles();
        return this.loadManifest().entries.map((entry) => ({ ...entry }));
    }
    count() {
        this.sweepTempFiles();
        return this.loadManifest().entries.length;
    }
    remove(entryId) {
        if (!ENTRY_ID_PATTERN.test(entryId))
            throw new Error("Invalid library entry_id.");
        this.sweepTempFiles();
        const manifest = this.loadManifest();
        const index = manifest.entries.findIndex((entry) => entry.entry_id === entryId);
        if (index < 0)
            return false;
        const entry = manifest.entries[index];
        const resolved = path.isAbsolute(entry.path) ? path.resolve(entry.path) : path.resolve(this.libraryDir, entry.path);
        if (!isInsideOrEqual(this.libraryDir, resolved) || resolved === this.libraryDir) {
            throw new Error("Library entry path escapes the library directory.");
        }
        if (!this.isConfinedLibraryPath(resolved)) {
            throw new Error("Library entry path escapes the library directory.");
        }
        try {
            unlinkSync(resolved);
        }
        catch (error) {
            if (error.code !== "ENOENT")
                throw error;
        }
        manifest.entries.splice(index, 1);
        this.saveManifest(manifest);
        return true;
    }
}
//# sourceMappingURL=library.js.map