/** Instruction-entry key carrying watchdog recovery guidance to a parent. */
export const WATCHDOG_RECOVERY_INSTRUCTION_KEY = "oc-studio-worker-recovery";
/** Minimum interval between non-transition worker detail telemetry pushes. */
export const WORKER_DETAIL_EMIT_INTERVAL_MS = 2_000;
/** Timeout for one best-effort session metadata lookup. */
export const WATCHDOG_LOOKUP_TIMEOUT_MS = 2_000;
/** Minimum delay between retries after a transient session lookup failure. */
export const WATCHDOG_LOOKUP_RETRY_MS = 5_000;
export const TAIL_MAX_CHARS = 8_192;
export const CLEAN_TAIL_MAX_CHARS = 2_048;
export const SILENT_HEAL_MIN_CHARS = 24;
export const LOOP_CLEAR_MIN_CHARS = 200;
export const MAX_SESSION_META = 1_000;
export const MAX_PENDING_TOOLS = 64;
export const MAX_TOOL_NAMES = 64;
export const MAX_PARENT_HOPS = 8;
export const MAX_LOOKUP_QUEUE = 32;
export const MAX_INTERRUPT_ATTEMPTS = 2;
export const MAX_INTERRUPTED_TOMBSTONES = 200;
export const LOOP_SCAN_MIN_CHARS = 256;
export const LOOP_SCAN_INTERVAL_MS = 2_000;
export const TERMINAL_EXECUTION_EVENTS = new Set([
    "session.execution.succeeded",
    "session.execution.failed",
    "session.execution.interrupted",
]);
//# sourceMappingURL=types.js.map