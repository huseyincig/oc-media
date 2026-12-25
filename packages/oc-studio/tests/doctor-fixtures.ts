import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExecResult } from "../src/doctor/doctor-types.js";

export const tempDirs: string[] = [];

export function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export function cleanupTempDirs(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export function execResult(
  file: string,
  args: readonly string[],
  overrides: Partial<DoctorExecResult> = {},
): DoctorExecResult {
  return {
    file,
    args: [...args],
    ok: true,
    status: 0,
    stdout: "",
    stderr: "",
    timedOut: false,
    truncated: false,
    aborted: false,
    ...overrides,
  };
}

export function execFail(file: string, args: readonly string[], stderr = "missing"): DoctorExecResult {
  return execResult(file, args, { ok: false, status: 1, stderr, error: stderr });
}

export const failExec = async (file: string, args: readonly string[]): Promise<DoctorExecResult> =>
  execFail(file, args);

export interface RepoFixture {
  root: string;
  homeDir: string;
  workspaceDir: string;
  packageRoot: string;
  binDir: string;
  env: NodeJS.ProcessEnv;
  deps: DoctorDeps;
}

export function makeRepoFixture(overrides: Partial<DoctorDeps> = {}): RepoFixture {
  const root = makeTempDir("oc-doctor-");
  const homeDir = join(root, "home");
  const workspaceDir = join(root, "workspace");
  const packageRoot = join(root, "packages", "oc-studio");
  const binDir = join(root, "bin");
  for (const dir of [homeDir, workspaceDir, packageRoot, binDir]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const name of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
    mkdirSync(join(root, "mcps", name, "skills"), { recursive: true });
    mkdirSync(join(root, "mcps", name, "dist"), { recursive: true });
    writeFileSync(join(root, "mcps", name, "dist", "index.js"), "// fixture\n");
  }
  const platform = overrides.platform ?? "linux";
  const env = overrides.env ?? { HOME: homeDir, PATH: binDir };
  const deps = createDoctorDeps({
    platform,
    env,
    homeDir,
    workspaceDir,
    packageRoot,
    exec: failExec,
    fetchImpl: async () => new Response(null, { status: 503 }),
    ...overrides,
  });
  return { root, homeDir, workspaceDir, packageRoot, binDir, env, deps };
}

export interface TestTarEntry {
  name: string;
  data?: string | Buffer;
  mode?: number;
  type?: string;
  linkName?: string;
}

export function buildTestTarGz(entries: TestTarEntry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const type = entry.type ?? "0";
    const data = Buffer.from(entry.data ?? "");
    const header = Buffer.alloc(512, 0);
    Buffer.from(entry.name, "utf8").copy(header, 0, 0, 100);
    if (entry.linkName) Buffer.from(entry.linkName, "utf8").copy(header, 157, 0, 100);
    header.write((entry.mode ?? (type === "0" ? 0o644 : 0o755)).toString(8).padStart(7, "0"), 100, "ascii");
    header.write("0000000", 108, "ascii");
    header.write("0000000", 116, "ascii");
    header.write(data.length.toString(8).padStart(11, "0"), 124, "ascii");
    header.write("00000000000", 136, "ascii");
    header.write("        ", 148, "ascii");
    header[156] = type.charCodeAt(0);
    header.write("ustar\0", 257, "ascii");
    header.write("00", 263, "ascii");
    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
    blocks.push(header);
    if (data.length > 0) {
      blocks.push(data);
      const padding = (512 - (data.length % 512)) % 512;
      if (padding > 0) blocks.push(Buffer.alloc(padding));
    }
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

export function listTree(root: string): string[] {
  const entries: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    entries.push(full);
    if (entry.isDirectory()) entries.push(...listTree(full));
  }
  return entries;
}
