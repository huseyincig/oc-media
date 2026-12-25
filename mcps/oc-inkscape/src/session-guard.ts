/** Symlink-refusing confinement checks for persisted, untrusted workspace state under `.oc-inkscape`. */
import { lstatSync, realpathSync, type Stats } from "node:fs";
import path from "node:path";
import { WorkspacePathError } from "./workspace-paths.js";

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
}

/**
 * lstat every component from the canonical `workspaceRoot` down to `target`, refusing symlinks, and require
 * the canonical target to stay inside the workspace (and inside `within`, when given).
 * Returns false when the target does not exist; throws for symlinks, escapes and unexpected file types.
 */
export function lstatConfined(workspaceRoot: string, target: string, kind: "file" | "directory", within?: string): boolean {
  if (!isInside(workspaceRoot, target)) throw new WorkspacePathError(`Refusing path outside workspace root: ${target}`);
  let current = workspaceRoot, info: Stats | undefined;
  for (const segment of path.relative(workspaceRoot, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try { info = lstatSync(current); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw new WorkspacePathError(`Refusing path that cannot be verified: ${current}`);
    }
    if (info.isSymbolicLink()) throw new WorkspacePathError(`Refusing symlink in workspace state: ${current}`);
  }
  if (info && !(kind === "file" ? info.isFile() : info.isDirectory())) {
    throw new WorkspacePathError(`Refusing path that is not a ${kind}: ${target}`);
  }
  const real = realpathSync(target);
  if (!isInside(realpathSync(workspaceRoot), real) || (within !== undefined && !isInside(realpathSync(within), real))) {
    throw new WorkspacePathError(`Refusing path that escapes its directory: ${target}`);
  }
  return true;
}
