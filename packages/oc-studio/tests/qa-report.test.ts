import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mergeQaReport, resolveQaReportPath, writeQaReport } from "../src/qa/qa-report.js";
import type { QaResult } from "../src/qa/qa-types.js";

const NOW = "2026-12-26T10:00:00.000Z";
const HERO = "projects/p1/exports/hero.png";
const A = "a".repeat(64);
const B = "b".repeat(64);
const resultFor = (sha256: string | undefined = A, over: Partial<QaResult> = {}): QaResult => ({
  status: "pass",
  files: [{ path: HERO, kind: "image", ...(sha256 ? { sha256, sizeBytes: 3 } : {}) }],
  findings: [],
  ...over,
});
const proof = (sha256: string) => ({ path: HERO, sha256, sizeBytes: 3, checkedAt: "old" });

describe("mergeQaReport", () => {
  it("keeps checked as deduplicated strings and preserves unknown keys", () => {
    const { merged } = mergeQaReport({ checked: ["exports/a.png", HERO, HERO, 4], notes: "keep" }, resultFor(), NOW);
    expect(merged.checked).toEqual(["exports/a.png", HERO]);
    expect(merged.notes).toBe("keep");
    expect(merged.fileHashes).toEqual([{ path: HERO, sha256: A, sizeBytes: 3, checkedAt: NOW }]);
    expect(merged.technical).toEqual({ status: "pass", checkedAt: NOW, files: { [HERO]: "pass" } });
    expect(merged).not.toHaveProperty("pass");
    expect(merged).not.toHaveProperty("status");
  });

  it("does not list a missing file and keeps its old proof", () => {
    const gone = resultFor(undefined);
    gone.files[0] = { path: HERO, kind: "image", missing: true };
    expect(mergeQaReport({}, gone, NOW).merged.checked).toEqual([]);
    expect(mergeQaReport({ fileHashes: [proof(A)] }, gone, NOW).merged.fileHashes).toEqual([proof(A)]);
  });

  it("replaces only its own findings for re-checked assets", () => {
    const own = (asset: string, message: string) => ({ source: "oc_qa_check", asset, message, severity: "warning", code: "black" });
    const human = { asset: HERO, message: "CTA clipped", severity: "blocker" };
    const other = own("projects/p1/exports/other.png", "other");
    const fresh = own(HERO, "new") as QaResult["findings"][number];
    const { merged } = mergeQaReport(
      { findings: [human, "plain note", own(HERO, "old"), other] }, resultFor(A, { findings: [fresh] }), NOW,
    );
    expect(merged.findings).toEqual([human, "plain note", other, fresh]);
  });

  it("demotes a verdict when a proof is new or changed", () => {
    const changed = mergeQaReport({ pass: true, status: "approved", fileHashes: [proof(B)] }, resultFor(), NOW);
    expect(changed.demotedVerdict).toBe(true);
    expect(changed.merged.previousVerdict).toEqual({ pass: true, status: "approved", demotedAt: NOW });
    expect(changed.merged).not.toHaveProperty("pass");
    expect(changed.merged).not.toHaveProperty("status");
    const added = mergeQaReport({ pass: false }, resultFor(), NOW);
    expect(added.merged.previousVerdict).toEqual({ pass: false, demotedAt: NOW });
  });

  it("keeps the verdict when hashes are identical", () => {
    const same = mergeQaReport({ pass: true, fileHashes: [proof(A)] }, resultFor(), NOW);
    expect(same.demotedVerdict).toBe(false);
    expect(same.merged.pass).toBe(true);
    expect(same.merged).not.toHaveProperty("previousVerdict");
  });
});

describe("aggregate technical status", () => {
  const one = (path: string, status: QaResult["status"]): QaResult => ({
    status, files: [{ path, kind: "video", status, sha256: A, sizeBytes: 3 }], findings: [],
  });
  const chain = (...results: QaResult[]) =>
    results.reduce<Record<string, unknown>>((report, result) => mergeQaReport(report, result, NOW).merged, {});

  it("keeps a failure when another file passes later", () => {
    const merged = chain(one("A.mp4", "fail"), one("B.mp4", "pass"));
    expect(merged.technical).toEqual({ status: "fail", checkedAt: NOW, files: { "A.mp4": "fail", "B.mp4": "pass" } });
  });

  it("ranks incomplete below fail and clears a file only when it is re-checked", () => {
    expect(chain(one("A.mp4", "incomplete"), one("B.mp4", "pass")).technical).toMatchObject({ status: "incomplete" });
    expect(chain(one("A.mp4", "incomplete"), one("B.mp4", "fail")).technical).toMatchObject({ status: "fail" });
    expect(chain(one("A.mp4", "fail"), one("A.mp4", "pass")).technical).toMatchObject({ status: "pass" });
  });

  it.each([
    ["missing", { status: "fail", missing: true }],
    ["mutated", { status: "incomplete" }],
    ["failing", { status: "fail", sha256: A, sizeBytes: 3 }],
    ["incomplete", { status: "incomplete", sha256: A, sizeBytes: 3 }],
  ] as const)("demotes an existing pass when a re-checked file is %s", (_label, over) => {
    const result: QaResult = { status: over.status, files: [{ path: HERO, kind: "image", ...over }], findings: [] };
    const { merged, demotedVerdict } = mergeQaReport({ pass: true, fileHashes: [proof(A)] }, result, NOW);
    expect(demotedVerdict).toBe(true);
    expect(merged).not.toHaveProperty("pass");
    expect(merged.previousVerdict).toEqual({ pass: true, demotedAt: NOW });
  });
});

describe("report persistence", () => {
  let root: string;
  let outside: string;
  const report = "projects/p1/qa/qa-report.json";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "qa-rep-"));
    outside = mkdtempSync(join(tmpdir(), "qa-rep-out-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  const seed = (content: string, path = report) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const read = () => JSON.parse(readFileSync(join(root, report), "utf8"));
  const write = (result = resultFor(), path = report) => writeQaReport(root, path, result, NOW);

  it("defaults to the single project's qa folder", () => {
    expect(resolveQaReportPath(root, [HERO, "projects/p1/a.mp4"])).toBe(report);
  });

  it("requires an explicit reportPath across or outside projects", () => {
    expect(() => resolveQaReportPath(root, [HERO, "projects/p2/a.mp4"])).toThrow(/reportPath/);
    expect(() => resolveQaReportPath(root, ["exports/a.png"])).toThrow(/reportPath/);
    expect(resolveQaReportPath(root, ["exports/a.png"], "qa/qa-report.json")).toBe("qa/qa-report.json");
  });

  it("enforces the file name, containment and never reports on itself", () => {
    expect(() => resolveQaReportPath(root, [HERO], "qa/report.json")).toThrow(/qa-report\.json/);
    expect(() => resolveQaReportPath(root, [HERO], "../qa-report.json")).toThrow(/outside the workspace/i);
    expect(() => resolveQaReportPath(root, [report], report)).toThrow(/itself/i);
  });

  it("writes and then merges, serialized per path", async () => {
    const second = resultFor(B);
    second.files[0]!.path = "projects/p1/exports/b.png";
    await Promise.all([write(), write(second)]);
    expect(read().checked).toEqual([HERO, "projects/p1/exports/b.png"]);
  });

  it.each(["{not json", "[1]", "null"])("refuses to overwrite unusable JSON %s", async (content) => {
    seed(content);
    await expect(write()).rejects.toThrow(/not overwritten/i);
    expect(readFileSync(join(root, report), "utf8")).toBe(content);
  });

  it("rejects a symlinked target or parent directory", async () => {
    mkdirSync(join(root, "projects/p1/qa"), { recursive: true });
    writeFileSync(join(root, "real.json"), "{}");
    symlinkSync(join(root, "real.json"), join(root, report));
    await expect(write()).rejects.toThrow(/symlink/i);
    expect(readFileSync(join(root, "real.json"), "utf8")).toBe("{}");
    mkdirSync(join(root, "projects/p2"), { recursive: true });
    mkdirSync(join(root, "elsewhere"));
    symlinkSync(join(root, "elsewhere"), join(root, "projects/p2/qa"));
    await expect(write(resultFor(), "projects/p2/qa/qa-report.json")).rejects.toThrow(/symlink/i);
    expect(existsSync(join(root, "elsewhere/qa-report.json"))).toBe(false);
    rmSync(join(root, "projects/p2/qa"));
    symlinkSync(outside, join(root, "projects/p2/qa"));
    await expect(write(resultFor(), "projects/p2/qa/qa-report.json")).rejects.toThrow(/symlink|outside/i);
    expect(existsSync(join(outside, "qa-report.json"))).toBe(false);
  });

  it("enforces the 64 KB cap without truncating the existing report", async () => {
    const content = JSON.stringify({ notes: "x".repeat(65_400) });
    seed(content);
    await expect(write()).rejects.toThrow(/64 KB/);
    expect(readFileSync(join(root, report), "utf8")).toBe(content);
  });
});
