export type UpstreamPolicy = "tested" | "exact" | "artifact" | "floor" | "rolling" | "host";
export type UpstreamSource = {
    type: "npm" | "pypi";
    name: string;
} | {
    type: "github";
    repo: string;
    assetPattern?: string;
    includePrereleases?: boolean;
};
export interface UpstreamAsset {
    url: string;
    sha256: string;
    bytes?: number;
}
interface PinnedComponent {
    policy: "tested" | "exact";
    source: UpstreamSource;
    version: string;
    spec: string;
}
interface ArtifactComponent<Keys extends string> {
    policy: "artifact";
    source: UpstreamSource;
    version: string;
    assets: Record<Keys, UpstreamAsset>;
}
interface FloorComponent {
    policy: "floor";
    min: string;
    spec?: string;
}
interface RollingComponent {
    policy: "rolling";
    spec?: string;
}
export interface UpstreamComponents {
    hyperframes: PinnedComponent;
    makemyclip: PinnedComponent;
    "ema-lightning": PinnedComponent;
    "seslen-tts": PinnedComponent;
    "antv-infographic": PinnedComponent;
    "whisper-cpp": ArtifactComponent<"linux-x64" | "linux-arm64" | "win32-x64" | "win32-arm64"> & {
        releasePage: string;
    };
    realesrgan: ArtifactComponent<"win32" | "darwin" | "linux"> & {
        releasePage: string;
    };
    tessdata: ArtifactComponent<"tur" | "deu" | "eng"> & {
        baseUrl: string;
    };
    "whisper-model": {
        policy: "artifact";
        assets: {
            "ggml-small": Required<UpstreamAsset>;
        };
    };
    cmudict: {
        policy: "artifact";
        assets: Record<"dict" | "license", Required<UpstreamAsset>>;
    };
    node: FloorComponent;
    "node-makemyclip": FloorComponent;
    inkscape: FloorComponent;
    gimp: FloorComponent;
    krita: FloorComponent;
    torch: FloorComponent;
    "edge-tts": FloorComponent;
    "yt-dlp": RollingComponent;
    scenedetect: RollingComponent;
    rembg: RollingComponent;
    ffmpeg: RollingComponent;
    tesseract: RollingComponent;
    opencode: {
        policy: "host";
        source: UpstreamSource;
        min: string;
        below: string;
    };
    "gui-contract": {
        policy: "host";
        version: string;
    };
}
export interface UpstreamManifest {
    schemaVersion: 1;
    components: UpstreamComponents;
}
/** Validates a manifest (JSON text or parsed value) and expands its `{version}` templates. */
export declare function loadUpstreamManifest(raw: unknown): UpstreamManifest;
export declare const upstream: UpstreamComponents;
/** The package spec handed to npm, pip, or uv. */
export declare function installSpec(id: keyof UpstreamComponents): string;
/** Drops trailing `.0` segments for display, e.g. `24.0.0` becomes `24`. */
export declare function shortVersion(version: string): string;
/** Orders two versions of the same scheme; `undefined` when they cannot be compared. */
export declare function compareVersions(a: string, b: string): -1 | 0 | 1 | undefined;
/** True when `version` is comparable with and older than `reference`. */
export declare function isOlderVersion(version: string | undefined, reference: string): boolean;
/** Informational note for a version above the tested pin, or `undefined`. */
export declare function newerThanTestedNote(version: string | undefined, tested: string): string | undefined;
export {};
//# sourceMappingURL=upstream-manifest.d.ts.map