/** Bounded newline-delimited UTF-8 line reader for stdio transports. */
export interface NdjsonLineHandlers {
    onLine(line: string): void;
    onOversized(): void;
    onError(error: Error): void;
    onClose(): void;
}
export interface NdjsonLineReader {
    stop(): void;
}
export declare function attachNdjsonLineReader(input: NodeJS.ReadableStream, maxLineBytes: number, handlers: NdjsonLineHandlers): NdjsonLineReader;
//# sourceMappingURL=ndjson-lines.d.ts.map