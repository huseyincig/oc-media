import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseFontBuffer, parseFontFile } from "../src/font-sfnt";

const NAME_CAP = 4 * 1024 * 1024;
const CMAP_CAP = 16 * 1024 * 1024;
const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function buildTableLengthFont(tag: string, length: number): Buffer {
  const offset = 12 + 16, font = Buffer.alloc(offset + length);
  font.writeUInt32BE(0x00010000, 0);
  font.writeUInt16BE(1, 4);
  font.write(tag, 12, 4, "ascii");
  font.writeUInt32BE(offset, 12 + 8);
  font.writeUInt32BE(length, 12 + 12);
  return font;
}

describe("font-sfnt table caps", () => {
  it("rejects over-cap name and cmap tables consistently for buffer and file parsing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-font-caps-"));
    tempDirs.push(dir);
    for (const [tag, cap] of [["name", NAME_CAP], ["cmap", CMAP_CAP]] as const) {
      const fontPath = path.join(dir, `over-${tag}.ttf`), font = buildTableLengthFont(tag, cap + 1);
      writeFileSync(fontPath, font);
      const expected = new RegExp(`${tag} table.*exceeds ${cap} byte limit`);
      let bufferError: Error | undefined, fileError: Error | undefined;
      try { parseFontBuffer(font, fontPath); } catch (error) { bufferError = error as Error; }
      try { parseFontFile(fontPath); } catch (error) { fileError = error as Error; }
      expect(bufferError?.message).toMatch(expected);
      expect(fileError?.message).toBe(bufferError?.message);
    }
  });
});
