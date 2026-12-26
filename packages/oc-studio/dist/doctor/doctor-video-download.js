import { createHash } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
export class VideoDownloadError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "VideoDownloadError";
        this.code = code;
    }
}
/** Hosts that serve GitHub release assets, including the targets of their redirects. */
const GITHUB_RELEASE_HOSTS = new Set(["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);
export function isAllowedGithubReleaseHost(host) {
    return GITHUB_RELEASE_HOSTS.has(host.toLowerCase());
}
function isRedirectStatus(status) {
    return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}
function validateHttpsUrl(raw, allowedHost) {
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw new VideoDownloadError("invalid-url", `Invalid download URL: ${raw}`);
    }
    if (url.protocol !== "https:") {
        throw new VideoDownloadError("invalid-url", `Refusing non-HTTPS download URL: ${url.protocol}`);
    }
    if (url.username || url.password) {
        throw new VideoDownloadError("invalid-url", "Refusing download URL with embedded credentials.");
    }
    if (url.port && url.port !== "443") {
        throw new VideoDownloadError("invalid-url", `Refusing non-standard download port: ${url.port}`);
    }
    const host = url.hostname.toLowerCase();
    if (!allowedHost(host)) {
        throw new VideoDownloadError("host-not-allowed", `Download host is not allowed: ${host}`);
    }
    return url;
}
function cancelBody(response) {
    try {
        void response.body?.cancel();
    }
    catch { /* body cancellation is best effort */ }
}
function failureFrom(error, signal, timedOut) {
    if (error instanceof VideoDownloadError)
        return error;
    if (signal?.aborted)
        return new VideoDownloadError("aborted", "Download aborted.");
    if (timedOut)
        return new VideoDownloadError("timeout", "Download timed out.");
    const detail = error instanceof Error ? error.message : String(error);
    return new VideoDownloadError("network", `Download failed: ${detail}`);
}
async function openDownload(fetchImpl, startUrl, policy) {
    if (policy.signal?.aborted)
        throw new VideoDownloadError("aborted", "Download aborted.");
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = policy.timeoutMs ?? 120_000;
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, Math.max(1, timeoutMs));
    const onAbort = () => controller.abort();
    policy.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => {
        clearTimeout(timer);
        policy.signal?.removeEventListener("abort", onAbort);
    };
    const maxRedirects = policy.maxRedirects ?? 5;
    try {
        let current = validateHttpsUrl(startUrl, policy.allowedHost);
        for (let redirects = 0;;) {
            let response;
            try {
                response = await fetchImpl(current.toString(), { redirect: "manual", signal: controller.signal });
            }
            catch (error) {
                throw failureFrom(error, policy.signal, timedOut);
            }
            if (isRedirectStatus(response.status)) {
                if (redirects >= maxRedirects) {
                    cancelBody(response);
                    throw new VideoDownloadError("redirects", `Download exceeded the ${maxRedirects}-redirect limit.`);
                }
                const location = response.headers?.get?.("location");
                cancelBody(response);
                if (!location)
                    throw new VideoDownloadError("redirects", "Redirect response is missing a Location header.");
                let nextRaw;
                try {
                    nextRaw = new URL(location, current).toString();
                }
                catch {
                    throw new VideoDownloadError("redirects", `Invalid redirect location: ${location}`);
                }
                current = validateHttpsUrl(nextRaw, policy.allowedHost);
                redirects += 1;
                continue;
            }
            if (!response.ok) {
                cancelBody(response);
                throw new VideoDownloadError("http-error", `Download failed with HTTP ${response.status}.`);
            }
            const declared = response.headers?.get?.("content-length");
            let declaredBytes;
            if (declared !== null && declared !== undefined && declared.trim().length > 0) {
                const bytes = Number(declared);
                if (Number.isFinite(bytes) && bytes >= 0) {
                    if (bytes > policy.maxBytes) {
                        controller.abort();
                        cancelBody(response);
                        throw new VideoDownloadError("too-large", `Download exceeds the ${policy.maxBytes}-byte limit.`);
                    }
                    declaredBytes = bytes;
                }
            }
            return {
                response,
                abort: () => controller.abort(),
                timedOut: () => timedOut || policy.signal?.aborted === true,
                ...(declaredBytes !== undefined ? { declaredBytes } : {}),
                cleanup,
            };
        }
    }
    catch (error) {
        cleanup();
        throw failureFrom(error, policy.signal, timedOut);
    }
}
async function consumeBody(opened, policy, onChunk) {
    const response = opened.response;
    let total = 0;
    if (response.body && typeof response.body.getReader === "function") {
        const reader = response.body.getReader();
        try {
            for (;;) {
                const chunk = await reader.read();
                if (chunk.done)
                    break;
                if (!chunk.value)
                    continue;
                total += chunk.value.byteLength;
                if (total > policy.maxBytes) {
                    opened.abort();
                    try {
                        await reader.cancel();
                    }
                    catch { /* stream cancellation is best effort */ }
                    throw new VideoDownloadError("too-large", `Download exceeds the ${policy.maxBytes}-byte limit.`);
                }
                onChunk(chunk.value);
            }
        }
        finally {
            try {
                reader.releaseLock();
            }
            catch { /* lock already released */ }
        }
        return total;
    }
    if (opened.declaredBytes === undefined) {
        opened.abort();
        throw new VideoDownloadError("invalid-response", "Download response has no readable body and no Content-Length; refusing an unbounded fallback.");
    }
    if (opened.declaredBytes > policy.maxBytes) {
        opened.abort();
        throw new VideoDownloadError("too-large", `Download exceeds the ${policy.maxBytes}-byte limit.`);
    }
    const fallback = Buffer.from(await response.arrayBuffer());
    total = fallback.byteLength;
    if (total > policy.maxBytes) {
        opened.abort();
        throw new VideoDownloadError("too-large", `Download exceeds the ${policy.maxBytes}-byte limit.`);
    }
    onChunk(fallback);
    return total;
}
/** Downloads an allowlisted HTTPS URL into memory with redirects and size cap enforced. */
export async function downloadBufferWithPolicy(fetchImpl, url, policy) {
    const opened = await openDownload(fetchImpl, url, policy);
    try {
        const chunks = [];
        await consumeBody(opened, policy, (chunk) => chunks.push(Buffer.from(chunk)));
        return Buffer.concat(chunks);
    }
    catch (error) {
        throw failureFrom(error, policy.signal, opened.timedOut());
    }
    finally {
        opened.cleanup();
    }
}
/** Streams an allowlisted HTTPS URL to a temp file while computing its SHA-256 digest. */
export async function downloadFileWithSha256(fetchImpl, url, outputPath, policy) {
    const opened = await openDownload(fetchImpl, url, policy);
    let handle;
    try {
        mkdirSync(dirname(outputPath), { recursive: true, mode: 0o755 });
        handle = openSync(outputPath, "wx", 0o644);
        const hash = createHash("sha256");
        const bytes = await consumeBody(opened, policy, (chunk) => {
            hash.update(chunk);
            writeSync(handle, chunk);
        });
        fsyncSync(handle);
        closeSync(handle);
        handle = undefined;
        return { bytes, sha256: hash.digest("hex") };
    }
    catch (error) {
        if (handle !== undefined) {
            try {
                closeSync(handle);
            }
            catch { /* ignore close failure while unwinding */ }
        }
        try {
            unlinkSync(outputPath);
        }
        catch { /* temp file may not exist */ }
        throw failureFrom(error, policy.signal, opened.timedOut());
    }
    finally {
        opened.cleanup();
    }
}
//# sourceMappingURL=doctor-video-download.js.map