/** ffprobe/ffmpeg argument building and output parsing for QA checks. */
import type { QaExpect, QaFileResult, QaFinding, QaMediaKind } from "./qa-types.js";
export declare const PLAYLIST_PATTERN: RegExp;
export declare const mediaKindOf: (path: string) => QaMediaKind;
export declare const probeArgs: (absPath: string) => string[];
export declare function decodeArgs(absPath: string, hasVideo: boolean, hasAudio: boolean): string[];
type StreamInfo = Pick<QaFileResult, "width" | "height" | "durationSec" | "hasVideo" | "hasAudio">;
/** Returns undefined when the probe output describes no streams. */
export declare function parseProbe(stdout: string): StreamInfo | undefined;
export declare const blocker: (asset: string, code: string, message: string) => QaFinding;
export declare const warning: (asset: string, code: string, message: string, location?: string) => QaFinding;
export declare function detectionFindings(asset: string, stderr: string): QaFinding[];
/** Missing expected streams and `expect` mismatches. */
export declare function expectationFindings(file: QaFileResult, expected?: QaExpect): QaFinding[];
export {};
//# sourceMappingURL=qa-media.d.ts.map