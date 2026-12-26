import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBounded } from "../src/qa/qa-exec.js";
import type { QaExecResult } from "../src/qa/qa-exec.js";
import { hashFile } from "../src/qa/qa-hash.js";
import { runQaCheck } from "../src/qa/qa-runner.js";

let root: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-run-"));
  outside = mkdtempSync(join(tmpdir(), "qa-out-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const ok = (over: Partial<QaExecResult> = {}): QaExecResult => ({
  ok: true, code: 0, stdout: "", stderr: "", truncated: false, timedOut: false,
  aborted: false, missingBinary: false, ...over,
});
const video = { codec_type: "video", width: 1920, height: 1080 };
const audio = { codec_type: "audio" };
const probeJson = (streams: unknown[], duration = "10.0") => JSON.stringify({ streams, format: { duration } });

interface Call { file: string; args: string[] }
function fake(probe: Partial<QaExecResult> = {}, decode: Partial<QaExecResult> = {}, streams: unknown[] = [video, audio]) {
  const calls: Call[] = [];
  const exec = async (file: string, args: string[]) => {
    calls.push({ file, args });
    return file.endsWith("ffprobe") ? ok({ stdout: probeJson(streams), ...probe }) : ok(decode);
  };
  return { calls, exec, find: async (name: string) => `/bin/${name}` };
}
const put = (name: string, content = "data"): string => {
  writeFileSync(join(root, name), content);
  return name;
};

describe("argv and path safety", () => {
  it("uses absolute file: inputs, protocol and format whitelists, and applicable filters", async () => {
    const { calls, exec, find } = fake();
    const result = await runQaCheck({ files: [put("a b.mp4")] }, { workspaceRoot: root, exec, find });
    expect(result.status).toBe("pass");
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.args).toContain(`file:${join(root, "a b.mp4")}`);
      expect(call.args[call.args.indexOf("-protocol_whitelist") + 1]).toBe("file,pipe");
      const formats = call.args[call.args.indexOf("-format_whitelist") + 1]!.split(",");
      for (const banned of ["concat", "hls", "dash"]) expect(formats).not.toContain(banned);
    }
    const decode = calls[1]!.args;
    expect(decode).toContain("-nostdin");
    expect(decode).toContain("blackdetect=d=0.5,freezedetect=d=2");
    expect(decode).toContain("silencedetect=d=2");
    expect(decode.slice(-3)).toEqual(["-f", "null", "-"]);
  });

  it("omits filters for absent streams and skips decoding images", async () => {
    const onlyAudio = fake({}, {}, [audio, { ...video, disposition: { attached_pic: 1 } }]);
    await runQaCheck({ files: [put("a.mp3")] }, { workspaceRoot: root, ...onlyAudio });
    expect(onlyAudio.calls[1]!.args).not.toContain("-vf");
    expect(onlyAudio.calls[1]!.args).toContain("-af");
    const image = fake({}, {}, [video]);
    await runQaCheck({ files: [put("a.png")] }, { workspaceRoot: root, ...image });
    expect(image.calls).toHaveLength(1);
  });

  it("rejects % names, symlink escapes, leaf symlinks and traversal", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    await expect(runQaCheck({ files: [put("frame%03d.png")] }, deps)).rejects.toThrow(/%/);
    writeFileSync(join(outside, "secret.mp4"), "x");
    symlinkSync(join(outside, "secret.mp4"), join(root, "link.mp4"));
    await expect(runQaCheck({ files: ["link.mp4"] }, deps)).rejects.toThrow(/outside the workspace/i);
    put("real.mp4");
    symlinkSync(join(root, "real.mp4"), join(root, "inner.mp4"));
    await expect(runQaCheck({ files: ["inner.mp4"] }, deps)).rejects.toThrow(/symlink/i);
    await expect(runQaCheck({ files: ["../x.mp4"] }, deps)).rejects.toThrow(/outside the workspace/i);
    expect(deps.calls).toHaveLength(0);
  });

  it("blocks playlist files without running ffmpeg", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    const result = await runQaCheck({ files: [put("x.m3u8"), put("y.ffconcat")] }, deps);
    expect(result.status).toBe("fail");
    expect(result.findings.map((finding) => finding.code)).toEqual(["playlist", "playlist"]);
    expect(deps.calls).toHaveLength(0);
  });
});

describe("findings and status", () => {
  const detections = [
    "[blackdetect @ 0x1] black_start:0 black_end:2 black_duration:2",
    "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 3.5",
    "[silencedetect @ 0x3] silence_start: -0.01",
    "    title           : silence_start: 99",
  ].join("\n");

  it("reports black, freeze and silence as warnings that still pass", async () => {
    const result = await runQaCheck({ files: [put("a.mp4")] }, { workspaceRoot: root, ...fake({}, { stderr: detections }) });
    expect(result.status).toBe("pass");
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual([["black", "warning"], ["freeze", "warning"], ["silence", "warning"]]);
    expect(result.findings[2]!.location).not.toContain("99");
    for (const finding of result.findings) expect(finding).toMatchObject({ source: "oc_qa_check", asset: "a.mp4" });
  });

  it("turns expect mismatches and missing streams into blockers", async () => {
    const result = await runQaCheck(
      { files: [put("a.mp4")], expect: { width: 1080, height: 1920, minDurationSec: 20, maxDurationSec: 5, audio: true } },
      { workspaceRoot: root, ...fake({}, {}, [video]) },
    );
    expect(result.status).toBe("fail");
    expect(result.findings.filter((f) => f.severity === "blocker").map((f) => f.code))
      .toEqual(["width", "height", "min-duration", "max-duration", "audio"]);
    const noAudio = await runQaCheck({ files: [put("a.wav")] }, { workspaceRoot: root, ...fake({}, {}, [video]) });
    expect(noAudio.findings.map((f) => f.code)).toContain("missing-stream");
  });

  it("uses display dimensions for rotated video", async () => {
    const rotated = { ...video, side_data_list: [{ rotation: -90 }] };
    const result = await runQaCheck(
      { files: [put("a.mov")], expect: { width: 1080, height: 1920 } },
      { workspaceRoot: root, ...fake({}, {}, [rotated, audio]) },
    );
    expect(result.status).toBe("pass");
  });

  it("blocks missing and unreadable files", async () => {
    const missing = await runQaCheck({ files: ["gone.mp4"] }, { workspaceRoot: root, ...fake() });
    expect(missing.status).toBe("fail");
    expect(missing.findings[0]).toMatchObject({ code: "missing-file", severity: "blocker" });
    expect(missing.files[0]!.sha256).toBeUndefined();
    const broken = await runQaCheck({ files: [put("a.mp4")] }, { workspaceRoot: root, ...fake({ ok: false, code: 1 }) });
    expect(broken.findings[0]).toMatchObject({ code: "unreadable", severity: "blocker" });
    const decode = await runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, ...fake({}, { ok: false, code: 1 }) });
    expect(decode.findings[0]).toMatchObject({ code: "decode-failed", severity: "blocker" });
  });

  it.each([
    ["missing binary", { ok: false, code: null, missingBinary: true }],
    ["timeout", { ok: false, code: null, timedOut: true }],
    ["truncated", { truncated: true }],
  ] as const)("is incomplete, never pass, on %s", async (_label, over) => {
    put("a.mp4");
    for (const deps of [fake(over), fake({}, over)]) {
      const result = await runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, ...deps });
      expect(result.status).toBe("incomplete");
    }
  });

  it("is incomplete when ffprobe cannot be found", async () => {
    const result = await runQaCheck({ files: [put("a.mp4")] }, { workspaceRoot: root, ...fake(), find: async () => undefined });
    expect(result.status).toBe("incomplete");
    expect(result.files[0]!.sha256).toBeDefined();
  });

  it("drops the proof when bytes change mid-check", async () => {
    put("a.mp4");
    const base = fake();
    const exec = async (file: string, args: string[]) => {
      if (file.endsWith("ffmpeg")) writeFileSync(join(root, "a.mp4"), "changed");
      return base.exec(file, args);
    };
    const result = await runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, exec, find: base.find });
    expect(result.status).toBe("incomplete");
    expect(result.files[0]!.sha256).toBeUndefined();
    expect(result.findings.map((f) => f.code)).toContain("changed-during-check");
  });

  it("only hashes non-media files", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    const result = await runQaCheck({ files: [put("a.svg"), put("b.md"), put("c.pdf"), "a.svg"] }, deps);
    expect(result.status).toBe("incomplete");
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual(Array(3).fill(["hash-only", "warning"]));
    expect(result.files.map((f) => f.path)).toEqual(["a.svg", "b.md", "c.pdf"]);
    expect(result.files[0]).toMatchObject({
      kind: "other", status: "incomplete", sizeBytes: 4, sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(deps.calls).toHaveLength(0);
  });

  it("blocks empty files of every kind", async () => {
    const deps = { workspaceRoot: root, ...fake() };
    const result = await runQaCheck({ files: [put("a.mp4", ""), put("a.svg", "")] }, deps);
    expect(result.status).toBe("fail");
    expect(result.findings.map((f) => [f.code, f.severity])).toEqual(Array(2).fill(["empty-file", "blocker"]));
    expect(result.files.map((f) => f.status)).toEqual(["fail", "fail"]);
    expect(deps.calls).toHaveLength(0);
  });

  it("records a status per file", async () => {
    const result = await runQaCheck({ files: [put("a.png"), "gone.png"] }, { workspaceRoot: root, ...fake({}, {}, [video]) });
    expect(result.files.map((f) => f.status)).toEqual(["pass", "fail"]);
  });

  it("stores no proof for files over the hashing cap", async () => {
    const deps = { workspaceRoot: root, maxHashBytes: 3, ...fake() };
    const result = await runQaCheck({ files: [put("a.mp4")] }, deps);
    expect(result.status).toBe("incomplete");
    expect(result.files[0]!.sha256).toBeUndefined();
    expect(result.findings.map((f) => f.code)).toEqual(["too-large"]);
    expect(deps.calls).toHaveLength(0);
    await expect(hashFile(join(root, "a.mp4"), undefined, 3)).rejects.toMatchObject({ name: "QaOversizeError" });
    await expect(hashFile(join(root, "a.mp4"), undefined, 4)).resolves.toMatchObject({ sizeBytes: 4 });
  });

  it("reports proofs only for stable bytes", async () => {
    const onProof = vi.fn();
    await runQaCheck({ files: [put("a.png"), "gone.png"] }, { workspaceRoot: root, onProof, ...fake({}, {}, [video]) });
    expect(onProof.mock.calls.map((call) => [call[0], call[2]])).toEqual([
      [join(root, "a.png"), (await hashFile(join(root, "a.png"))).sha256],
    ]);
  });
});

describe("total time budget", () => {
  it("keeps completed results and marks the rest incomplete", async () => {
    const limits: number[] = [];
    const base = fake({}, {}, [video]);
    const exec = async (file: string, args: string[], opts: { timeoutMs: number }) => {
      limits.push(opts.timeoutMs);
      if (args.some((arg) => arg.endsWith("b.png"))) await new Promise((done) => setTimeout(done, 450));
      return base.exec(file, args);
    };
    const files = [put("a.png"), put("b.png"), put("c.png")];
    const result = await runQaCheck({ files }, { workspaceRoot: root, exec, find: base.find, totalTimeoutMs: 400 });
    expect(limits).toHaveLength(2);
    expect(Math.max(...limits)).toBeLessThanOrEqual(400);
    expect(result.status).toBe("incomplete");
    expect(result.files.map((f) => f.status)).toEqual(["pass", "pass", "incomplete"]);
    expect(result.files[2]!.sha256).toBeUndefined();
    expect(result.findings).toEqual([expect.objectContaining({ code: "time-budget", asset: "c.png" })]);
  });

  it("does not start ffmpeg once the budget is spent", async () => {
    const base = fake();
    const exec = async (file: string, args: string[]) => {
      await new Promise((done) => setTimeout(done, 250));
      return base.exec(file, args);
    };
    const result = await runQaCheck(
      { files: [put("a.mp4")] }, { workspaceRoot: root, exec, find: base.find, totalTimeoutMs: 200 },
    );
    expect(base.calls).toHaveLength(1);
    expect(result.files[0]!.status).toBe("incomplete");
    expect(result.findings.map((f) => f.code)).toEqual(["time-budget"]);
  });
});

describe("abort and bounded execution", () => {
  it("propagates abort from hashing and from a running tool", async () => {
    put("a.mp4");
    const done = new AbortController();
    done.abort();
    await expect(hashFile(join(root, "a.mp4"), done.signal)).rejects.toMatchObject({ name: "AbortError" });
    const controller = new AbortController();
    const exec = async () => {
      controller.abort();
      return ok({ ok: false, aborted: true });
    };
    await expect(runQaCheck({ files: ["a.mp4"] }, { workspaceRoot: root, signal: controller.signal, exec, find: fake().find }))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  const run = (script: string, over: { maxBytes?: number; timeoutMs?: number } = {}) =>
    runBounded(process.execPath, ["-e", script], { timeoutMs: 10_000, maxBytes: 100_000, ...over });

  it("keeps output past the capture tail and flags truncation and missing binaries", async () => {
    const full = await run("process.stdout.write('a'.repeat(20000))");
    expect(full).toMatchObject({ ok: true, code: 0, truncated: false });
    expect(full.stdout).toHaveLength(20000);
    const cut = await run("process.stdout.write('a'.repeat(20000))", { maxBytes: 1000 });
    expect(cut.truncated).toBe(true);
    expect(cut.stdout.length).toBeLessThanOrEqual(1000);
    expect((await run("setInterval(() => {}, 1000)", { timeoutMs: 100 })).timedOut).toBe(true);
    const missing = await runBounded(join(root, "nope"), [], { timeoutMs: 1000, maxBytes: 10 });
    expect(missing).toMatchObject({ ok: false, missingBinary: true });
  });
});

const installed = ["ffmpeg", "ffprobe"].every((name) => {
  try {
    execFileSync(name, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
});

describe.skipIf(!installed)("real ffmpeg/ffprobe smoke", () => {
  const make = (name: string, args: string[]): boolean => {
    try {
      execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args, join(root, name)], { stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  };
  const picture = ["-f", "lavfi", "-i", "testsrc=s=320x240:r=10:d=1"];
  const tone = ["-f", "lavfi", "-i", "sine=d=1"];
  const still = [...picture, "-frames:v", "1"];

  it("accepts real media with the exact production flags", async () => {
    const made = ([
      ["a.mp4", [...picture, ...tone, "-shortest"]], ["a.mov", [...picture, ...tone, "-shortest"]],
      ["a.mkv", [...picture, ...tone, "-shortest"]], ["a.webm", [...picture, ...tone, "-shortest"]],
      ["a.mp3", tone], ["a.wav", tone], ["a.png", still], ["a.jpg", still], ["a.webp", still],
    ] as const).filter(([name, args]) => make(name, [...args])).map(([name]) => name);
    console.log(`qa smoke media: ${made.join(" ")}`);
    expect(made).toEqual(expect.arrayContaining(["a.mp4", "a.wav", "a.png", "a.jpg"]));
    const result = await runQaCheck({ files: made }, { workspaceRoot: root });
    expect(result.findings).toEqual([]);
    expect(result.status).toBe("pass");
    expect(result.files.find((f) => f.path === "a.png")).toMatchObject({ width: 320, height: 240 });
  }, 60_000);

  it("parses real black, freeze and silence detections", async () => {
    expect(make("dead.mp4", [
      "-f", "lavfi", "-i", "color=black:s=320x240:r=10:d=4", "-f", "lavfi", "-i", "anullsrc", "-shortest",
    ])).toBe(true);
    const result = await runQaCheck({ files: ["dead.mp4"] }, { workspaceRoot: root });
    expect(result.findings.map((f) => f.code)).toEqual(["black", "freeze", "silence"]);
    expect(result.status).toBe("pass");
  }, 60_000);

  it("fails a file with a corrupted packet that still probes cleanly", async () => {
    expect(make("bad.mkv", ["-f", "lavfi", "-i", "testsrc=s=320x240:r=10:d=2", "-c:v", "png"])).toBe(true);
    const clean = await runQaCheck({ files: ["bad.mkv"] }, { workspaceRoot: root });
    expect(clean.status).toBe("pass");
    const bytes = readFileSync(join(root, "bad.mkv"));
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let at = -1;
    for (let frame = 0; frame < 15; frame += 1) at = bytes.indexOf(signature, at + 1);
    expect(at).toBeGreaterThan(0);
    bytes.fill(0, at + signature.length, at + signature.length + 40);
    writeFileSync(join(root, "bad.mkv"), bytes);
    const result = await runQaCheck({ files: ["bad.mkv"] }, { workspaceRoot: root });
    expect(result.findings.map((f) => f.code)).toEqual(["decode-failed"]);
    expect(result.status).toBe("fail");
  }, 60_000);

  it("rejects concat and hls playlists disguised as media", async () => {
    expect(make("part.wav", tone)).toBe(true);
    put("concat.mp4", "ffconcat version 1.0\nfile 'part.wav'\n");
    put("hls.mp4", "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\npart.wav\n#EXT-X-ENDLIST\n");
    expect(existsSync(join(root, "part.wav"))).toBe(true);
    mkdirSync(join(root, "unused"));
    const result = await runQaCheck({ files: ["concat.mp4", "hls.mp4"] }, { workspaceRoot: root });
    expect(result.status).toBe("fail");
    expect(result.findings.map((f) => f.code)).toEqual(["unreadable", "unreadable"]);
  }, 60_000);
});
