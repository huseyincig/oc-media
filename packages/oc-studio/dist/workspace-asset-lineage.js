const IMAGE_MASTER_EXTENSIONS = new Set(["svg", "xcf", "kra"]);
const TIMELINE_MASTER_EXTENSIONS = new Set([
    "fcpxml",
    "xml",
    "aep",
    "prproj",
    "kdenlive",
    "mlt",
    "veg",
    "drp",
    "edl",
    "otio",
]);
const IMAGE_EXPORT_PRIORITY = { png: 0, webp: 1, pdf: 2, jpg: 3 };
const VIDEO_EXPORT_PRIORITY = { mp4: 0, webm: 1, mov: 2 };
const IMAGE_DERIVATIVE_EXTENSIONS = new Set([
    "png",
    "webp",
    "pdf",
    "jpg",
    "jpeg",
    "gif",
    "avif",
    "tif",
    "tiff",
]);
const VARIANT_SUFFIX = /(?:-\d+x\d+|@[23]x|-web|-print)$/;
/** Exports written by the same save as their master are not stale. */
const STALE_TOLERANCE_MS = 2000;
function baseNameOf(relativePath) {
    const slash = relativePath.lastIndexOf("/");
    return slash >= 0 ? relativePath.slice(slash + 1) : relativePath;
}
function extensionOf(relativePath) {
    const base = baseNameOf(relativePath);
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}
function stemOf(relativePath) {
    const base = baseNameOf(relativePath);
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(0, dot) : base;
}
function directoryOf(relativePath) {
    const slash = relativePath.lastIndexOf("/");
    return slash >= 0 && slash > 0 ? relativePath.slice(0, slash) : ".";
}
/** Returns the project id for paths under `projects/<id>/...`. */
export function projectOf(relativePath) {
    const parts = relativePath.split("/");
    if (parts.length < 3 || parts[0] !== "projects")
        return undefined;
    const id = parts[1];
    return id && id !== "." && id !== ".." ? id : undefined;
}
function inProjectSources(relativePath, project) {
    return relativePath.startsWith(`projects/${project}/sources/`);
}
function inProjectOutput(relativePath, project) {
    return (relativePath.startsWith(`projects/${project}/exports/`) ||
        relativePath.startsWith(`projects/${project}/deliverables/`));
}
function exportSearchDirs(directory, project) {
    const dirs = [directory];
    if (directory !== ".") {
        const slash = directory.lastIndexOf("/");
        const parent = slash >= 0 ? directory.slice(0, slash) : "";
        if (project === undefined) {
            dirs.push(parent ? `${parent}/exports` : "exports", parent ? `${parent}/deliverables` : "deliverables");
        }
        else if (parent) {
            dirs.push(`${parent}/exports`, `${parent}/deliverables`);
        }
    }
    if (project !== undefined) {
        dirs.push(`projects/${project}/exports`, `projects/${project}/deliverables`);
    }
    else {
        dirs.push("exports", "deliverables");
    }
    return [...new Set(dirs)];
}
function isVideoMaster(master) {
    return master.kind === "video" || TIMELINE_MASTER_EXTENSIONS.has(extensionOf(master.path));
}
/** Whether a file is a native design or timeline format that derivatives can be traced to. */
export function isLineageMasterPath(filePath) {
    const extension = extensionOf(filePath);
    return IMAGE_MASTER_EXTENSIONS.has(extension) || TIMELINE_MASTER_EXTENSIONS.has(extension);
}
function pairMastersWithExports(assets, bySlot) {
    const masters = assets
        .filter((asset) => asset.assetRole === "master")
        .sort((a, b) => a.path.localeCompare(b.path));
    const claimed = new Set();
    for (const master of masters) {
        const stem = stemOf(master.path);
        const exportPriority = isVideoMaster(master) ? VIDEO_EXPORT_PRIORITY : IMAGE_EXPORT_PRIORITY;
        const candidates = [];
        for (const dir of exportSearchDirs(master.directory ?? ".", master.project)) {
            for (const candidate of bySlot.get(`${dir}\0${stem}`) ?? []) {
                const ext = extensionOf(candidate.path);
                if (candidate.assetRole !== undefined || claimed.has(candidate.path))
                    continue;
                if (typeof exportPriority[ext] !== "number")
                    continue;
                if (master.project !== undefined) {
                    if (candidate.project !== master.project)
                        continue;
                }
                else if (candidate.project !== undefined) {
                    continue;
                }
                candidates.push(candidate);
            }
        }
        candidates.sort((a, b) => {
            const sameA = a.project === master.project ? 0 : 1;
            const sameB = b.project === master.project ? 0 : 1;
            if (sameA !== sameB)
                return sameA - sameB;
            const extDiff = (exportPriority[extensionOf(a.path)] ?? 99) -
                (exportPriority[extensionOf(b.path)] ?? 99);
            if (extDiff !== 0)
                return extDiff;
            const timeDiff = (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "");
            return timeDiff !== 0 ? timeDiff : a.path.localeCompare(b.path);
        });
        const chosen = candidates[0];
        if (!chosen)
            continue;
        claimed.add(chosen.path);
        chosen.assetRole = "export";
        chosen.companionPreview = master.path;
        master.companionPreview = chosen.path;
    }
}
/** Sets directory, project, and the brand or master role implied by the path. */
function describeAsset(asset) {
    asset.directory = directoryOf(asset.path);
    const project = projectOf(asset.path);
    if (project !== undefined)
        asset.project = project;
    if (asset.path.toLowerCase().startsWith("brand/")) {
        asset.assetRole = "brand";
    }
    else if (project !== undefined && inProjectSources(asset.path, project)) {
        asset.assetRole = "master";
    }
    else if (isLineageMasterPath(asset.path) &&
        !(project !== undefined && inProjectOutput(asset.path, project))) {
        asset.assetRole = "master";
    }
}
/**
 * Sets `sourceMaster` (and `sourceNewer`) on every derivative that exactly one
 * master of the same project can have produced. Ambiguous matches stay unset.
 */
function linkDerivatives(assets, masters) {
    const byStem = new Map();
    for (const master of masters) {
        if (master.assetRole !== "master" || !isLineageMasterPath(master.path))
            continue;
        const key = `${master.project ?? ""}\0${stemOf(master.path)}`;
        const list = byStem.get(key) ?? [];
        list.push({ master, dirs: new Set(exportSearchDirs(master.directory ?? ".", master.project)) });
        byStem.set(key, list);
    }
    for (const asset of assets) {
        if (asset.assetRole === "master" || asset.assetRole === "brand")
            continue;
        const extension = extensionOf(asset.path);
        const video = typeof VIDEO_EXPORT_PRIORITY[extension] === "number";
        if (!video && !IMAGE_DERIVATIVE_EXTENSIONS.has(extension))
            continue;
        const stem = stemOf(asset.path);
        const matches = [...new Set([stem, stem.replace(VARIANT_SUFFIX, "")])]
            .flatMap((candidate) => byStem.get(`${asset.project ?? ""}\0${candidate}`) ?? [])
            .filter(({ master, dirs }) => isVideoMaster(master) === video && dirs.has(asset.directory ?? "."));
        if (matches.length !== 1)
            continue;
        const { master } = matches[0];
        asset.sourceMaster = master.path;
        if (Date.parse(master.modifiedAt ?? "") - Date.parse(asset.modifiedAt ?? "") > STALE_TOLERANCE_MS) {
            asset.sourceNewer = true;
        }
    }
}
/**
 * Marks brand files, pairs source masters with exports, sets directories, and
 * traces derivatives to their masters. `hiddenMasters` are masters excluded from
 * the listing (by a kind filter); they take part in lineage only.
 */
export function enrichAssets(assets, hiddenMasters = []) {
    const bySlot = new Map();
    for (const asset of assets) {
        describeAsset(asset);
        const slot = `${asset.directory}\0${stemOf(asset.path)}`;
        const list = bySlot.get(slot) ?? [];
        list.push(asset);
        bySlot.set(slot, list);
    }
    pairMastersWithExports(assets, bySlot);
    hiddenMasters.forEach(describeAsset);
    linkDerivatives(assets, [...assets, ...hiddenMasters]);
}
//# sourceMappingURL=workspace-asset-lineage.js.map