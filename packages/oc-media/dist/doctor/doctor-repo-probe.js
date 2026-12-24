import { posix, win32 } from "node:path";
import { repoRootOf } from "./doctor-config-patch.js";
import { doctorTargetTitle } from "./doctor-types.js";
function pathApiFor(platform) {
    return platform === "win32" ? win32 : posix;
}
function collectFiles(deps, root) {
    const api = pathApiFor(deps.platform);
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
/** Checks whether compiled dist output exists and is at least as new as all src files. */
export function distNeedsRebuild(deps, packageRoot = deps.packageRoot) {
    const api = pathApiFor(deps.platform);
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
/** Probes git checkout state and dist freshness for the explicit-only repo-update target. */
export async function probeRepoUpdate(deps) {
    const api = pathApiFor(deps.platform);
    const repoRoot = repoRootOf(deps.packageRoot, deps.platform);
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
    const stale = distNeedsRebuild(deps, deps.packageRoot);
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
    if (stale) {
        return {
            ...base,
            status: "warning",
            summary: "Compiled dist artifacts are missing or older than src; repo-update can rebuild.",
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