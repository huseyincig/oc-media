import { spawnSync } from "node:child_process";

/** Prefer `python3`; fall back to the Windows `python` launcher when it is Python 3. */
export function findPython3(): string | null {
  for (const candidate of ["python3", "python"]) {
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" });
    if (!probe.error && probe.status === 0 && /Python 3\./.test(`${probe.stdout ?? ""}${probe.stderr ?? ""}`)) {
      return candidate;
    }
  }
  return null;
}
