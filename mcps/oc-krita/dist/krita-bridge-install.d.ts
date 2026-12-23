import type { KritaResourcePaths } from "./krita-discovery.js";
export declare const KRITA_BRIDGE_PLUGIN_NAME = "oc_krita_bridge";
export declare const KRITA_BRIDGE_DESKTOP_FILE = "oc_krita_bridge.desktop";
export declare function isPluginEnabledInRc(content: string): boolean;
export declare function setPluginEnabledInRc(content: string, enabled: boolean): string;
export declare function atomicWriteFileSync(targetPath: string, content: Buffer | string): void;
export declare function readTextIfExists(targetPath: string): string;
export declare function defaultBundledPykritaDir(): string;
export declare function safeExists(check: (c: string) => boolean, candidatePath: string): boolean;
export declare function assertSafePluginDir(pluginDir: string, createError: (msg: string, code: string) => Error): void;
export declare function copyPluginAtomically(sourceDir: string, paths: KritaResourcePaths, createError: (msg: string, code: string) => Error): string[];
//# sourceMappingURL=krita-bridge-install.d.ts.map