import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { OC_DOCTOR_OUTPUT_SCHEMA, registerDoctorTools } from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import { probeOcStudioConfig, runDoctor } from "../src/doctor/doctor-probes-env.js";
import type { DoctorExec, DoctorReport } from "../src/doctor/doctor-types.js";
import { registerStudioTools } from "../src/tool-registration.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

interface Schema {
  type?: string;
  enum?: unknown[];
  required?: readonly string[];
  properties?: Record<string, Schema>;
  items?: Schema;
}

function validateSchema(value: unknown, schema: Schema, path = "$"): string[] {
  const actual = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (schema.type && actual !== schema.type) return [`${path}: expected ${schema.type}, got ${actual}`];
  const errors: string[] = [];
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: value not in enum`);
  if (actual === "array" && schema.items) {
    (value as unknown[]).forEach((item, index) => errors.push(...validateSchema(item, schema.items!, `${path}[${index}]`)));
  }
  if (actual === "object") {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in record)) errors.push(`${path}: missing required ${key}`);
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (record[key] !== undefined) errors.push(...validateSchema(record[key], child, `${path}.${key}`));
    }
  }
  return errors;
}

const system = () => ({ cpuModel: "Virtual CPU", threads: 4, totalMemBytes: 8 * 1024 ** 3 });

function ffmpegHost() {
  const calls: string[] = [];
  const exec: DoctorExec = async (file, args) => {
    calls.push([file, ...args].join(" "));
    if (/ff(mpeg|probe)$/.test(file)) {
      if (args.includes("-version")) {
        return execResult(file, args, { stdout: `${file.split("/").pop()} version 7.1 Copyright` });
      }
      return execResult(file, args);
    }
    return execFail(file, args);
  };
  // No directory listings: the real host's GPUs in /sys must not leak into the fixture.
  const fx = makeRepoFixture({ exec, system, readDir: () => [] });
  for (const name of ["ffmpeg", "ffprobe"]) writeFileSync(join(fx.binDir, name), "");
  return { fx, calls, exec };
}

function doctorTool(host: ReturnType<typeof ffmpegHost>): DoctorToolDefinitionLike {
  const tools: DoctorToolDefinitionLike[] = [];
  registerDoctorTools({ add: (tool) => tools.push(tool) }, {
    workspaceDir: host.fx.workspaceDir,
    packageRoot: host.fx.packageRoot,
    deps: {
      platform: "linux",
      env: host.fx.env,
      homeDir: host.fx.homeDir,
      exec: host.exec,
      system,
      readDir: () => [],
      fetchImpl: (async () => new Response(null, { status: 503 })) as typeof fetch,
    },
  });
  return tools.find((tool) => tool.name === "oc_doctor")!;
}

describe("hardware profile in the doctor", () => {
  it("adds an ok, non-fixable item that is never an apply target", async () => {
    const { fx } = ffmpegHost();
    const report = await runDoctor(fx.deps, { scope: "project" });
    const item = report.items.find((entry) => entry.id === "hardware")!;
    expect(item).toMatchObject({ title: "Hardware profile", status: "ok", fixable: false });
    expect(item.target).toBeUndefined();
    expect(item.summary).toContain("compact");
    expect([...report.missing, ...report.outdated]).not.toContain("hardware");
    expect(report.warnings.join(" ")).not.toContain("Hardware");
    expect(report.hardware?.recommendations.videoEncoder.name).toBe("libx264");
  });

  it("keeps report.ok true when a CPU-only host passes every other check", async () => {
    const { fx } = ffmpegHost();
    const report = await runDoctor(fx.deps, { scope: "project" });
    const others = report.items.filter((entry) => entry.id !== "hardware");
    const hardware = report.items.filter((entry) => entry.id === "hardware");
    expect(report.ok).toBe(others.every((entry) => entry.status === "ok" || entry.status === "skipped"));
    expect(hardware.map((entry) => entry.status)).toEqual(["ok"]);
  });

  it("runs only the FFmpeg and hardware probes for section=hardware", async () => {
    const host = ffmpegHost();
    const result = await doctorTool(host).execute({ section: "hardware" }, {});
    const report = result.output as DoctorReport;
    expect(report.section).toBe("hardware");
    expect(report.items.map((entry) => entry.id)).toEqual(["ffmpeg", "hardware"]);
    expect(report.ok).toBe(true);
    expect(host.calls.join("\n")).not.toMatch(/inkscape|gimp|krita|hyperframes|\bgit\b|yt-dlp/i);
    expect(result.content).toContain("hardware profile only");
    expect(result.content).not.toContain("environment OK");
    expect(result.content).toContain("-c:v libx264");
    expect(validateSchema(report, OC_DOCTOR_OUTPUT_SCHEMA as unknown as Schema)).toEqual([]);
  });

  it("declares every emitted recommendation field in the output schema", async () => {
    const result = await doctorTool(ffmpegHost()).execute({ section: "hardware" }, {});
    const emitted = (result.output as DoctorReport).hardware!.recommendations;
    const hardware = (OC_DOCTOR_OUTPUT_SCHEMA.properties as unknown as Record<string, Schema>).hardware!;
    const declared = hardware.properties!.recommendations!.properties ?? {};
    expect(hardware.properties).toHaveProperty("platform");
    expect(Object.keys(declared).sort()).toEqual(Object.keys(emitted).sort());
    expect(Object.keys(declared.videoEncoder?.properties ?? {}).sort()).toEqual(Object.keys(emitted.videoEncoder).sort());
  });

  it("rejects an unknown section and declares it in the input schema", async () => {
    const tool = doctorTool(ffmpegHost());
    await expect(tool.execute({ section: "gpu" }, {})).rejects.toThrow("invalid-section");
    expect(tool.input).toMatchObject({ properties: { section: { enum: ["all", "hardware"] } } });
  });

  it("surfaces invalid global.hardware values as config warnings", () => {
    const { fx } = ffmpegHost();
    mkdirSync(join(fx.workspaceDir, ".opencode"), { recursive: true });
    writeFileSync(
      join(fx.workspaceDir, ".opencode", "oc-studio.json"),
      JSON.stringify({ global: { hardware: { preferredVideoEncoder: "nope" } } }),
    );
    const item = probeOcStudioConfig(fx.deps);
    expect(item.status).toBe("warning");
    expect(item.summary).toContain("preferredVideoEncoder");
  });

  it("reads the hardware config on every call through registerStudioTools", async () => {
    const host = ffmpegHost();
    let config = createDefaultConfig();
    const tools: DoctorToolDefinitionLike[] = [];
    const editor = { add: (tool: DoctorToolDefinitionLike) => tools.push(tool) };
    registerStudioTools(editor, {
      workspaceDir: host.fx.workspaceDir,
      packageRoot: host.fx.packageRoot,
      ctx: {},
      config,
      getConfig: () => config,
      listModels: () => [],
      seatSummary: "",
    });
    const delegate = () => tools.find((tool) => tool.name === "oc_delegate")!.description;
    const before = delegate();
    const doctor = tools.find((tool) => tool.name === "oc_doctor")!;
    config = createDefaultConfig();
    config.global.hardware = { profile: "workstation" };
    const result = await doctor.execute({ section: "hardware" }, {});
    expect((result.output as DoctorReport).hardware).toMatchObject({ tier: "workstation", tierSource: "config" });
    expect(delegate()).toBe(before);
  });
});
