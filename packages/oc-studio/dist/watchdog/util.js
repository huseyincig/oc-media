/** Layer 0: tiny defensive helpers shared by the watchdog modules. */
export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function nonEmpty(value) {
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
export function iso(ms) {
    if (!Number.isFinite(ms))
        return new Date(0).toISOString();
    try {
        return new Date(ms).toISOString();
    }
    catch {
        return new Date(0).toISOString();
    }
}
export function secondsSince(now, then) {
    if (!Number.isFinite(now) || !Number.isFinite(then))
        return 0;
    return Math.max(0, Math.round((now - then) / 1_000));
}
export function safeCall(action) {
    if (!action)
        return;
    try {
        const result = action();
        if (result && typeof result.then === "function") {
            void Promise.resolve(result).catch(() => undefined);
        }
    }
    catch {
        // Watchdog side effects are best-effort and must never fail the event stream.
    }
}
export function logWarning(message) {
    try {
        console.warn(`[oc-studio watchdog] ${message}`);
    }
    catch {
        // Logging must never throw.
    }
}
export function errorText(error) {
    if (error instanceof Error)
        return error.message;
    return typeof error === "string" ? error : "unknown error";
}
//# sourceMappingURL=util.js.map