import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, sep } from "node:path";
import { extractClaimedPaths } from "./delegation-receipt.js";
import { realpathOrUndefined } from "./path-containment.js";
import { UNSAFE_CHARS } from "./result-excerpt.js";
import { classifyAssetPath } from "./workspace-assets.js";
const MAX_READ_BYTES = 32 * 1024;
const MAX_EXCERPT_CHARS = 4_000;
const MAX_TITLE_CHARS = 160;
const MAX_MEDIA_PATHS = 6;
const RECOMMENDATION = /^#{2}\s+(?:\*\*)?(?:\d+[.)]\s*)?(?:recommendation|öner[iİ])(?=$|[\s:*(—–-])/i;
const MARKDOWN_LINK = /\]\(\s*(?:<([^<>\n]+)>|([^()\s]+))(?:\s+"[^"\n]*")?\s*\)/g;
function cap(text, max) {
    return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();
}
/** True for a regular, non-symlink file reached without any symlinked parent. */
function containedFileSize(rootReal, path) {
    const absolute = join(rootReal, path);
    try {
        const stat = lstatSync(absolute);
        if (!stat.isFile() || realpathOrUndefined(dirname(absolute)) !== dirname(absolute))
            return undefined;
        return stat.size;
    }
    catch {
        return undefined;
    }
}
function readDocument(rootReal, path) {
    if (containedFileSize(rootReal, path) === undefined)
        return undefined;
    let fd;
    try {
        const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
        fd = openSync(join(rootReal, path), flags);
        const stat = fstatSync(fd);
        if (!stat.isFile())
            return undefined;
        const buffer = Buffer.alloc(Math.min(stat.size, MAX_READ_BYTES));
        let offset = 0;
        while (offset < buffer.length) {
            const bytes = readSync(fd, buffer, offset, buffer.length - offset, null);
            if (bytes <= 0)
                break;
            offset += bytes;
        }
        const truncated = stat.size > MAX_READ_BYTES;
        let text = buffer.subarray(0, offset).toString("utf8").replace(/^\uFEFF/, "");
        if (truncated)
            text = text.replace(/\uFFFD+$/, "");
        text = text.replace(/\r\n?/g, "\n").replace(UNSAFE_CHARS, "");
        return { text, truncated, updatedAt: stat.mtime.toISOString() };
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
/** First heading, plus the recommendation section when it has a body. */
function outline(text) {
    let title;
    let section;
    let done = false;
    let fenced = false;
    for (const line of text.split("\n")) {
        if (/^\s*(?:```|~~~)/.test(line))
            fenced = !fenced;
        const heading = fenced ? null : /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading && title === undefined) {
            title = cap(heading[2].replace(/\s+#+\s*$/, ""), MAX_TITLE_CHARS) || undefined;
        }
        if (section && !done && heading && heading[1].length <= 2)
            done = true;
        if (section && !done)
            section.push(line);
        else if (!section && !fenced && RECOMMENDATION.test(line))
            section = [line];
    }
    const hasBody = section?.slice(1).some((line) => line.trim().length > 0);
    return {
        ...(title ? { title } : {}),
        ...(hasBody ? { recommendation: section.join("\n") } : {}),
    };
}
/** Workspace-relative candidate inside `scope`, or undefined. */
function scopedPath(rootReal, scope, raw) {
    let candidate = raw.trim().replace(/\\/g, "/");
    if (isAbsolute(candidate))
        candidate = relative(rootReal, candidate).split(sep).join("/");
    else if (/^[a-z][a-z0-9+.-]*:/i.test(candidate))
        return undefined;
    else if (scope && !candidate.startsWith("projects/"))
        candidate = `${scope}/${candidate}`;
    const normalized = posix.normalize(candidate);
    if (normalized === ".." || normalized.startsWith("../") || isAbsolute(normalized))
        return undefined;
    return !scope || normalized.startsWith(`${scope}/`) ? normalized : undefined;
}
function mediaPathsOf(rootReal, scope, text) {
    const links = [...text.matchAll(MARKDOWN_LINK)].map((match) => {
        const target = (match[1] ?? match[2]);
        try {
            return decodeURIComponent(target);
        }
        catch {
            return target;
        }
    });
    const claims = extractClaimedPaths(text);
    const found = new Set();
    for (const raw of [...links, ...claims.declared, ...claims.mentioned]) {
        if (found.size >= MAX_MEDIA_PATHS)
            break;
        const path = scopedPath(rootReal, scope, raw);
        if (!path)
            continue;
        const kind = classifyAssetPath(path);
        if ((kind === "image" || kind === "video") && (containedFileSize(rootReal, path) ?? 0) > 0) {
            found.add(path);
        }
    }
    return [...found];
}
/**
 * Reads the decision document for one project scope. The slug is only matched
 * against the listed projects, never joined into a path as given.
 */
export function readCreativeLabDecision(root, projects, projectSlug) {
    const project = projectSlug
        ? projects.find((entry) => entry.id === projectSlug)
        : projects.length === 1 ? projects[0] : undefined;
    if (!project && (projectSlug || projects.length > 0))
        return undefined;
    const rootReal = realpathOrUndefined(root);
    if (!rootReal)
        return undefined;
    const scope = project ? `projects/${project.id}` : "";
    const path = scope ? `${scope}/concepts.md` : "concepts.md";
    const document = readDocument(rootReal, path);
    if (!document)
        return undefined;
    const { title, recommendation } = outline(document.text);
    const source = (recommendation ?? document.text).trim();
    const excerpt = cap(source, MAX_EXCERPT_CHARS);
    if (!excerpt)
        return undefined;
    const mediaPaths = mediaPathsOf(rootReal, scope, document.text);
    return {
        ...(project ? { projectId: project.id } : {}),
        path,
        ...(title ? { title } : {}),
        updatedAt: document.updatedAt,
        excerpt,
        hasRecommendation: recommendation !== undefined,
        ...(document.truncated || source.length > MAX_EXCERPT_CHARS ? { truncated: true } : {}),
        ...(mediaPaths.length > 0 ? { mediaPaths } : {}),
    };
}
//# sourceMappingURL=creative-lab-record.js.map