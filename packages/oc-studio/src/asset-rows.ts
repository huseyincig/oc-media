import { annotateQaStatus } from "./qa/qa-status.js";
import type { WorkspaceAsset } from "./workspace-assets.js";

/** Shapes listed assets into the rows returned by the `listAssets` RPC. */
export async function toAssetRows(
  assets: WorkspaceAsset[],
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>[]> {
  const rows = assets.map((asset) => ({
    path: asset.path,
    absolutePath: asset.absolutePath,
    kind: asset.kind,
    sizeBytes: asset.sizeBytes,
    ...(asset.modifiedAt ? { modifiedAt: asset.modifiedAt } : {}),
    ...(asset.companionPreview ? { companionPreview: asset.companionPreview } : {}),
    ...(asset.assetRole ? { assetRole: asset.assetRole } : {}),
    ...(asset.directory ? { directory: asset.directory } : {}),
    ...(asset.project ? { project: asset.project } : {}),
  }));
  return annotateQaStatus(workspaceRoot, rows, signal);
}

export interface AssetListing {
  workspaceRoot: string;
  assets: Record<string, unknown>[];
  totalCount: number;
  truncated: boolean;
}

interface PendingScan {
  abort: AbortController;
  result?: Promise<AssetListing>;
  replacement?: PendingScan;
}

const copyOf = (listing: AssetListing): AssetListing => ({
  ...listing,
  assets: listing.assets.map((asset) => ({ ...asset })),
});

/**
 * Short-lived `listAssets` cache. A scan is cached only if no newer scan or
 * `clear` happened for its workspace meanwhile. A refresh aborts the older scan
 * of the same key, whose caller then receives the refreshed listing.
 */
export function createAssetListingCache(ttlMs: number, lifecycle?: AbortSignal) {
  const entries = new Map<string, { root: string; value: AssetListing; expiresAt: number }>();
  const pending = new Map<string, PendingScan>();
  const generations = new Map<string, number>();
  const advance = (root: string): number => {
    const next = (generations.get(root) ?? 0) + 1;
    generations.set(root, next);
    return next;
  };
  return {
    clear(root: string): void {
      advance(root);
      for (const [key, entry] of entries) {
        if (entry.root === root) entries.delete(key);
      }
    },
    get(key: string): AssetListing | undefined {
      const entry = entries.get(key);
      return entry && Date.now() < entry.expiresAt ? copyOf(entry.value) : undefined;
    },
    async load(
      root: string,
      key: string,
      refresh: boolean,
      scan: (signal: AbortSignal) => Promise<AssetListing>,
    ): Promise<AssetListing> {
      const generation = advance(root);
      const current: PendingScan = { abort: new AbortController() };
      const older = pending.get(key);
      pending.set(key, current);
      if (refresh && older) {
        older.replacement = current;
        older.abort.abort();
      }
      const signal = lifecycle ? AbortSignal.any([lifecycle, current.abort.signal]) : current.abort.signal;
      current.result = scan(signal).then(
        (value) => {
          if (!signal.aborted && generations.get(root) === generation) {
            entries.set(key, { root, value, expiresAt: Date.now() + ttlMs });
          }
          return value;
        },
        (error: unknown) => {
          if (current.replacement && !lifecycle?.aborted) return current.replacement.result!;
          throw error;
        },
      );
      try {
        return copyOf(await current.result);
      } finally {
        if (pending.get(key) === current) pending.delete(key);
      }
    },
  };
}
