/** CMUdict pronunciation dictionary: opt-in doctor probe and verified install into the managed cache. */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { failedAction } from "./doctor-apply-results.js";
import { basePathApi, inDataDir } from "./doctor-optional-tools.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { downloadFileWithSha256, VideoDownloadError } from "./doctor-video-download.js";
import { upstream } from "./upstream-manifest.js";

type CmudictAssets = typeof upstream.cmudict.assets;
type CmudictAsset = CmudictAssets["dict"];

const HOST = "raw.githubusercontent.com";
const MAX_BYTES = 8 * 1024 * 1024;

export const cmudictPath = (deps: DoctorDeps): string => inDataDir(deps, "cache", "cmudict", "cmudict.dict");
export const cmudictLicensePath = (deps: DoctorDeps): string => inDataDir(deps, "cache", "cmudict", "LICENSE");

function isPinnedFile(path: string, asset: CmudictAsset): boolean {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size !== asset.bytes) return false;
    return createHash("sha256").update(readFileSync(path)).digest("hex") === asset.sha256.toLowerCase();
  } catch {
    return false;
  }
}

/** `assets` is overridable for tests only. */
export function probeCmudict(deps: DoctorDeps, assets: CmudictAssets = upstream.cmudict.assets): DoctorItem {
  const path = cmudictPath(deps);
  const item = (fixable: boolean, summary: string): DoctorItem =>
    ({ id: "cmudict", target: "cmudict", title: doctorTargetTitle("cmudict"), status: "ok", fixable, summary });
  const hint = 'with oc_doctor_apply targets: ["cmudict"]';
  if (!deps.existsSync(path)) {
    return item(true, `Optional CMUdict pronunciation dictionary is not installed; install on demand ${hint}.`);
  }
  if (!isPinnedFile(path, assets.dict)) {
    return item(true, `CMUdict dictionary is corrupt or differs from the pinned copy; reinstall it ${hint}.`);
  }
  if (!isPinnedFile(cmudictLicensePath(deps), assets.license)) {
    return item(true, `CMUdict license file is missing or differs from the pinned copy; repair it ${hint}.`);
  }
  return { ...item(false, "CMUdict pronunciation dictionary is installed."), path };
}

/** Downloads to a sibling temp file and renames it into place only after size and digest match. */
async function installFile(
  deps: DoctorDeps, asset: CmudictAsset, path: string, signal: AbortSignal | undefined,
): Promise<void> {
  const tempPath = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const download = await downloadFileWithSha256(deps.fetchImpl, asset.url, tempPath, {
      allowedHost: (host) => host === HOST,
      maxBytes: MAX_BYTES,
      maxRedirects: 3,
      timeoutMs: 120_000,
      ...(signal ? { signal } : {}),
    });
    if (signal?.aborted) throw new VideoDownloadError("aborted", "Download aborted.");
    if (download.bytes !== asset.bytes || download.sha256 !== asset.sha256.toLowerCase()) {
      const name = basePathApi(deps.platform, path).basename(path);
      throw new Error(
        `${name} size or SHA-256 mismatch (expected ${asset.bytes} bytes ${asset.sha256}, got ${download.bytes} bytes ${download.sha256}).`,
      );
    }
    renameSync(tempPath, path);
  } catch (error) {
    try { unlinkSync(tempPath); } catch { /* already removed or never created */ }
    throw error;
  }
}

/** Installs the license before the dictionary, so a valid dictionary implies its license is present. */
export async function applyCmudictInstall(
  deps: DoctorDeps, signal?: AbortSignal, assets: CmudictAssets = upstream.cmudict.assets,
): Promise<DoctorApplyAction> {
  const target = "cmudict" as const;
  const activeSignal = signal ?? deps.signal;
  const path = cmudictPath(deps);
  const files: Array<[CmudictAsset, string]> = [[assets.license, cmudictLicensePath(deps)], [assets.dict, path]];
  let installed = false;
  try {
    for (const [asset, filePath] of files) {
      if (activeSignal?.aborted) throw new VideoDownloadError("aborted", "Download aborted.");
      if (isPinnedFile(filePath, asset)) continue;
      await installFile(deps, asset, filePath, activeSignal);
      installed = true;
    }
  } catch (error) {
    if (activeSignal?.aborted) return failedAction(target, "CMUdict installation aborted.", "aborted");
    const code = error instanceof VideoDownloadError && error.code === "timeout" ? "timeout" : "command-failed";
    const detail = error instanceof Error ? error.message : String(error);
    return failedAction(target, `CMUdict installation failed: ${detail}`, code);
  }
  return installed
    ? { target, status: "installed", message: `Installed CMUdict and its BSD-2-Clause license to ${path}.` }
    : { target, status: "already_ok", message: `CMUdict is already installed at ${path}.` };
}
