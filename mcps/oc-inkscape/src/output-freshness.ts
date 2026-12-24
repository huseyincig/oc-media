/** Freshness checks for Inkscape outputs using mtime, size and SHA-256 content hashes. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

export interface OutputSnapshot { mtimeMs: number; sizeBytes: number; sha256: string; }
export type FreshOutputCheck = { ok: true; sizeBytes: number } | { ok: false; message: string };

function hashFile(filePath: string): Promise<{ sizeBytes: number; sha256: string } | null> {
  return new Promise((resolve) => {
    const hash = createHash("sha256");
    let sizeBytes = 0, settled = false;
    const finish = (value: { sizeBytes: number; sha256: string } | null): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const stream = createReadStream(filePath);
    stream.on("data", (chunk: Buffer | string) => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      sizeBytes += bytes.length;
      hash.update(bytes);
    });
    stream.on("error", () => finish(null));
    stream.on("end", () => finish({ sizeBytes, sha256: hash.digest("hex") }));
  });
}

/** Capture size, mtime and SHA-256 of an existing output file before running Inkscape. */
export async function snapshotOutputFile(filePath: string): Promise<OutputSnapshot | null> {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return null;
    const digest = await hashFile(filePath);
    return digest ? { mtimeMs: info.mtimeMs, ...digest } : null;
  } catch { return null; }
}

/** Verify an output was created/rewritten, accepting changed content even when coarse mtime did not tick. */
export async function checkFreshOutput(outputPath: string, before: OutputSnapshot | null, startedAtMs: number): Promise<FreshOutputCheck> {
  let info;
  try { info = await stat(outputPath); } catch { return { ok: false, message: `Expected output file was not created: ${outputPath}` }; }
  if (!info.isFile()) return { ok: false, message: `Expected output path is not a regular file: ${outputPath}` };
  if (info.size <= 0) return { ok: false, message: `Expected output file is empty: ${outputPath}` };
  if (before) {
    if (info.mtimeMs <= before.mtimeMs) {
      const digest = await hashFile(outputPath);
      const contentChanged = digest !== null && (digest.sha256 !== before.sha256 || digest.sizeBytes !== before.sizeBytes);
      if (!contentChanged) return { ok: false, message: `Output file mtime was not updated: ${outputPath}` };
    }
  } else if (info.mtimeMs < startedAtMs - 1000) {
    return { ok: false, message: `Output file mtime predates the export run: ${outputPath}` };
  }
  return { ok: true, sizeBytes: info.size };
}
