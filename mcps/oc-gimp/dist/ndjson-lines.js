export function attachNdjsonLineReader(input, maxLineBytes, handlers) {
    let stopped = false, lineChunks = [], lineBytes = 0, oversized = false;
    const cleanup = () => {
        input.removeListener("data", onData);
        input.removeListener("end", onEnd);
        input.removeListener("close", onClose);
        input.removeListener("error", onError);
        input.pause?.();
    };
    const stop = () => {
        if (stopped)
            return;
        stopped = true;
        cleanup();
    };
    const emitLine = () => {
        if (oversized) {
            oversized = false;
            lineChunks = [];
            lineBytes = 0;
            handlers.onOversized();
            return;
        }
        if (lineChunks.length === 0 && lineBytes === 0)
            return;
        const lineBuffer = lineChunks.length === 1 ? lineChunks[0] : Buffer.concat(lineChunks, lineBytes);
        lineChunks = [];
        lineBytes = 0;
        let text = lineBuffer.toString("utf8");
        if (text.endsWith("\r"))
            text = text.slice(0, -1);
        handlers.onLine(text);
    };
    const handlePart = (part) => {
        if (oversized)
            return;
        lineBytes += part.length;
        if (lineBytes > maxLineBytes) {
            oversized = true;
            lineChunks = [];
            return;
        }
        if (part.length > 0)
            lineChunks.push(Buffer.from(part));
    };
    const onData = (chunk) => {
        const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        let start = 0;
        while (start < bytes.length) {
            const newline = bytes.indexOf(0x0a, start);
            if (newline === -1) {
                handlePart(bytes.subarray(start));
                break;
            }
            handlePart(bytes.subarray(start, newline));
            emitLine();
            start = newline + 1;
        }
    };
    const finish = () => {
        if (stopped)
            return;
        stop();
        handlers.onClose();
    };
    const onEnd = () => {
        if (oversized || lineBytes > 0 || lineChunks.length > 0)
            emitLine();
        finish();
    };
    const onClose = () => { finish(); };
    const onError = (error) => { handlers.onError(error); finish(); };
    input.on("data", onData);
    input.on("end", onEnd);
    input.on("close", onClose);
    input.on("error", onError);
    return { stop };
}
//# sourceMappingURL=ndjson-lines.js.map