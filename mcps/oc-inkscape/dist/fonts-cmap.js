/** Cross-platform font discovery plus glyph coverage checks over parsed sfnt/ttcf metadata. */
import { readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";
import { parseFontFile } from "./font-sfnt.js";
export { parseFontBuffer, parseFontFile } from "./font-sfnt.js";
/** German mandatory set incl. uppercase Eszett `ẞ` (U+1E9E), en dash and NBSP. */
export const GERMAN_REQUIRED_CHARS = "äöüÄÖÜßẞ„“€–\u00A0";
/** Turkish distinct dotted/dotless I set with full uppercase/lowercase coverage. */
export const TURKISH_REQUIRED_CHARS = "ğüşöçıİĞÜŞÖÇ";
/** Combined German + Turkish + common pan-European diacritics, guillemets and typography. */
export const LATIN_EXT_REQUIRED_CHARS = "äöüÄÖÜßẞ„“€–\u00A0ğüşöçıİĞÜŞÖÇéèêëàâçñôîïåøæœžščłÅØÆŒŽŠČŁ«»";
export const NAMED_GLYPH_SETS = {
    german: GERMAN_REQUIRED_CHARS, turkish: TURKISH_REQUIRED_CHARS, latin_ext: LATIN_EXT_REQUIRED_CHARS,
};
const MAX_CMAP_RANGES = 65536;
function formatFromExtension(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".otf")
        return "opentype";
    if (ext === ".ttc")
        return "collection";
    return "truetype";
}
function collectFontFiles(dir, out, visited, depth) {
    let realDir;
    try {
        realDir = realpathSync(dir);
    }
    catch {
        return;
    }
    if (visited.has(realDir))
        return;
    visited.add(realDir);
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        let isDir = entry.isDirectory(), isFile = entry.isFile();
        if (entry.isSymbolicLink()) {
            try {
                const info = statSync(full);
                isDir = info.isDirectory();
                isFile = info.isFile();
            }
            catch {
                continue;
            }
        }
        if (isDir) {
            if (depth < 8)
                collectFontFiles(full, out, visited, depth + 1);
        }
        else if (isFile && /\.(?:ttf|otf|ttc)$/i.test(entry.name))
            out.push(full);
    }
}
function systemFontDirs() {
    const home = homedir();
    if (process.platform === "win32") {
        const windir = process.env.WINDIR ?? process.env.SystemRoot ?? "C:\\Windows";
        const local = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
        return [path.join(windir, "Fonts"), path.join(local, "Microsoft", "Windows", "Fonts")];
    }
    if (process.platform === "darwin")
        return ["/Library/Fonts", "/System/Library/Fonts", path.join(home, "Library", "Fonts")];
    const dirs = ["/usr/share/fonts", "/usr/local/share/fonts", path.join(home, ".fonts"), path.join(home, ".local", "share", "fonts")];
    const xdgDataHome = process.env.XDG_DATA_HOME?.trim();
    if (xdgDataHome) {
        const expanded = xdgDataHome === "~" ? home : xdgDataHome.startsWith("~/") ? path.join(home, xdgDataHome.slice(2)) : xdgDataHome;
        const xdgFonts = path.join(expanded, "fonts");
        if (!dirs.includes(xdgFonts))
            dirs.push(xdgFonts);
    }
    return dirs;
}
function errorRecord(filePath, error) {
    return {
        path: filePath, filePath, fileName: path.basename(filePath), format: formatFromExtension(filePath),
        family: null, subfamily: null, fullName: null, postScriptName: null, glyphCount: 0, ranges: [], faces: [],
        sizeBytes: 0, error: error instanceof Error ? error.message : String(error),
    };
}
export const FONT_DISCOVERY_CACHE_TTL_MS = 10_000;
const fontDiscoveryCache = new Map();
function systemFontSignature(dirs) {
    const watched = new Set();
    for (const dir of dirs) {
        const resolved = path.resolve(dir);
        watched.add(resolved);
        watched.add(path.join(resolved, "oc-studio"));
    }
    return [...watched].sort().map((dir) => {
        try {
            const info = statSync(dir);
            return `${dir}:${info.mtimeMs}`;
        }
        catch {
            return `${dir}:-`;
        }
    }).join("|");
}
/** Discover installed fonts, scanning `extraDirs` first (tests/custom collections). */
export function discoverSystemFonts(extraDirs = [], forceRefresh = false) {
    const refresh = typeof forceRefresh === "boolean" ? forceRefresh : forceRefresh?.forceRefresh === true;
    const extras = typeof extraDirs === "string" ? [extraDirs] : extraDirs;
    const dirs = [...extras, ...systemFontDirs()].filter((dir) => typeof dir === "string" && dir.trim().length > 0);
    const cacheKey = [...new Set(dirs.map((dir) => path.resolve(dir)))].sort().join("\0");
    const cached = refresh ? undefined : fontDiscoveryCache.get(cacheKey);
    const signature = systemFontSignature(dirs);
    if (cached && cached.signature === signature && Date.now() - cached.cachedAt < FONT_DISCOVERY_CACHE_TTL_MS)
        return cached.records.slice();
    const files = [], visitedDirs = new Set();
    for (const dir of dirs)
        collectFontFiles(dir, files, visitedDirs, 0);
    const seenFiles = new Set(), records = [];
    for (const filePath of files) {
        let key = path.resolve(filePath);
        try {
            key = realpathSync(filePath);
        }
        catch { /* use resolved path */ }
        if (seenFiles.has(key))
            continue;
        seenFiles.add(key);
        try {
            records.push(parseFontFile(filePath));
        }
        catch (error) {
            records.push(errorRecord(filePath, error));
        }
    }
    fontDiscoveryCache.set(cacheKey, { records: records.slice(), cachedAt: Date.now(), signature });
    return records;
}
function mergeRanges(input) {
    if (input.length === 0)
        return [];
    const sorted = input.map((range) => ({ start: range.start, end: range.end })).sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const range of sorted) {
        const last = merged[merged.length - 1];
        if (last && range.start <= last.end + 1) {
            if (range.end > last.end)
                last.end = range.end;
        }
        else {
            if (merged.length >= MAX_CMAP_RANGES)
                break;
            merged.push(range);
        }
    }
    return merged;
}
function fontRanges(font) {
    if (font.faces && font.faces.length > 0)
        return mergeRanges(font.faces.flatMap((face) => face.ranges));
    return mergeRanges(font.ranges ?? []);
}
function rangesContain(ranges, codePoint) {
    let low = 0, high = ranges.length - 1;
    while (low <= high) {
        const mid = (low + high) >> 1, range = ranges[mid];
        if (codePoint < range.start)
            high = mid - 1;
        else if (codePoint > range.end)
            low = mid + 1;
        else
            return true;
    }
    return false;
}
/** Check whether a parsed font covers a named glyph set or literal text. */
export function checkGlyphCoverage(font, textOrSet) {
    const text = Object.prototype.hasOwnProperty.call(NAMED_GLYPH_SETS, textOrSet) ? NAMED_GLYPH_SETS[textOrSet] : textOrSet;
    const uniqueChars = Array.from(new Set(Array.from(text))), ranges = fontRanges(font);
    const missing = [], missingCodePoints = [];
    for (const char of uniqueChars) {
        const codePoint = char.codePointAt(0) ?? 0;
        if (!rangesContain(ranges, codePoint)) {
            missing.push(char);
            missingCodePoints.push(codePoint);
        }
    }
    const total = uniqueChars.length, covered = total - missing.length, coverage = total === 0 ? 1 : covered / total;
    return {
        text, total, covered, missing, missingCodePoints, coverage,
        complete: missing.length === 0, ok: missing.length === 0, fontPath: font.path, fontFamily: font.family,
    };
}
/** Find the first font file matching a family list entry, full name or PostScript name. */
export function findFontFamily(fonts, familyName) {
    const needles = familyName.split(",").map((part) => part.trim().replace(/^["']+|["']+$/g, "").trim().toLowerCase()).filter((part) => part.length > 0);
    for (const needle of needles) {
        for (const font of fonts) {
            const names = [font.family, font.fullName, font.postScriptName, ...(font.faces ?? []).flatMap((face) => [face.family, face.fullName, face.postScriptName])];
            for (const name of names)
                if (typeof name === "string" && name.trim().toLowerCase() === needle)
                    return font;
        }
    }
    return undefined;
}
//# sourceMappingURL=fonts-cmap.js.map