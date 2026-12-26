---
name: oc-gimp-core
description: Load for any raster or photo design task in GIMP through the oc-gimp MCP server; provides the five-stage human design loop, XCF master vs export separation, semantic layer stack, snapshot undo, Windows GIMP 3.x truth table, mandatory missing-app guidance, and links to the four companion skills.
---

# GIMP Core: Human Raster & Photo Design Loop

Use this skill whenever you create, edit, inspect, or export a raster image with GIMP through
`oc-gimp`. It is role-agnostic: any agent working in GIMP can follow it. Load the relevant companion
skill for masks and compositing, color and retouch, typography and social formats, or export and
critique.

**Naming convention:** Tool names below are the bare MCP names exposed by `oc-gimp`. In an
OpenCode session they are prefixed with `oc-gimp_` (for example `oc-gimp_doc_inspect`).

**Language rule:** All skill instructions are in English. On-canvas copy is written in the client's
target language (German, English, Turkish, or as briefed); never translate approved client copy.

**Craft sources:** The workflow reflects the official GIMP tutorials (`gimp.org/tutorials/` — Layer
Masks, Luminosity Masks, Basic Color Curves, Tone Mapping with Exposure, Smart Sharpening, GIMP
Quickies) and the GIMP 3.x manual. Tool contracts are grounded in `mcps/oc-gimp/src/types.ts`.

## Task router

Match the request to a skill before working (task-phrase routing pattern adapted from LevyBytes,
Apache-2.0).

| When the task says… | Load |
| --- | --- |
| "open / create / inspect / save / undo", "where do files go" | this skill (`oc-gimp-core`) |
| "cut out", "remove background", "mask", "composite", "shadow" | [`oc-gimp-masks-compositing`](../oc-gimp-masks-compositing/SKILL.md) |
| "color", "exposure", "white balance", "retouch", "sharpen", "tweak that filter" | [`oc-gimp-color-retouch`](../oc-gimp-color-retouch/SKILL.md) |
| "headline", "caption", "font", "story / reel / post size", "safe zone" | [`oc-gimp-typography-social`](../oc-gimp-typography-social/SKILL.md) |
| "export", "deliver", "resize variants", "check quality" | [`oc-gimp-export-critique`](../oc-gimp-export-critique/SKILL.md) |

## The 14 tools at a glance

| Tool | Purpose |
| --- | --- |
| `gimp_status` | Preflight: binary/version, `installed`/`supported`, `installGuidance`; `includeFonts: true` (with optional `glyphSet`) lists fonts and cmap coverage; `refresh: true` re-detects after install |
| `doc_create` | Create a new GIMP image from a canvas preset or explicit dimensions/DPI |
| `doc_open` | Open an existing image as the working document |
| `doc_inspect` | Read dimensions, DPI, precision, `colorProfile`, layer tree, masks, text layers, NDE filters, selection; `samples` picks sRGB pixel colors (max 16); `checkFonts: true` + `glyphSet` verify glyph coverage |
| `doc_save` | Persist the editable `.xcf` master (does not create a history checkpoint) |
| `doc_history` | List, compare, and restore document history snapshots |
| `doc_open_in_gimp` | Open the working document in the desktop GIMP application |
| `doc_edit_batch` | Apply multiple layer, canvas, transform, fill, and text ops in one batch |
| `doc_mask_ops` | Add, edit, invert, feather, levels-adjust, apply, or remove masks; `knockout_color` |
| `doc_selection_ops` | Geometric/color selections, `select_polygon`, grow/shrink/feather/sharpen, fill, `mask_from_selection` |
| `doc_color_grade` | Levels, curves, exposure, balance, temperature, saturation, desaturate, auto white balance |
| `doc_filter_ops` | Manage GEGL non-destructive `DrawableFilter` stacks; `smart_sharpen` |
| `doc_render_preview` | Render PNG previews with full canvas, region zoom, and clipping/luma diagnostics |
| `doc_export` | Export PNG/JPG/WebP/TIFF/PDF/XCF via named delivery profiles |

## The 5-Stage Human Raster Design Loop

Treat each stage as a gate. Never trust an exit code or a tool's `ok: true` alone; visually inspect
every rendered PNG.

### Stage 1 — Preflight & Histogram

1. Fix the brief in writing: target language, exact copy, canvas preset, source photos, palette,
   typography, and deliverables.
2. Call `gimp_status` first. Record the real version, CLI path, platform, and `supported` flag.
   - **Mandatory missing-app workflow:** If `gimp_status` returns `installed: false` (or
     `supported: false` for legacy GIMP 2.10), **proactively inform the user** before attempting
     raster work. Explain the exact capability split: `gimp_status`, `doc_history`, and `doc_save`
     work without GIMP 3.x (alongside brief interpretation, copy and typography planning, and
     asset/preset selection), while `doc_create`, `doc_open`, `doc_inspect`, `doc_edit_batch`,
     `doc_mask_ops`, `doc_selection_ops`, `doc_color_grade`, `doc_filter_ops`,
     `doc_render_preview`, `doc_export`, and `doc_open_in_gimp` require GIMP 3.x.
   - **Offer to install GIMP 3 using `installGuidance.recommendedCommand` ONLY after explicit user
     approval** (`winget install --id GIMP.GIMP.3 -e` on Windows). Never install silently and never
     run the command unprompted; you may also share `installGuidance.downloadUrl` for manual install.
     After the user confirms installation, call `gimp_status { refresh: true }` and re-check
     `installed` and `supported` before continuing.
3. Call `doc_create` with an exact preset or explicit `width`/`height`/DPI, or `doc_open` on a
   **copy** of a client master. `doc_create` defaults `semanticLayers: true` and already creates
   `01-background`, `02-artwork`, `03-typography`, and `04-accents`; confirm with `doc_inspect` and
   do **not** duplicate them with `add_layer`. Only add layers when opening a document created
   without semantic layers or when the brief requires extra structure. Never mutate an original
   source file in place.
4. Establish the tonal baseline with `doc_inspect` (dimensions, DPI, precision, base type) and
   `doc_render_preview` (histogram/clipping diagnostics: `clippedHighlightsRatio`,
   `clippedShadowsRatio`, `meanLuma`, `nearWhiteRatio`, `transparentRatio`, `allBlank`). Decide what
   must be recovered or protected before the first adjustment.

### Stage 2 — Non-Destructive Layer & Mask Setup

Use the same four ordered semantic layers on every document so inspection and exports are
predictable:

| Layer | Contains |
| --- | --- |
| `01-background` | Solid fields, gradients, backdrops, base photographic plate |
| `02-artwork` | Hero photo/product cutouts, shapes, composite elements, shadows |
| `03-typography` | All editable GIMP 3.x TextLayers and type treatments |
| `04-accents` | CTA badges, highlights, rules, small ornaments |

- `doc_create` already provides the four default semantic layers; use `doc_edit_batch`
  (`import_layer`, `reorder_layer`, `set_layer_props`, `duplicate_layer`, and `add_layer` only for
  genuinely extra layers) and verify the stack with `doc_inspect`.
- Attach masks rather than erasing pixels (`doc_mask_ops`), and keep filters as NDE
  `DrawableFilter`s (`doc_filter_ops`).
- Save a `doc_history` checkpoint before any destructive or cumulative operation.

### Stage 3 — Tone/Color & Retouch

Adjust tone and color with duplicated layers, masks, and NDE filters — never by permanently
painting on the source plate. Load [Color & Retouch](../oc-gimp-color-retouch/SKILL.md) for
histogram-driven Levels/Curves/Exposure, white balance, copy-layer retouch discipline, luminosity
smart sharpening, B&W conversion, and filter-stack management. Load
[Masks & Compositing](../oc-gimp-masks-compositing/SKILL.md) for luminosity masks, cutouts, and
multi-layer compositing.

### Stage 4 — Typography & Polish

Place editable TextLayers on `03-typography` with
`doc_edit_batch { docId, ops: [{ kind: "add_text_layer", ... }] }`, and refine them with
`{ kind: "edit_text_layer", ... }` in the same object-array `ops` contract. Verify glyph coverage
and safe zones before polish; see
[Typography & Social](../oc-gimp-typography-social/SKILL.md) for cmap checks, German/Turkish
typography, exact presets, and 9:16 UI safe zones. Add accents and contact shadows on `04-accents`
without flattening the stack.

### Stage 5 — Render-Inspect-Export

Run the closed critique loop in [Export & Critique](../oc-gimp-export-critique/SKILL.md): full-canvas
`doc_render_preview` plus 100% region zoom crops on mask edges and text, clipping/histogram review,
`doc_history` before/after comparison, and targeted fixes until defects are gone. `doc_save` the XCF
master, then `doc_export` to a separate output path with the appropriate delivery profile.

**Campaign path example:** save editable XCF masters under
`projects/YYYY-MM-DD-slug/sources/`, WIP renders and alternative exports under
`projects/YYYY-MM-DD-slug/exports/`, and approved finals under
`projects/YYYY-MM-DD-slug/deliverables/`. Legacy top-level `sources/`, `exports/`, and
`deliverables/` remain accepted for simple workspaces.

**Unified stem:** every file derived from a master keeps the master's stem:
`sources/campaign_v01.xcf` → `exports/campaign_v01.png`, with ratio variants suffixed by pixel size
(`exports/campaign_v01-1080x1920.png`). Approved finals keep the same name in `deliverables/`.
Bump `_v01` → `_v02` for a new revision; do not use `draft` / `final` as names.

## XCF master vs export separation

- **XCF master** (`doc_save`): editable layers, masks, TextLayers, NDE filter stacks, and
  selection state. It is the single source of truth for revision and must remain untouched by
  flatten-and-ship shortcuts.
- **Export** (`doc_export`): a derived deliverable (`png`, `jpg`, `webp`, `tiff`, `pdf`, `xcf`) or a
  set of layer PNGs (`layers_png`) written to a distinct output path. `flatten` defaults to `false`,
  so PNG, WebP, and TIFF exports preserve full alpha; `flatten: true` composites against white and
  discards transparency.
- Never run `flatten`, `merge_filters`, `apply_mask`, or destructive sharpening on the master. Do
  that work on a duplicate or export copy, then verify the exported files match the approved
  preview. Keep `doc_history` snapshots as rollback checkpoints.

## Snapshot and undo discipline

GIMP 3.x headless batch has **no scriptable undo stack**; interactive Ctrl+Z does not apply to
server-driven edits.

- `doc_save` persists the editable `.xcf` master to a workspace-confined path; it does **not**
  create a history checkpoint. Use `doc_history { docId, action: "snapshot", label }` to create an
  explicit named checkpoint, and `doc_save` to keep the `.xcf` master current.
- Every GIMP mutation (`doc_edit_batch`, `doc_mask_ops`, `doc_selection_ops`, `doc_color_grade`,
  `doc_filter_ops`, except the read-only `list_filters`) automatically snapshots the working XCF
  before editing. Create an additional
  explicit `doc_history` checkpoint before cumulative or high-risk passes (`flatten`, `merge_down`,
  `apply_mask`, `remove_mask`, `merge_filters`, or large color/scale operations).
- Use `doc_history` to compare before/after states and to restore a snapshot when a change regresses
  the image; check `snapshotCount` and `snapshots` in `doc_inspect`/session info.
- Treat `doc_history` as the authoritative undo mechanism for every batch run.

## Windows GIMP 3.x truth table

| Tempting assumption | Actual behavior | Correct response |
| --- | --- | --- |
| Any GIMP installation works | GIMP **3.0+ required**; legacy 2.10 reports `supported: false` and lacks the GIMP 3.x script/API surface | Follow the mandatory missing-app workflow; offer GIMP 3 install only with approval |
| Desktop GIMP CLI is the batch engine | Headless batch uses `gimp-console-3.x.exe` (reported in `gimp_status.cliPath`), separate from the GUI binary | Use the reported `cliPath`; do not assume GUI paths or `python-fu-eval` from 2.10 |
| Each edit needs its own CLI invocation | Repeated invocations are slow and can desynchronize state | Batch layer, transform, fill, and text operations in `doc_edit_batch` (and specialized `doc_mask_ops`, `doc_selection_ops`, `doc_color_grade`, `doc_filter_ops`) |
| Filters are baked on apply | GIMP 3.x exposes **non-destructive `DrawableFilter`s** attached to layers (GEGL operations) | Manage with `doc_filter_ops` (`add_filter`, `list_filters`, `edit_filter`, `remove_filter`, `merge_filters`); inspect `filters[]` via `doc_inspect` |
| Exit code 0 proves the edit landed | Console batch can succeed while an operation is ignored or targets stale state | Verify with `doc_inspect` and `doc_render_preview`; check output files exist |
| Script-Fu / Python-Fu 2.10 snippets port directly | GIMP 3.x script and PDB APIs changed substantially | Rely on the 14 MCP tools and `gimp_status.pythonFuAvailable`; never reuse 2.10 console recipes blindly |
| `doc_render_preview` is optional | Numeric diagnostics alone cannot judge aesthetics, halos, or type | Always visually open and inspect the returned PNG |

## Companion skills

| Skill | Load when |
| --- | --- |
| [Masks & Compositing](../oc-gimp-masks-compositing/SKILL.md) | Building layer masks, luminosity masks, product cutouts, or multi-layer composites |
| [Color & Retouch](../oc-gimp-color-retouch/SKILL.md) | Histogram review, tone mapping, color correction, retouch, B&W, sharpening, NDE filters |
| [Typography & Social](../oc-gimp-typography-social/SKILL.md) | TextLayers, font/glyph verification for any script, multilingual copy, canvas presets, safe zones |
| [Export & Critique](../oc-gimp-export-critique/SKILL.md) | Closed-loop visual critique, delivery profiles, resize-and-sharpen-last, XCF preservation |

## Non-negotiable rules

1. `gimp_status` first; if `installed: false` or `supported: false`, inform the user and offer
   `installGuidance.recommendedCommand` only after explicit approval, then `gimp_status { refresh: true }`.
2. Four semantic layers, editable TextLayers, masks, and NDE filters in the XCF master.
3. `doc_history` snapshots before destructive operations; no scriptable undo in GIMP 3.x batch.
4. Never ship an unreviewed `doc_render_preview`; verify every export on disk.
5. All guidance in English; on-canvas copy in the client's target language.
