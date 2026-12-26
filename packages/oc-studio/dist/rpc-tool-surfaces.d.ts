/** Statuses reported for an embeddable Studio tool surface. */
export declare const TOOL_SURFACE_STATUS_VALUES: readonly ["running", "stopped", "available", "unavailable"];
export declare const HYPERFRAMES_TITLE = "HyperFrames Studio";
export declare const MAKEMYCLIP_TITLE = "MakeMyClip Timeline";
export declare const HYPERFRAMES_CAPABILITIES: readonly ["embed", "browser", "selection"];
export declare const MAKEMYCLIP_CAPABILITIES: readonly ["embed", "browser"];
export declare const TOOL_SURFACE_LAUNCH_TIMEOUT_MS = 15000;
export declare const TOOL_SURFACE_LIST_TIMEOUT_MS = 6000;
export declare const MAX_MANAGED_CLIP_PROCESSES = 4;
/** Injectable subprocess result shape (compatible with DoctorExecResult). */
export interface ToolSurfaceExecResult {
    ok?: boolean;
    status?: number | null;
    stdout?: string;
    stderr?: string;
    error?: string;
    timedOut?: boolean;
}
export interface ToolSurfaceExecOptions {
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    cwd?: string;
}
export type ToolSurfaceExec = (file: string, args: readonly string[], options?: ToolSurfaceExecOptions) => Promise<ToolSurfaceExecResult>;
export interface ToolSurfaceReadableLike {
    on(event: "data", listener: (chunk: string | Buffer) => void): unknown;
}
export interface ToolSurfaceChildLike {
    pid?: number;
    stdout?: ToolSurfaceReadableLike | null;
    stderr?: ToolSurfaceReadableLike | null;
    exitCode?: number | null;
    killed?: boolean;
    kill(signal?: NodeJS.Signals | number): boolean;
    on(event: string, listener: (...args: any[]) => void): unknown;
    once?(event: string, listener: (...args: any[]) => void): unknown;
}
export interface ToolSurfaceSpawnOptions {
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    stdio?: ["ignore", "pipe", "pipe"];
    shell?: false;
    windowsHide?: boolean;
}
export type ToolSurfaceSpawn = (file: string, args: readonly string[], options: ToolSurfaceSpawnOptions) => ToolSurfaceChildLike;
export interface ToolSurfaceFindOptions {
    env?: NodeJS.ProcessEnv;
    existsSync?: (candidatePath: string) => boolean;
    extraDirs?: string[];
    platform?: NodeJS.Platform;
}
export type ToolSurfaceFindOnPath = (command: string, options?: ToolSurfaceFindOptions) => string | undefined | Promise<string | undefined>;
export interface ToolSurfaceManagerOptions {
    workspaceDir?: string;
    exec?: ToolSurfaceExec;
    spawn?: ToolSurfaceSpawn;
    existsSync?: (candidatePath: string) => boolean;
    findOnPath?: ToolSurfaceFindOnPath;
    env?: NodeJS.ProcessEnv;
    hyperframesBinary?: string;
    clipBinary?: string;
    launchTimeoutMs?: number;
    commandTimeoutMs?: number;
    maxManagedClipProcesses?: number;
    killGraceMs?: number;
    platform?: NodeJS.Platform;
    now?: () => number;
    onSurfaceChange?: (event: ToolSurfaceUpdatedEvent) => unknown;
}
export interface ToolSurfaceCallOptions {
    sessionID?: string;
    workspaceDir?: string;
    project?: string;
    path?: string;
    toolId?: string;
}
/** Tool identifiers accepted by the tool-surface RPC methods. */
export declare const TOOL_SURFACE_ID_VALUES: readonly ["hyperframes", "makemyclip"];
export type ToolSurfaceId = (typeof TOOL_SURFACE_ID_VALUES)[number];
export type ToolSurfaceStatus = (typeof TOOL_SURFACE_STATUS_VALUES)[number];
/** Shared, self-contained view of one embeddable Studio tool surface. */
export interface ToolSurfaceInfo {
    id: string;
    title: string;
    status: ToolSurfaceStatus;
    url?: string;
    projectDir?: string;
    capabilities?: string[];
    detail?: string;
    /** False when launching is known to fail, e.g. no HyperFrames composition yet. */
    launchable?: boolean;
}
/** Input for `listToolSurfaces`. */
export interface ListToolSurfacesInput {
    sessionID: string;
    project?: string;
}
/** Output for `listToolSurfaces`. */
export interface ListToolSurfacesOutput {
    surfaces: ToolSurfaceInfo[];
}
/** Input for `launchToolSurface`. */
export interface LaunchToolSurfaceInput {
    sessionID: string;
    toolId: ToolSurfaceId;
    project?: string;
    path?: string;
}
/** Output for `launchToolSurface`. */
export interface LaunchToolSurfaceOutput {
    ok: boolean;
    surface?: ToolSurfaceInfo;
    error?: string;
}
/** Input for `stopToolSurface`. */
export interface StopToolSurfaceInput {
    sessionID: string;
    toolId: ToolSurfaceId;
    project?: string;
}
/** Output for `stopToolSurface`. */
export interface StopToolSurfaceOutput {
    ok: boolean;
    stopped: boolean;
    error?: string;
}
/** Input for `readToolContext`. */
export interface ReadToolContextInput {
    sessionID: string;
    toolId: "hyperframes";
    project?: string;
}
/** Output for `readToolContext`. */
export interface ReadToolContextOutput {
    ok: boolean;
    selection?: unknown;
    context?: unknown;
    summary?: string;
    error?: string;
}
/** Payload emitted when a delegated worker changes state. */
export interface WorkerUpdatedEvent {
    sessionID: string;
    workerId: string;
    roleId: string;
    status: string;
}
/** Payload emitted when workspace assets change for a session. */
export interface AssetsChangedEvent {
    sessionID: string;
    project?: string;
}
/** Payload emitted when a tool surface changes state. */
export interface ToolSurfaceUpdatedEvent {
    sessionID: string;
    toolId: string;
    status: string;
    url?: string;
}
declare const toolSurfaceInfoSchema: {
    readonly type: "object";
    readonly properties: {
        readonly id: {
            readonly type: "string";
        };
        readonly title: {
            readonly type: "string";
        };
        readonly status: {
            readonly type: "string";
            readonly enum: readonly ["running", "stopped", "available", "unavailable"];
        };
        readonly url: {
            readonly type: "string";
        };
        readonly projectDir: {
            readonly type: "string";
        };
        readonly capabilities: {
            readonly type: "array";
            readonly items: {
                readonly type: "string";
            };
        };
        readonly detail: {
            readonly type: "string";
        };
        readonly launchable: {
            readonly type: "boolean";
        };
    };
    readonly required: readonly ["id", "title", "status"];
    readonly additionalProperties: false;
};
/** JSON schemas and TypeScript interfaces for the additive tool-surface methods. */
export declare const TOOL_SURFACE_RPC_METHODS: {
    readonly listToolSurfaces: {
        readonly input: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                    readonly minLength: 1;
                };
                readonly project: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID"];
            readonly additionalProperties: false;
        };
        readonly output: {
            readonly type: "object";
            readonly properties: {
                readonly surfaces: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                        readonly properties: {
                            readonly id: {
                                readonly type: "string";
                            };
                            readonly title: {
                                readonly type: "string";
                            };
                            readonly status: {
                                readonly type: "string";
                                readonly enum: readonly ["running", "stopped", "available", "unavailable"];
                            };
                            readonly url: {
                                readonly type: "string";
                            };
                            readonly projectDir: {
                                readonly type: "string";
                            };
                            readonly capabilities: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "string";
                                };
                            };
                            readonly detail: {
                                readonly type: "string";
                            };
                            readonly launchable: {
                                readonly type: "boolean";
                            };
                        };
                        readonly required: readonly ["id", "title", "status"];
                        readonly additionalProperties: false;
                    };
                };
            };
            readonly required: readonly ["surfaces"];
            readonly additionalProperties: false;
        };
    };
    readonly launchToolSurface: {
        readonly input: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                    readonly minLength: 1;
                };
                readonly toolId: {
                    readonly type: "string";
                    readonly enum: readonly ["hyperframes", "makemyclip"];
                };
                readonly project: {
                    readonly type: "string";
                };
                readonly path: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID", "toolId"];
            readonly additionalProperties: false;
        };
        readonly output: {
            readonly type: "object";
            readonly properties: {
                readonly ok: {
                    readonly type: "boolean";
                };
                readonly surface: {
                    readonly type: "object";
                    readonly properties: {
                        readonly id: {
                            readonly type: "string";
                        };
                        readonly title: {
                            readonly type: "string";
                        };
                        readonly status: {
                            readonly type: "string";
                            readonly enum: readonly ["running", "stopped", "available", "unavailable"];
                        };
                        readonly url: {
                            readonly type: "string";
                        };
                        readonly projectDir: {
                            readonly type: "string";
                        };
                        readonly capabilities: {
                            readonly type: "array";
                            readonly items: {
                                readonly type: "string";
                            };
                        };
                        readonly detail: {
                            readonly type: "string";
                        };
                        readonly launchable: {
                            readonly type: "boolean";
                        };
                    };
                    readonly required: readonly ["id", "title", "status"];
                    readonly additionalProperties: false;
                };
                readonly error: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["ok"];
            readonly additionalProperties: false;
        };
    };
    readonly stopToolSurface: {
        readonly input: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                    readonly minLength: 1;
                };
                readonly toolId: {
                    readonly type: "string";
                    readonly enum: readonly ["hyperframes", "makemyclip"];
                };
                readonly project: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID", "toolId"];
            readonly additionalProperties: false;
        };
        readonly output: {
            readonly type: "object";
            readonly properties: {
                readonly ok: {
                    readonly type: "boolean";
                };
                readonly stopped: {
                    readonly type: "boolean";
                };
                readonly error: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["ok", "stopped"];
            readonly additionalProperties: false;
        };
    };
    readonly readToolContext: {
        readonly input: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                    readonly minLength: 1;
                };
                readonly toolId: {
                    readonly type: "string";
                    readonly enum: readonly ["hyperframes"];
                };
                readonly project: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID", "toolId"];
            readonly additionalProperties: false;
        };
        readonly output: {
            readonly type: "object";
            readonly properties: {
                readonly ok: {
                    readonly type: "boolean";
                };
                readonly selection: {};
                readonly context: {};
                readonly summary: {
                    readonly type: "string";
                };
                readonly error: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["ok"];
            readonly additionalProperties: false;
        };
    };
};
/** JSON schemas for the additive Phase 1 RPC events. */
export declare const TOOL_SURFACE_RPC_EVENTS: {
    readonly "worker.updated": {
        readonly schema: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                };
                readonly workerId: {
                    readonly type: "string";
                };
                readonly roleId: {
                    readonly type: "string";
                };
                readonly status: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID", "workerId", "roleId", "status"];
            readonly additionalProperties: true;
        };
    };
    readonly "assets.changed": {
        readonly schema: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                };
                readonly project: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID"];
            readonly additionalProperties: true;
        };
    };
    readonly "toolSurface.updated": {
        readonly schema: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                };
                readonly toolId: {
                    readonly type: "string";
                };
                readonly status: {
                    readonly type: "string";
                };
                readonly url: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID", "toolId", "status"];
            readonly additionalProperties: true;
        };
    };
};
export { toolSurfaceInfoSchema };
/** Narrowing helper for plain JSON objects. */
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/** Returns a trimmed non-empty string or undefined. */
export declare function nonEmpty(value: unknown): string | undefined;
/** Validates a URL and returns it only when it is http loopback on an explicit port. */
export declare function normalizeLoopbackUrl(raw: string): string | undefined;
/** Returns true only for `http:` loopback URLs on `127.0.0.1` or `localhost`. */
export declare function isLoopbackUrl(raw: string): boolean;
/** Extracts raw URLs from CLI text output. */
export declare function extractUrls(text: string): string[];
/** Parses JSON from raw output, tolerating log lines around the payload. */
export declare function parseJsonOutput(text: string): unknown;
/** Finds the preferred URL-like string in a structured JSON payload (studioUrl before serverUrl). */
export declare function structuredUrl(value: unknown, depth?: number): string | undefined;
/** Extracts a structured error message from a JSON tool payload when `ok === false`. */
export declare function structuredError(value: unknown): string | undefined;
export type ParsedUrlLine = {
    kind: "none";
} | {
    kind: "valid";
    url: string;
} | {
    kind: "invalid";
};
/** Rejects if a subprocess promise does not settle before the timeout. */
export declare function withToolTimeout<T>(promise: Promise<T>, ms: number): Promise<T>;
/** Parses one stdout line for a loopback URL, rejecting any non-loopback URL. */
export declare function parseUrlLine(line: string): ParsedUrlLine;
/** Resolves a loopback preview URL from command stdout/stderr, rejecting external URLs. */
export declare function selectedUrlFromOutput(stdout: string, stderr: string): {
    url?: string;
    error?: string;
};
/** Parses HyperFrames `preview --list --json` output into loopback preview items. */
export declare function parsePreviewItems(text: string): Array<{
    url?: string;
    dir?: string;
}>;
//# sourceMappingURL=rpc-tool-surfaces.d.ts.map