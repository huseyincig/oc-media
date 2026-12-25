import { spawn } from "node:child_process";
import type { BoundingBox, BoxRect, ExportFormat, InkscapeBinary, PathOpKind } from "./types.js";
export interface InkscapeRunOptions {
    timeoutMs?: number;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    executor?: InkscapeCommandExecutor;
    signal?: AbortSignal;
}
export interface InkscapeCommandInvocation {
    command: string;
    args: string[];
    cwd?: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    shell: false;
    windowsHide: true;
    platform: NodeJS.Platform;
    signal?: AbortSignal;
}
export interface InkscapeCommandResult {
    exitCode: number | null;
    signal?: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
    timedOut?: boolean;
    truncated?: boolean;
    errorCode?: string;
    errorMessage?: string;
}
export type InkscapeCommandExecutor = (invocation: InkscapeCommandInvocation) => InkscapeCommandResult | Promise<InkscapeCommandResult>;
export interface ViewBoxInput {
    x?: number;
    y?: number;
    minX?: number;
    minY?: number;
    width: number;
    height: number;
    pageWidthPx?: number;
    pageHeightPx?: number;
}
export interface PathOpOptions extends InkscapeRunOptions {
}
export interface PathOpResult {
    op: PathOpKind;
    outputPath: string;
    tempPath: string;
    stdout: string;
    stderr: string;
    changed: boolean;
    verified: boolean;
}
export interface ExportSpec extends InkscapeRunOptions {
    format?: ExportFormat;
    type?: ExportFormat;
    dpi?: number;
    area?: "page" | "drawing" | BoxRect | string;
    areaPage?: boolean;
    areaDrawing?: boolean;
    exportId?: string;
    id?: string;
    exportIdOnly?: boolean;
    textToPath?: boolean;
    plainSvg?: boolean;
    background?: string;
    backgroundOpacity?: number;
    width?: number;
    height?: number;
}
export interface ExportResult {
    outputPath: string;
    format: ExportFormat;
    sizeBytes: number;
    stdout: string;
    stderr: string;
}
export interface LaunchGuiOptions {
    env?: NodeJS.ProcessEnv;
    spawnImpl?: typeof spawn;
}
export interface LaunchGuiResult {
    ok: boolean;
    pid?: number;
    error?: string;
    command?: string;
    args?: string[];
}
export interface ActionStep {
    name: string;
    args?: Array<string | number>;
}
export declare class InkscapeRunnerError extends Error {
    readonly details: {
        exitCode?: number | null;
        stdout?: string;
        stderr?: string;
        timedOut?: boolean;
        fatalMarker?: string;
    };
    constructor(message: string, details?: {
        exitCode?: number | null;
        stdout?: string;
        stderr?: string;
        timedOut?: boolean;
        fatalMarker?: string;
    });
}
export declare const DEFAULT_INKSCAPE_EXPORT_TIMEOUT_MS = 90000;
export declare function resetRunnerState(): void;
export declare function buildInkscapeEnv(platform: NodeJS.Platform, baseEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export declare function resolveTaskkillPath(env?: NodeJS.ProcessEnv): string;
export declare function findFatalStderrMarker(stderr: string): string | null;
export declare function assertSafeActionParameter(value: string | number, label?: string): string;
export declare function assertAllowedActionName(name: string): string;
export declare function buildActionChain(steps: ActionStep[]): string;
export declare function queryAllGeometry(binary: InkscapeBinary, svgPath: string, viewBox: ViewBoxInput | string, options?: InkscapeRunOptions): Promise<Record<string, BoundingBox>>;
export declare function runPathOps(binary: InkscapeBinary, svgPath: string, op: PathOpKind, targetIds: string[], options?: PathOpOptions): Promise<PathOpResult>;
export declare function exportWithInkscape(binary: InkscapeBinary, svgPath: string, outPath: string, spec?: ExportSpec): Promise<ExportResult>;
export declare function launchInkscapeGui(binary: InkscapeBinary, svgPath: string, options?: LaunchGuiOptions): Promise<LaunchGuiResult>;
//# sourceMappingURL=inkscape-runner.d.ts.map