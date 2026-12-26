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

  it("reads drawable-local buffer extents for offset-layer luminosity masks", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "mask_ops",
      params: { ops: [{ kind: "luminosity_lights", layer: "base" }] },
    }, { FAKE_CANVAS_W: "200", FAKE_CANVAS_H: "200", FAKE_LAYER_W: "60", FAKE_LAYER_H: "40", FAKE_LAYER_OFFSETS: "50,70" });
    expectOk(run);
    const local = { x: 0, y: 0, width: 60, height: 40 };
    expect(callsOf(run.calls, "rectangle_new")).toEqual([{ kind: "rectangle_new", ...local }]);
    expect(callsOf(run.calls, "buffer_get")[0]).toMatchObject({ role: "layer:base", ...local });
    expect(callsOf(run.calls, "buffer_set")[0]).toMatchObject({ role: "mask", ...local });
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

  it("keeps brightness_contrast non-destructive with the allowlisted gimp operation", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "color_grade", params: { ops: [{ kind: "brightness_contrast", layer: "base", brightness: 20, contrast: -10 }] },
    });
    expectOk(run);
    expect(callsOf(run.calls, "filter_new").map((call) => call.operation)).toEqual(["gimp:brightness-contrast"]);
    expect(callsOf(run.calls, "drawable_brightness_contrast")).toHaveLength(0);
    expect((run.payload.data.results as unknown[])[0]).toMatchObject({ filtered: true, destructive: false });
  });

  it("reports destructive fallbacks with a reason", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "color_grade",
      params: { ops: [{ kind: "brightness_contrast", layer: "base", brightness: 20 }, { kind: "auto_white_balance", layer: "base" }] },
    }, { FAKE_FILTER_FAIL: "gimp:brightness-contrast" });
    expectOk(run);
    const results = run.payload.data.results as Array<Record<string, unknown>>;
    expect(results[0]).toMatchObject({ filtered: false, destructive: true });
    expect(String(results[0].fallbackReason)).toContain("fake filter unavailable");
    expect(results[1]).toMatchObject({ filtered: false, destructive: true });
    expect(String(results[1].fallbackReason)).toContain("auto_white_balance");
    expect(callsOf(run.calls, "drawable_brightness_contrast")[0]).toMatchObject({ brightness: 0.2, contrast: 0 });
  });

  it("removes partially attached filters before a destructive fallback", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const tone = { cyanRed: 10 };
    const run = runPythonJob({
      action: "color_grade", params: { ops: [{ kind: "color_balance", layer: "base", shadows: tone, midtones: tone }] },
    }, { FAKE_FILTER_FAIL_AFTER: "1" });
    expectOk(run);
    expect(callsOf(run.calls, "filter_delete")).toHaveLength(1);
    expect((run.payload.data.results as unknown[])[0]).toMatchObject({ destructive: true });
  });

  const configured = (run: PythonResult) => Object.fromEntries(callsOf(run.calls, "config_set").map((call) => [call.name, call.value]));
  const grade = (op: Record<string, unknown>, env: Record<string, string> = {}) =>
    runPythonJob({ action: "color_grade", params: { ops: [{ layer: "base", ...op }] } }, env);

  it.each([
    ["color_grade", "levels"],
    ["mask_ops", "levels_mask"],
  ])("routes %s levels to gegl:levels or gimp:levels by gamma", (action, kind) => {
    if (!hasPython) return;
    const levels = { kind, layer: "base", lowInput: 51, highInput: 204, lowOutput: 0, highOutput: 255 };
    const run = (gamma: number) => runPythonJob({
      action, params: { ops: [...(action === "mask_ops" ? [{ kind: "add_mask", layer: "base" }] : []), { ...levels, gamma }] },
    });
    const linear = run(1);
    expectOk(linear);
    expect(callsOf(linear.calls, "filter_new")[0].operation).toBe("gegl:levels");
    expect(configured(linear)).toEqual({ "in-low": 0.2, "in-high": 0.8, "out-low": 0, "out-high": 1 });
    const curved = run(1.5);
    expectOk(curved);
    expect(callsOf(curved.calls, "filter_new")[0].operation).toBe("gimp:levels");
    expect(configured(curved)).toEqual({ "low-input": 0.2, "high-input": 0.8, gamma: 1.5, "low-output": 0, "high-output": 1 });
    expect(callsOf(curved.calls, "drawable_levels")).toHaveLength(0);
  });

  it("passes levels fallback arguments in GIMP 3 order and 0..1 units", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = grade({ kind: "levels", lowInput: 51, highInput: 204, gamma: 20, lowOutput: 0, highOutput: 255 }, { FAKE_FILTER_FAIL: "gimp:levels" });
    expectOk(run);
    expect(callsOf(run.calls, "drawable_levels")[0].args).toEqual(["Gimp.HistogramChannel.VALUE", 0.2, 0.8, true, 10, 0, 1, true]);
  });

  it("keeps user filter props guarded against input and output keys", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    for (const key of ["low-input", "high-output"]) {
      const run = runPythonJob({ action: "filter_ops", params: { ops: [{ kind: "add_filter", layer: "base", operation: "gimp:levels", props: { [key]: 0.5 } }] } });
      expect(run.payload?.error).toMatch(/unsafe/i);
    }
  });

  it("fails instead of silently keeping an out-of-range filter value", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({ action: "filter_ops", params: { ops: [{ kind: "add_filter", layer: "base", operation: "gimp:hue-saturation", props: { hue: 90 } }] } });
    expect(run.payload?.ok).toBe(false);
    expect(callsOf(run.calls, "filter_append")).toHaveLength(0);
    expect(callsOf(run.calls, "file_save")).toHaveLength(0);
  });

  it.each([
    ["levels", { kind: "levels", gamma: 2 }, "levels", "gimp:levels"],
    ["brightness_contrast", { kind: "brightness_contrast", brightness: 10 }, "brightness_contrast", "gimp:brightness-contrast"],
    ["color_balance", { kind: "color_balance", midtones: { cyanRed: 10 } }, "color_balance", "gimp:color-balance"],
    ["invert", { kind: "invert" }, "invert", "gegl:invert-gamma"],
    ["auto_white_balance", { kind: "auto_white_balance" }, "auto_white_balance", ""],
  ])("fails %s when the drawable method returns False", (_label, op, method, filter) => {
    if (!hasPython) return;
    const run = grade(op, { FAKE_FILTER_FAIL: filter, FAKE_FALSE_METHODS: method });
    expect(run.payload?.ok).toBe(false);
    expect(run.payload?.error).toMatch(/returned False/);
    expect(callsOf(run.calls, "file_save")).toHaveLength(0);
    expect(callsOf(run.calls, "levels_stretch")).toHaveLength(0);
  });

  it.each([[1.5, 1.5 * 42 / 127], [10, 1], [-10, -1]])("scales exposure %s fallback into -1..1", (exposure, brightness) => {
    if (!hasPython) return;
    const run = grade({ kind: "exposure", exposure }, { FAKE_FILTER_FAIL: "gegl:exposure" });
    expectOk(run);
    expect(callsOf(run.calls, "drawable_brightness_contrast")[0].brightness).toBeCloseTo(brightness, 6);
  });

  it("normalizes hue/saturation for the filter and keeps PDB units in the fallback", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const op = { kind: "hue_saturation", hue: 90, saturation: -50, lightness: 250 };
    const filtered = grade(op);
    expectOk(filtered);
    expect((filtered.payload.data.results as unknown[])[0]).toMatchObject({ filtered: true, destructive: false });
    expect(configured(filtered)).toEqual({ hue: 0.5, saturation: -0.5, lightness: 1 });
    const fallback = grade({ ...op, lightness: 20 }, { FAKE_FILTER_FAIL: "gimp:hue-saturation" });
    expectOk(fallback);
    expect(callsOf(fallback.calls, "drawable_hue_saturation")[0].args).toEqual(["Gimp.HueRange.ALL", 90, 20, -50]);
  });

  it("normalizes color balance for the filter and keeps PDB units in the fallback", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const op = { kind: "color_balance", highlights: { cyanRed: 50, magentaGreen: -25, yellowBlue: 200 } };
    const filtered = grade(op);
    expectOk(filtered);
    expect((filtered.payload.data.results as unknown[])[0]).toMatchObject({ filtered: true, destructive: false });
    expect(configured(filtered)).toMatchObject({ "cyan-red": 0.5, "magenta-green": -0.25, "yellow-blue": 1 });
    const fallback = grade(op, { FAKE_FILTER_FAIL: "gimp:color-balance" });
    expectOk(fallback);
    expect(callsOf(fallback.calls, "drawable_color_balance")[2].args).toEqual(["Gimp.TransferMode.HIGHLIGHTS", "True", "50.0", "-25.0", "200.0"]);
  });

  it("edits a filter in place without changing stack size or order", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "filter_ops",
      params: { ops: [{ kind: "edit_filter", layer: "base", index: 1, props: { scale: 0.8 }, opacity: 0.5, visible: false }] },
    }, { FAKE_FILTER_STACK: "First,Second,Third" });
    expectOk(run);
    const layers = run.payload.data.layers as Array<{ filters: Array<{ name: string; visible: boolean }> }>;
    expect(layers[0].filters.map((filter) => filter.name)).toEqual(["First", "Second", "Third"]);
    expect(layers[0].filters.map((filter) => filter.visible)).toEqual([true, false, true]);
    expect(callsOf(run.calls, "config_set")).toEqual([{ kind: "config_set", name: "scale", value: 0.8 }]);
    expect(callsOf(run.calls, "filter_set_opacity")[0]).toMatchObject({ name: "Second", value: 0.5 });
    for (const kind of ["filter_new", "filter_append", "filter_delete"]) expect(callsOf(run.calls, kind)).toHaveLength(0);
  });

  it.each([
    ["duplicate names without index", { filterName: "Twin", opacity: 0.5 }, /ambiguous/i],
    ["an unsupported property", { index: 0, props: { scale: 0.8, bogus: 1 } }, /bogus/],
    ["a forbidden path property", { index: 0, props: { scale: 0.8, "lut-path": "/etc/passwd" } }, /unsafe/i],
    ["an out-of-range opacity", { index: 0, props: { scale: 0.8 }, opacity: 2 }, /opacity/i],
    ["an out-of-range index", { index: 9, visible: false }, /index/i],
  ])("rejects edit_filter with %s before mutating", (_label, edit, message) => {
    if (!hasPython) return;
    const run = runPythonJob({
      action: "filter_ops", params: { ops: [{ kind: "edit_filter", layer: "base", ...edit }] },
    }, { FAKE_FILTER_STACK: "Twin,Twin" });
    expect(run.payload?.ok).toBe(false);
    expect(run.payload?.error).toMatch(message);
    for (const kind of ["config_set", "filter_set_opacity", "filter_set_visible", "file_save"]) expect(callsOf(run.calls, kind)).toHaveLength(0);
  });

  it("reports the color profile and samples sRGB values without saving", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "inspect", params: { samples: [{ x: 0, y: 0 }, { x: 9, y: 7, layer: "base", radius: 3 }] },
    }, { FAKE_CANVAS_W: "10", FAKE_CANVAS_H: "8" });
    expectOk(run);
    expect(run.payload.data.colorProfile).toBe("GIMP built-in sRGB");
    expect(run.payload.data.samples).toEqual([
      { x: 0, y: 0, rgba: [128, 255, 0, 255], hex: "#80ff00" },
      { x: 9, y: 7, layer: "base", rgba: [128, 255, 0, 255], hex: "#80ff00" },
    ]);
    expect(callsOf(run.calls, "pick_color")).toMatchObject([
      { x: 0, y: 0, merged: true, average: false, radius: 0 },
      { x: 9, y: 7, drawables: ["base"], merged: false, average: true, radius: 3 },
    ]);
    expect(callsOf(run.calls, "file_save")).toHaveLength(0);
  });

  it.each([{ x: 10, y: 0 }, { x: 0, y: -1 }, { x: 1.5, y: 0 }, { x: true, y: 0 }])("rejects invalid sample %j with canvas bounds", (point) => {
    if (!hasPython) return;
    const run = runPythonJob({ action: "inspect", params: { samples: [{ x: 1, y: 1 }, point] } }, { FAKE_CANVAS_W: "10", FAKE_CANVAS_H: "8" });
    expect(run.payload?.ok).toBe(false);
    expect(run.payload?.error).toContain("10x8");
    expect(callsOf(run.calls, "pick_color")).toHaveLength(0);
  });

  it("returns SAMPLING_UNAVAILABLE when pick_color is missing", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({ action: "inspect", params: { samples: [{ x: 1, y: 1 }] } }, { FAKE_NO_PICK_COLOR: "1" });
    expectOk(run);
    expect(run.payload.data.samplingError).toBe("SAMPLING_UNAVAILABLE");
    expect(run.payload.data.samples).toBeUndefined();
  });

  it("passes flat float coordinates to select_polygon", (ctx) => {
    if (!skipWithoutPython(ctx)) return;
    const run = runPythonJob({
      action: "selection_ops",
      params: { ops: [{ kind: "select_polygon", operation: "add", points: [{ x: 1, y: 2 }, { x: 8, y: 2 }, { x: 4, y: 9.5 }] }] },
    });
    expectOk(run);
    expect(callsOf(run.calls, "select_polygon")).toEqual([
      { kind: "select_polygon", operation: "Gimp.ChannelOps.ADD", segs: [1, 2, 8, 2, 4, 9.5] },
    ]);
  });
});
