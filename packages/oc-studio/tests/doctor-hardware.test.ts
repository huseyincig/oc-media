import { afterEach, describe, expect, it, vi } from "vitest";
import { probeHardwareFacts } from "../src/doctor/doctor-hardware.js";
import { findOnPath, refreshWindowsPathDirs, runCapture } from "../src/doctor/doctor-proc.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExecOptions, DoctorExecResult, DoctorItem } from "../src/doctor/doctor-types.js";
import { execFail, execResult } from "./doctor-fixtures.js";

const GIB = 1024 ** 3;
const PS = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

const ffmpeg = (version = "7.1", path = "/usr/bin/ffmpeg"): DoctorItem => ({
  id: "ffmpeg", title: "FFmpeg", status: "ok", summary: "ok", fixable: false, path, version,
});

type Reply = Partial<DoctorExecResult> | undefined;
interface Call { file: string; args: string[]; options?: DoctorExecOptions }

const encoderOf = (args: readonly string[]): string | undefined =>
  args.includes("lavfi") ? args[args.indexOf("-c:v") + 1] : undefined;

function harness(reply: (call: Call) => Reply, overrides: Partial<DoctorDeps> = {}) {
  const calls: Call[] = [];
  const deps = createDoctorDeps({
    platform: "linux",
    env: { PATH: "/usr/bin", SystemRoot: "C:\\Windows" },
    homeDir: "/home/test",
    workspaceDir: "/tmp/ws",
    system: () => ({ cpuModel: "Test CPU", threads: 12, totalMemBytes: 16 * GIB }),
    existsSync: () => true,
    readText: () => undefined,
    readDir: () => [],
    exec: async (file, args, options) => {
      const call = { file, args, ...(options ? { options } : {}) };
      calls.push(call);
      const result = reply(call);
      return result ? execResult(file, args, result) : execFail(file, args);
    },
    ...overrides,
  });
  const probes = () => calls.filter((call) => encoderOf(call.args));
  return { deps, calls, probes };
}

const failed: Partial<DoctorExecResult> = { ok: false, status: 1, stderr: "Cannot load driver" };
const timedOut: Partial<DoctorExecResult> = { ok: false, status: null, timedOut: true };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GPU detection", () => {
  const windows = (rows: unknown[], smi?: string) =>
    harness(({ file }) => {
      if (/nvidia-smi/i.test(file)) return smi === undefined ? undefined : { stdout: smi };
      if (file === PS) return { stdout: JSON.stringify(rows) };
      return undefined;
    }, { platform: "win32" });

  it("treats a capped AdapterRAM without the 64-bit value as unknown", async () => {
    const h = windows([{ name: "AMD Radeon RX 7800", pnp: "PCI\\VEN_1002", adapterRam: 4293918720 }]);
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.gpus).toEqual([{ name: "AMD Radeon RX 7800", vendor: "amd", vramMiB: null }]);
  });

  it("prefers the 64-bit registry value and calls PowerShell without a shell string", async () => {
    const h = windows([
      { name: "AMD Radeon RX 7800", pnp: "PCI\\VEN_1002", adapterRam: 4293918720, qwMemorySize: 16 * GIB },
    ]);
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.gpus[0]?.vramMiB).toBe(16384);
    const call = h.calls.find((entry) => entry.file === PS)!;
    expect(call.args.slice(0, 3)).toEqual(["-NoProfile", "-NonInteractive", "-Command"]);
    expect(call.args[3]).toContain("Win32_VideoController");
    expect(call.args[3]).toContain("HardwareInformation.qwMemorySize");
    expect(call.args[3]).toContain("{4d36e968-e325-11ce-bfc1-08002be10318}");
    expect(call.options?.timeoutMs).toBe(4000);
  });

  it("maps nvidia-smi [N/A] memory to unknown", async () => {
    const h = harness(({ file }) => (/nvidia-smi/.test(file) ? { stdout: "NVIDIA A100, [N/A]\n" } : undefined));
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.gpus).toEqual([{ name: "NVIDIA A100", vendor: "nvidia", vramMiB: null }]);
  });

  it("keeps both GPUs of a hybrid laptop without duplicating NVIDIA", async () => {
    const h = windows(
      [
        { name: "Intel(R) UHD Graphics", pnp: "PCI\\VEN_8086", adapterRam: GIB },
        { name: "NVIDIA GeForce GTX 1650", pnp: "PCI\\VEN_10DE", adapterRam: 4293918720 },
      ],
      "NVIDIA GeForce GTX 1650, 4096\r\n",
    );
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.gpus).toEqual([
      { name: "NVIDIA GeForce GTX 1650", vendor: "nvidia", vramMiB: 4096 },
      { name: "Intel(R) UHD Graphics", vendor: "intel", vramMiB: 1024 },
    ]);
    expect(h.probes().map((call) => encoderOf(call.args))).toEqual(
      expect.arrayContaining(["libx264", "h264_nvenc", "h264_qsv"]),
    );
  });

  it("reads Linux sysfs and survives unreadable files", async () => {
    const h = harness(
      ({ file }) =>
        file.endsWith("lspci")
          ? { stdout: "0000:03:00.0 VGA compatible controller: AMD [Radeon RX 6600] (rev c1)\n" }
          : undefined,
      {
        readDir: (dir) => (dir === "/sys/class/drm" ? ["card0", "card0-HDMI-A-1", "card1"] : []),
        readText: (path) => {
          if (path.includes("card1")) throw new Error("config-io-error: EACCES");
          if (path.endsWith("/vendor")) return "0x1002\n";
          return String(8 * GIB);
        },
      },
    );
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.gpus).toEqual([{ name: "AMD [Radeon RX 6600]", vendor: "amd", vramMiB: 8192 }]);
  });

  it("uses unified memory on Apple Silicon without any subprocess for the GPU", async () => {
    const h = harness(() => ({}), {
      platform: "darwin",
      system: () => ({ cpuModel: "Apple M2 Pro", threads: 12, totalMemBytes: 32 * GIB }),
    });
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.gpus).toEqual([{ name: "Apple M2 Pro", vendor: "apple", vramMiB: null }]);
    expect(h.calls.every((call) => encoderOf(call.args))).toBe(true);
    expect(h.probes().map((call) => encoderOf(call.args))).toEqual([
      "libx264", "h264_videotoolbox", "hevc_videotoolbox",
    ]);
  });

  it("asks for a larger capture when parsing Intel Mac system_profiler JSON", async () => {
    const json = JSON.stringify({
      SPDisplaysDataType: [
        { sppci_model: "AMD Radeon Pro 5500M", spdisplays_vram: "8 GB", filler: "x".repeat(8000) },
      ],
    });
    const h = harness(({ file }) => (file.endsWith("system_profiler") ? { stdout: json } : undefined), {
      platform: "darwin",
      system: () => ({ cpuModel: "Intel(R) Core(TM) i9", threads: 16, totalMemBytes: 32 * GIB }),
    });
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.gpus).toEqual([{ name: "AMD Radeon Pro 5500M", vendor: "amd", vramMiB: 8192 }]);
    expect(h.calls[0]?.options?.maxCaptureChars).toBe(65536);
  });
});

describe("Windows PATH lookup", () => {
  const env = { PATH: ".;bin;C:tools;C:\\Tools", SystemRoot: "C:\\Windows" };

  it("never resolves a command through a relative PATH entry", async () => {
    const options = { platform: "win32" as const, env, existsSync: () => true, includeWindowsRegistryRefresh: false };
    expect((await findOnPath("tool.exe", options))?.toLowerCase()).toBe("c:\\tools\\tool.exe");
  });

  it("drops relative entries from the refreshed directory list", async () => {
    expect(await refreshWindowsPathDirs(async (file, args) => execFail(file, args), env)).toEqual(["C:\\Tools"]);
  });
});

describe("runCapture capture limit", () => {
  const print = (chars: number) => ["-e", `process.stdout.write("x".repeat(${chars}))`];

  it("keeps 4096 chars by default, honors a larger request and clamps it", async () => {
    expect((await runCapture(process.execPath, print(10_000))).stdout).toHaveLength(4096);
    expect((await runCapture(process.execPath, print(10_000), { maxCaptureChars: 20_000 })).stdout).toHaveLength(10_000);
    const huge = await runCapture(process.execPath, print(70_000), { maxCaptureChars: 1_000_000 });
    expect(huge.stdout).toHaveLength(65_536);
    expect(huge.truncated).toBe(true);
  });
});

describe("FFmpeg encoder probe", () => {
  const nvidiaHost = (probe: (encoder: string) => Reply, overrides: Partial<DoctorDeps> = {}) =>
    harness(({ file, args }) => {
      if (/nvidia-smi/.test(file)) return { stdout: "NVIDIA RTX 4070, 12282\n" };
      const encoder = encoderOf(args);
      return encoder ? probe(encoder) : undefined;
    }, overrides);

  it("encodes a real frame and marks a failing encoder unverified", async () => {
    const h = nvidiaHost((encoder) => (encoder === "h264_nvenc" ? failed : {}));
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.encoders.map((entry) => [entry.name, entry.verified])).toEqual([
      ["libx264", true], ["h264_nvenc", false], ["hevc_nvenc", true], ["av1_nvenc", true],
    ]);
    const call = h.probes()[0]!;
    expect(call.file).toBe("/usr/bin/ffmpeg");
    expect(call.args.join(" ")).toContain("-nostdin -hide_banner -v error -f lavfi -i color=c=black:s=256x256:d=0.1");
    expect(call.args.slice(-3)).toEqual(["-f", "null", "-"]);
    expect(call.options?.timeoutMs).toBe(4000);
  });

  it("skips encoder probes unless ffmpeg is ok", async () => {
    const h = nvidiaHost(() => ({}));
    const facts = await probeHardwareFacts(h.deps, { ...ffmpeg(), status: "missing" });
    expect(facts.encoders).toEqual([]);
    expect(h.probes()).toEqual([]);
  });

  it("passes the VAAPI device before the input and falls through render nodes", async () => {
    const h = harness(
      ({ file, args }) => {
        if (file.endsWith("lspci")) return { stdout: "00:02.0 VGA compatible controller: Intel UHD\n" };
        if (args.includes("/dev/dri/renderD128")) return failed;
        return encoderOf(args) ? {} : undefined;
      },
      { readDir: (dir) => (dir === "/dev/dri" ? ["card0", "renderD129", "renderD128"] : []) },
    );
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    const vaapi = facts.encoders.find((entry) => entry.name === "h264_vaapi")!;
    expect(vaapi.verified).toBe(true);
    expect(vaapi.ffmpegInputArgs).toEqual(["-vaapi_device", "/dev/dri/renderD129"]);
    expect(vaapi.ffmpegVideoArgs).toContain("format=nv12,hwupload");
    const args = h.probes().at(-1)!.args;
    expect(args.indexOf("-vaapi_device")).toBeLessThan(args.indexOf("-i"));
  });

  it("probes an explicitly preferred encoder outside the vendor candidates", async () => {
    const h = harness(({ args }) => (encoderOf(args) ? {} : undefined), {
      hardwareConfig: () => ({ preferredVideoEncoder: "h264_amf" }),
    });
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.encoders.map((entry) => entry.name)).toEqual(["libx264", "h264_amf"]);
  });

  it("records timeouts and stops at the 12 second total budget", async () => {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const h = nvidiaHost(() => {
      now += 4_000;
      return timedOut;
    });
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.encoders.map((entry) => entry.status)).toEqual(["timeout", "timeout", "timeout"]);
    expect(h.probes()).toHaveLength(3);
    expect(facts.warnings.join(" ")).toContain("budget");
  });

  it("retries a timed-out encoder only after the 10 minute TTL", async () => {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const h = harness(({ args }) => (encoderOf(args) ? timedOut : undefined));
    await probeHardwareFacts(h.deps, ffmpeg());
    await probeHardwareFacts(h.deps, ffmpeg());
    expect(h.probes()).toHaveLength(1);
    now += 10 * 60_000 + 1;
    await probeHardwareFacts(h.deps, ffmpeg());
    expect(h.probes()).toHaveLength(2);
  });

  it("retries a failed encoder after the TTL and keeps the recovered result", async () => {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let broken = true;
    const h = harness(({ args }) => (encoderOf(args) ? (broken ? failed : {}) : undefined));
    expect((await probeHardwareFacts(h.deps, ffmpeg())).encoders[0]?.status).toBe("failed");
    broken = false;
    expect((await probeHardwareFacts(h.deps, ffmpeg())).encoders[0]?.status).toBe("failed");
    now += 10 * 60_000 + 1;
    expect((await probeHardwareFacts(h.deps, ffmpeg())).encoders[0]?.status).toBe("verified");
    now += 24 * 60 * 60_000;
    await probeHardwareFacts(h.deps, ffmpeg());
    expect(h.probes()).toHaveLength(2);
  });

  it.each(["nvidia-smi", "lspci"])("re-queries the GPU after the TTL when %s fails", async (tool) => {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const h = harness(({ file }) => (file.endsWith(tool) ? undefined : {}));
    const queries = () => h.calls.filter((call) => call.file.endsWith(tool)).length;
    const facts = await probeHardwareFacts(h.deps, ffmpeg());
    expect(facts.warnings.join(" ")).toContain(`${tool} failed`);
    now += 10 * 60_000 + 1;
    await probeHardwareFacts(h.deps, ffmpeg());
    expect(queries()).toBe(2);
  });

  it("evicts the oldest encoder result beyond 64 entries", async () => {
    const h = harness(({ args }) => (encoderOf(args) ? {} : undefined));
    for (let index = 0; index <= 64; index += 1) await probeHardwareFacts(h.deps, ffmpeg(`v${index}`));
    expect(h.probes()).toHaveLength(65);
    await probeHardwareFacts(h.deps, ffmpeg("v64"));
    expect(h.probes()).toHaveLength(65);
    await probeHardwareFacts(h.deps, ffmpeg("v0"));
    expect(h.probes()).toHaveLength(66);
  });

  it("never runs a GPU tool found through a relative PATH entry", async () => {
    const h = harness(() => ({ stdout: "" }), { env: { PATH: ".:bin:/usr/bin" } });
    await probeHardwareFacts(h.deps, { ...ffmpeg(), status: "missing" });
    expect(h.calls.map((call) => call.file)).toEqual(["/usr/bin/nvidia-smi", "/usr/bin/lspci"]);
  });

  it("does not cache aborted results", async () => {
    const controller = new AbortController();
    let abort = true;
    const h = nvidiaHost(() => {
      if (!abort) return {};
      controller.abort();
      return { ok: false, status: null, aborted: true };
    });
    const first = await probeHardwareFacts({ ...h.deps, signal: controller.signal }, ffmpeg());
    expect(first.encoders).toEqual([]);
    expect(h.probes()).toHaveLength(1);
    abort = false;
    const second = await probeHardwareFacts(h.deps, ffmpeg());
    expect(second.encoders.every((entry) => entry.verified)).toBe(true);
    expect(second.encoders).toHaveLength(4);
  });

  it("reuses cached results until the FFmpeg version or path changes", async () => {
    const h = nvidiaHost(() => ({}));
    await probeHardwareFacts(h.deps, ffmpeg("7.1"));
    const commands = h.calls.length;
    await probeHardwareFacts(h.deps, ffmpeg("7.1"));
    expect(h.calls).toHaveLength(commands);
    await probeHardwareFacts(h.deps, ffmpeg("8.0"));
    expect(h.probes()).toHaveLength(8);
    await probeHardwareFacts(h.deps, ffmpeg("8.0", "/opt/ffmpeg"));
    expect(h.probes()).toHaveLength(12);
  });
});
