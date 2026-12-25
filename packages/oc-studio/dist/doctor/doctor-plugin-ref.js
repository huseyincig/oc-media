import { pathToFileURL } from "node:url";
/** Returns the `file://` URL for a package root on the target platform. */
export function fileUrlFor(packageRoot, platform) {
    if (platform === process.platform) {
        return pathToFileURL(packageRoot).href.replace(/\\/g, "/");
    }
    const normalized = packageRoot.replace(/\\/g, "/");
    if (normalized.startsWith("//")) {
        const [server = "", ...rest] = normalized.slice(2).split("/");
        return `file://${[server, ...rest].map(encodeURIComponent).join("/")}`;
    }
    const parts = normalized
        .split("/")
        .map((part, index) => (/^[A-Za-z]:$/.test(part) || index === 0 ? part : encodeURIComponent(part)));
    return `file://${normalized.startsWith("/") ? "" : "/"}${parts.join("/")}`;
}
function normalizePluginReference(value) {
    return value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
}
/** True when a plugin reference targets `oc-studio` (including versioned specs like `oc-studio@latest`) or this package root. */
export function isOcStudioPluginReference(raw, packageRoot, platform = process.platform) {
    if (typeof raw !== "string")
        return false;
    const trimmed = raw.trim();
    if (trimmed.length === 0)
        return false;
    const normalized = normalizePluginReference(trimmed);
    if (normalized === "oc-studio" || /^oc-studio@[^\s/]+$/.test(normalized))
        return true;
    const normalizedRoot = normalizePluginReference(packageRoot);
    if (normalizedRoot.length > 0 && normalized === normalizedRoot)
        return true;
    if (/^file:\/\//i.test(trimmed)) {
        const expected = normalizePluginReference(fileUrlFor(packageRoot, platform));
        return expected.length > 0 && normalized.toLowerCase() === expected.toLowerCase();
    }
    return false;
}
//# sourceMappingURL=doctor-plugin-ref.js.map