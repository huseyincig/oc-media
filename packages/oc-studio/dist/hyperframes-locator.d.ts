export declare const HYPERFRAMES_NO_COMPOSITION_DETAIL = "No HyperFrames composition in this workspace yet (needs hyperframes.json or index.html with data-composition-id).";
export declare function isDirWithin(candidateDir: string, rootDir: string): boolean;
export declare function targetKeyMatch(a: string, b: string): boolean;
/** True when `dir` is `targetDir` or nested inside it. */
export declare function isSessionDirInScope(dir: string, targetDir: string): boolean;
/** Exact match, else a nested one, else a session without `dir`; never another project's. */
export declare function pickHyperframesSession(items: Array<{
    url?: string;
    dir?: string;
}>, targetDir?: string): {
    url?: string;
    dir?: string;
} | undefined;
export declare function createCompositionLocator(exists: (p: string) => boolean): {
    find: (rootDir: string) => string | undefined;
    findCached: (rootDir: string) => string | undefined;
};
//# sourceMappingURL=hyperframes-locator.d.ts.map