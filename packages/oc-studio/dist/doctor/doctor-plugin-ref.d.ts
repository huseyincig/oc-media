/** Returns the `file://` URL for a package root on the target platform. */
export declare function fileUrlFor(packageRoot: string, platform: NodeJS.Platform): string;
/** True when a plugin reference targets `oc-studio` (including versioned specs like `oc-studio@latest`) or this package root. */
export declare function isOcStudioPluginReference(raw: unknown, packageRoot: string, platform?: NodeJS.Platform): boolean;
//# sourceMappingURL=doctor-plugin-ref.d.ts.map