import { closeSync, constants, fstatSync, openSync, readSync, statSync } from "node:fs";
import { resolveWorkspacePath } from "./workspace-assets.js";
const MAX_BRAND_KIT_BYTES = 64 * 1024;
const BRAND_KIT_PATH = "brand/brand-kit.json";
const BRAND_VOICE_PATH = "brand/brand-voice.md";
const BRAND_PROFILE_PATH = "brand/profile.md";
const BRAND_COLOR_PATTERN = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?)\([0-9.,%\s/]+\))$/i;
const NAMED_COLORS = new Set("black white red green blue yellow orange purple pink gray grey brown cyan magenta navy teal lime gold silver maroon olive aqua fuchsia".split(" "));
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function workspaceFile(workspaceDir, relativePath) {
    const resolved = resolveWorkspacePath(workspaceDir, relativePath);
    if (resolved === undefined)
        return undefined;
    try {
        return statSync(resolved).isFile() ? resolved : undefined;
    }
    catch {
        return undefined;
    }
}
/** Reads a whole UTF-8 file, or nothing when it exceeds `maxBytes`. */
export function readCappedText(filePath, maxBytes) {
    let fd;
    try {
        const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
        fd = openSync(filePath, flags);
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > maxBytes)
            return undefined;
        const buffer = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < buffer.length) {
            const bytes = readSync(fd, buffer, offset, buffer.length - offset, null);
            if (bytes <= 0)
                break;
            offset += bytes;
        }
        return buffer.subarray(0, offset).toString("utf8");
    }
    catch {
        return undefined;
    }
    finally {
        if (fd !== undefined) {
            try {
                closeSync(fd);
            }
            catch { /* Best-effort close only. */ }
        }
    }
}
function collectBrandColors(value, output, seen, depth = 0) {
    if (output.length >= 6 || depth > 4)
        return;
    if (typeof value === "string") {
        const candidate = value.trim();
        if (candidate.length > 0 && candidate.length <= 40 &&
            (BRAND_COLOR_PATTERN.test(candidate) || NAMED_COLORS.has(candidate.toLowerCase())) &&
            !seen.has(candidate)) {
            seen.add(candidate);
            output.push(candidate);
        }
        return;
    }
    if (Array.isArray(value)) {
        for (const item of value)
            collectBrandColors(item, output, seen, depth + 1);
        return;
    }
    if (!isRecord(value))
        return;
    const keys = ["hex", "value", "color"];
    if (keys.some((key) => key in value)) {
        for (const key of keys)
            collectBrandColors(value[key], output, seen, depth + 1);
        return;
    }
    for (const item of Object.values(value))
        collectBrandColors(item, output, seen, depth + 1);
}
/** Brand kit presence and summary for the Studio state view. */
export function brandSummaryFor(workspaceDir) {
    const summary = { hasKit: false, hasVoice: false };
    if (workspaceFile(workspaceDir, BRAND_PROFILE_PATH)) {
        summary.hasProfile = true;
        summary.profilePath = BRAND_PROFILE_PATH;
    }
    if (workspaceFile(workspaceDir, BRAND_VOICE_PATH)) {
        summary.hasVoice = true;
        summary.voicePath = BRAND_VOICE_PATH;
    }
    const kitPath = workspaceFile(workspaceDir, BRAND_KIT_PATH);
    if (!kitPath)
        return summary;
    summary.hasKit = true;
    summary.kitPath = BRAND_KIT_PATH;
    const text = readCappedText(kitPath, MAX_BRAND_KIT_BYTES);
    if (text === undefined)
        return summary;
    try {
        const parsed = JSON.parse(text);
        if (!isRecord(parsed))
            return summary;
        const name = [parsed.client, parsed.name, parsed.brandName].find((entry) => typeof entry === "string" && entry.trim().length > 0);
        if (name !== undefined)
            summary.brandName = name.trim();
        const colors = [];
        const seen = new Set();
        for (const key of ["colors", "palette", "colorPalette"]) {
            collectBrandColors(parsed[key], colors, seen);
            if (colors.length >= 6)
                break;
        }
        if (colors.length > 0)
            summary.colors = colors;
    }
    catch {
        // Invalid or oversized brand kits degrade to a presence-only summary.
    }
    return summary;
}
//# sourceMappingURL=brand-summary.js.map