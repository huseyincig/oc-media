import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
export class QaOversizeError extends Error {
    constructor(maxBytes) {
        super(`File exceeds the ${maxBytes} byte hashing cap.`);
        this.name = "QaOversizeError";
    }
}
/** Streams a file through SHA-256; the size is the number of bytes actually hashed. */
export async function hashFile(absPath, signal, maxBytes = Number.POSITIVE_INFINITY) {
    signal?.throwIfAborted();
    if (maxBytes !== Number.POSITIVE_INFINITY && (await stat(absPath)).size > maxBytes)
        throw new QaOversizeError(maxBytes);
    const hash = createHash("sha256");
    let sizeBytes = 0;
    for await (const chunk of createReadStream(absPath, signal ? { signal } : {})) {
        const bytes = chunk;
        sizeBytes += bytes.length;
        // The file can grow while it is being read.
        if (sizeBytes > maxBytes)
            throw new QaOversizeError(maxBytes);
        hash.update(bytes);
    }
    signal?.throwIfAborted();
    return { sha256: hash.digest("hex"), sizeBytes };
}
//# sourceMappingURL=qa-hash.js.map