import { posix, win32 } from "node:path";
export type DoctorPathApi = typeof posix | typeof win32;
/** True when a path is rooted on a Windows drive letter or UNC share. */
export declare function isWindowsRootedPath(value: string | undefined): boolean;
/** Selects win32 path math whenever the platform or any supplied path is Windows-rooted. */
export declare function pathApiFor(platform: NodeJS.Platform, ...paths: Array<string | undefined>): DoctorPathApi;
//# sourceMappingURL=doctor-path.d.ts.map