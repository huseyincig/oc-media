import type { BinaryProbe } from "./doctor-probe-helper.js";
import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
export declare const WHISPER_CPP_RELEASE_TAG = "b5907";
export declare const WHISPER_CPP_RELEASE_URLS: {
    readonly linux: {
        readonly x64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz";
        readonly arm64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-arm64.tar.gz";
    };
    readonly win32: {
        readonly x64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip";
        readonly arm64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cpu-arm64.zip";
    };
};
export declare const WHISPER_CPP_RELEASE_SHA256: {
    readonly linux: {
        readonly x64: "a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd";
        readonly arm64: "da2e86ac058e1db0281167355428665b82c0d92e4506d186a3894bec55ceefef";
    };
    readonly win32: {
        readonly x64: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b";
        readonly arm64: "4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd";
    };
};
export declare const WHISPER_SMALL_MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin";
export declare const WHISPER_SMALL_MODEL_BYTES = 487601967;
export declare const WHISPER_SMALL_MODEL_SHA256 = "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b";
export declare const WHISPER_MODEL_MIN_BYTES = 400000000;
export declare const WHISPER_MODEL_OVERRIDE_MIN_BYTES = 50000000;
export declare const MAX_WHISPER_CPP_DOWNLOAD_BYTES: number;
export declare const MAX_WHISPER_MODEL_DOWNLOAD_BYTES: number;
export declare const MAKEMYCLIP_MIN_NODE_MAJOR = 24;
export declare function whisperCppReleaseUrl(platform: NodeJS.Platform, arch: string): string | undefined;
export declare function whisperCppReleaseSha256(platform: NodeJS.Platform, arch: string): string | undefined;
/** Returns the isolated venv directory used for PySceneDetect (scenedetect-headless). */
export declare function scenedetectVenvDir(deps: DoctorDeps): string;
/** Returns the managed Whisper.cpp tools directory for the current platform. */
export declare function whisperInstallDir(deps: DoctorDeps): string;
/** Returns the central shared Whisper.cpp model cache directory. */
export declare function whisperModelDir(deps: DoctorDeps): string;
/** Returns the central shared path for the Whisper.cpp multilingual small model. */
export declare function whisperModelPath(deps: DoctorDeps): string;
/** Returns the managed npm global prefix for user-local CLI installs. */
export declare function managedNpmPrefixDir(deps: DoctorDeps): string;
/** Probes PySceneDetect, preferring SCENEDETECT_BIN, its isolated venv, then PATH. */
export declare function probeScenedetect(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes the Node.js binary used for the MakeMyClip Node.js >= 24 gate. */
export declare function probeNodeVersion(deps: DoctorDeps): Promise<BinaryProbe | undefined>;
/** Probes MakeMyClip Editor CLI after enforcing its Node.js >= 24 requirement. */
export declare function probeMakeMyClip(deps: DoctorDeps): Promise<DoctorItem>;
/** Probes Whisper.cpp CLI honoring env overrides, managed dirs, and PATH/Homebrew. */
export declare function probeWhisperCpp(deps: DoctorDeps): Promise<DoctorItem>;
export interface ModelInspection {
    exists: boolean;
    valid: boolean;
    size?: number;
    detail?: string;
}
export interface ModelInspectionOptions {
    /** Require an exact byte size (used for the central ggml-small.bin path). */
    exactBytes?: number;
    /** Require a minimum byte size (used for custom env override models). */
    minBytes?: number;
}
export declare function inspectWhisperModelFile(deps: DoctorDeps, candidate: string, options?: ModelInspectionOptions): ModelInspection;
/** Probes the central Whisper.cpp small model without triggering downloads. */
export declare function probeWhisperModel(deps: DoctorDeps): Promise<DoctorItem>;
/** Finds the bundled @makemyclip/editor/skills directory in a global npm package. */
export declare function findBundledMakeMyClipSkillsDir(deps: DoctorDeps): Promise<string | undefined>;
export declare function makeMyClipSkillCandidates(deps: DoctorDeps, roots: string[]): string[];
/** Probes installed upstream MakeMyClip editor skill locations. */
export declare function probeMakeMyClipSkills(deps: DoctorDeps): Promise<DoctorItem>;
//# sourceMappingURL=doctor-video-tools.d.ts.map