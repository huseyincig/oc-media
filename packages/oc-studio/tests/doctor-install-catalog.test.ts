import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

describe("installer catalog per OS", () => {
  it("emits silent winget, brew, and npm argv", async () => {
    const win = makeRepoFixture({ platform: "win32", env: {} }).deps;
    const winget: Array<[string, string]> = [
      ["inkscape", "Inkscape.Inkscape"],
      ["gimp", "GIMP.GIMP.3"],
      ["krita", "KDE.Krita"],
      ["ffmpeg", "Gyan.FFmpeg"],
      ["yt-dlp", "yt-dlp.yt-dlp"],
    ];
    for (const [target, id] of winget) {
      const plan = await planInstallTarget(target as never, win);
      expect(plan.steps[0]).toMatchObject({
        file: "winget",
        args: [
          "install",
          "--id",
          id,
          "-e",
          "--silent",
          "--accept-package-agreements",
          "--accept-source-agreements",
        ],
      });
    }
    const mac = makeRepoFixture({
      platform: "darwin",
      env: {},
      existsSync: (candidate) => candidate === "/opt/homebrew/bin/brew",
    }).deps;
    for (const [target, cask] of [["inkscape", "inkscape"], ["gimp", "gimp"], ["krita", "krita"]]) {
      const plan = await planInstallTarget(target as never, mac);
      expect(plan.steps[0]).toMatchObject({
        file: "/opt/homebrew/bin/brew",
        args: ["install", "--cask", cask],
      });
    }
    expect((await planInstallTarget("ffmpeg", mac)).steps[0]).toMatchObject({
      file: "/opt/homebrew/bin/brew",
      args: ["install", "ffmpeg"],
    });
    expect((await planInstallTarget("yt-dlp", mac)).steps[0]).toMatchObject({
      file: "/opt/homebrew/bin/brew",
      args: ["install", "yt-dlp"],
    });
    expect((await planInstallTarget("hyperframes", mac)).steps[0]).toMatchObject({
      file: "npm",
      args: ["install", "-g", "hyperframes@0.10.72"],
    });
    expect((await planInstallTarget("hyperframes-skills", mac)).steps[0]).toMatchObject({
      file: "npx",
      args: ["--yes", "hyperframes@0.10.72", "skills", "update"],
    });
  });

  it("reports actionable Homebrew install guidance when brew is missing", async () => {
    const mac = makeRepoFixture({
      platform: "darwin",
      env: {},
      existsSync: () => false,
    }).deps;
    const plan = await planInstallTarget("gimp", mac);
    expect(plan.steps).toEqual([]);
    expect(plan.manualCommand).toContain("https://brew.sh");
    expect(plan.manualCommand).toContain("brew install --cask gimp");
  });

  it("uses flatpak when present and falls back to apt-get/dnf/pacman when absent", async () => {
    const flatpak = makeRepoFixture({
      platform: "linux",
      env: { PATH: "" },
      existsSync: (candidate) => candidate === "/usr/bin/flatpak",
    }).deps;
    for (const [target, appId] of [
      ["inkscape", "org.inkscape.Inkscape"],
      ["gimp", "org.gimp.GIMP"],
      ["krita", "org.kde.krita"],
    ]) {
      const plan = await planInstallTarget(target as never, flatpak);
      expect(plan.steps[0]).toMatchObject({
        file: "/usr/bin/flatpak",
        args: [
          "remote-add",
          "--if-not-exists",
          "flathub",
          "https://flathub.org/repo/flathub.flatpakrepo",
        ],
      });
      expect(plan.steps[1]).toMatchObject({
        file: "/usr/bin/flatpak",
        args: ["install", "-y", "flathub", appId],
      });
    }

    const apt = makeRepoFixture({
      platform: "linux",
      env: { PATH: "" },
      existsSync: (candidate) => candidate === "/usr/bin/apt-get" || candidate === "/usr/bin/sudo",
    }).deps;
    for (const [target, pkg] of [
      ["inkscape", "inkscape"],
      ["gimp", "gimp"],
      ["krita", "krita"],
      ["ffmpeg", "ffmpeg"],
      ["yt-dlp", "yt-dlp"],
    ]) {
      const plan = await planInstallTarget(target as never, apt);
      expect(plan.steps[0]).toMatchObject({
        file: "/usr/bin/sudo",
        args: ["-n", "/usr/bin/apt-get", "update"],
      });
      expect(plan.steps[0]?.env).toEqual({ DEBIAN_FRONTEND: "noninteractive" });
      expect(plan.steps[1]).toMatchObject({
        file: "/usr/bin/sudo",
        args: ["-n", "/usr/bin/apt-get", "install", "-y", pkg],
      });
      expect(plan.steps[1]?.env).toEqual({ DEBIAN_FRONTEND: "noninteractive" });
      expect(plan.manualCommand).toBe(`/usr/bin/sudo /usr/bin/apt-get install -y ${pkg}`);
    }

    const dnf = makeRepoFixture({
      platform: "linux",
      env: { PATH: "" },
      existsSync: (candidate) => candidate === "/usr/bin/dnf" || candidate === "/usr/bin/sudo",
    }).deps;
    const dnfPlan = await planInstallTarget("gimp", dnf);
    expect(dnfPlan.steps[0]).toMatchObject({
      file: "/usr/bin/sudo",
      args: ["-n", "/usr/bin/dnf", "install", "-y", "gimp"],
    });
    expect(dnfPlan.manualCommand).toBe("/usr/bin/sudo /usr/bin/dnf install -y gimp");

    const pacman = makeRepoFixture({
      platform: "linux",
      env: { PATH: "" },
      existsSync: (candidate) => candidate === "/usr/bin/pacman" || candidate === "/usr/bin/sudo",
    }).deps;
    const pacmanPlan = await planInstallTarget("krita", pacman);
    expect(pacmanPlan.steps[0]).toMatchObject({
      file: "/usr/bin/sudo",
      args: ["-n", "/usr/bin/pacman", "-S", "--noconfirm", "krita"],
    });
    expect(pacmanPlan.manualCommand).toBe("/usr/bin/sudo /usr/bin/pacman -S --noconfirm krita");
  });
});
