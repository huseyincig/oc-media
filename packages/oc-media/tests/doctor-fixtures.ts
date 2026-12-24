import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const packageRoot = join(root, "packages", "oc-media");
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

export function listTree(root: string): string[] {
  const entries: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    entries.push(full);
    if (entry.isDirectory()) entries.push(...listTree(full));
  }
  return entries;
}
