import { spawnSync } from "node:child_process";

/** Locate a Python 3 interpreter across POSIX and Windows hosts. */
export function findPython3(): string | null {
  for (const candidate of ["python3", "python"]) {
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 10000 });
    if (!probe.error && probe.status === 0 && /Python 3\./.test(`${probe.stdout ?? ""}${probe.stderr ?? ""}`)) return candidate;
  }
  return null;
}
