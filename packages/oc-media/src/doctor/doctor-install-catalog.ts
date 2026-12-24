import { tmpdir } from "node:os";
import { posix, win32 } from "node:path";
import { extraPathDirs } from "./doctor-probe-helper.js";
import { findOnPath } from "./doctor-proc.js";
import type { DoctorDeps, DoctorTargetId } from "./doctor-types.js";

export interface DoctorInstallStep {
  file: string;
  args: string[];
  timeoutMs: number;
  cwd?: string;
}
export interface DoctorInstallPlan {
  target: DoctorTargetId;
  kind: "command" | "internal" | "git";
  steps: DoctorInstallStep[];
  manualCommand: string;
}

const WINGET_IDS: Partial<Record<DoctorTargetId, string>> = {
  inkscape: "Inkscape.Inkscape",
  gimp: "GIMP.GIMP.3",
  krita: "KDE.Krita",
  ffmpeg: "Gyan.FFmpeg",
};
const BREW_CASKS: Partial<Record<DoctorTargetId, string>> = {
  inkscape: "inkscape",
  gimp: "gimp",
  krita: "krita",
};
const FLATPAK_IDS: Partial<Record<DoctorTargetId, string>> = {
  inkscape: "org.inkscape.Inkscape",
  gimp: "org.gimp.GIMP",
  krita: "org.kde.krita",
};
const STEP_TIMEOUT_MS = 600_000;
const WINDOWS_RESOLVED_INSTALLERS = new Set(["npm", "npx", "winget", "git", "brew", "flatpak"]);

function commandStep(
  file: string,
  args: string[],
  timeoutMs = STEP_TIMEOUT_MS,
  cwd?: string,
): DoctorInstallStep {
  return { file, args, timeoutMs, ...(cwd ? { cwd } : {}) };
}

async function resolveWindowsExecutables(
  deps: DoctorDeps,
  steps: DoctorInstallStep[],
): Promise<DoctorInstallStep[]> {
  if (deps.platform !== "win32") return steps;
  const resolved: DoctorInstallStep[] = [];
  for (const step of steps) {
    if (!WINDOWS_RESOLVED_INSTALLERS.has(step.file)) {
      resolved.push(step);
      continue;
    }
    try {
      const found = await findOnPath(step.file, {
        platform: "win32",
        env: deps.env,
        existsSync: deps.existsSync,
        exec: deps.exec,
        extraDirs: extraPathDirs(deps),
        includeWindowsRegistryRefresh: true,
        ...(deps.signal ? { signal: deps.signal } : {}),
      });
      resolved.push(found ? { ...step, file: found } : step);
    } catch {
      resolved.push(step);
    }
  }
  return resolved;
}

async function detectLinuxFfmpeg(deps: DoctorDeps): Promise<DoctorInstallStep | undefined> {
  const managers: Array<[string, string[]]> = [
    ["apt-get", ["install", "-y", "ffmpeg"]],
    ["dnf", ["install", "-y", "ffmpeg"]],
    ["pacman", ["-S", "--noconfirm", "ffmpeg"]],
  ];
  for (const [name, args] of managers) {
    let found: string | undefined;
    try {
      found = await findOnPath(name, {
        platform: "linux",
        env: deps.env,
        existsSync: deps.existsSync,
        exec: deps.exec,
        includeWindowsRegistryRefresh: false,
      });
    } catch {
      found = undefined;
    }
    if (found) return commandStep(name, args);
    try {
      if (deps.existsSync(`/usr/bin/${name}`)) return commandStep(name, args);
    } catch {
      // Keep checking remaining package managers.
    }
  }
  return undefined;
}

/** Single-source per-OS silent installer catalog. */
export async function planInstallTarget(
  target: DoctorTargetId,
  deps: DoctorDeps,
): Promise<DoctorInstallPlan> {
  const manual = (steps: DoctorInstallStep[]): string =>
    steps.map((step) => [step.file, ...step.args].join(" ")).join(" && ");
  if (target === "krita-bridge") {
    return {
      target,
      kind: "internal",
      steps: [],
      manualCommand: "Install the oc_krita_bridge PyKrita plugin and enable it in kritarc.",
    };
  }
  if (target === "opencode-config") {
    return {
      target,
      kind: "internal",
      steps: [],
      manualCommand: "Patch opencode.json with oc-media plugins, MCP servers, and skills.",
    };
  }
  if (target === "repo-update") {
    const api = deps.platform === "win32" ? win32 : posix;
    const cwd = api.resolve(deps.packageRoot, "..", "..");
    const steps = [
      commandStep("git", ["pull", "--ff-only"], 120_000, cwd),
      commandStep("npm", ["install"], 300_000, cwd),
      commandStep("npm", ["run", "build"], 300_000, cwd),
    ];
    const resolvedSteps = await resolveWindowsExecutables(deps, steps);
    return { target, kind: "git", steps: resolvedSteps, manualCommand: manual(steps) };
  }
  if (target === "hyperframes" || target === "hyperframes-skills") {
    const steps =
      target === "hyperframes"
        ? [commandStep("npm", ["install", "-g", "hyperframes@latest"])]
        : [commandStep("npx", ["--yes", "hyperframes", "skills", "update"], STEP_TIMEOUT_MS, tmpdir())];
    const resolvedSteps = await resolveWindowsExecutables(deps, steps);
    return { target, kind: "command", steps: resolvedSteps, manualCommand: manual(steps) };
  }
  let steps: DoctorInstallStep[] = [];
  if (deps.platform === "win32") {
    const id = WINGET_IDS[target];
    if (id) {
      steps = [
        commandStep("winget", [
          "install",
          "--id",
          id,
          "-e",
          "--silent",
          "--accept-package-agreements",
          "--accept-source-agreements",
        ]),
      ];
    }
  } else if (deps.platform === "darwin") {
    const cask = BREW_CASKS[target];
    if (cask) steps = [commandStep("brew", ["install", "--cask", cask])];
    else if (target === "ffmpeg") steps = [commandStep("brew", ["install", "ffmpeg"])];
  } else if (target === "ffmpeg") {
    const detected = await detectLinuxFfmpeg(deps);
    steps = detected ? [detected] : [];
  } else {
    const appId = FLATPAK_IDS[target];
    if (appId) steps = [commandStep("flatpak", ["install", "-y", "flathub", appId])];
  }
  const resolvedSteps = await resolveWindowsExecutables(deps, steps);
  const manualText =
    target === "ffmpeg" && deps.platform === "linux"
      ? steps.length > 0
        ? `sudo ${manual(steps)}`
        : "Install ffmpeg with your distribution package manager (apt-get, dnf, or pacman)."
      : manual(steps);
  return { target, kind: "command", steps: resolvedSteps, manualCommand: manualText };
}
