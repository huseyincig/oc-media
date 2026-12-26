import { posix, win32 } from "node:path";

export type DoctorPathApi = typeof posix | typeof win32;

/** True when a path is rooted on a Windows drive letter or UNC share. */
export function isWindowsRootedPath(value: string | undefined): boolean {
  if (!value) return false;
  return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\");
}

/**
 * Returns `raw` only when it is a drive-rooted path safe to execute from; UNC,
 * relative, traversing and quoted values fall back to the stock Windows root.
 */
export function safeWindowsRoot(raw: string | undefined): string {
  const root = raw?.trim() ?? "";
  const safe = /^[A-Za-z]:[\\/]/.test(root) && !/["\0]/.test(root) && !root.split(/[\\/]/).includes("..");
  return safe ? root : "C:\\Windows";
}

/** Selects win32 path math whenever the platform or any supplied path is Windows-rooted. */
export function pathApiFor(
  platform: NodeJS.Platform,
  ...paths: Array<string | undefined>
): DoctorPathApi {
  if (platform === "win32" || paths.some((entry) => isWindowsRootedPath(entry))) {
    return win32;
  }
  return posix;
}
