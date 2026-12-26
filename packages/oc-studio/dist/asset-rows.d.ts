import type { WorkspaceAsset } from "./workspace-assets.js";
/** Shapes listed assets into the rows returned by the `listAssets` RPC. */
export declare function toAssetRows(assets: WorkspaceAsset[], workspaceRoot: string, signal?: AbortSignal): Promise<Record<string, unknown>[]>;
export interface AssetListing {
    workspaceRoot: string;
    assets: Record<string, unknown>[];
    totalCount: number;
    truncated: boolean;
}
/**
 * Short-lived LRU `listAssets` cache. Loads of the same key share a pending scan.
 * A scan is cached only if no `clear` or refresh happened for its workspace
 * meanwhile. A refresh aborts the older scan of the same key, whose caller then
 * receives the refreshed listing.
 */
export declare function createAssetListingCache(ttlMs: number, lifecycle?: AbortSignal): {
    clear(root: string): void;
    get(key: string): AssetListing | undefined;
    load(root: string, key: string, refresh: boolean, scan: (signal: AbortSignal) => Promise<AssetListing>): Promise<AssetListing>;
};
//# sourceMappingURL=asset-rows.d.ts.map