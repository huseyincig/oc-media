/** Cross-platform teardown of a spawned Krita process and its descendants. */
import { type ChildProcess } from "node:child_process";
export declare function safeKill(child: ChildProcess, signal?: NodeJS.Signals): void;
export declare function resolveTaskkillPath(env?: NodeJS.ProcessEnv): string;
export declare function killProcessTree(child: ChildProcess, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<void>;
//# sourceMappingURL=kill-tree.d.ts.map