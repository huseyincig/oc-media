---
name: oc-krita-animation-color
description: Build 2D frame-by-frame animation in Krita 5.x through the oc-krita MCP server (12 fps starter timeline, key poses to breakdowns to inbetweens to holds, transparent onion-skin layers, RAM discipline, numbered PNG sequence handoff to FFmpeg/HyperFrames) and manage color spaces with explicit RGB/CMYK model, U8/U16/F16 depth and ICC profile, manual soft-proofing and gamut checks, and web sRGB vs 300 DPI print export profiles.
---

# Krita Animation & Color Management

Use this skill for frame-by-frame 2D animation, onion-skin timing, numbered frame-sequence handoff,
color-space conversion, and web/print color delivery in Krita through `oc-krita`. Start with
[Krita Core](../oc-krita-core/SKILL.md) for preflight, the five-stage loop, semantic layers,
snapshot undo, truth table (including offline `.kra` `doc_open`/`doc_inspect`/`doc_save`/`doc_history`
and offline preview), and missing-app/bridge setup. Load
[Illustration & Painting](../oc-krita-illustration-painting/SKILL.md) for drawn assets and
[Vector & Text](../oc-krita-vector-text/SKILL.md) for on-canvas copy.

**Naming convention:** Tool names are bare MCP names; OpenCode prefixes them with `oc-krita_`.
**Language rule:** Prose is in English; on-canvas copy stays in the client's target language.
**Craft sources:** Official Krita 5.x manual (`https://docs.krita.org`) — Animation and General
Concepts/Colors (color models, color depth, profiles, Soft Proofing).

## Part A — 2D frame-by-frame animation

### 1. Timeline setup (12 fps starter)

1. `doc_create { preset: "anim_1080p_12fps" }` gives 1920 x 1080, 72 DPI, RGBA U8, `fps: 12`
   (alias `animation_12fps`), or create a `custom` canvas and set timing explicitly.
2. `doc_animation_ops { op: "configure_timeline" }` sets FPS, start frame, and end frame. **12 fps**
   is the practical starter for hand-drawn 2D: one drawing per frame for holds, two frames per
   drawing for slower inbetweens; move to 24 fps only when the shot demands it.
3. Keep timing intentional: a 2-second beat at 12 fps is 24 frames. Write down the beat sheet
   (key pose frame numbers and hold durations) before drawing.

### 2. Key poses → breakdowns → inbetweens → holds

| Stage | What to draw | Frame operation |
| --- | --- | --- |
| Key poses | Extreme positions that define the action and silhouette | `set_current_frame`, `add_blank_frame` |
| Breakdowns | Midpoint poses that clarify the arc and weight of the motion | `set_current_frame`, `add_blank_frame` |
| Inbetweens | Intermediate drawings smoothing spacing (closer near slow-out/slow-in) | `duplicate_frame` + targeted edit, or `add_blank_frame` |
| Holds | Repeated identical frame to let a pose or expression read | `duplicate_frame` |

- Draw on **transparent paint layers** (one cel layer per animated element or a clean cel stack),
  never on an opaque flattened background; this keeps onion skin readable and allows per-element
  retiming.
- Use `doc_paint_ops` programmatic `paint_stroke` with consistent pressure values across frames to
  prevent line boil; `set_brush` selects presets for interactive GUI inking (see
  [Illustration & Painting](../oc-krita-illustration-painting/SKILL.md)). Lock static backgrounds
  on their own layer via `doc_layer_ops { op: "set_layer_props" }`.
- Verify `doc_inspect` reports `fps`, `startFrame`, `endFrame`, `currentFrame`, and `animated` layers
  as expected, then scrub key frames with `set_current_frame` and review preview renders.

### 3. Onion skin & RAM discipline

- `doc_animation_ops { op: "toggle_onion_skin" }` shows adjacent frames as ghosted references; keep
  cels transparent and separated so onion skin does not turn into an unreadable stack of opaque
  frames. Toggle it off for final preview/export checks.
- **RAM discipline:** high-resolution RGBA/U16 cels and many duplicated full-frame layers grow memory
  quickly in a live Krita process. Prefer transparent cel layers with bounded paint regions, keep
  frame counts to the shot at hand, remove failed frames with `remove_frame`, and avoid repeated
  destructive direct transforms in one process.
- Take `doc_history` snapshots before bulk frame duplication or deletion; direct pixel writes and
  frame edits bypass Krita's native undo stack.
- Export in stages rather than leaving one giant live session with every shot loaded; **never close
  documents programmatically** (upstream Qt timer crash) — let the user close Krita.

### 4. Numbered PNG sequence handoff

- `doc_animation_ops { op: "export_frame_sequence" }` (or `doc_render_export` with profile
  `animation_frames_png`, routed to frame-sequence export through bridge `export_frame_sequence` or
  CLI `--export-sequence`) writes a numbered PNG sequence with transparent cels preserved.
- Verify frame count, sequential numbering, dimensions, and alpha on the exported PNGs before
  handing off to FFmpeg or HyperFrames; encode with the same FPS configured in `configure_timeline`
  (12 fps starter) so playback timing matches the Krita timeline.
- Keep the editable `.kra` master (`doc_save`) separate from the frame sequence output directory.

## Part B — Color management

### 1. Explicit color-space conversion

Use `doc_filter_color { op: "convert_color_space" }` with **explicit** RGB/CMYK model, U8/U16/F16
color depth, and ICC profile — never rely on implicit defaults:

| Delivery | Model | Depth | Profile guidance |
| --- | --- | --- | --- |
| Web / social / animation | `RGBA` | `U8` (U16 for heavy grading) | sRGB IEC61966-2.1 |
| Print illustration | `RGBA` or `CMYKA` | `U16` | Printer/FOGRA-coated profile as specified by the printer |
| Linear compositing / wide-gamut work | `RGBA` | `F16` | Documented linear/scene-referred profile |

- Establish color space at `doc_create` when possible (`colorModel`, `colorDepth`); `doc_inspect`
  reports `colorModel`, `colorDepth`, and `colorProfile` for confirmation.
- Converting to CMYK is a deliberate delivery decision: do it on a **copy** or after `doc_history`
  snapshot, because out-of-gamut RGB colors will be compressed into the print gamut.

### 2. Manual soft-proofing & gamut-warning checklist

Krita's soft proofing is a **view-only** display aid; it does not alter stored pixels or exported
files. Therefore proofs must be checked manually before delivery:

1. Confirm the working profile with `doc_inspect` and the intended proof/output profile with the
   brief or printer specification (for example sRGB for web, coated CMYK for print).
2. Preview with `doc_render_export { mode: "preview" }` and review `clippedHighlightsRatio`,
   `clippedShadowsRatio`, `meanLuma`, `nearWhiteRatio`, and `transparentRatio` for tonal clipping.
3. On a duplicate or a dedicated proof layer, run `doc_filter_color { op: "desaturate" }` for a
   value/gamut stress check and `color_balance` / `hsv_adjustment` to bring saturated accents back
   inside the target gamut; restore or delete the temporary proof layer after review.
4. Check known gamut traps in the target profile: saturated reds/oranges, neon cyans/greens, deep
   blues, and bright skin highlights. Compare proof against the approved preview side by side.
5. Verify the actual exported file's dimensions, DPI, color mode, and visual match to the approved
   proof — never declare a proof passed from the view-only soft-proof toggle alone.

### 3. Web sRGB vs 300 DPI print export profiles

| Profile | Intended use | Selection rule |
| --- | --- | --- |
| `social_png_2x` | 2x social/illustration delivery | Preserves alpha and crisp type/lineart; sRGB web target |
| `web_jpg` | Compact web delivery | Use when transparency is not required; check artifacts at 100% |
| `print_tiff_300dpi` | 300 DPI print handoff | Use for `print_a4_300dpi` (2480 x 3508, 300 DPI, RGBA U16, `safeMarginPx: 118`) |
| `layers_png` | Layered PNG set for downstream compositing | Hide guides/scratch layers and verify alignment first |
| `animation_frames_png` | Numbered frame sequence | Handoff to FFmpeg/HyperFrames at the configured FPS |

Always `doc_save` the `.kra` master before `doc_render_export`, write exports to a distinct output
path, and verify every exported file on disk. `doc_render_export` also accepts PDF via CLI
`--export --export-filename out.pdf` (no obsolete `--export-pdf` flag), and offline previews extract
the merged image from `.kra` with local region/downscale transforms without needing the live bridge.

## Non-negotiable rules

1. 12 fps starter timeline; explicit key → breakdown → inbetween → hold structure on transparent
   layers with onion skin for continuity.
2. Bounded frame/cel count and transparent layers for RAM discipline; `doc_history` snapshots
   before bulk frame or destructive color operations.
3. `convert_color_space` always specifies RGB/CMYK model, U8/U16/F16 depth, and ICC profile;
   convert on a copy for CMYK delivery.
4. Manual soft-proofing and gamut-warning checklist (Krita soft proofing is view-only).
5. Web sRGB and 300 DPI print exports use the matching profile and are verified against preview.
