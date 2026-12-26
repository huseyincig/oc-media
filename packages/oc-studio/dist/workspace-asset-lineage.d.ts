import type { WorkspaceAsset } from "./workspace-assets.js";
/** Returns the project id for paths under `projects/<id>/...`. */
export declare function projectOf(relativePath: string): string | undefined;
/** Whether a file is a native design or timeline format that derivatives can be traced to. */
export declare function isLineageMasterPath(filePath: string): boolean;
/**
 * Marks brand files, pairs source masters with exports, sets directories, and
 * traces derivatives to their masters. `hiddenMasters` are masters excluded from
 * the listing (by a kind filter); they take part in lineage only.
 */
export declare function enrichAssets(assets: WorkspaceAsset[], hiddenMasters?: WorkspaceAsset[]): void;
//# sourceMappingURL=workspace-asset-lineage.d.ts.map