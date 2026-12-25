import { describe, expect, it } from "vitest";
import { runCapture } from "../src/doctor/doctor-proc.js";
import { hyperframesSkillRoots, probeKrita } from "../src/doctor/doctor-probes-apps.js";
import { execResult, makeRepoFixture } from "./doctor-fixtures.js";

describe("doctor process output and probe environment", () => {
  it("decodes multibyte UTF-8 split across stdout and stderr chunks", async () => {
    const script = [
      "const bytes = Buffer.from('ş€😀');",
      "for (const out of [process.stdout, process.stderr]) out.write(bytes.subarray(0, 1));",
      "setTimeout(() => { for (const out of [process.stdout, process.stderr]) out.write(bytes.subarray(1, 6)); }, 50);",
      "setTimeout(() => { for (const out of [process.stdout, process.stderr]) out.write(bytes.subarray(6)); }, 100);",
    ].join("\n");
    const result = await runCapture(process.execPath, ["-e", script], { timeoutMs: 10_000 });
    expect(result.stdout).toBe("ş€😀");
    expect(result.stderr).toBe("ş€😀");
  });

  it("keeps an explicit QT_QPA_PLATFORM and defaults to offscreen for headless Krita probes", async () => {
    for (const [configured, expected] of [[undefined, "offscreen"], ["minimal", "minimal"]] as const) {
      const seen: Array<string | undefined> = [];
      await probeKrita({
        ...makeRepoFixture().deps,
        platform: "linux",
        env: { PATH: "", ...(configured ? { QT_QPA_PLATFORM: configured } : {}) },
        existsSync: (candidate) => candidate === "/usr/bin/krita",
        exec: async (file, args, options) => {
          if (file === "/usr/bin/krita") seen.push(options?.env?.QT_QPA_PLATFORM);
          return execResult(file, args, { stdout: "Krita 6.0.1" });
        },
      });
      expect(seen).toEqual([expected]);
    }
  });

  it("searches %APPDATA%/opencode/skills on win32", () => {
    const roots = hyperframesSkillRoots({
      ...makeRepoFixture().deps,
      platform: "win32",
      env: { APPDATA: "C:\\Users\\Alice\\AppData\\Roaming" },
      homeDir: "C:\\Users\\Alice",
      workspaceDir: "C:\\work",
    });
    expect(roots).toContain("C:\\Users\\Alice\\AppData\\Roaming\\opencode\\skills");
  });
});
