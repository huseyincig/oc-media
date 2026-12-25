import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, } from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { inflateRawSync } from "node:zlib";
/** Verified SHA-256 digests for the official xinntao/Real-ESRGAN v0.2.5.0 archives. */
export const REALESRGAN_RELEASE_SHA256 = {
    win32: "abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d",
    darwin: "e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a",
    linux: "e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96",
};
export const MAX_REALESRGAN_DOWNLOAD_BYTES = 128 * 1024 * 1024;
export const MAX_REALESRGAN_ENTRIES = 100;
export const MAX_REALESRGAN_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const MAX_EOCD_COMMENT_BYTES = 65_557;
const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const ZIP64_16 = 0xffff;
const ZIP64_32 = 0xffffffff;
const UNIX_TYPE_MASK = 0o170000;
export class RealesrganArchiveError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "RealesrganArchiveError";
        this.code = code;
    }
}
function archiveFailure(code, message) {
    throw new RealesrganArchiveError(code, message);
}
const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
function tooLarge(maxBytes) {
    archiveFailure("too-large", `Real-ESRGAN archive exceeds the ${maxBytes}-byte download limit.`);
}
/** Downloads an archive with a strict byte cap enforced from headers and streamed chunks. */
export async function downloadRealesrganZip(fetchImpl, url, options) {
    const maxBytes = options.maxBytes ?? MAX_REALESRGAN_DOWNLOAD_BYTES;
    const controller = options.controller;
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok)
        archiveFailure("http-error", `Real-ESRGAN download failed with HTTP ${response.status}.`);
    const header = response.headers?.get?.("content-length");
    if (header !== null && header !== undefined && header.trim().length > 0) {
        const declared = Number(header);
        if (Number.isFinite(declared) && declared > maxBytes) {
            controller.abort();
            try {
                await response.body?.cancel();
            }
            catch { /* body cancellation is best effort */ }
            tooLarge(maxBytes);
        }
    }
    if (response.body && typeof response.body.getReader === "function") {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            for (;;) {
                const chunk = await reader.read();
                if (chunk.done)
                    break;
                if (!chunk.value)
                    continue;
                total += chunk.value.byteLength;
                if (total > maxBytes) {
                    controller.abort();
                    try {
                        await reader.cancel();
                    }
                    catch { /* stream cancellation is best effort */ }
                    tooLarge(maxBytes);
                }
                chunks.push(Buffer.from(chunk.value));
            }
        }
        finally {
            try {
                reader.releaseLock();
            }
            catch { /* lock already released */ }
        }
        return Buffer.concat(chunks, total);
    }
    const fallback = Buffer.from(await response.arrayBuffer());
    if (fallback.byteLength > maxBytes) {
        controller.abort();
        tooLarge(maxBytes);
    }
    return fallback;
}
function readU16(zip, offset) {
    if (offset < 0 || offset + 2 > zip.length)
        archiveFailure("invalid-archive", "Real-ESRGAN archive is truncated.");
    return zip.readUInt16LE(offset);
}
function readU32(zip, offset) {
    if (offset < 0 || offset + 4 > zip.length)
        archiveFailure("invalid-archive", "Real-ESRGAN archive is truncated.");
    return zip.readUInt32LE(offset);
}
function unsafeEntry(name, reason) {
    archiveFailure("invalid-archive", `Rejected unsafe Real-ESRGAN archive entry "${name}" (${reason}).`);
}
function validateEntryName(name) {
    if (name.length === 0)
        unsafeEntry(name, "empty name");
    if (/[\x00-\x1f]/.test(name))
        unsafeEntry(name, "control characters");
    if (name.includes(":"))
        unsafeEntry(name, "drive letter or NTFS stream");
    if (name.startsWith("/") || name.startsWith("\\"))
        unsafeEntry(name, "absolute path");
    const trailingSlash = /[\\/]$/.test(name);
    const rawSegments = name.split(/[\\/]/);
    const segments = [];
    for (let index = 0; index < rawSegments.length; index += 1) {
        const segment = rawSegments[index];
        if (segment.length === 0) {
            if (trailingSlash && index === rawSegments.length - 1)
                continue;
            unsafeEntry(name, "path traversal");
        }
        if (segment === "." || segment === "..")
            unsafeEntry(name, "path traversal");
        const stripped = segment.replace(/[. ]+$/g, "");
        if (stripped.length === 0 || stripped === "." || stripped === "..") {
            unsafeEntry(name, "path traversal");
        }
        segments.push(segment);
    }
    if (segments.length === 0)
        unsafeEntry(name, "path traversal");
    return segments;
}
function findEocdOffset(zip) {
    if (zip.length < 22) {
        archiveFailure("invalid-archive", "Downloaded Real-ESRGAN archive is not a valid ZIP file.");
    }
    const minimum = Math.max(0, zip.length - MAX_EOCD_COMMENT_BYTES);
    for (let offset = zip.length - 22; offset >= minimum; offset -= 1) {
        if (zip.readUInt32LE(offset) === EOCD_SIG) {
            if (offset + 22 + zip.readUInt16LE(offset + 20) === zip.length)
                return offset;
        }
    }
    archiveFailure("invalid-archive", "Downloaded Real-ESRGAN archive is not a valid ZIP file.");
}
function parseAndValidateZip(zip) {
    const eocdOffset = findEocdOffset(zip);
    const disk = readU16(zip, eocdOffset + 4), directoryDisk = readU16(zip, eocdOffset + 6);
    const entriesOnDisk = readU16(zip, eocdOffset + 8), totalEntries = readU16(zip, eocdOffset + 10);
    const directorySize = readU32(zip, eocdOffset + 12), directoryOffset = readU32(zip, eocdOffset + 16);
    if (disk !== 0 || directoryDisk !== 0) {
        archiveFailure("invalid-archive", "Rejected multi-disk Real-ESRGAN ZIP archive.");
    }
    if ([entriesOnDisk, totalEntries].includes(ZIP64_16) ||
        [directorySize, directoryOffset].includes(ZIP64_32)) {
        archiveFailure("invalid-archive", "Rejected ZIP64 Real-ESRGAN archive (not supported).");
    }
    if (entriesOnDisk !== totalEntries) {
        archiveFailure("invalid-archive", "Rejected inconsistent Real-ESRGAN ZIP directory counts.");
    }
    if (directoryOffset > eocdOffset || directoryOffset + directorySize !== eocdOffset) {
        archiveFailure("invalid-archive", "Rejected invalid Real-ESRGAN ZIP directory bounds.");
    }
    if (totalEntries === 0 || totalEntries > MAX_REALESRGAN_ENTRIES) {
        archiveFailure("invalid-archive", `Rejected Real-ESRGAN ZIP with ${totalEntries} entries.`);
    }
    const entries = [];
    const seenNames = new Set();
    let totalUncompressed = 0;
    let offset = directoryOffset;
    for (let index = 0; index < totalEntries; index += 1) {
        if (offset + 46 > eocdOffset || readU32(zip, offset) !== CENTRAL_SIG) {
            archiveFailure("invalid-archive", "Invalid Real-ESRGAN ZIP central directory entry.");
        }
        const flags = readU16(zip, offset + 8), method = readU16(zip, offset + 10);
        const compressedSize = readU32(zip, offset + 20), uncompressedSize = readU32(zip, offset + 24);
        const nameLength = readU16(zip, offset + 28), extraLength = readU16(zip, offset + 30);
        const commentLength = readU16(zip, offset + 32), externalAttributes = readU32(zip, offset + 38);
        const localOffset = readU32(zip, offset + 42);
        const nameStart = offset + 46, nameEnd = nameStart + nameLength;
        const nextOffset = nameEnd + extraLength + commentLength;
        if (nextOffset > eocdOffset) {
            archiveFailure("invalid-archive", "Truncated Real-ESRGAN ZIP central directory entry.");
        }
        const nameBytes = zip.subarray(nameStart, nameEnd);
        const name = nameBytes.toString("utf8");
        offset = nextOffset;
        if ((flags & 0x0001) !== 0)
            unsafeEntry(name, "encrypted entries are not supported");
        if (method !== 0 && method !== 8) {
            unsafeEntry(name, `unsupported compression method ${method}`);
        }
        if ([compressedSize, uncompressedSize, localOffset].includes(ZIP64_32)) {
            archiveFailure("invalid-archive", "Rejected ZIP64 Real-ESRGAN archive entry.");
        }
        const fileType = (externalAttributes >>> 16) & UNIX_TYPE_MASK;
        if (fileType !== 0 && fileType !== 0o100000 && fileType !== 0o040000) {
            unsafeEntry(name, `${fileType === 0o120000 ? "symlink" : "special file"} entries are not allowed`);
        }
        const segments = validateEntryName(name);
        const normalized = segments.join("/").toLowerCase();
        if (seenNames.has(normalized))
            unsafeEntry(name, "duplicate normalized entry name");
        seenNames.add(normalized);
        const isDirectory = fileType === 0o040000 || /[\\/]$/.test(name);
        if (localOffset + 30 > eocdOffset || readU32(zip, localOffset) !== LOCAL_SIG) {
            archiveFailure("invalid-archive", `Missing local header for Real-ESRGAN entry "${name}".`);
        }
        const localFlags = readU16(zip, localOffset + 6), localMethod = readU16(zip, localOffset + 8);
        const localCompressed = readU32(zip, localOffset + 18), localUncompressed = readU32(zip, localOffset + 22);
        const localNameLength = readU16(zip, localOffset + 26), localExtraLength = readU16(zip, localOffset + 28);
        if ([localCompressed, localUncompressed].includes(ZIP64_32)) {
            archiveFailure("invalid-archive", "Rejected ZIP64 Real-ESRGAN local header.");
        }
        const localNameStart = localOffset + 30, localNameEnd = localNameStart + localNameLength;
        const dataStart = localNameEnd + localExtraLength;
        if (dataStart > zip.length) {
            archiveFailure("invalid-archive", `Truncated local header for Real-ESRGAN entry "${name}".`);
        }
        const localNameBytes = zip.subarray(localNameStart, localNameEnd);
        if (localNameBytes.toString("utf8") !== name || !localNameBytes.equals(nameBytes)) {
            unsafeEntry(name, "local header name mismatch");
        }
        if ((localFlags & 0x0001) !== 0)
            unsafeEntry(name, "encrypted entries are not supported");
        if (localMethod !== method)
            unsafeEntry(name, "local header compression method mismatch");
        const hasDataDescriptor = (localFlags & 0x0008) !== 0;
        const sizesMatch = hasDataDescriptor
            ? (localCompressed === 0 || localCompressed === compressedSize) &&
                (localUncompressed === 0 || localUncompressed === uncompressedSize)
            : localCompressed === compressedSize && localUncompressed === uncompressedSize;
        if (!sizesMatch)
            unsafeEntry(name, "local header size mismatch");
        if (method === 0 && compressedSize !== uncompressedSize) {
            archiveFailure("invalid-archive", `Stored Real-ESRGAN entry "${name}" has mismatched sizes.`);
        }
        const dataEnd = dataStart + compressedSize;
        if (dataStart > directoryOffset || dataEnd > directoryOffset) {
            unsafeEntry(name, "entry data overlaps the central directory");
        }
        totalUncompressed += uncompressedSize;
        if (!Number.isSafeInteger(totalUncompressed) ||
            totalUncompressed > MAX_REALESRGAN_UNCOMPRESSED_BYTES) {
            archiveFailure("invalid-archive", "Rejected Real-ESRGAN archive exceeding uncompressed size limit.");
        }
        entries.push({
            name, segments, method, compressedSize, uncompressedSize, dataStart, isDirectory,
        });
    }
    if (offset !== eocdOffset) {
        archiveFailure("invalid-archive", "Rejected Real-ESRGAN ZIP directory with trailing data.");
    }
    return entries;
}
function pathIsInside(parent, child) {
    const rel = relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
function canonicalizeDarwinSystemRoot(targetPath) {
    if (process.platform !== "darwin")
        return targetPath;
    if (targetPath === "/var" || targetPath.startsWith("/var/"))
        return `/private${targetPath}`;
    if (targetPath === "/tmp" || targetPath.startsWith("/tmp/"))
        return `/private${targetPath}`;
    return targetPath;
}
function assertNoSymlinkAncestors(targetPath) {
    const absolute = canonicalizeDarwinSystemRoot(resolve(targetPath));
    const root = parse(absolute).root;
    const inspect = (candidate) => {
        try {
            if (lstatSync(candidate).isSymbolicLink()) {
                archiveFailure("invalid-archive", `Refusing symlinked Real-ESRGAN install path: ${candidate}.`);
            }
        }
        catch (error) {
            if (error instanceof RealesrganArchiveError)
                throw error;
            if (error.code !== "ENOENT")
                throw error;
        }
    };
    inspect(root);
    let current = root;
    for (const part of absolute.slice(root.length).split(sep).filter((entry) => entry.length > 0)) {
        current = join(current, part);
        inspect(current);
    }
}
function extractEntries(zip, entries, destDir, options = {}) {
    const stagePrefix = options.stagePrefix ?? ".oc-realesrgan-stage-";
    const backupPrefix = options.backupPrefix ?? ".oc-realesrgan-backup-";
    const resolvedDest = canonicalizeDarwinSystemRoot(resolve(destDir));
    const parentDir = dirname(resolvedDest);
    assertNoSymlinkAncestors(parentDir);
    mkdirSync(parentDir, { recursive: true, mode: 0o755 });
    assertNoSymlinkAncestors(resolvedDest);
    const stageDir = mkdtempSync(join(parentDir, stagePrefix));
    try {
        chmodSync(stageDir, 0o700);
        let extractedBytes = 0;
        for (const entry of entries) {
            const targetPath = resolve(stageDir, ...entry.segments);
            if (!pathIsInside(stageDir, targetPath) || targetPath === resolve(stageDir)) {
                unsafeEntry(entry.name, "path traversal");
            }
            if (entry.isDirectory) {
                mkdirSync(targetPath, { recursive: true, mode: 0o755 });
                continue;
            }
            const compressed = zip.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
            const remainingBudget = MAX_REALESRGAN_UNCOMPRESSED_BYTES - extractedBytes;
            let output;
            if (entry.method === 0) {
                output = Buffer.from(compressed);
            }
            else {
                try {
                    output = inflateRawSync(compressed, { maxOutputLength: remainingBudget });
                }
                catch (error) {
                    archiveFailure("invalid-archive", `Failed to decompress "${entry.name}": ${error instanceof Error ? error.message : String(error)}`);
                }
            }
            if (output.byteLength !== entry.uncompressedSize) {
                archiveFailure("invalid-archive", `Entry "${entry.name}" decompressed to an unexpected size.`);
            }
            extractedBytes += output.byteLength;
            if (extractedBytes > MAX_REALESRGAN_UNCOMPRESSED_BYTES) {
                archiveFailure("invalid-archive", "Rejected Real-ESRGAN archive exceeding uncompressed size limit.");
            }
            mkdirSync(dirname(targetPath), { recursive: true, mode: 0o755 });
            writeFileSync(targetPath, output, { mode: 0o644, flag: "wx" });
        }
        options.validateStage?.(stageDir);
        assertNoSymlinkAncestors(resolvedDest);
        let replacesExisting = false;
        try {
            const existing = lstatSync(resolvedDest);
            if (existing.isSymbolicLink()) {
                archiveFailure("invalid-archive", `Refusing to replace symlinked path: ${resolvedDest}.`);
            }
            if (!existing.isDirectory()) {
                archiveFailure("invalid-archive", `Install destination is not a directory: ${resolvedDest}.`);
            }
            replacesExisting = true;
        }
        catch (error) {
            if (error instanceof RealesrganArchiveError)
                throw error;
            if (error.code !== "ENOENT")
                throw error;
        }
        let backupDir;
        if (replacesExisting) {
            backupDir = `${resolvedDest}${backupPrefix}${process.pid}-${randomBytes(6).toString("hex")}`;
            renameSync(resolvedDest, backupDir);
        }
        try {
            renameSync(stageDir, resolvedDest);
        }
        catch (error) {
            if (backupDir !== undefined) {
                try {
                    renameSync(backupDir, resolvedDest);
                    backupDir = undefined;
                }
                catch {
                    // Keep the backup for manual recovery if restoration fails.
                }
            }
            throw error;
        }
        if (backupDir !== undefined) {
            try {
                rmSync(backupDir, { recursive: true, force: true });
            }
            catch {
                // Removing the old install is best-effort after the swap succeeds.
            }
        }
    }
    finally {
        try {
            rmSync(stageDir, { recursive: true, force: true });
        }
        catch { /* cleanup best effort */ }
    }
}
function validateRealesrganStage(stageDir, platform) {
    const binaryName = platform === "win32" ? "realesrgan-ncnn-vulkan.exe" : "realesrgan-ncnn-vulkan";
    const binaryPath = join(stageDir, binaryName), paramPath = join(stageDir, "models", "realesrgan-x4plus.param");
    let binaryIsFile = false, paramIsFile = false;
    try {
        binaryIsFile = lstatSync(binaryPath).isFile();
    }
    catch {
        binaryIsFile = false;
    }
    try {
        paramIsFile = lstatSync(paramPath).isFile();
    }
    catch {
        paramIsFile = false;
    }
    if (!binaryIsFile) {
        archiveFailure("invalid-archive", `Downloaded Real-ESRGAN archive is missing ${binaryName}.`);
    }
    if (!paramIsFile) {
        archiveFailure("invalid-archive", "Downloaded Real-ESRGAN archive is missing models/realesrgan-x4plus.param.");
    }
}
/** Safely validates and extracts any ZIP archive using staging, bounds, and zip-slip checks. */
export function extractSafeZipArchive(zip, destDir, options = {}) {
    extractEntries(zip, parseAndValidateZip(zip), destDir, options);
}
/**
 * Verifies the pinned SHA-256 digest before validating and extracting the ZIP.
 * The optional digest is for internal unit tests only; production callers always
 * pass the platform digest from {@link REALESRGAN_RELEASE_SHA256}.
 */
export function verifyAndExtractRealesrganZip(zip, destDir, platform, expectedSha256) {
    const expected = expectedSha256 ?? REALESRGAN_RELEASE_SHA256[platform];
    if (!expected)
        archiveFailure("hash-mismatch", `No pinned SHA-256 digest for ${platform}.`);
    const actual = sha256Hex(zip);
    if (actual.toLowerCase() !== expected.toLowerCase()) {
        archiveFailure("hash-mismatch", `Real-ESRGAN archive SHA-256 mismatch (expected ${expected}, got ${actual}).`);
    }
    extractEntries(zip, parseAndValidateZip(zip), destDir, {
        validateStage: (stageDir) => validateRealesrganStage(stageDir, platform),
    });
}
//# sourceMappingURL=doctor-realesrgan-zip.js.map