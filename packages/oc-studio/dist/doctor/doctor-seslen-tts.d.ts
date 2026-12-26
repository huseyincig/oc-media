import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
export declare const seslenTtsVenvDir: (deps: DoctorDeps) => string;
export declare const seslenTtsVenvPython: (deps: DoctorDeps) => string;
export declare const seslenTtsCliPath: (deps: DoctorDeps) => string;
export declare function probeSeslenTts(deps: DoctorDeps): Promise<DoctorItem>;
/** Plans the isolated venv; uv brings its own Python 3.12, otherwise a system Python is used. */
export declare function planSeslenTtsInstall(deps: DoctorDeps): Promise<{
    steps: DoctorInstallStep[];
    manualCommand: string;
}>;
/** Best-effort links the managed `seslen-tts` CLI into `~/.local/bin` on POSIX. */
export declare function linkSeslenTts(deps: DoctorDeps): void;
//# sourceMappingURL=doctor-seslen-tts.d.ts.map