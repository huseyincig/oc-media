import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toAssetRows } from "../src/asset-rows.js";
import { hashFile } from "../src/qa/qa-hash.js";
import { annotateQaStatus, seedHashCache } from "../src/qa/qa-status.js";

const REPORT = "projects/p1/qa/qa-report.json";
const HERO = "projects/p1/exports/hero.png";

let root: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-st-"));
  outside = mkdtempSync(join(tmpdir(), "qa-st-out-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
const proof = (path: string, content: string) => ({
  path, sha256: createHash("sha256").update(content).digest("hex"), sizeBytes: Buffer.byteLength(content), checkedAt: "now",
});
const report = (body: unknown) => put(REPORT, typeof body === "string" ? body : JSON.stringify(body));
const annotate = async (options?: Parameters<typeof annotateQaStatus>[3]) => {
  const [row] = await annotateQaStatus(root, [{ path: REPORT, kind: "document" }], undefined, options);
  return row!.qa as { hashStatus: string; stale: boolean; files: Array<{ path: string; hashStatus: string }> };
};

describe("annotateQaStatus", () => {
  it("is verified when every checked entry matches", async () => {
    put(HERO, "one");
    report({ checked: [HERO], fileHashes: [proof(HERO, "one")] });
    expect(await annotate()).toEqual({ hashStatus: "verified", stale: false, files: [{ path: HERO, hashStatus: "match" }] });
  });

  it("matches project-relative legacy entries to their proof", async () => {
    put(HERO, "one");
    report({ checked: ["exports/hero.png", HERO], fileHashes: [proof(HERO, "one")] });
    expect((await annotate()).hashStatus).toBe("verified");
  });

  it.each(["two", "longer content"])("is stale when a file changed to %s", async (next) => {
    put(HERO, next);
    report({ checked: [HERO], fileHashes: [proof(HERO, "one")] });
    expect(await annotate()).toEqual({ hashStatus: "stale", stale: true, files: [{ path: HERO, hashStatus: "changed" }] });
  });

  it("is stale when a file is missing", async () => {
    report({ checked: [HERO], fileHashes: [proof(HERO, "one")] });
    expect(await annotate()).toEqual({ hashStatus: "stale", stale: true, files: [{ path: HERO, hashStatus: "missing" }] });
  });

  it("is unverified for legacy string-only, partial or empty reports", async () => {
    put(HERO, "one");
    report({ pass: true, checked: ["exports/hero.png"] });
    expect(await annotate()).toEqual({
      hashStatus: "unverified", stale: false, files: [{ path: "exports/hero.png", hashStatus: "unchecked" }],
    });
    report({ checked: [HERO, "exports/other.png"], fileHashes: [proof(HERO, "one")] });
    expect((await annotate()).hashStatus).toBe("unverified");
    report({ checked: [], fileHashes: [proof(HERO, "one")] });
    expect((await annotate()).hashStatus).toBe("unverified");
  });

  it("never follows symlinks or escapes to verify", async () => {
    writeFileSync(join(outside, "secret.png"), "one");
    mkdirSync(join(root, "projects/p1/exports"), { recursive: true });
    symlinkSync(join(outside, "secret.png"), join(root, HERO));
    put("real.png", "one");
    symlinkSync(join(root, "real.png"), join(root, "projects/p1/exports/inner.png"));
    const inner = "projects/p1/exports/inner.png";
    const hash = vi.fn(hashFile);
    report({ checked: [HERO, inner, "../../x"], fileHashes: [proof(HERO, "one"), proof(inner, "one"), proof("../../x", "one")] });
    const qa = await annotate({ hash });
    expect(qa.stale).toBe(true);
    expect(qa.files.map((file) => file.hashStatus)).toEqual(["missing", "missing", "missing"]);
    expect(hash).not.toHaveBeenCalled();
  });

  it("does not read a symlinked, oversized or corrupt report as proof", async () => {
    report("{nope");
    expect((await annotate()).hashStatus).toBe("unavailable");
    report(JSON.stringify({ notes: "x".repeat(70_000) }));
    expect((await annotate()).hashStatus).toBe("unavailable");
    rmSync(join(root, REPORT));
    writeFileSync(join(outside, "qa-report.json"), "{}");
    symlinkSync(join(outside, "qa-report.json"), join(root, REPORT));
    expect((await annotate()).hashStatus).toBe("unavailable");
  });

  it("caches unchanged files and dedupes concurrent hashing", async () => {
    put(HERO, "one");
    report({ checked: [HERO], fileHashes: [proof(HERO, "one")] });
    const hash = vi.fn(hashFile);
    await Promise.all([annotate({ hash }), annotate({ hash })]);
    await annotate({ hash });
    expect(hash).toHaveBeenCalledTimes(1);
    utimesSync(join(root, HERO), new Date(0), new Date(0));
    await annotate({ hash });
    expect(hash).toHaveBeenCalledTimes(2);
  });

  it("marks files past the hashing budget unavailable", async () => {
    put(HERO, "one");
    put("b.png", "two");
    report({ checked: [HERO, "b.png"], fileHashes: [proof(HERO, "one"), proof("b.png", "two")] });
    const qa = await annotate({ maxBytes: 3 });
    expect(qa.hashStatus).toBe("unavailable");
    expect(qa.stale).toBe(false);
    expect(qa.files.map((file) => file.hashStatus)).toEqual(["match", "unchecked"]);
  });

  it("shows seeded proofs without spending the hashing budget", async () => {
    put(HERO, "one");
    report({ checked: [HERO], fileHashes: [proof(HERO, "one")] });
    seedHashCache(join(root, HERO), statSync(join(root, HERO)), proof(HERO, "one").sha256);
    const hash = vi.fn(hashFile);
    expect((await annotate({ hash, maxBytes: 0 })).hashStatus).toBe("verified");
    expect(hash).not.toHaveBeenCalled();
    put(HERO, "two");
    // Same size, so force a distinct mtime rather than rely on timestamp granularity.
    utimesSync(join(root, HERO), new Date(0), new Date(0));
    expect((await annotate({ hash, maxBytes: 0 })).hashStatus).toBe("unavailable");
  });

  it("passes the abort signal through toAssetRows", async () => {
    report({ checked: [] });
    const controller = new AbortController();
    controller.abort();
    const asset = { path: REPORT, absolutePath: join(root, REPORT), kind: "document" as const, sizeBytes: 1 };
    await expect(toAssetRows([asset], root, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("honors abort and leaves other rows untouched", async () => {
    const rows = [{ path: "a.png" }, { path: "projects/p1/qa/ocr-report.json" }];
    expect(await annotateQaStatus(root, rows)).toEqual(rows);
    report({ checked: [] });
    const controller = new AbortController();
    controller.abort();
    await expect(annotateQaStatus(root, [{ path: REPORT }], controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("is applied by toAssetRows", async () => {
    report({ checked: ["x.png"] });
    const [row] = await toAssetRows([{ path: REPORT, absolutePath: join(root, REPORT), kind: "document", sizeBytes: 1 }], root);
    expect(row!.qa).toMatchObject({ hashStatus: "unverified" });
  });
});
