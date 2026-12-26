import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
import type { HardwareFacts } from "./hardware-profile.js";
/** Collects what this machine can actually do. Never throws; missing data stays empty or null. */
export declare function probeHardwareFacts(deps: DoctorDeps, ffmpeg: DoctorItem): Promise<HardwareFacts>;
//# sourceMappingURL=doctor-hardware.d.ts.map