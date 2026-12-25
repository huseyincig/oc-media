import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";

export interface TestZipEntry {
  name: string;
  data?: Buffer | string;
  method?: 0 | 8;
  externalAttributes?: number;
  localName?: string;
}

/** Builds a minimal ZIP archive for pure-Node extractor tests. */
export function buildTestZip(entries: TestZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? "", "utf8");
    const method = entry.method ?? 0;
    const compressed = method === 8 ? deflateRawSync(data) : data;
    const centralName = Buffer.from(entry.name, "utf8");
    const localName = Buffer.from(entry.localName ?? entry.name, "utf8");
    const local = Buffer.alloc(30 + localName.length + compressed.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(localName.length, 26);
    localName.copy(local, 30);
    compressed.copy(local, 30 + localName.length);
    const central = Buffer.alloc(46 + centralName.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(centralName.length, 28);
    const defaultMode = entry.name.endsWith("/") ? 0o040644 : 0o100644;
    const externalAttributes = entry.externalAttributes ?? ((defaultMode << 16) >>> 0);
    central.writeUInt32LE(externalAttributes >>> 0, 38);
    central.writeUInt32LE(localOffset, 42);
    centralName.copy(central, 46);
    locals.push(local);
    centrals.push(central);
    localOffset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...locals, directory, eocd]);
}

export function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}
