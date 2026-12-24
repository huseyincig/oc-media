import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const fsState = vi.hoisted(() => ({ failStageRename: false }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (
      from: Parameters<typeof actual.renameSync>[0],
      to: Parameters<typeof actual.renameSync>[1],
    ) => {
      if (
        fsState.failStageRename &&
        typeof from === "string" &&
        from.includes(".oc-realesrgan-stage-")
      ) {
        throw Object.assign(new Error("simulated stage rename failure"), { code: "EIO" });
      }
      return actual.renameSync(from, to);
    },
  };
});

import { realesrganInstallDir } from "../src/doctor/doctor-local-tools.js";
import { verifyAndExtractRealesrganZip } from "../src/doctor/doctor-realesrgan-zip.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";
import { buildTestZip, sha256Hex } from "./doctor-zip-fixture.js";

afterEach(() => {
  fsState.failStageRename = false;
  cleanupTempDirs();
});

const VALID_ENTRIES = [
  { name: "realesrgan-ncnn-vulkan", data: "#!/bin/sh\n", method: 8 as const },
  { name: "models/realesrgan-x4plus.param", data: "param-data", method: 8 as const },
];

describe("Real-ESRGAN atomic install replacement", () => {
  it("restores the previous install directory when promoting the staged install fails", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const destDir = realesrganInstallDir(fx.deps);
    mkdirSync(destDir, { recursive: true });
    writeFileSync(join(destDir, "old-file.txt"), "old");
    const zip = buildTestZip(VALID_ENTRIES);
    fsState.failStageRename = true;
    try {
      expect(() =>
        verifyAndExtractRealesrganZip(zip, destDir, "linux", sha256Hex(zip)),
      ).toThrow(/simulated stage rename failure/);
    } finally {
      fsState.failStageRename = false;
    }
    expect(readFileSync(join(destDir, "old-file.txt"), "utf8")).toBe("old");
    expect(existsSync(join(destDir, "realesrgan-ncnn-vulkan"))).toBe(false);
    const parentEntries = readdirSync(join(destDir, ".."));
    expect(parentEntries.some((name) => name.includes("oc-realesrgan-backup-"))).toBe(false);
    expect(parentEntries.some((name) => name.includes(".oc-realesrgan-stage-"))).toBe(false);
  });
});
