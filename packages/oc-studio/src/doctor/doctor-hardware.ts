import { availableParallelism, cpus, totalmem } from "node:os";
import { posix, win32 } from "node:path";
import { KNOWN_VIDEO_ENCODERS } from "../hardware-config.js";
import type { KnownVideoEncoder } from "../hardware-config.js";
import { resolveCommandOnPathSync, resolveWindowsSystemBinary } from "./doctor-proc.js";
import type { DoctorDeps, DoctorExec, DoctorExecResult, DoctorItem } from "./doctor-types.js";
import { ENCODER_TABLE } from "./hardware-profile.js";
import type { EncoderCheck, GpuInfo, GpuVendor, HardwareFacts } from "./hardware-profile.js";

const COMMAND_TIMEOUT_MS = 4_000;
const ENCODER_BUDGET_MS = 12_000;
const FAILURE_TTL_MS = 10 * 60_000;
const MAX_CACHED_ENCODERS = 64;
const LARGE_CAPTURE = 65_536;

const WINDOWS_GPU_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$reg=Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'",
  "$out=@(Get-CimInstance Win32_VideoController | ForEach-Object { $v=$_; " +
    "$m=$reg | Where-Object { $_.DriverDesc -eq $v.Name } | Select-Object -First 1; " +
    "[pscustomobject]@{ name=$v.Name; pnp=$v.PNPDeviceID; adapterRam=$v.AdapterRAM; " +
    "qwMemorySize=$m.'HardwareInformation.qwMemorySize' } })",
  "ConvertTo-Json -Compress -InputObject $out",
].join("; ");

interface Cached<T> {
  value: T;
  expiresAt: number;
}

interface ExecCache {
  gpus: Map<string, Cached<{ gpus: GpuInfo[]; warnings: string[] }>>;
  encoders: Map<string, Cached<EncoderCheck>>;
}

// Holds settled results only: sharing an in-flight promise would let one caller's abort cancel another.
const caches = new WeakMap<DoctorExec, ExecCache>();

function cacheFor(exec: DoctorExec): ExecCache {
  let cache = caches.get(exec);
  if (!cache) {
    cache = { gpus: new Map(), encoders: new Map() };
    caches.set(exec, cache);
  }
  return cache;
}

function fresh<T>(entries: Map<string, Cached<T>>, key: string): T | undefined {
  const entry = entries.get(key);
  return entry && Date.now() < entry.expiresAt ? entry.value : undefined;
}

function remember(entries: Map<string, Cached<EncoderCheck>>, key: string, check: EncoderCheck): void {
  entries.delete(key);
  if (entries.size >= MAX_CACHED_ENCODERS) entries.delete(entries.keys().next().value!);
  entries.set(key, { value: check, expiresAt: check.verified ? Infinity : Date.now() + FAILURE_TTL_MS });
}

async function run(
  deps: DoctorDeps,
  file: string,
  args: string[],
  timeoutMs = COMMAND_TIMEOUT_MS,
  maxCaptureChars?: number,
): Promise<DoctorExecResult | undefined> {
  if (deps.signal?.aborted) return undefined;
  try {
    return await deps.exec(file, args, {
      env: deps.env,
      timeoutMs,
      ...(maxCaptureChars ? { maxCaptureChars } : {}),
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
  } catch {
    return undefined;
  }
}

/** Only absolute, existing paths: a bare name could resolve from the working directory on Windows. */
function resolveTool(deps: DoctorDeps, name: string, extraDirs: string[] = []): string | undefined {
  const found = resolveCommandOnPathSync(name, {
    platform: deps.platform,
    env: deps.env,
    existsSync: deps.existsSync,
    extraDirs,
  });
  const api = deps.platform === "win32" ? win32 : posix;
  return found && api.isAbsolute(found) ? found : undefined;
}

function toolFailure(tool: string, result: DoctorExecResult | undefined): string {
  return `${tool} ${result?.timedOut ? "timed out" : "failed"}.`;
}

function vendorOf(text: string): GpuVendor {
  if (/ven_10de|0x10de|nvidia/i.test(text)) return "nvidia";
  if (/ven_1002|ven_1022|0x1002|0x1022|\bamd\b|\bati\b|radeon|advanced micro/i.test(text)) return "amd";
  if (/ven_8086|0x8086|intel/i.test(text)) return "intel";
  if (/ven_106b|0x106b|apple/i.test(text)) return "apple";
  return "other";
}

const toMiB = (bytes: unknown): number | null => {
  const value = Number(bytes);
  return Number.isFinite(value) && value > 0 ? Math.round(value / 1_048_576) : null;
};

function parseRecords(text: string): Record<string, unknown>[] {
  try {
    const parsed = JSON.parse(text) as unknown;
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null);
  } catch {
    return [];
  }
}

async function nvidiaSmiGpus(deps: DoctorDeps, warnings: string[]): Promise<GpuInfo[]> {
  const file =
    resolveTool(deps, "nvidia-smi") ??
    (deps.platform === "win32"
      ? resolveWindowsSystemBinary(["System32", "nvidia-smi.exe"], { env: deps.env, existsSync: deps.existsSync })
      : undefined);
  if (!file) return [];
  const result = await run(deps, file, ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
  if (!result?.ok) {
    warnings.push(toolFailure("nvidia-smi", result));
    return [];
  }
  return result.stdout.split(/\r?\n/).flatMap((line) => {
    const comma = line.lastIndexOf(",");
    if (comma < 0) return [];
    const memory = Number(line.slice(comma + 1).trim());
    return [{
      name: line.slice(0, comma).trim(),
      vendor: "nvidia" as const,
      vramMiB: Number.isFinite(memory) && memory > 0 ? memory : null,
    }];
  });
}

async function windowsGpus(deps: DoctorDeps, warnings: string[]): Promise<GpuInfo[]> {
  const powershell = resolveWindowsSystemBinary(
    ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"],
    { env: deps.env, existsSync: deps.existsSync },
  );
  if (!powershell) return [];
  const result = await run(
    deps,
    powershell,
    ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_GPU_SCRIPT],
    COMMAND_TIMEOUT_MS,
    LARGE_CAPTURE,
  );
  if (!result?.ok) {
    warnings.push("Windows GPU query failed.");
    return [];
  }
  return parseRecords(result.stdout).flatMap((row) => {
    const name = typeof row.name === "string" ? row.name : "";
    if (!name || /microsoft basic|remote display/i.test(name)) return [];
    let vramMiB = toMiB(row.qwMemorySize);
    if (vramMiB === null) {
      // AdapterRAM is a 32-bit field, so a value at the cap says nothing about the real size.
      const adapter = toMiB(row.adapterRam);
      vramMiB = adapter !== null && adapter >= 4_095 ? null : adapter;
    }
    return [{ name, vendor: vendorOf(`${String(row.pnp ?? "")} ${name}`), vramMiB }];
  });
}

function readSysfs(deps: DoctorDeps, path: string): string | undefined {
  try {
    return deps.readText(path)?.trim();
  } catch {
    return undefined;
  }
}

async function linuxGpus(deps: DoctorDeps, warnings: string[]): Promise<GpuInfo[]> {
  const lspci = resolveTool(deps, "lspci", ["/usr/bin", "/usr/sbin", "/sbin"]);
  const listing = lspci ? await run(deps, lspci, [], COMMAND_TIMEOUT_MS, LARGE_CAPTURE) : undefined;
  if (lspci && !listing?.ok) warnings.push(toolFailure("lspci", listing));
  const named = (listing?.ok ? listing.stdout : "").split(/\r?\n/).flatMap((line) => {
    const match = line.match(/(?:VGA compatible|3D|Display) controller:\s*(.+?)(?:\s*\(rev [^)]*\))?$/);
    return match ? [{ name: match[1]!, vendor: vendorOf(match[1]!) }] : [];
  });
  const gpus: GpuInfo[] = [];
  let cards: string[] = [];
  try {
    cards = deps.readDir("/sys/class/drm").filter((entry) => /^card\d+$/.test(entry)).sort();
  } catch {
    cards = [];
  }
  for (const card of cards) {
    const device = `/sys/class/drm/${card}/device`;
    const id = readSysfs(deps, `${device}/vendor`);
    if (!id) continue;
    const vendor = vendorOf(id);
    const at = named.findIndex((entry) => entry.vendor === vendor);
    const name = at >= 0 ? named.splice(at, 1)[0]!.name : `GPU ${id}`;
    gpus.push({ name, vendor, vramMiB: toMiB(readSysfs(deps, `${device}/mem_info_vram_total`)) });
  }
  return [...gpus, ...named.map((entry) => ({ ...entry, vramMiB: null }))];
}

async function intelMacGpus(deps: DoctorDeps, warnings: string[]): Promise<GpuInfo[]> {
  const result = await run(
    deps,
    "/usr/sbin/system_profiler",
    ["SPDisplaysDataType", "-json"],
    COMMAND_TIMEOUT_MS,
    LARGE_CAPTURE,
  );
  if (!result?.ok) {
    warnings.push("system_profiler GPU query failed.");
    return [];
  }
  const rows = parseRecords(result.stdout)[0]?.SPDisplaysDataType;
  if (!Array.isArray(rows)) return [];
  return (rows as Record<string, unknown>[]).map((row) => {
    const name = String(row.sppci_model ?? row._name ?? "GPU");
    const vram = String(row.spdisplays_vram ?? "").match(/^(\d+)\s*(MB|GB)/i);
    return {
      name,
      vendor: vendorOf(`${String(row.spdisplays_vendor ?? "")} ${name}`),
      vramMiB: vram ? Number(vram[1]) * (vram[2]!.toUpperCase() === "GB" ? 1024 : 1) : null,
    };
  });
}

async function detectGpus(deps: DoctorDeps, cpuModel: string): Promise<{ gpus: GpuInfo[]; warnings: string[] }> {
  if (deps.platform === "darwin" && cpuModel.startsWith("Apple")) {
    return { gpus: [{ name: cpuModel, vendor: "apple", vramMiB: null }], warnings: [] };
  }
  const cache = cacheFor(deps.exec).gpus;
  const hit = fresh(cache, deps.platform);
  if (hit) return hit;
  const warnings: string[] = [];
  let gpus: GpuInfo[] = [];
  if (deps.platform === "darwin") {
    gpus = await intelMacGpus(deps, warnings);
  } else if (deps.platform === "win32" || deps.platform === "linux") {
    const nvidia = await nvidiaSmiGpus(deps, warnings);
    // The platform query still runs so a hybrid laptop's integrated GPU is seen.
    const others = deps.platform === "win32" ? await windowsGpus(deps, warnings) : await linuxGpus(deps, warnings);
    gpus = [...nvidia, ...others.filter((gpu) => nvidia.length === 0 || gpu.vendor !== "nvidia")];
  }
  const value = { gpus, warnings };
  if (!deps.signal?.aborted) {
    cache.set(deps.platform, { value, expiresAt: warnings.length > 0 ? Date.now() + FAILURE_TTL_MS : Infinity });
  }
  return value;
}

function candidateEncoders(deps: DoctorDeps, gpus: readonly GpuInfo[]): KnownVideoEncoder[] {
  const has = (vendor: GpuVendor): boolean => gpus.some((gpu) => gpu.vendor === vendor);
  const names: KnownVideoEncoder[] = ["libx264"];
  if (deps.platform === "darwin") {
    names.push("h264_videotoolbox", "hevc_videotoolbox");
  } else {
    if (has("nvidia")) names.push("h264_nvenc", "hevc_nvenc", "av1_nvenc");
    if (has("intel")) names.push("h264_qsv");
    if (has("amd") && deps.platform === "win32") names.push("h264_amf");
    if ((has("intel") || has("amd")) && deps.platform === "linux") names.push("h264_vaapi");
  }
  const preferred = KNOWN_VIDEO_ENCODERS.find((name) => name === deps.hardwareConfig?.()?.preferredVideoEncoder);
  if (preferred && !names.includes(preferred)) names.push(preferred);
  return names;
}

function inputVariants(deps: DoctorDeps, name: KnownVideoEncoder): string[][] {
  if (name !== "h264_vaapi") return [[...ENCODER_TABLE[name].inputArgs]];
  let nodes: string[] = [];
  try {
    nodes = deps.readDir("/dev/dri").filter((entry) => /^renderD\d+$/.test(entry)).sort();
  } catch {
    nodes = [];
  }
  return nodes.map((node) => ["-vaapi_device", `/dev/dri/${node}`]);
}

async function probeEncoders(
  deps: DoctorDeps,
  ffmpeg: DoctorItem,
  names: readonly KnownVideoEncoder[],
  warnings: string[],
): Promise<EncoderCheck[]> {
  const cache = cacheFor(deps.exec).encoders;
  const deadline = Date.now() + ENCODER_BUDGET_MS;
  const checks: EncoderCheck[] = [];
  for (const name of names) {
    if (deps.signal?.aborted) break;
    const key = JSON.stringify([deps.platform, ffmpeg.path, ffmpeg.version, name]);
    const hit = fresh(cache, key);
    if (hit) {
      checks.push(hit);
      continue;
    }
    const entry = ENCODER_TABLE[name];
    let check: EncoderCheck | undefined;
    let complete = true;
    for (const inputArgs of inputVariants(deps, name)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0 || deps.signal?.aborted) {
        complete = false;
        break;
      }
      const result = await run(deps, ffmpeg.path!, [
        "-nostdin", "-hide_banner", "-v", "error",
        ...inputArgs,
        "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1",
        "-frames:v", "1",
        ...entry.videoArgs,
        "-f", "null", "-",
      ], Math.min(COMMAND_TIMEOUT_MS, remaining));
      if (result?.aborted || deps.signal?.aborted) {
        complete = false;
        break;
      }
      // A timeout cut short by the total budget is not a verdict on the encoder.
      if (result?.timedOut && remaining < COMMAND_TIMEOUT_MS) complete = false;
      const status = result?.ok ? "verified" : result?.timedOut ? "timeout" : "failed";
      check = {
        name,
        codec: entry.codec,
        hardware: entry.hardware,
        verified: status === "verified",
        status,
        ffmpegInputArgs: inputArgs,
        ffmpegVideoArgs: [...entry.videoArgs],
      };
      if (check.verified) break;
    }
    if (check) {
      checks.push(check);
      if (complete || check.verified) remember(cache, key, check);
    }
    if (deadline <= Date.now() && (name !== names.at(-1) || !check)) {
      warnings.push("Encoder probe time budget was used up; remaining encoders were not tested.");
      break;
    }
  }
  return checks;
}

function hostSystem(): { cpuModel: string; threads: number; totalMemBytes: number } {
  const cores = cpus();
  return {
    cpuModel: cores[0]?.model.trim() || "unknown CPU",
    threads: availableParallelism() || cores.length || 1,
    totalMemBytes: totalmem(),
  };
}

/** Collects what this machine can actually do. Never throws; missing data stays empty or null. */
export async function probeHardwareFacts(deps: DoctorDeps, ffmpeg: DoctorItem): Promise<HardwareFacts> {
  const { cpuModel, threads, totalMemBytes } = (deps.system ?? hostSystem)();
  const detected = await detectGpus(deps, cpuModel);
  const warnings = [...detected.warnings];
  const encoders =
    ffmpeg.status === "ok" && ffmpeg.path
      ? await probeEncoders(deps, ffmpeg, candidateEncoders(deps, detected.gpus), warnings)
      : [];
  return {
    platform: deps.platform,
    cpuModel,
    threads,
    totalMemMiB: Math.round(totalMemBytes / 1_048_576),
    gpus: detected.gpus.map((gpu) => ({ ...gpu })),
    encoders,
    warnings,
  };
}
