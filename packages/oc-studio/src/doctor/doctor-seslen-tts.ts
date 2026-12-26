/** Opt-in doctor target: Seslen TTS (expressive offline Turkish voiceover) in a dedicated managed venv. */
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import { basePathApi, findVenvPython, inDataDir, optionalItem, run } from "./doctor-optional-tools.js";
import { extraPathDirs } from "./doctor-probe-helper.js";
import { findOnPath, getEnvValue } from "./doctor-proc.js";
import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
import { installSpec, isOlderVersion, newerThanTestedNote, upstream } from "./upstream-manifest.js";

const PACKAGE = installSpec("seslen-tts");
// Source builds of these need compilers that user machines usually lack.
const PIP_ARGS = ["-I", "-m", "pip", "install", "--upgrade", "--only-binary=onnxruntime,numpy,tokenizers"];
// Distribution metadata only: importing seslen_tts could start the model download.
const PROBE_SCRIPT = [
  "import numpy, onnxruntime, tokenizers",
  "from importlib.metadata import version",
  'for name in ("turkce-vurgu", "turkce-normalize", "turkce-duygu", "turkce-uslup"):',
  "    version(name)",
  'print(version("seslen-tts"))',
].join("\n");
const LICENSE_NOTE =
  "Voice weights are CC BY-SA 4.0 (attribution/share-alike) and are downloaded on the first synthesis.";
const HINT = 'with oc_doctor_apply targets: ["seslen-tts"]';

export const seslenTtsVenvDir = (deps: DoctorDeps): string => inDataDir(deps, "venvs", "seslen-tts");

function venvBinary(deps: DoctorDeps, name: string): string {
  const dir = seslenTtsVenvDir(deps);
  const api = basePathApi(deps.platform, dir);
  return deps.platform === "win32" ? api.join(dir, "Scripts", `${name}.exe`) : api.join(dir, "bin", name);
}

export const seslenTtsVenvPython = (deps: DoctorDeps): string => venvBinary(deps, "python");
export const seslenTtsCliPath = (deps: DoctorDeps): string => venvBinary(deps, "seslen-tts");

function exists(deps: DoctorDeps, candidate: string): boolean {
  try { return deps.existsSync(candidate); } catch { return false; }
}

/** PATH lookup that also covers the per-user bin directories of uv and cargo; spawns nothing. */
async function findUserTool(deps: DoctorDeps, name: string): Promise<string | undefined> {
  const home = (deps.platform === "win32" && getEnvValue(deps.env, "USERPROFILE")?.trim()) || deps.homeDir;
  const api = basePathApi(deps.platform, home);
  try {
    return await findOnPath(name, {
      platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
      extraDirs: [...extraPathDirs(deps), api.join(home, ".local", "bin"), api.join(home, ".cargo", "bin")],
      includeWindowsRegistryRefresh: false,
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
  } catch {
    return undefined;
  }
}

export async function probeSeslenTts(deps: DoctorDeps): Promise<DoctorItem> {
  const item = (fixable: boolean, summary: string, extra: Partial<DoctorItem> = {}): DoctorItem =>
    optionalItem("seslen-tts", { ...extra, fixable, summary: `${summary} ${LICENSE_NOTE}` });
  const python = seslenTtsVenvPython(deps);
  if (!exists(deps, python)) {
    const unmanaged = await findUserTool(deps, "seslen-tts");
    if (unmanaged) {
      return item(true, `An unmanaged Seslen TTS CLI is installed (usable, version not verified); install the managed copy ${HINT}.`, { path: unmanaged });
    }
    return item(true, `Optional expressive offline Turkish TTS (Seslen TTS) is not installed; install on demand ${HINT}.`);
  }
  const cli = seslenTtsCliPath(deps);
  const result = exists(deps, cli) ? await run(deps, python, ["-I", "-c", PROBE_SCRIPT], 60_000, tmpdir()) : undefined;
  if (!result?.ok) return item(true, `Optional Seslen TTS environment is incomplete; repair it ${HINT}.`);
  const version = result.stdout.trim().split(/\r?\n/).at(-1)?.trim() || "unknown";
  const tested = upstream["seslen-tts"].version;
  const older = isOlderVersion(version, tested);
  const note = newerThanTestedNote(version, tested);
  return item(
    older,
    older
      ? `Seslen TTS ${version} is older than the tested ${tested}; upgrade ${HINT}.`
      : `Seslen TTS ${version} (offline Turkish TTS) is installed${note ? ` (${note})` : ""}.`,
    { version, path: cli },
  );
}

/** Plans the isolated venv; uv brings its own Python 3.12, otherwise a system Python is used. */
export async function planSeslenTtsInstall(
  deps: DoctorDeps,
): Promise<{ steps: DoctorInstallStep[]; manualCommand: string }> {
  const venvDir = seslenTtsVenvDir(deps);
  const venvPython = seslenTtsVenvPython(deps);
  const cwd = tmpdir();
  const pipStep = { file: venvPython, args: [...PIP_ARGS, PACKAGE], timeoutMs: 1_800_000, cwd };
  // The spec is quoted so shells such as zsh do not expand the extras brackets.
  const manualPip = `"${venvPython}" ${PIP_ARGS.join(" ")} "${PACKAGE}"`;
  const uvArgs = ["venv", "--no-config", "--allow-existing", "--seed", "--python", "3.12"];
  const uv = await findUserTool(deps, "uv");
  if (uv) {
    return {
      steps: [{ file: uv, args: [...uvArgs, venvDir], timeoutMs: 600_000, cwd }, pipStep],
      manualCommand: `uv ${uvArgs.join(" ")} "${venvDir}" && ${manualPip}`,
    };
  }
  const manualCommand = `python3.12 -I -m venv "${venvDir}" && ${manualPip}`;
  const python = await findVenvPython(deps);
  if (!python) {
    return { steps: [], manualCommand: `Install uv or Python 3.11-3.14, then run: ${manualCommand}` };
  }
  const venvArgs = [...python.prefix, "-I", "-m", "venv", "--clear", venvDir];
  return { steps: [{ file: python.file, args: venvArgs, timeoutMs: 120_000, cwd }, pipStep], manualCommand };
}

/** Best-effort links the managed `seslen-tts` CLI into `~/.local/bin` on POSIX. */
export function linkSeslenTts(deps: DoctorDeps): void {
  if (deps.platform === "win32") return;
  const source = seslenTtsCliPath(deps);
  if (!exists(deps, source)) return;
  const venvDir = seslenTtsVenvDir(deps);
  const homeApi = basePathApi(deps.platform, deps.homeDir);
  const linkDir = homeApi.join(deps.homeDir, ".local", "bin");
  const linkPath = homeApi.join(linkDir, "seslen-tts");
  let realVenv = resolve(venvDir);
  try { realVenv = realpathSync(venvDir); } catch { /* synthetic calls may not create the venv */ }
  try {
    mkdirSync(linkDir, { recursive: true });
    try {
      // Regular files, foreign links and dangling links belong to the user.
      if (!lstatSync(linkPath).isSymbolicLink()) return;
      const rel = relative(realVenv, realpathSync(linkPath));
      if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || lstatSync(linkPath, { throwIfNoEntry: false })) return;
    }
    const tempLink = homeApi.join(linkDir, `.seslen-tts-${randomBytes(6).toString("hex")}.tmp`);
    try {
      symlinkSync(resolve(source), tempLink);
      renameSync(tempLink, linkPath);
    } catch {
      try { unlinkSync(tempLink); } catch { /* ignore */ }
    }
  } catch { /* Linking is best effort; the managed CLI remains usable directly. */ }
}
