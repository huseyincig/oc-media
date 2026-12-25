import { repoRootOf } from "./doctor-config-patch.js";
import { pathApiFor } from "./doctor-path.js";
import { doctorTargetTitle } from "./doctor-types.js";
function collectFiles(deps, root) {
    const api = pathApiFor(deps.platform, root);
    const files = [];
    const walk = (dir, depth) => {
        if (depth > 8)
            return;
        for (const entry of deps.readDir(dir)) {
            const full = api.join(dir, entry);
            const mtime = deps.mtimeMs(full);
            if (mtime === undefined)
                continue;
            const children = deps.readDir(full);
            if (children.length > 0)
                walk(full, depth + 1);
            else
                files.push(full);
        }
    };
    walk(root, 0);
    return files;
}
function packageNeedsRebuild(deps, packageRoot) {
    const api = pathApiFor(deps.platform, packageRoot);
    const distIndex = api.join(packageRoot, "dist", "index.js");
    const distMtime = deps.mtimeMs(distIndex);
    if (distMtime === undefined)
        return true;
    const srcRoot = api.join(packageRoot, "src");
    const newest = collectFiles(deps, srcRoot).reduce((max, file) => {
        const mtime = deps.mtimeMs(file);
        return mtime !== undefined && mtime > max ? mtime : max;
    }, 0);
    return newest > distMtime;
}
function safeExists(deps, candidatePath) {
    try {
        return deps.existsSync(candidatePath);
    }
    catch {
        return false;
    }
}
function safeReadDir(deps, candidatePath) {
    try {
        return deps.readDir(candidatePath);
    }
    catch {
        return [];
    }
}
/** Lists workspace package roots whose dist output is missing or older than src. */
export function staleWorkspacePackages(deps, packageRoot = deps.packageRoot) {
    const repoRoot = repoRootOf(deps.packageRoot, deps.platform);
    const repoApi = pathApiFor(deps.platform, repoRoot);
    const packages = [];
    const seen = new Set();
    const addPackage = (root, label) => {
        const key = deps.platform === "win32" ? root.toLowerCase() : root;
        if (seen.has(key))
            return;
        seen.add(key);
        packages.push({ root, label });
    };
    const explicitRootApi = pathApiFor(deps.platform, packageRoot);
    const explicitLabel = explicitRootApi.relative(repoRoot, packageRoot).replace(/\\/g, "/");
    addPackage(packageRoot, explicitLabel && !explicitLabel.startsWith("..") ? explicitLabel : packageRoot);
    const repoSelf = repoApi.join(repoRoot, "packages", "oc-media");
    if (repoSelf !== packageRoot && safeExists(deps, repoSelf)) {
        addPackage(repoSelf, "packages/oc-media");
    }
    const mcpsRoot = repoApi.join(repoRoot, "mcps");
    const entries = safeReadDir(deps, mcpsRoot).slice().sort();
    if (safeExists(deps, mcpsRoot) || entries.length > 0) {
        for (const entry of entries) {
            if (entry.startsWith("_") || entry.startsWith("."))
                continue;
            const packageDir = repoApi.join(mcpsRoot, entry);
            const hasSrc = safeExists(deps, repoApi.join(packageDir, "src")) ||
                safeReadDir(deps, repoApi.join(packageDir, "src")).length > 0;
            if (!hasSrc)
                continue;
            addPackage(packageDir, `mcps/${entry}`);
        }
    }
    return packages
        .filter((pkg) => packageNeedsRebuild(deps, pkg.root))
        .map((pkg) => pkg.label);
}
/** Checks whether compiled dist output exists and is at least as new as all src files across workspace packages. */
export function distNeedsRebuild(deps, packageRoot = deps.packageRoot) {
    if (packageRoot !== deps.packageRoot)
        return packageNeedsRebuild(deps, packageRoot);
    return staleWorkspacePackages(deps, packageRoot).length > 0;
}
/** Probes git checkout state and dist freshness for the explicit-only repo-update target. */
export async function probeRepoUpdate(deps) {
    const repoRoot = repoRootOf(deps.packageRoot, deps.platform);
    const api = pathApiFor(deps.platform, repoRoot);
    const base = {
        id: "repo-update",
        target: "repo-update",
        title: doctorTargetTitle("repo-update"),
        status: "skipped",
        summary: "Not a git checkout; repository update is unavailable.",
        fixable: false,
        path: repoRoot,
    };
    let checkout = false;
    try {
        checkout = deps.existsSync(api.join(repoRoot, ".git"));
    }
    catch {
        checkout = false;
    }
    if (!checkout) {
        try {
            const probe = await deps.exec("git", ["rev-parse", "--is-inside-work-tree"], {
                cwd: repoRoot,
                timeoutMs: 4_000,
                env: deps.env,
                ...(deps.signal ? { signal: deps.signal } : {}),
            });
            checkout = probe.ok && probe.stdout.trim() === "true";
        }
        catch {
            checkout = false;
        }
    }
    if (!checkout)
        return base;
    let dirty = false;
    let statusKnown = true;
    try {
        const status = await deps.exec("git", ["status", "--porcelain"], {
            cwd: repoRoot,
            timeoutMs: 5_000,
            env: deps.env,
            ...(deps.signal ? { signal: deps.signal } : {}),
        });
        statusKnown = status.ok;
        dirty = status.ok && status.stdout.trim().length > 0;
    }
    catch {
        statusKnown = false;
    }
    const stalePackages = staleWorkspacePackages(deps, deps.packageRoot);
    if (!statusKnown) {
        return {
            ...base,
            status: "warning",
            summary: "Unable to inspect git working tree state.",
            hint: "Run git status manually before repo-update.",
        };
    }
    if (dirty) {
        return {
            ...base,
            status: "warning",
            summary: "Repository has uncommitted changes; repo-update requires a clean tree.",
            hint: "Commit or stash changes before applying repo-update.",
        };
    }
    if (stalePackages.length > 0) {
        return {
            ...base,
            status: "warning",
            summary: `Compiled dist artifacts are missing or older than src for ${stalePackages.join(", ")}; repo-update can rebuild.`,
            detail: `stale=${stalePackages.join(", ")}`,
            hint: "Apply repo-update explicitly or run npm run build.",
        };
    }
    return {
        ...base,
        status: "ok",
        summary: "Repository checkout is clean and dist artifacts are up to date.",
    };
}
//# sourceMappingURL=doctor-repo-probe.js.map