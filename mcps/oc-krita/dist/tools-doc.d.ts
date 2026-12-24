import type { ToolDefinition } from "./types.js";
import { type OcKritaRuntime } from "./tools-runtime.js";
export { argBool, argNumber, argString, BRIDGE_SETUP_HINT, bridgeStatus, callBridgeChecked, callLiveBridge, describeSnapshot, findInstalledFont, getRuntimeBridge, jsonResult, longGermanCompounds, mergeGlyphTarget, parseGlyphSet, persistBridgeWorkingCopy, reqString, requireKritaBinary, requireRunningBridge, throwIfAborted, toPosix, type LaunchGuiOutcome, type OcKritaBridgeCallOptions, type OcKritaBridgeClient, type OcKritaBridgeStatusOptions, type OcKritaRuntime, type RunningBridge, } from "./tools-runtime.js";
/** Build the eight document tools bound to one runtime. */
export declare function createDocTools(runtime: OcKritaRuntime): ToolDefinition[];
//# sourceMappingURL=tools-doc.d.ts.map