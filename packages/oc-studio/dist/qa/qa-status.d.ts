import type { Stats } from "node:fs";
import { hashFile } from "./qa-hash.js";
export interface QaStatusOptions {
    hash?: typeof hashFile;
    maxBytes?: number;
}
/** Records a hash already taken for these exact bytes, so listings need not read them again. */
export declare function seedHashCache(absPath: string, stat: Stats, sha256: string): void;
export declare function annotateQaStatus(workspaceRoot: string, rows: Record<string, unknown>[], signal?: AbortSignal, options?: QaStatusOptions): Promise<Record<string, unknown>[]>;
//# sourceMappingURL=qa-status.d.ts.map