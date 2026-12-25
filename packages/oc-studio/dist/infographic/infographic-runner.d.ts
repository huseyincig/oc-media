export declare const MAX_INFOGRAPHIC_REQUEST_BYTES: number;
export interface InfographicWorkerRequest {
    op: "templates" | "render";
    moduleDir: string;
    query?: string;
    category?: string;
    dsl?: string;
    width?: number;
    height?: number;
    fontFamily?: string;
    iconDirs?: string[];
}
export interface InfographicWorkerResponse {
    ok: boolean;
    error?: string;
    templates?: string[];
    svg?: string;
    template?: string;
    missingIcons?: string[];
    blockedRequests?: string[];
}
export interface InfographicWorkerOptions {
    signal?: AbortSignal;
    workerPath?: string;
    timeoutMs?: number;
}
export declare function runInfographicWorker(request: InfographicWorkerRequest, options?: InfographicWorkerOptions): Promise<InfographicWorkerResponse>;
/**
 * Lists active content and non-local references in markup; text nodes are ignored.
 * Markup that XML and HTML parsers could read differently is reported too.
 */
export declare function findExternalReferences(svg: string): string[];
export declare function assertSafeSvg(svg: string): void;
/** Returns the comment-free SVG, so that exactly what was scanned is what gets written. */
export declare function sanitizeSvg(svg: string): string;
export interface InfographicHtmlOptions {
    svg: string;
    workspaceDir: string;
    htmlPath: string;
    width: number;
    height: number;
    mode: "static" | "hyperframes";
    duration: number;
    background: string;
    fontFamily: string;
    compositionId: string;
}
export declare function buildInfographicHtml(options: InfographicHtmlOptions): {
    html: string;
    warnings: string[];
};
/** Resolves an output file inside the workspace with one of the given extensions. */
export declare function resolveOutputPath(workspaceDir: string, outputPath: string): string;
/** Atomic write that re-checks containment after creating parent directories. */
export declare function writeWorkspaceFile(workspaceDir: string, target: string, data: string): void;
//# sourceMappingURL=infographic-runner.d.ts.map