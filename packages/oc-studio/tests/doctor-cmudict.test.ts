import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyCmudictInstall, cmudictLicensePath, cmudictPath, probeCmudict,
} from "../src/doctor/doctor-cmudict.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, listTree, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const DICT = "read R EH1 D\nstudio S T UW1 D IY0 OW2\n";
const LICENSE = "BSD-2-Clause fixture license\n";

const pin = (url: string, body: string) => ({
  url, sha256: createHash("sha256").update(body).digest("hex"), bytes: Buffer.byteLength(body),
});
const ASSETS = {
  dict: pin("https://raw.githubusercontent.com/o/r/c/cmudict.dict", DICT),
  license: pin("https://raw.githubusercontent.com/o/r/c/LICENSE", LICENSE),
};

type Route = () => Response;

function fixture(routes: { dict?: Route; license?: Route } = {}) {
  const fx = makeRepoFixture({ platform: "linux" });
  const requests: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    requests.push(url);
    if (url === ASSETS.license.url) return (routes.license ?? (() => new Response(LICENSE)))();
    if (url === ASSETS.dict.url) return (routes.dict ?? (() => new Response(DICT)))();
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const deps: DoctorDeps = { ...fx.deps, fetchImpl };
  return { fx, deps, requests };
}

function put(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

/** Every file in the managed cache directory, so a leftover temp file shows up. */
function cached(deps: DoctorDeps): string[] {
  const dir = dirname(cmudictPath(deps));
  return existsSync(dir) ? listTree(dir).map((entry) => entry.replace(/\\/g, "/").split("/").pop()!).sort() : [];
}

describe("cmudict paths", () => {
  it("lives in the managed cache next to its license", () => {
    const { deps } = fixture();
    const dir = join(deps.homeDir, ".local", "share", "oc-studio", "cache", "cmudict");
    expect(cmudictPath(deps)).toBe(join(dir, "cmudict.dict"));
    expect(cmudictLicensePath(deps)).toBe(join(dir, "LICENSE"));
  });
});

describe("cmudict probe", () => {
  it("offers a missing dictionary as an optional install", () => {
    const item = probeCmudict(fixture().deps, ASSETS);
    expect(item).toMatchObject({ id: "cmudict", target: "cmudict", status: "ok", fixable: true });
    expect(item.summary).toContain("not installed");
    expect(item.path).toBeUndefined();
  });

  it.each([
    ["a truncated file", DICT.slice(1)],
    ["same size with another digest", "x".repeat(Buffer.byteLength(DICT))],
  ])("marks %s as corrupt", (_name, body) => {
    const { deps } = fixture();
    put(cmudictPath(deps), body);
    const item = probeCmudict(deps, ASSETS);
    expect(item).toMatchObject({ status: "ok", fixable: true });
    expect(item.summary).toContain("corrupt");
  });

  it.each([["missing", undefined], ["corrupt", "tampered"]])("offers a repair when the license is %s", (_name, body) => {
    const { deps } = fixture();
    put(cmudictPath(deps), DICT);
    if (body !== undefined) put(cmudictLicensePath(deps), body);
    const item = probeCmudict(deps, ASSETS);
    expect(item).toMatchObject({ status: "ok", fixable: true });
    expect(item.summary).toContain("license");
  });

  it("accepts the exact pinned bytes", () => {
    const { deps } = fixture();
    put(cmudictPath(deps), DICT);
    put(cmudictLicensePath(deps), LICENSE);
    expect(probeCmudict(deps, ASSETS))
      .toMatchObject({ status: "ok", fixable: false, path: cmudictPath(deps) });
  });

  it("checks against the shipped manifest by default", () => {
    const { deps } = fixture();
    put(cmudictPath(deps), DICT);
    expect(upstream.cmudict.assets.dict.bytes).not.toBe(Buffer.byteLength(DICT));
    expect(probeCmudict(deps).fixable).toBe(true);
  });
});

describe("cmudict install", () => {
  it("downloads the license before the dictionary", async () => {
    const { deps, requests } = fixture();
    const action = await applyCmudictInstall(deps, undefined, ASSETS);
    expect(action).toMatchObject({ target: "cmudict", status: "installed" });
    expect(requests).toEqual([ASSETS.license.url, ASSETS.dict.url]);
    expect(readFileSync(cmudictPath(deps), "utf8")).toBe(DICT);
    expect(readFileSync(cmudictLicensePath(deps), "utf8")).toBe(LICENSE);
    expect(cached(deps)).toEqual(["LICENSE", "cmudict.dict"]);
  });

  it("downloads nothing when both files are valid", async () => {
    const { deps, requests } = fixture();
    put(cmudictPath(deps), DICT);
    put(cmudictLicensePath(deps), LICENSE);
    expect(await applyCmudictInstall(deps, undefined, ASSETS)).toMatchObject({ status: "already_ok" });
    expect(requests).toEqual([]);
  });

  it("downloads only the file that is missing or corrupt", async () => {
    const { deps, requests } = fixture();
    put(cmudictPath(deps), DICT);
    put(cmudictLicensePath(deps), "tampered");
    expect(await applyCmudictInstall(deps, undefined, ASSETS)).toMatchObject({ status: "installed" });
    expect(requests).toEqual([ASSETS.license.url]);
    expect(readFileSync(cmudictLicensePath(deps), "utf8")).toBe(LICENSE);
  });

  it("does not fetch the dictionary when the license fails", async () => {
    const { deps, requests } = fixture({ license: () => new Response("nope", { status: 500 }) });
    expect(await applyCmudictInstall(deps, undefined, ASSETS))
      .toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(requests).toEqual([ASSETS.license.url]);
    expect(cached(deps)).toEqual([]);
  });

  it.each<[string, Route, string]>([
    ["a wrong digest", () => new Response("x".repeat(Buffer.byteLength(DICT))), "mismatch"],
    ["a wrong byte count", () => new Response(`${DICT}extra`), "mismatch"],
    [
      "an off-host redirect",
      () => new Response(null, { status: 302, headers: { location: "https://evil.example/cmudict.dict" } }),
      "not allowed",
    ],
    [
      "a broken stream",
      () => new Response(new ReadableStream({ pull: (c) => c.error(new Error("reset")) })),
      "reset",
    ],
  ])("rejects %s and leaves no dictionary or temp file", async (_name, dict, detail) => {
    const { deps } = fixture({ dict });
    const action = await applyCmudictInstall(deps, undefined, ASSETS);
    expect(action).toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(action.message).toContain(detail);
    expect(cached(deps)).toEqual(["LICENSE"]);
  });

  it("does nothing when already aborted", async () => {
    const { deps, requests } = fixture();
    expect(await applyCmudictInstall(deps, AbortSignal.abort(), ASSETS))
      .toMatchObject({ status: "failed", errorCode: "aborted" });
    expect(requests).toEqual([]);
    expect(cached(deps)).toEqual([]);
  });

  it("removes the temp file when aborted during the download", async () => {
    const controller = new AbortController();
    const { deps } = fixture({
      dict: () => new Response(new ReadableStream({
        pull(stream) {
          controller.abort();
          stream.enqueue(new TextEncoder().encode(DICT));
          stream.close();
        },
      })),
    });
    expect(await applyCmudictInstall(deps, controller.signal, ASSETS))
      .toMatchObject({ status: "failed", errorCode: "aborted" });
    expect(cached(deps)).toEqual(["LICENSE"]);
  });

  it("removes the temp file when the final rename fails", async () => {
    const { deps } = fixture();
    mkdirSync(join(cmudictPath(deps), "occupied"), { recursive: true });
    expect(await applyCmudictInstall(deps, undefined, ASSETS)).toMatchObject({ status: "failed" });
    expect(listTree(dirname(cmudictPath(deps))).filter((entry) => entry.includes(".tmp"))).toEqual([]);
  });

  it("lets applyDoctor repair a corrupt license beside a valid dictionary", async () => {
    const { deps, requests } = fixture();
    const pinned = { ...upstream.cmudict.assets };
    Object.assign(upstream.cmudict.assets, ASSETS);
    try {
      put(cmudictPath(deps), DICT);
      put(cmudictLicensePath(deps), "tampered");
      const result = await applyDoctor(deps, { confirm: true, targets: ["cmudict"] });
      expect(result.actions).toMatchObject([{ target: "cmudict", status: "installed" }]);
      expect(requests).toEqual([ASSETS.license.url]);
      expect(readFileSync(cmudictLicensePath(deps), "utf8")).toBe(LICENSE);
    } finally {
      Object.assign(upstream.cmudict.assets, pinned);
    }
  });

  it("is dispatched by applyDoctor to the pinned URLs", async () => {
    const { deps, requests } = fixture();
    const result = await applyDoctor(deps, { confirm: true, targets: ["cmudict"] });
    expect(result.actions).toMatchObject([{ target: "cmudict", status: "failed" }]);
    expect(requests).toContain(upstream.cmudict.assets.license.url);
  });
});
