import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rename, unlink, readFile } from "node:fs/promises";
import { checkFreshOutput, snapshotOutputFile } from "./output-freshness.js";
import { killProcessGroup, trackProcessGroup } from "./process-tree.js";
import path from "node:path";
import process from "node:process";
import { StringDecoder } from "node:string_decoder";
import type { BoundingBox, BoxRect, ExportFormat, InkscapeBinary, PathOpKind } from "./types.js";

export interface InkscapeRunOptions { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv; executor?: InkscapeCommandExecutor; signal?: AbortSignal; }
export interface InkscapeCommandInvocation {
  command: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv; timeoutMs: number;
  shell: false; windowsHide: true; platform: NodeJS.Platform; signal?: AbortSignal;
}
export interface InkscapeCommandResult {
  exitCode: number | null; signal?: NodeJS.Signals | null; stdout: string; stderr: string;
  timedOut?: boolean; truncated?: boolean; errorCode?: string; errorMessage?: string;
}
export type InkscapeCommandExecutor = (invocation: InkscapeCommandInvocation) => InkscapeCommandResult | Promise<InkscapeCommandResult>;
export interface ViewBoxInput { x?: number; y?: number; minX?: number; minY?: number; width: number; height: number; pageWidthPx?: number; pageHeightPx?: number; }
export interface PathOpOptions extends InkscapeRunOptions {}
export interface PathOpResult { op: PathOpKind; outputPath: string; tempPath: string; stdout: string; stderr: string; changed: boolean; verified: boolean; }
export interface ExportSpec extends InkscapeRunOptions {
  format?: ExportFormat; type?: ExportFormat; dpi?: number; area?: "page" | "drawing" | BoxRect | string;
  areaPage?: boolean; areaDrawing?: boolean; exportId?: string; id?: string; exportIdOnly?: boolean;
  textToPath?: boolean; plainSvg?: boolean; background?: string; backgroundOpacity?: number; width?: number; height?: number;
}
export interface ExportResult { outputPath: string; format: ExportFormat; sizeBytes: number; stdout: string; stderr: string; }
export interface LaunchGuiOptions { env?: NodeJS.ProcessEnv; spawnImpl?: typeof spawn; }
export interface LaunchGuiResult { ok: boolean; pid?: number; error?: string; command?: string; args?: string[]; }
export interface ActionStep { name: string; args?: Array<string | number>; }
export class InkscapeRunnerError extends Error {
  constructor(message: string, readonly details: { exitCode?: number | null; stdout?: string; stderr?: string; timedOut?: boolean; fatalMarker?: string; } = {}) {
    super(message);
    this.name = "InkscapeRunnerError";
  }
}
const FATAL_MARKERS = ["could not find action", "InkFileExportCmd::do_export", "Emergency save", "Failed to load"];
const GENERIC_STDERR_MARKERS = new Set(["Failed to load"]);
const FORBIDDEN_ACTIONS = new Set(["text-convert-to-glyphs"]), UNSAFE_PARAM = /[;\r\n\0]/, TARGET_ID = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const SECRET_ENV_KEY = /(?:TOKEN|SECRET|API_?KEY|PASS(?:WORD|WD)?|_PWD\b|PRIVATE_KEY|CREDENTIAL|AUTH|ACCESS_?KEY|SESSION|COOKIE|DATABASE_URL|REDIS_URL)/i, MAX_OUTPUT_BYTES = 1024 * 1024;
export const DEFAULT_INKSCAPE_EXPORT_TIMEOUT_MS = 90_000;
const MAX_EXPORT_DIMENSION = 16384, MAX_EXPORT_PIXELS = 64_000_000;
let appIdUnsupported = new WeakSet<InkscapeBinary>(), appIdSequence = 0, tempSequence = 0;

export function resetRunnerState(): void { appIdUnsupported = new WeakSet<InkscapeBinary>(); appIdSequence = 0; tempSequence = 0; }
function safeKill(child: ChildProcess, signal: NodeJS.Signals = "SIGKILL"): void { try { child.kill(signal); } catch { /* gone */ } }
function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") return reason;
  const error = new Error(reason instanceof Error && reason.message ? reason.message : "Inkscape command aborted.");
  error.name = "AbortError";
  return error;
}
function clampRange(value: number, min: number, max: number, label: string): number {
  if (!Number.isFinite(value)) throw new InkscapeRunnerError(`${label} must be a finite number.`);
  return Math.min(max, Math.max(min, value));
}
function assertAbsoluteSvgPath(svgPath: string): string {
  const valid = typeof svgPath === "string" && svgPath.length > 0 && !svgPath.includes("\0") && !svgPath.startsWith("-")
    && (path.isAbsolute(svgPath) || path.win32.isAbsolute(svgPath));
  if (!valid) throw new InkscapeRunnerError(`Invalid svgPath (must be an absolute path without leading '-'): ${String(svgPath)}`);
  return svgPath;
}

export function buildInkscapeEnv(platform: NodeJS.Platform, baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of Object.keys(env)) {
    if (SECRET_ENV_KEY.test(key)) { delete env[key]; continue; }
    if (platform === "win32" && /^(?:LANG|LC_ALL)$/i.test(key)) delete env[key];
  }
  if (platform === "linux") env.DBUS_SESSION_BUS_ADDRESS = "disabled:";
  return env;
}
function isSafeWindowsAbsolute(value: string): boolean {
  return Boolean(value) && !value.includes("\0") && /^[A-Za-z]:[\\/]/.test(value)
    && !value.split(/[\\/]+/).some((segment) => segment === "..");
}
export function resolveTaskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? env.WINDIR;
  const candidate = typeof raw === "string" ? raw.trim() : "";
  return path.win32.join(candidate && isSafeWindowsAbsolute(candidate) ? candidate : "C:\\Windows", "System32", "taskkill.exe");
}
function killProcessTree(child: ChildProcess, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): void {
  if (!child.pid) return;
  if (platform === "win32") {
    const exe = resolveTaskkillPath(env);
    if (isSafeWindowsAbsolute(exe) && existsSync(exe)) {
      try {
        const killer = spawn(exe, ["/T", "/F", "/PID", String(child.pid)], { shell: false, windowsHide: true, stdio: "ignore", env });
        let settled = false;
        const fallback = (): void => {
          if (settled) return;
          settled = true;
          if (child.exitCode === null && child.signalCode === null) safeKill(child);
        };
        killer.once("error", fallback);
        killer.once("close", fallback);
        killer.unref?.();
        return;
      } catch { /* fall through to direct kill */ }
    }
  } else if (killProcessGroup(child, "SIGKILL")) return;
  safeKill(child);
}

function defaultExecutor(inv: InkscapeCommandInvocation): Promise<InkscapeCommandResult> {
  return new Promise((resolve, reject) => {
    const signal = inv.signal;
    if (signal?.aborted) return reject(createAbortError(signal));
    let stdout = "", stderr = "", bytes = 0, truncated = false, timedOut = false, settled = false;
    let child: ChildProcess, timer: NodeJS.Timeout | undefined;
    const detached = process.platform !== "win32" && inv.platform !== "win32";
    try {
      child = spawn(inv.command, inv.args, {
        cwd: inv.cwd, env: inv.env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
        ...(detached ? { detached } : {}),
      });
      if (detached) trackProcessGroup(child, { sweepOnExit: true });
    } catch (error) { resolve({ exitCode: null, stdout, stderr, errorMessage: error instanceof Error ? error.message : String(error) }); return; }
    const settle = (result: InkscapeCommandResult, failure?: Error): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (failure) reject(failure); else resolve(result);
    };
    const kill = (): void => { killProcessTree(child, inv.platform, inv.env); };
    const outDecoder = new StringDecoder("utf8"), errDecoder = new StringDecoder("utf8");
    const collect = (chunk: Buffer, isErr: boolean): void => {
      if (truncated) return;
      const left = MAX_OUTPUT_BYTES - bytes;
      const part = chunk.length > left ? chunk.subarray(0, Math.max(0, left)) : chunk;
      if (isErr) stderr += errDecoder.write(part); else stdout += outDecoder.write(part);
      bytes += part.length;
      if (part.length < chunk.length) { truncated = true; kill(); }
    };
    function onAbort(): void { kill(); settle({ exitCode: null, stdout, stderr }, createAbortError(signal)); }
    timer = setTimeout(() => { timedOut = true; kill(); }, Math.max(100, inv.timeoutMs));
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => collect(chunk, false));
    child.stderr?.on("data", (chunk: Buffer) => collect(chunk, true));
    child.on("error", (error: NodeJS.ErrnoException) => settle({
      exitCode: null, stdout, stderr, errorCode: error.code, errorMessage: error.message, ...(truncated ? { truncated: true } : {}),
    }));
    child.on("close", (code, signalCode) => {
      // A character cut by the byte cap is dropped rather than flushed as U+FFFD.
      if (!truncated) { stdout += outDecoder.end(); stderr += errDecoder.end(); }
      settle({ exitCode: code, signal: signalCode, stdout, stderr, timedOut, ...(truncated ? { truncated: true } : {}) });
    });
  });
}
function isUnrecognizedAppIdTag(stderr: string): boolean {
  return /(?:unrecognized|unknown|invalid).{0,60}(?:option|flag)/i.test(stderr) && /app-id-tag/i.test(stderr);
}
export function findFatalStderrMarker(stderr: string): string | null {
  const lower = stderr.toLowerCase();
  return FATAL_MARKERS.find((marker) => lower.includes(marker.toLowerCase())) ?? null;
}
export function assertSafeActionParameter(value: string | number, label = "action parameter"): string {
  const text = String(value);
  if (UNSAFE_PARAM.test(text)) throw new InkscapeRunnerError(`Unsafe ${label}: semicolons, CR, LF and NUL are forbidden to prevent action-chain injection.`);
  return text;
}
export function assertAllowedActionName(name: string): string {
  const trimmed = name.trim();
  if (FORBIDDEN_ACTIONS.has(trimmed.toLowerCase())) throw new InkscapeRunnerError(`Forbidden Inkscape action "${name}": text-convert-to-glyphs crashes Inkscape 1.4.x.`);
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(trimmed)) throw new InkscapeRunnerError(`Invalid Inkscape action name: ${name}`);
  return trimmed;
}
export function buildActionChain(steps: ActionStep[]): string {
  return steps.map((step) => {
    const name = assertAllowedActionName(step.name);
    if (!step.args || step.args.length === 0) return name;
    const args = step.args.map((arg, index) => assertSafeActionParameter(arg, `${name} argument ${index + 1}`));
    return `${name}:${args.join(",")}`;
  }).join(";");
}
function makeInvocation(binary: InkscapeBinary, baseArgs: string[], options: InkscapeRunOptions, includeTag: boolean): InkscapeCommandInvocation {
  const platform = binary.platform ?? process.platform, tag = `oc-inkscape-${process.pid}-${++appIdSequence}`;
  const args = includeTag ? [`--app-id-tag=${tag}`, ...baseArgs] : [...baseArgs];
  const env = buildInkscapeEnv(platform, { ...process.env, ...(options.env ?? {}) });
  return {
    command: binary.cliPath, args, ...(options.cwd ? { cwd: options.cwd } : {}), env,
    timeoutMs: options.timeoutMs ?? 30000, shell: false, windowsHide: true, platform,
    ...(options.signal ? { signal: options.signal } : {}),
  };
}
async function invokeExecutor(executor: InkscapeCommandExecutor, invocation: InkscapeCommandInvocation): Promise<InkscapeCommandResult> {
  try {
    const result = await executor(invocation);
    return {
      exitCode: result.exitCode ?? null, signal: result.signal ?? null, stdout: result.stdout ?? "", stderr: result.stderr ?? "",
      timedOut: result.timedOut, errorCode: result.errorCode, errorMessage: result.errorMessage,
      ...(result.truncated ? { truncated: true } : {}),
    };
  } catch (error) {
    if (invocation.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw createAbortError(invocation.signal);
    return { exitCode: null, stdout: "", stderr: "", errorMessage: error instanceof Error ? error.message : String(error) };
  }
}
async function runInkscape(binary: InkscapeBinary, baseArgs: string[], options: InkscapeRunOptions): Promise<InkscapeCommandResult> {
  if (options.signal?.aborted) throw createAbortError(options.signal);
  const executor = options.executor ?? defaultExecutor, includeTag = !appIdUnsupported.has(binary);
  let result = await invokeExecutor(executor, makeInvocation(binary, baseArgs, options, includeTag));
  if (options.signal?.aborted) throw createAbortError(options.signal);
  if (includeTag && isUnrecognizedAppIdTag(result.stderr)) {
    appIdUnsupported.add(binary);
    result = await invokeExecutor(executor, makeInvocation(binary, baseArgs, options, false));
    if (options.signal?.aborted) throw createAbortError(options.signal);
  }
  return result;
}
function assertCommandSuccess(result: InkscapeCommandResult, context: string): void {
  if (result.timedOut) throw new InkscapeRunnerError(`${context} timed out.`, {
    exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, timedOut: true,
  });
  if (result.truncated) throw new InkscapeRunnerError(`${context} output exceeded the 1 MiB capture limit (truncated).`, {
    exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr,
  });
  if (result.errorMessage || result.errorCode) throw new InkscapeRunnerError(
    `${context} failed to start: ${result.errorMessage ?? result.errorCode}`,
    { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr });
  const fatalMarker = findFatalStderrMarker(result.stderr);
  if (fatalMarker) throw new InkscapeRunnerError(
    `${context} failed with fatal stderr marker "${fatalMarker}"${result.exitCode === 0 ? " despite exit code 0" : ""}: ${result.stderr.trim()}`,
    { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, fatalMarker });
  if (result.exitCode !== 0) throw new InkscapeRunnerError(
    `${context} exited with code ${result.exitCode ?? "null"}: ${(result.stderr || result.stdout).trim()}`,
    { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr });
}

function normalizeViewBox(input: ViewBoxInput | string): ViewBoxInput & BoxRect {
  if (typeof input === "string") {
    const parts = input.trim().split(/[\s,]+/).map(Number);
    if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) throw new InkscapeRunnerError(`Invalid viewBox string: ${input}`);
    return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
  }
  const width = Number(input.width), height = Number(input.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new InkscapeRunnerError("viewBox requires positive numeric width and height.");
  return { x: Number(input.x ?? input.minX ?? 0) || 0, y: Number(input.y ?? input.minY ?? 0) || 0, width, height, pageWidthPx: input.pageWidthPx, pageHeightPx: input.pageHeightPx };
}
function cssLengthToPx(value: string): number | null {
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(px|in|cm|mm|pt|pc)?$/i);
  if (!match) return null;
  const unit = (match[2] ?? "px").toLowerCase();
  const factor = unit === "in" ? 96 : unit === "cm" ? 96 / 2.54 : unit === "mm" ? 96 / 25.4 : unit === "pt" ? 96 / 72 : unit === "pc" ? 16 : 1;
  return Number(match[1]) * factor;
}
async function readSvgPageSizePx(svgPath: string): Promise<{ width?: number; height?: number }> {
  try {
    const text = await readFile(svgPath, "utf8"), root = text.match(/<svg\b[^>]*>/i)?.[0] ?? "";
    const w = root.match(/\bwidth\s*=\s*["']([^"']+)["']/i), h = root.match(/\bheight\s*=\s*["']([^"']+)["']/i);
    return { width: w ? cssLengthToPx(w[1]) ?? undefined : undefined, height: h ? cssLengthToPx(h[1]) ?? undefined : undefined };
  } catch { return {}; }
}

export async function queryAllGeometry(binary: InkscapeBinary, svgPath: string, viewBox: ViewBoxInput | string, options: InkscapeRunOptions = {}): Promise<Record<string, BoundingBox>> {
  assertAbsoluteSvgPath(svgPath);
  const vb = normalizeViewBox(viewBox), page = await readSvgPageSizePx(svgPath);
  const pageWidthPx = vb.pageWidthPx ?? page.width, pageHeightPx = vb.pageHeightPx ?? page.height;
  const scaleX = pageWidthPx && pageWidthPx > 0 ? vb.width / pageWidthPx : 1, scaleY = pageHeightPx && pageHeightPx > 0 ? vb.height / pageHeightPx : 1;
  const result = await runInkscape(binary, ["--query-all", svgPath], options);
  assertCommandSuccess(result, "Inkscape --query-all");
  const geometry: Record<string, BoundingBox> = {};
  for (const rawLine of result.stdout.split(/\r?\n/)) {
    const parts = rawLine.trim().split(",");
    if (parts.length < 5) continue;
    const id = parts[0].trim(), numbers = parts.slice(-4).map(Number);
    if (!id || numbers.some((value) => !Number.isFinite(value))) continue;
    const [pxX, pxY, pxW, pxH] = numbers;
    geometry[id] = {
      px: { x: pxX, y: pxY, width: pxW, height: pxH },
      user: { x: vb.x + pxX * scaleX, y: vb.y + pxY * scaleY, width: pxW * scaleX, height: pxH * scaleY },
    };
  }
  return geometry;
}
const BOOLEAN_OPS: Partial<Record<PathOpKind, string>> = { union: "path-union", difference: "path-difference", intersection: "path-intersection", division: "path-division", exclusion: "path-exclusion" };
const SIMPLE_PATH_ACTIONS: Partial<Record<PathOpKind, string>> = {
  object_to_path: "object-to-path", combine: "path-combine", break_apart: "path-break-apart", simplify: "path-simplify",
  inset: "path-inset", outset: "path-outset", stroke_to_path: "object-stroke-to-path", text_to_path: "object-to-path", trace_bitmap: "trace-bitmap",
};
function buildPathOpSteps(op: PathOpKind, targetIds: string[]): ActionStep[] {
  if (!(op in BOOLEAN_OPS) && !(op in SIMPLE_PATH_ACTIONS) && op !== "fit_page_to_content") throw new InkscapeRunnerError(`Unsupported path operation: ${String(op)}`);
  const ids = Array.isArray(targetIds) ? targetIds.map((id) => {
    const safe = assertSafeActionParameter(id, "target id");
    if (!TARGET_ID.test(safe)) throw new InkscapeRunnerError(`Invalid target id "${safe}": must match ${TARGET_ID}.`);
    return safe;
  }) : [];
  if (op === "fit_page_to_content") return [{ name: "select-all" }, { name: "page-fit-to-selection" }];
  if (ids.length === 0) throw new InkscapeRunnerError(`Path operation "${op}" requires at least one target id.`);
  const steps: ActionStep[] = [{ name: "select-by-id", args: [ids.join(",")] }];
  if (op in BOOLEAN_OPS) steps.push({ name: "object-to-path" }, { name: BOOLEAN_OPS[op] as string });
  else steps.push({ name: SIMPLE_PATH_ACTIONS[op] as string });
  return steps;
}

export async function runPathOps(binary: InkscapeBinary, svgPath: string, op: PathOpKind, targetIds: string[], options: PathOpOptions = {}): Promise<PathOpResult> {
  assertAbsoluteSvgPath(svgPath);
  if (options.signal?.aborted) throw createAbortError(options.signal);
  const chain = buildActionChain(buildPathOpSteps(op, targetIds)), dir = path.dirname(svgPath);
  const tempPath = path.join(dir, `.${path.basename(svgPath)}.oc-${process.pid}-${++tempSequence}.tmp.svg`);
  const args = [`--actions=${chain}`, "--export-type=svg", `--export-filename=${tempPath}`, svgPath], startedAt = Date.now();
  let beforeHash: string;
  try { beforeHash = createHash("sha256").update(await readFile(svgPath)).digest("hex"); } catch (error) {
    throw new InkscapeRunnerError(`Unable to read SVG before path operation: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    const result = await runInkscape(binary, args, options), fatalMarker = findFatalStderrMarker(result.stderr);
    if (result.timedOut || result.truncated || result.errorMessage || result.errorCode || result.exitCode !== 0) {
      assertCommandSuccess(result, `Inkscape path operation "${op}"`);
    }
    const freshness = await checkFreshOutput(tempPath, null, startedAt);
    if (!freshness.ok) {
      if (fatalMarker) assertCommandSuccess(result, `Inkscape path operation "${op}"`);
      throw new InkscapeRunnerError(freshness.message);
    }
    if (fatalMarker && !GENERIC_STDERR_MARKERS.has(fatalMarker)) assertCommandSuccess(result, `Inkscape path operation "${op}"`);
    const afterHash = createHash("sha256").update(await readFile(tempPath)).digest("hex");
    if (options.signal?.aborted) throw createAbortError(options.signal);
    await rename(tempPath, svgPath);
    return { op, outputPath: svgPath, tempPath, stdout: result.stdout, stderr: result.stderr, changed: afterHash !== beforeHash, verified: true };
  } catch (error) {
    try { await unlink(tempPath); } catch { /* temp may not exist */ }
    throw error;
  }
}
function resolveExportFormat(spec: ExportSpec, outPath: string): ExportFormat {
  const requested = spec.format ?? spec.type;
  if (requested) return requested;
  const ext = path.extname(outPath).toLowerCase();
  const map: Record<string, ExportFormat> = { ".pdf": "pdf", ".eps": "eps", ".dxf": "dxf", ".svg": spec.plainSvg ? "plain-svg" : "svg" };
  return map[ext] ?? "png";
}

export async function exportWithInkscape(binary: InkscapeBinary, svgPath: string, outPath: string, spec: ExportSpec = {}): Promise<ExportResult> {
  assertAbsoluteSvgPath(svgPath);
  const format = resolveExportFormat(spec, outPath), exportType = format === "plain-svg" ? "svg" : format;
  const tempPath = path.join(path.dirname(outPath), `.${path.basename(outPath)}.oc-${process.pid}-${++tempSequence}.tmp.${exportType}`);
  const args = [`--export-filename=${tempPath}`, `--export-type=${exportType}`];
  if (spec.dpi !== undefined) {
    if (!Number.isFinite(spec.dpi) || spec.dpi <= 0) throw new Error("Export dpi must be a positive number.");
    args.push(`--export-dpi=${clampRange(spec.dpi, 1, 2400, "Export dpi")}`);
  }
  let width = spec.width === undefined ? undefined : clampRange(spec.width, 1, MAX_EXPORT_DIMENSION, "Export width");
  let height = spec.height === undefined ? undefined : clampRange(spec.height, 1, MAX_EXPORT_DIMENSION, "Export height");
  if (width !== undefined && height !== undefined && width * height > MAX_EXPORT_PIXELS) {
    const scale = Math.sqrt(MAX_EXPORT_PIXELS / (width * height));
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
    while (width * height > MAX_EXPORT_PIXELS) { if (width >= height) width -= 1; else height -= 1; }
  }
  width !== undefined && args.push(`--export-width=${width}`);
  height !== undefined && args.push(`--export-height=${height}`);
  const areaFlag = spec.areaPage === true || spec.area === "page" ? "--export-area-page" : spec.areaDrawing === true || spec.area === "drawing" ? "--export-area-drawing" : spec.area && typeof spec.area === "object" ? `--export-area=${spec.area.x}:${spec.area.y}:${spec.area.x + spec.area.width}:${spec.area.y + spec.area.height}` : typeof spec.area === "string" && spec.area.trim() ? `--export-area=${spec.area.trim()}` : undefined;
  areaFlag !== undefined && args.push(areaFlag);
  const exportId = spec.exportId ?? spec.id;
  if (exportId) {
    assertSafeActionParameter(exportId, "export id");
    args.push(`--export-id=${exportId}`);
    spec.exportIdOnly === true && args.push("--export-id-only");
  }
  spec.textToPath === true && args.push("--export-text-to-path");
  (spec.plainSvg === true || format === "plain-svg") && args.push("--export-plain-svg");
  spec.background !== undefined && args.push(`--export-background=${spec.background}`);
  spec.backgroundOpacity !== undefined && args.push(`--export-background-opacity=${clampRange(spec.backgroundOpacity, 0, 1, "Export backgroundOpacity")}`);
  args.push(svgPath);
  try {
    const runOptions: ExportSpec = spec.timeoutMs === undefined ? { ...spec, timeoutMs: DEFAULT_INKSCAPE_EXPORT_TIMEOUT_MS } : spec;
    const beforeSnapshot = await snapshotOutputFile(tempPath);
    const startedAt = Date.now(), result = await runInkscape(binary, args, runOptions), fatalMarker = findFatalStderrMarker(result.stderr);
    if (result.timedOut || result.truncated || result.errorMessage || result.errorCode || result.exitCode !== 0) {
      assertCommandSuccess(result, `Inkscape export (${format})`);
    }
    const freshness = await checkFreshOutput(tempPath, beforeSnapshot, startedAt);
    if (!freshness.ok) {
      if (fatalMarker) assertCommandSuccess(result, `Inkscape export (${format})`);
      throw new InkscapeRunnerError(freshness.message);
    }
    if (fatalMarker && !GENERIC_STDERR_MARKERS.has(fatalMarker)) assertCommandSuccess(result, `Inkscape export (${format})`);
    if (runOptions.signal?.aborted) throw createAbortError(runOptions.signal);
    await rename(tempPath, outPath);
    return { outputPath: outPath, format, sizeBytes: freshness.sizeBytes, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    try { await unlink(tempPath); } catch { /* temp may not exist or was already renamed */ }
    throw error;
  }
}

export async function launchInkscapeGui(binary: InkscapeBinary, svgPath: string, options: LaunchGuiOptions = {}): Promise<LaunchGuiResult> {
  assertAbsoluteSvgPath(svgPath);
  const platform = binary.platform ?? process.platform, args = [svgPath], spawnImpl = options.spawnImpl ?? spawn;
  const env = buildInkscapeEnv(platform, { ...process.env, ...(options.env ?? {}) });
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnImpl(binary.guiPath, args, { shell: false, windowsHide: true, detached: true, stdio: "ignore", env });
    } catch (error) { resolve({ ok: false, error: error instanceof Error ? error.message : String(error) }); return; }
    if (!child) { resolve({ ok: false, error: "Inkscape GUI spawn returned no child process." }); return; }
    const emitter = child as unknown as {
      once?: (event: string, listener: (...args: unknown[]) => void) => void;
      removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
      unref?: () => void; kill?: () => void;
    };
    const pid = typeof child?.pid === "number" ? child.pid : undefined;
    if (typeof emitter.once !== "function") {
      emitter.unref?.();
      resolve(pid !== undefined ? { ok: true, pid, command: binary.guiPath, args } : { ok: false, error: "Inkscape GUI spawn did not report a pid.", command: binary.guiPath, args });
      return;
    }
    let settled = false, timer: NodeJS.Timeout | undefined;
    const finish = (result: LaunchGuiResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      emitter.removeListener?.("spawn", onSpawn);
      emitter.removeListener?.("error", onError);
      emitter.unref?.();
      resolve(result);
    };
    function onSpawn(): void {
      const spawnedPid = typeof child.pid === "number" ? child.pid : pid;
      finish(spawnedPid !== undefined ? { ok: true, pid: spawnedPid, command: binary.guiPath, args } : { ok: true, command: binary.guiPath, args });
    }
    function onError(error: unknown): void { finish({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
    emitter.once?.("spawn", onSpawn);
    emitter.once?.("error", onError);
    timer = setTimeout(() => {
      emitter.kill?.();
      finish({ ok: false, error: "Timed out waiting for Inkscape GUI to spawn." });
    }, 3000);
  });
}
