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
    ...(asset.sourceMaster ? { sourceMaster: asset.sourceMaster } : {}),
    ...(asset.sourceNewer ? { sourceNewer: true } : {}),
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
  generation: number;
  result?: Promise<AssetListing>;
  replacement?: PendingScan;
}

const MAX_CACHED_LISTINGS = 64;

const copyOf = (listing: AssetListing): AssetListing => ({
  ...listing,
  assets: listing.assets.map((asset) => ({ ...asset })),
});

/**
 * Short-lived LRU `listAssets` cache. Loads of the same key share a pending scan.
 * A scan is cached only if no `clear` or refresh happened for its workspace
 * meanwhile. A refresh aborts the older scan of the same key, whose caller then
 * receives the refreshed listing.
 */
export function createAssetListingCache(ttlMs: number, lifecycle?: AbortSignal) {
  const entries = new Map<string, { root: string; value: AssetListing; expiresAt: number }>();
  const pending = new Map<string, PendingScan>();
  const generations = new Map<string, number>();
  const generationOf = (root: string): number => generations.get(root) ?? 0;
  const advance = (root: string): void => {
    generations.set(root, generationOf(root) + 1);
  };
  const store = (key: string, root: string, value: AssetListing): void => {
    const now = Date.now();
    entries.delete(key);
    for (const [other, entry] of entries) {
      if (now >= entry.expiresAt) entries.delete(other);
    }
    entries.set(key, { root, value, expiresAt: now + ttlMs });
    if (entries.size > MAX_CACHED_LISTINGS) entries.delete(entries.keys().next().value!);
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
      if (!entry || Date.now() >= entry.expiresAt) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return copyOf(entry.value);
    },
    async load(
      root: string,
      key: string,
      refresh: boolean,
      scan: (signal: AbortSignal) => Promise<AssetListing>,
    ): Promise<AssetListing> {
      if (refresh) advance(root);
      const generation = generationOf(root);
      const older = pending.get(key);
      if (!refresh && older?.generation === generation) return copyOf(await older.result!);
      const current: PendingScan = { abort: new AbortController(), generation };
      pending.set(key, current);
      if (refresh && older) {
        older.replacement = current;
        older.abort.abort();
      }
      const signal = lifecycle ? AbortSignal.any([lifecycle, current.abort.signal]) : current.abort.signal;
      current.result = new Promise<AssetListing>((resolve) => resolve(scan(signal))).then(
        (value) => {
          if (!signal.aborted && generationOf(root) === generation) store(key, root, value);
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
