import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildGimpPythonScript } from "../src/gimp-python-gen";
import { findPython3 } from "./python-probe";

const fakeGiRoot = fileURLToPath(new URL("./fake_gi", import.meta.url));
const python3Executable = findPython3();
const hasPython = python3Executable !== null;
const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface FakeCall { kind: string; [key: string]: unknown }
interface PythonResult {
  status: number | null;
  stderr: string;
  payload: { ok?: boolean; data?: Record<string, unknown>; error?: string | null } | null;
  calls: FakeCall[];
}

function runPythonJob(
  job: Record<string, unknown>, extraEnv: Record<string, string> = {},
): PythonResult {
  const root = mkdtempSync(path.join(tmpdir(), "oc-gimp-py-"));
  tempDirs.push(root);
  const scriptPath = path.join(root, "oc_gimp_job.py");
  const jobFile = path.join(root, "job.json");
  const resultFile = path.join(root, "result.json");
  const logFile = path.join(root, "calls.ndjson");
  const prepared = {
    ...job,
    workingXcfPath: job.workingXcfPath ?? path.join(root, "work.xcf"),
    ...(job.action === "render_preview" && !job.outputPath ? { outputPath: path.join(root, "preview.png") } : {}),
  };
  writeFileSync(scriptPath, buildGimpPythonScript(), "utf8");
  writeFileSync(jobFile, JSON.stringify(prepared), "utf8");
  const result = spawnSync(python3Executable ?? "python3", ["-B", scriptPath], {
    encoding: "utf8",
    timeout: 20000,
    env: {
      ...process.env,
      PYTHONPATH: fakeGiRoot,
      PYTHONDONTWRITEBYTECODE: "1",
      OC_GIMP_JOB_FILE: jobFile,
      OC_GIMP_RESULT_FILE: resultFile,
      FAKE_GIMP_LOG: logFile,
      ...extraEnv,
    },
  });
  const payload = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) : null;
  const calls = existsSync(logFile)
    ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as FakeCall)
    : [];
  return { status: result.status, stderr: result.stderr, payload, calls };
}
function callsOf(calls: FakeCall[], kind: string): FakeCall[] {
  return calls.filter((call) => call.kind === kind);
}
function expectOk(run: PythonResult): asserts run is PythonResult & { payload: { ok: true; data: Record<string, unknown> } } {
  expect(run.status, run.stderr).toBe(0);
  expect(run.payload?.ok, `${run.stderr}\n${JSON.stringify(run.payload)}`).toBe(true);
}
function skipWithoutPython(ctx: { skip: (note?: string) => void }): boolean {
  if (hasPython) return true;
  ctx.skip("Python 3 is not available on this host.");
  return false;
}

describe("generated Python behavior", () => {
  it("runs select_by_color and select_contiguous with real context setters and signatures", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "selection_ops",
      params: {
        ops: [
          {
            kind: "select_by_color", layer: "base", color: "#ff0000", threshold: 23.5,
            sampleMerged: false, selectTransparent: true, antialias: false,
          },
          {
            kind: "select_contiguous", layer: "base", x: 3, y: 4, threshold: 12.5,
            sampleMerged: true, diagonal: false, selectTransparent: true, antialias: true,
          },
        ],
      },
    });
    expectOk(run);
    expect(callsOf(run.calls, "context_set_sample_threshold").map((call) => call.value)).toEqual([23.5, 12.5]);
    expect(callsOf(run.calls, "context_set_sample_merged").map((call) => call.value)).toEqual([false, true]);
    expect(callsOf(run.calls, "context_set_sample_transparent").map((call) => call.value)).toEqual([true, true]);
    expect(callsOf(run.calls, "context_set_antialias").map((call) => call.value)).toEqual([false, true]);
    expect(callsOf(run.calls, "context_set_diagonal_neighbors").map((call) => call.value)).toEqual([true, false]);
    const colorCalls = callsOf(run.calls, "select_color");
    expect(colorCalls).toHaveLength(1);
    expect(colorCalls[0].count).toBe(3);
    const contiguousCalls = callsOf(run.calls, "select_contiguous_color");
    expect(contiguousCalls).toHaveLength(1);
    expect(contiguousCalls[0].count).toBe(4);
  });

  it("runs gradient_fill with the 10-argument GIMP 3.0 signature", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "edit_batch",
      params: { ops: [{ kind: "gradient_fill", layer: "base", direction: "diagonal", fromColor: "#112233", toColor: "#445566" }] },
    }, { FAKE_CANVAS_W: "10", FAKE_CANVAS_H: "8", FAKE_LAYER_W: "10", FAKE_LAYER_H: "8" });
    expectOk(run);
    const gradients = callsOf(run.calls, "edit_gradient_fill");
    expect(gradients).toHaveLength(1);
    const gradient = gradients[0];
    expect(gradient.count).toBe(10);
    const args = gradient.args as unknown[];
    expect(String(args[0])).toContain("Gimp.GradientType.LINEAR");
    expect(args[1]).toBe(0);
    expect(args[2]).toBe(false);
    expect(args[3]).toBe(1);
    expect(args[4]).toBe(0);
    expect(args[5]).toBe(true);
    expect(args.slice(6)).toEqual([0, 0, 10, 8]);
    expect(callsOf(run.calls, "edit_fill").filter((call) => call.target === "base")).toHaveLength(0);
  });

  it("rotates with radians and uses Gimp.RotationType in the fallback", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const direct = runPythonJob({
      action: "edit_batch", params: { ops: [{ kind: "rotate_layer", layer: "base", angle: 90 }] },
    });
    expectOk(direct);
    const transforms = callsOf(direct.calls, "transform_rotate");
    expect(transforms).toHaveLength(1);
    expect(Math.abs(Number(transforms[0].angle) - Math.PI / 2)).toBeLessThan(1e-6);
    const fallback = runPythonJob({
      action: "edit_batch", params: { ops: [{ kind: "rotate_layer", layer: "base", angle: 90 }] },
    }, { FAKE_ROTATE_FALLBACK: "1" });
    expectOk(fallback);
    const simple = callsOf(fallback.calls, "transform_rotate_simple");
    expect(simple).toHaveLength(1);
    expect(String(simple[0].rotate_type)).toContain("Gimp.RotationType.DEGREES90");
  });

  it("removes filters through DrawableFilter.delete()", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "filter_ops",
      params: { ops: [{ kind: "remove_filter", layer: "base", filterName: "Test Filter" }] },
    });
    expectOk(run);
    expect(callsOf(run.calls, "filter_delete")).toHaveLength(1);
    expect(callsOf(run.calls, "filter_delete")[0].name).toBe("Test Filter");
  });

  it("samples offset layers at their bounds for luminosity masks", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "mask_ops",
      params: { ops: [{ kind: "luminosity_lights", layer: "base" }] },
    }, { FAKE_CANVAS_W: "4", FAKE_CANVAS_H: "3", FAKE_LAYER_OFFSETS: "5,7" });
    expectOk(run);
    const rects = callsOf(run.calls, "rectangle_new");
    expect(rects).toEqual([{ kind: "rectangle_new", x: 5, y: 7, width: 4, height: 3 }]);
    const gets = callsOf(run.calls, "buffer_get");
    expect(gets[0]).toMatchObject({ role: "layer:base", x: 5, y: 7, width: 4, height: 3 });
    const sets = callsOf(run.calls, "buffer_set");
    expect(sets[0]).toMatchObject({ role: "mask", x: 5, y: 7, width: 4, height: 3 });
  });

  it("draws safeZone overlays after maxDimension scaling", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "render_preview",
      params: { format: "png", maxDimension: 1280, safeZone: true },
    }, { FAKE_CANVAS_W: "1080", FAKE_CANVAS_H: "1920" });
    expectOk(run);
    expect(run.payload.data).toMatchObject({ width: 720, height: 1280 });
    const rects = callsOf(run.calls, "select_rectangle");
    expect(rects).toHaveLength(4);
    expect(rects[0]).toMatchObject({ x: 36, y: 167, width: 591, height: 2 });
    expect(callsOf(run.calls, "edit_fill").some((call) => call.target === "__preview_overlay__")).toBe(true);
  });

  it("applies lineSpacing, justification, and letterSpacing and resolves comma-separated fonts", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "edit_batch",
      params: {
        ops: [
          {
            kind: "add_text_layer", name: "headline", text: "Hallo", font: "Missing Font, Brand Sans",
            fontSize: 42, lineSpacing: 1.5, justification: "center", letterSpacing: 2.5,
          },
          {
            kind: "edit_text_layer", layerName: "headline", lineSpacing: 2.25,
            justification: "right", letterSpacing: 3.5,
          },
        ],
      },
    }, { FAKE_MISSING_FONTS: "Missing Font" });
    expectOk(run);
    expect(callsOf(run.calls, "font_get_by_name").map((call) => call.name)).toEqual(["Missing Font", "Brand Sans"]);
    expect(callsOf(run.calls, "text_layer_new")[0].font).toBe("Brand Sans");
    expect(callsOf(run.calls, "text_set_line_spacing").map((call) => call.value)).toEqual([1.5, 2.25]);
    expect(callsOf(run.calls, "text_set_justification").map((call) => call.justification)).toEqual([
      "Gimp.TextJustification.CENTER", "Gimp.TextJustification.RIGHT",
    ]);
    expect(callsOf(run.calls, "text_set_letter_spacing").map((call) => call.value)).toEqual([2.5, 3.5]);
  });

  it("reports auto_white_balance and zero-value color_balance as non-filtered", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "color_grade",
      params: { ops: [
        { kind: "auto_white_balance", layer: "base" },
        { kind: "color_balance", layer: "base", shadows: { cyanRed: 0, magentaGreen: 0, yellowBlue: 0 } },
      ] },
    });
    expectOk(run);
    const results = run.payload.data.results as Array<Record<string, unknown>>;
    expect(results[0]).toMatchObject({ ok: true, filtered: false });
    expect(results[1]).toMatchObject({ ok: true, filtered: false, noop: true });
    expect(callsOf(run.calls, "filter_new")).toHaveLength(0);
    expect(callsOf(run.calls, "drawable_color_balance")).toHaveLength(0);
    expect(callsOf(run.calls, "auto_white_balance")).toHaveLength(1);
  });
});
