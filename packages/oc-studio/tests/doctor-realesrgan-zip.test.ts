import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  REALESRGAN_RELEASE_PAGE_URL,
  REALESRGAN_RELEASE_URLS,
  applyRealesrganInstall,
  extractAndInstallRealesrgan,
  realesrganInstallDir,
} from "../src/doctor/doctor-local-tools.js";
import { downloadRealesrganZip, verifyAndExtractRealesrganZip } from "../src/doctor/doctor-realesrgan-zip.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";
import { buildTestZip, sha256Hex } from "./doctor-zip-fixture.js";

afterEach(cleanupTempDirs);

const VALID_ENTRIES = [
  { name: "realesrgan-ncnn-vulkan", data: "#!/bin/sh\n", method: 8 as const },
  { name: "models/realesrgan-x4plus.param", data: "param-data", method: 8 as const },
];

describe("pure-Node Real-ESRGAN ZIP extraction", () => {
  it("extracts stored/deflated entries, verifies required files, and links safely", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const zip = buildTestZip(VALID_ENTRIES);
    const destDir = realesrganInstallDir(fx.deps);
    const action = extractAndInstallRealesrgan(fx.deps, zip, sha256Hex(zip));
    expect(action).toMatchObject({ target: "realesrgan", status: "installed" });
    expect(readFileSync(join(destDir, "realesrgan-ncnn-vulkan"), "utf8")).toBe("#!/bin/sh\n");
    expect(readFileSync(join(destDir, "models", "realesrgan-x4plus.param"), "utf8")).toBe("param-data");
    expect(lstatSync(join(destDir, "realesrgan-ncnn-vulkan")).isFile()).toBe(true);
    const linkPath = join(fx.homeDir, ".local", "bin", "realesrgan-ncnn-vulkan");
    expect(lstatSync(linkPath).isSymbolicLink()).toBe(true);
    expect(lstatSync(linkPath).isFile()).toBe(false);
  });

  it("never clobbers a regular file or a custom symlink outside the managed directory", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const zip = buildTestZip(VALID_ENTRIES);
    const digest = sha256Hex(zip);
    const linkDir = join(fx.homeDir, ".local", "bin");
    const linkPath = join(linkDir, "realesrgan-ncnn-vulkan");
    mkdirSync(linkDir, { recursive: true });
    writeFileSync(linkPath, "user-file");
    expect(extractAndInstallRealesrgan(fx.deps, zip, digest).status).toBe("installed");
    expect(readFileSync(linkPath, "utf8")).toBe("user-file");

    const fx2 = makeRepoFixture({ platform: "linux" });
    const outside = join(fx2.root, "outside-bin");
    writeFileSync(outside, "outside");
    const linkDir2 = join(fx2.homeDir, ".local", "bin");
    const linkPath2 = join(linkDir2, "realesrgan-ncnn-vulkan");
    mkdirSync(linkDir2, { recursive: true });
    symlinkSync(outside, linkPath2);
    expect(extractAndInstallRealesrgan(fx2.deps, zip, digest).status).toBe("installed");
    expect(lstatSync(linkPath2).isSymbolicLink()).toBe(true);
    expect(readlinkSync(linkPath2)).toBe(outside);
  });

  it("rejects a symlinked destination ancestor and cleans up staging", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const zip = buildTestZip(VALID_ENTRIES);
    const outside = join(fx.root, "outside-dir");
    mkdirSync(outside, { recursive: true });
    const destDir = realesrganInstallDir(fx.deps);
    mkdirSync(join(fx.homeDir, ".local", "share", "oc-studio", "tools"), { recursive: true });
    symlinkSync(outside, destDir);
    const action = extractAndInstallRealesrgan(fx.deps, zip, sha256Hex(zip));
    expect(action.status).toBe("failed");
    expect(action.message).toMatch(/symlink/i);
    expect(existsSync(join(outside, "realesrgan-ncnn-vulkan"))).toBe(false);
  });

  it("replaces an existing install directory and removes the backup sibling", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const destDir = realesrganInstallDir(fx.deps);
    mkdirSync(destDir, { recursive: true });
    writeFileSync(join(destDir, "old-file.txt"), "old");
    const zip = buildTestZip(VALID_ENTRIES);
    const action = extractAndInstallRealesrgan(fx.deps, zip, sha256Hex(zip));
    expect(action).toMatchObject({ target: "realesrgan", status: "installed" });
    expect(existsSync(join(destDir, "old-file.txt"))).toBe(false);
    expect(readFileSync(join(destDir, "realesrgan-ncnn-vulkan"), "utf8")).toBe("#!/bin/sh\n");
    const parentEntries = readdirSync(join(destDir, ".."));
    expect(parentEntries.some((entry) => entry.includes(".oc-realesrgan-backup-"))).toBe(false);
  });

  it("rejects archives missing the binary or models param", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const destDir = join(fx.root, "missing-check");
    const variants = [
      [{ name: "models/realesrgan-x4plus.param", data: "p" }],
      [{ name: "realesrgan-ncnn-vulkan", data: "b" }],
      [{ name: "realesrgan-ncnn-vulkan.exe", data: "b" }, { name: "models/realesrgan-x4plus.param", data: "p" }],
    ];
    for (const entries of variants) {
      const zip = buildTestZip(entries);
      expect(() => verifyAndExtractRealesrganZip(zip, destDir, "linux", sha256Hex(zip))).toThrow(/missing/i);
      expect(existsSync(destDir)).toBe(false);
    }
  });

  it("fails cleanly on invalid downloads, aborts, and unsupported platforms", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const invalid = await applyRealesrganInstall({
      ...fx.deps,
      fetchImpl: (async () => new Response("not a zip")) as typeof fetch,
    });
    expect(invalid).toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(invalid.message).toContain("valid ZIP");

    const controller = new AbortController();
    controller.abort();
    const aborted = await applyRealesrganInstall(fx.deps, controller.signal);
    expect(aborted).toMatchObject({ status: "failed", errorCode: "aborted" });

    const unsupported = await applyRealesrganInstall({ ...fx.deps, platform: "freebsd" });
    expect(unsupported).toMatchObject({ status: "failed", errorCode: "not-found" });
    expect(unsupported.message).toContain(REALESRGAN_RELEASE_PAGE_URL);
  });

  it("downloads with URL and abort signal and enforces pinned hash before extraction", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    let fetchUrl = "";
    const zip = buildTestZip(VALID_ENTRIES);
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchUrl = String(input);
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(new Uint8Array(zip));
    }) as typeof fetch;
    const action = await applyRealesrganInstall({ ...fx.deps, fetchImpl });
    expect(fetchUrl).toBe(REALESRGAN_RELEASE_URLS.linux);
    expect(action.status).toBe("failed");
    expect(action.message).toMatch(/SHA-256/i);
  });

  function redirectingFetch(location: (hop: number) => string) {
    const requested: string[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      requested.push(String(input));
      expect(init?.redirect).toBe("manual");
      return new Response(null, { status: 302, headers: { location: location(requested.length) } });
    }) as typeof fetch;
    return { fetchImpl, requested };
  }

  const start = "https://github.com/xinntao/Real-ESRGAN/releases/download/v/a.zip";

  it.each([
    ["a foreign redirect host", "https://evil.example/a.zip", /not allowed/i],
    ["an HTTP downgrade", "http://objects.githubusercontent.com/a.zip", /non-HTTPS/i],
  ])("rejects %s without requesting it", async (_label, target, message) => {
    const { fetchImpl, requested } = redirectingFetch(() => target);
    await expect(
      downloadRealesrganZip(fetchImpl, start, { controller: new AbortController() }),
    ).rejects.toThrow(message);
    expect(requested).toEqual([start]);
  });

  it("follows 5 allowlisted redirects but rejects the 6th", async () => {
    const hop = (n: number) => `https://release-assets.githubusercontent.com/hop-${n}`;
    const { fetchImpl, requested } = redirectingFetch(hop);
    await expect(
      downloadRealesrganZip(fetchImpl, start, { controller: new AbortController() }),
    ).rejects.toThrow(/5-redirect limit/);
    expect(requested).toHaveLength(6);

    let calls = 0;
    const followed = (async () => {
      calls += 1;
      return calls <= 5
        ? new Response(null, { status: 302, headers: { location: hop(calls) } })
        : new Response("zip-bytes");
    }) as typeof fetch;
    const body = await downloadRealesrganZip(followed, start, { controller: new AbortController() });
    expect(body.toString()).toBe("zip-bytes");
  });
});
