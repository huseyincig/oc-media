import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { gunzipSync } from "node:zlib";
export const MAX_TAR_ENTRIES = 512;
export const MAX_TAR_BYTES = 150 * 1024 * 1024;
export class TarArchiveError extends Error {
    constructor(message) {
        super(message);
        this.name = "TarArchiveError";
    }
}
function isZeroBlock(block) {
    for (const byte of block)
        if (byte !== 0)
            return false;
    return true;
}
function readHeaderString(block, offset, length) {
    const raw = block.subarray(offset, offset + length);
    const zero = raw.indexOf(0);
    if (zero < 0)
        return raw.toString("utf8");
    for (let index = zero; index < raw.length; index += 1) {
        if (raw[index] !== 0)
            throw new TarArchiveError("Tar header contains embedded NUL bytes.");
    }
    return raw.subarray(0, zero).toString("utf8");
}
function readOctal(block, offset, length) {
    const text = block.subarray(offset, offset + length).toString("ascii").replace(/\0/g, "").trim();
    if (!text)
        return 0;
    if (!/^[0-7]+$/.test(text))
        throw new TarArchiveError("Tar header has an invalid octal field.");
    const value = Number.parseInt(text, 8);
    if (!Number.isSafeInteger(value) || value < 0)
        throw new TarArchiveError("Tar header value is out of range.");
    return value;
}
function hasValidChecksum(block) {
    const stored = readOctal(block, 148, 8);
    let unsigned = 0;
    let signed = 0;
    for (let index = 0; index < 512; index += 1) {
        const byte = index >= 148 && index < 156 ? 0x20 : block[index];
        unsigned += byte;
        signed += byte > 127 ? byte - 256 : byte;
    }
    return stored === unsigned || stored === signed;
}
function parsePaxRecords(data) {
    const pending = {};
    let offset = 0;
    while (offset < data.length) {
        const space = data.indexOf(0x20, offset);
        if (space < 0)
            throw new TarArchiveError("Malformed PAX extended header.");
        const lengthText = data.subarray(offset, space).toString("ascii");
        if (!/^\d+$/.test(lengthText))
            throw new TarArchiveError("Malformed PAX record length.");
        const length = Number(lengthText);
        if (!Number.isSafeInteger(length) || length <= space - offset + 1 || offset + length > data.length) {
            throw new TarArchiveError("Malformed PAX record bounds.");
        }
        const record = data.subarray(space + 1, offset + length);
        if (record[record.length - 1] !== 0x0a)
            throw new TarArchiveError("Malformed PAX record terminator.");
        const body = record.subarray(0, record.length - 1).toString("utf8");
        if (body.includes("\0"))
            throw new TarArchiveError("PAX header contains NUL bytes.");
        const equals = body.indexOf("=");
        if (equals > 0) {
            const key = body.slice(0, equals);
            const value = body.slice(equals + 1);
            if (key === "path")
                pending.path = value;
            if (key === "linkpath")
                pending.linkpath = value;
            if (key === "size") {
                if (!/^\d+$/.test(value))
                    throw new TarArchiveError("PAX size is invalid.");
                const size = Number(value);
                if (!Number.isSafeInteger(size) || size < 0)
                    throw new TarArchiveError("PAX size is out of range.");
                pending.size = size;
            }
        }
        offset += length;
    }
    return pending;
}
function validateTarPath(raw) {
    if (!raw || raw.includes("\0"))
        throw new TarArchiveError("Rejected tar entry with an invalid path.");
    if (raw.startsWith("/") || /^[A-Za-z]:[\\/]/.test(raw) || raw.includes("\\")) {
        throw new TarArchiveError(`Rejected absolute or unsafe tar path "${raw}".`);
    }
    const segments = raw.split("/").filter((segment) => segment.length > 0 && segment !== ".");
    if (segments.length === 0 || segments.some((segment) => segment === "..")) {
        throw new TarArchiveError(`Rejected tar path traversal "${raw}".`);
    }
    return segments;
}
function validateSymlinkTarget(segments, rawTarget) {
    if (!rawTarget || rawTarget.includes("\0")) {
        throw new TarArchiveError("Rejected tar symlink with an invalid target.");
    }
    if (rawTarget.includes("\\") || rawTarget.startsWith("/") || /^[A-Za-z]:/.test(rawTarget)) {
        throw new TarArchiveError(`Rejected absolute or unsafe tar symlink target "${rawTarget}".`);
    }
    const parent = posix.dirname(segments.join("/"));
    const resolved = posix.normalize(posix.join(parent === "." ? "" : parent, rawTarget));
    if (resolved === ".." || resolved.startsWith("../") || resolved.startsWith("/")) {
        throw new TarArchiveError(`Rejected escaping tar symlink "${segments.join("/")}" -> "${rawTarget}".`);
    }
    return rawTarget;
}
/** Safely extracts a gzip-compressed USTAR/PAX tar archive into an existing staging directory. */
export function extractSafeTarGz(archive, stageDir) {
    let tar;
    try {
        tar = gunzipSync(archive, { maxOutputLength: MAX_TAR_BYTES });
    }
    catch (error) {
        throw new TarArchiveError(`Unable to decompress tar.gz archive: ${error instanceof Error ? error.message : String(error)}`);
    }
    let offset = 0;
    let entryCount = 0;
    let writtenBytes = 0;
    let pending = {};
    const seen = new Set();
    const symlinks = [];
    while (offset + 512 <= tar.length) {
        const block = tar.subarray(offset, offset + 512);
        if (isZeroBlock(block))
            break;
        if (!hasValidChecksum(block))
            throw new TarArchiveError("Tar header checksum mismatch.");
        const typeByte = block[156] === 0 ? 0x30 : block[156];
        const type = String.fromCharCode(typeByte);
        const headerName = readHeaderString(block, 0, 100);
        const headerPrefix = readHeaderString(block, 345, 155);
        const headerPath = headerPrefix ? `${headerPrefix}/${headerName}` : headerName;
        const headerSize = readOctal(block, 124, 12);
        if (headerSize > MAX_TAR_BYTES)
            throw new TarArchiveError("Tar entry exceeds the uncompressed size limit.");
        const dataStart = offset + 512;
        if (dataStart + headerSize > tar.length)
            throw new TarArchiveError("Tar archive entry is truncated.");
        if (type === "x" || type === "g") {
            const pax = parsePaxRecords(tar.subarray(dataStart, dataStart + headerSize));
            if (type === "x")
                pending = { ...pending, ...pax };
            offset = dataStart + Math.ceil(headerSize / 512) * 512;
            continue;
        }
        if (type === "L") {
            const rawName = tar.subarray(dataStart, dataStart + headerSize).toString("utf8");
            const zero = rawName.indexOf("\0");
            const value = zero < 0 ? rawName : rawName.slice(0, zero);
            if (zero >= 0 && rawName.slice(zero).replace(/\0/g, "").length > 0) {
                throw new TarArchiveError("GNU longname header contains invalid bytes.");
            }
            pending.path = value;
            offset = dataStart + Math.ceil(headerSize / 512) * 512;
            continue;
        }
        if (type === "1") {
            throw new TarArchiveError("Rejected tar hardlink entry.");
        }
        if (type === "3" || type === "4" || type === "6") {
            throw new TarArchiveError("Rejected tar device or FIFO entry.");
        }
        if (type !== "0" && type !== "2" && type !== "5") {
            throw new TarArchiveError(`Rejected unsupported tar entry type "${type}".`);
        }
        entryCount += 1;
        if (entryCount > MAX_TAR_ENTRIES)
            throw new TarArchiveError(`Tar archive exceeds ${MAX_TAR_ENTRIES} entries.`);
        const entrySize = pending.size ?? headerSize;
        if (!Number.isSafeInteger(entrySize) || entrySize < 0 || entrySize > MAX_TAR_BYTES) {
            throw new TarArchiveError("Tar entry size is out of range.");
        }
        if (dataStart + entrySize > tar.length)
            throw new TarArchiveError("Tar archive entry data is truncated.");
        const segments = validateTarPath(pending.path ?? headerPath);
        const normalized = segments.join("/");
        if (seen.has(normalized))
            throw new TarArchiveError(`Rejected duplicate tar entry "${normalized}".`);
        seen.add(normalized);
        if (type === "2") {
            const rawTarget = pending.linkpath ?? readHeaderString(block, 157, 100);
            symlinks.push({ segments, target: validateSymlinkTarget(segments, rawTarget) });
        }
        else if (type === "0") {
            writtenBytes += entrySize;
            if (writtenBytes > MAX_TAR_BYTES)
                throw new TarArchiveError("Tar archive exceeds the uncompressed byte limit.");
            const target = join(stageDir, ...segments);
            mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
            const mode = (readOctal(block, 100, 8) & 0o111) !== 0 ? 0o755 : 0o644;
            writeFileSync(target, tar.subarray(dataStart, dataStart + entrySize), { mode, flag: "wx" });
            chmodSync(target, mode);
        }
        pending = {};
        offset = dataStart + Math.ceil(entrySize / 512) * 512;
    }
    symlinks.sort((a, b) => b.segments.length - a.segments.length);
    for (const link of symlinks) {
        const linkPath = join(stageDir, ...link.segments);
        try {
            mkdirSync(dirname(linkPath), { recursive: true, mode: 0o755 });
            symlinkSync(link.target, linkPath);
        }
        catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new TarArchiveError(`Unable to create tar symlink "${link.segments.join("/")}": ${detail}`);
        }
    }
}
//# sourceMappingURL=doctor-tar.js.map