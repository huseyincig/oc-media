import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_WATCHDOG_CONFIG, loadConfig, resolveWatchdogConfig } from "../src/config.js";
import { KNOWN_VIDEO_ENCODERS, normalizeHardwareConfig } from "../src/hardware-config.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("normalizeHardwareConfig", () => {
  it("accepts every valid field", () => {
    const warnings: string[] = [];
    const value = { profile: "standard", preferredVideoEncoder: "h264_nvenc", realesrganTileSize: 256 };
    expect(normalizeHardwareConfig(value, {}, warnings)).toEqual(value);
    expect(warnings).toEqual([]);
  });

  it("allow-lists exactly the probed encoders", () => {
    expect([...KNOWN_VIDEO_ENCODERS].sort()).toEqual([
      "av1_nvenc", "h264_amf", "h264_nvenc", "h264_qsv", "h264_vaapi",
      "h264_videotoolbox", "hevc_nvenc", "hevc_videotoolbox", "libx264",
    ]);
  });

  it("warns per invalid field and keeps the previous value", () => {
    const warnings: string[] = [];
    const base = { profile: "compact" as const, preferredVideoEncoder: "libx264", realesrganTileSize: 128 };
    const next = normalizeHardwareConfig(
      { profile: "huge", preferredVideoEncoder: "libx264; rm -rf /", realesrganTileSize: 31 },
      base,
      warnings,
      "global.hardware",
    );
    expect(next).toEqual(base);
    expect(warnings).toHaveLength(3);
    expect(warnings.every((warning) => warning.includes("global.hardware"))).toBe(true);
  });

  it.each([0, 32, 1024])("accepts tile size %s", (size) => {
    expect(normalizeHardwareConfig({ realesrganTileSize: size }).realesrganTileSize).toBe(size);
  });

  it.each([1, 1025, 200.5, "200", -1, Number.NaN])("rejects tile size %s", (size) => {
    expect(normalizeHardwareConfig({ realesrganTileSize: size }).realesrganTileSize).toBeUndefined();
  });

  it("warns when the block is not an object", () => {
    const warnings: string[] = [];
    expect(normalizeHardwareConfig("fast", { profile: "auto" }, warnings)).toEqual({ profile: "auto" });
    expect(warnings).toHaveLength(1);
  });
});

describe("loadConfig hardware layering", () => {
  it("merges hardware per field across layers and keeps watchdog exports working", () => {
    const root = mkdtempSync(join(tmpdir(), "oc-hw-config-"));
    dirs.push(root);
    const userConfigDir = join(root, "user");
    const workspaceDir = join(root, "workspace");
    mkdirSync(userConfigDir, { recursive: true });
    mkdirSync(join(workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(
      join(userConfigDir, "oc-studio.json"),
      JSON.stringify({ global: { hardware: { profile: "workstation", realesrganTileSize: 256 } } }),
    );
    writeFileSync(
      join(workspaceDir, ".opencode", "oc-studio.json"),
      JSON.stringify({ global: { hardware: { realesrganTileSize: 5000, preferredVideoEncoder: "libx264" } } }),
    );
    const loaded = loadConfig({ workspaceDir, packageRoot: root, userConfigDir });
    expect(loaded.config.global.hardware).toEqual({
      profile: "workstation",
      realesrganTileSize: 256,
      preferredVideoEncoder: "libx264",
    });
    expect(loaded.warnings.some((warning) => warning.includes("realesrganTileSize"))).toBe(true);
    expect(loaded.config.global.watchdog).toEqual(DEFAULT_WATCHDOG_CONFIG);
    expect(resolveWatchdogConfig({ enabled: false }).enabled).toBe(false);
  });
});
