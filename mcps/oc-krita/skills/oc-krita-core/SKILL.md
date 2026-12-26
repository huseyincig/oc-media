---
name: oc-krita-core
description: Load for any digital painting or illustration task in Krita 5.x through the oc-krita MCP server; provides the five-stage painting loop, KRA master vs export separation, semantic layer stack with Alpha Inheritance clipping groups, doc_history snapshot undo, the Krita 5.x offline/bridge truth table, mandatory missing-app and bridge setup workflows, and links to the four companion skills.
---

# Krita Core: Digital Painting & Illustration Loop

Use this skill whenever you create, paint, inspect, or export artwork in Krita through `oc-krita`.
It is role-agnostic: any agent working in Krita can follow it. Load the relevant companion skill for
illustration and painting, concept art, vector text, or animation and color management.

**Naming convention:** Tool names below are the bare MCP names exposed by `oc-krita`. In an
OpenCode session they are prefixed with `oc-krita_` (for example `oc-krita_doc_inspect`).

**Language rule:** All skill instructions are in English. On-canvas copy is written in the client's
target language and script (German, English, Turkish, or any other language as briefed); never
translate approved client copy.

**Craft sources:** Grounded in the official Krita 5.x manual at `https://docs.krita.org`
(Basic Concepts, General Concepts/Colors, Flat Coloring, Inking, Brush Engines, Clipping and Alpha
Inheritance, Working with Text, Soft Proofing, Animation). Tool contracts are grounded in
`mcps/oc-krita/src/types.ts`.

## The 14 tools at a glance

| Tool | Purpose |
| --- | --- |
| `krita_status` | Preflight: Krita binary/version/platform/`supported`, `installGuidance`, `bridge` status including `autoLaunchBridge`/`backgroundBridgeActive`; `includeFonts: true` (optional `glyphSet` or universal `checkText`) lists fonts and cmap coverage; `refresh: true` re-detects |
| `krita_bridge_setup` | Installs/enables the bundled authenticated `oc_krita_bridge` PyKrita plugin (`action: "install"`, `confirmInstall: true`) and reports bridge discovery state |
| `doc_create` | Create a new `.kra` document from a canvas preset or explicit dimensions/DPI/color model/depth |
| `doc_open` | Open an existing `.kra` or source image as the working document |
| `doc_inspect` | Read dimensions, DPI, color model/depth/profile, layer tree, frames/FPS, referenced fonts; `checkFonts: true` + `glyphSet` verify cmap coverage |
| `doc_save` | Save the editable `.kra` master and a snapshot checkpoint |
| `doc_history` | `list`, `snapshot`, `undo`, `restore`, `diff` on document history snapshots |
| `doc_open_in_krita` | Open the working document in the desktop Krita application |
| `doc_layer_ops` | Paint/vector/group/filter layers (filter layers/masks honor explicit `filter`, using fixed libkis IDs `gaussian blur`/`unsharp`), transparency and filter masks, import, duplicate, delete, reorder, properties, `merge_down`, `flatten`, `crop_canvas`, `resize_canvas`; `04-shading` via `add_group_layer` |
| `doc_paint_ops` | `list_brush_presets`, `set_brush`, `paint_stroke`, `paint_shape`, `flood_fill`, `gradient_fill`, `erase_stroke`, `clear_layer`, `set_selection`, `clear_selection`, `invert_selection`, `grow_selection`, `shrink_selection`, `feather_selection` |
| `doc_vector_text` | `addShapesFromSvg` for editable SVG vector shapes and text on vector layers |
| `doc_filter_color` | `levels`, `curves`, `hsv_adjustment`, `color_balance`, `gaussian_blur`, `unsharp_mask`, `sharpen`, `desaturate`, `invert`, `convert_color_space`, `list_filters`, `describe_filter` |
| `doc_animation_ops` | `configure_timeline`, `set_current_frame`, `add_blank_frame`, `duplicate_frame`, `remove_frame`, `toggle_onion_skin`, `export_frame_sequence` |
| `doc_render_export` | `mode: "preview"` PNG previews with diagnostics, and delivery exports via formats/profiles |

## The 5-Stage Digital Painting & Illustration Loop

Treat each stage as a gate. Never trust `ok: true` or an exit code alone; visually inspect every
rendered PNG returned by `doc_render_export { mode: "preview" }`.

### Stage 1 — Preflight & Brief

1. Fix the brief in writing: target language and exact on-canvas copy, aspect ratio and deliverables,
   mood/value intent, color space, and whether the work is static illustration or animation.
2. Call `krita_status` first. Record the real Krita version, platform, `supported`, font inventory,
   and `bridge` state. Complete the mandatory missing-app / bridge workflow below before painting.
3. Call `doc_create` with an exact preset (`ig_post_4x5`, `ig_square_1x1`, `ig_story_9x16`,
   `hd_16x9`, `concept_landscape_4k`, `print_a4_300dpi`, `anim_1080p_12fps`, or `custom`) or
   `doc_open` on a **copy** of a client `.kra` master. `doc_create` defaults `semanticLayers: true`
   and already creates all seven semantic layers below; confirm with `doc_inspect` and do **not**
   duplicate them via `doc_layer_ops`. Never mutate an original master in place.
4. Establish the baseline with `doc_inspect` (dimensions, DPI, `colorModel`, `colorDepth`,
   `colorProfile`, layer tree) and a blank `doc_render_export { mode: "preview" }`.

### Stage 2 — Composition & Semantic Layer Stack

Block in large shapes, values, and focal hierarchy before rendering detail. The seven-layer
semantic stack is created automatically by `doc_create`; verify its order with `doc_inspect` and
adjust only if the brief needs extra layers:

| Layer | Contains |
| --- | --- |
| `01-background` | Backdrop fields, gradients, atmosphere, base color |
| `02-sketch` | Loose construction and gesture studies; lower opacity or hidden before delivery |
| `03-flats` | Flat color blocking and color key |
| `04-shading` | Group layer (created with `add_group_layer` / Krita `createGroupLayer`) holding clipped light, shadow, and form-modeling passes |
| `05-lineart` | Inking, contours, and interior detail lines |
| `06-vector-text` | Editable vector shapes, speech bubbles, callouts, and SVG text |
| `07-effects` | Non-destructive filter layers/masks, glow, grain, final grading |

Save a `doc_history` checkpoint before structural layer edits.

### Stage 3 — Flats, Shading & Lineart

Work in Krita's classic flat-coloring order: paint flat color fields on `03-flats`, build
Alpha-Inherited shading inside `04-shading`, and keep `05-lineart` above the flats. Use
`doc_paint_ops` (`paint_stroke`, `paint_shape`, `flood_fill`, `gradient_fill`) for programmatic
raster passes on `RGBA U8` layers (see Programmatic raster painting depth below); see
[Illustration & Painting](../oc-krita-illustration-painting/SKILL.md) for brush presets and
engine-specific interactive painting.

### Stage 4 — Type, Detail & Effects

Add editable SVG text on `06-vector-text` with `doc_vector_text { op: "addShapesFromSvg" }` — never
rasterize text before QA — and non-destructive filter layers/masks on `07-effects`. Verify real-copy
glyph coverage for any language/script with `checkText` (or install a covered family via `oc_fonts`
`list` / `search` / `install` with `checkText`). Load
[Vector & Text](../oc-krita-vector-text/SKILL.md) for glyph verification, multilingual typography,
and 9:16 safe zones. Load [Animation & Color](../oc-krita-animation-color/SKILL.md) for timelines
and color-space conversion.

### Stage 5 — Render-Inspect-Export

**Art critique loop.** Review previews in this order and write down what you see:

1. **Thumbnail:** does the subject and focal point read when very small?
2. **Values:** in grayscale, are there two or three clear groups?
3. **Composition:** balance, eye path, negative space, safe zones.
4. **Color:** harmony, temperature contrast, accent placement.
5. **Edges:** hard at the focal point, softer elsewhere; no halos or gaps.
6. **Top 3 fixes:** name the three changes with the most impact, apply only those, then re-preview.

**Export steps:**

1. `doc_render_export { mode: "preview" }` full canvas plus detail crops; visually inspect balance,
   silhouette, value separation, safe zones, and glyphs. Review `allBlank`, `clippedHighlightsRatio`,
   `clippedShadowsRatio`, `meanLuma`, `transparentRatio`, and `hasAlpha`.
2. `doc_history` before/after comparison; restore a snapshot if a pass regressed the artwork.
3. `doc_save` the editable `.kra` master, then export to a **separate output path** via
   `doc_render_export` with the appropriate format/profile. Verify every exported file on disk.
   **Naming:** keep one stem across master and exports:
   `projects/YYYY-MM-DD-slug/sources/campaign_v01.kra` →
   `projects/YYYY-MM-DD-slug/exports/campaign_v01.png`, with ratio variants such as
   `campaign_v01-1080x1920.png`; approved files keep the stem under `deliverables/` (top-level
   `sources/`, `exports/`, and `deliverables/` remain accepted for simple workspaces).

## KRA master vs export separation

- **`.kra` master** (`doc_save`): layered, editable source of truth with paint/vector/group layers,
  masks, filter layers, and live vector text. Never `flatten` or `merge_down` the master.
- **Export** (`doc_render_export`): a derived flattened deliverable (`png`, `jpg`, `jpeg`, `webp`,
  `tiff`, `psd`, `pdf`, `kra`) or a layer/frame set (`layers_png`, `animation_frames_png`) at a
  distinct path. Bake or flatten only on a duplicate or export copy.

## Alpha Inheritance clipping groups

Krita's Alpha Inheritance (`inheritAlpha` on child layers inside a `add_group_layer` container)
clips each child's painting to the group's combined alpha without creating a destructive mask — the
core technique for shading flats and lighting passes.

1. Create a group layer (for example `04-shading`), set its children's `inheritAlpha: true` via
   `doc_layer_ops { op: "set_layer_props" }`, and paint on the children with blend modes such as
   Multiply, Screen, or Overlay.
2. Verify with `doc_inspect` that `children[]` report `inheritAlpha`, `blendMode`, `opacity`, and
   `visible` as intended; keep `alphaLocked: true` on a flats layer when filling contained areas.
3. Use `add_transparency_mask` instead of Alpha Inheritance when a child needs an independent
   painted falloff or when clipping to a single specific layer rather than the whole group.

## Programmatic raster painting depth (`RGBA U8`)

Programmatic raster painting through `doc_paint_ops` (`paint_stroke`, `paint_shape`, `flood_fill`,
`gradient_fill`, `erase_stroke`, `clear_layer`, `set_selection`) targets **`RGBA U8` layers**: the
bridge reads and commits 4-byte-per-pixel 8-bit `ARGB32` data. On 16-bit or float print canvases
(`U16`, `F16`, `F32`, such as `print_a4_300dpi` and `concept_landscape_4k`), use vector, filter, and
color operations (`doc_vector_text`, `doc_filter_color`, `doc_layer_ops` filter layers/masks) or paint
directly in the Krita GUI via `doc_open_in_krita`. `set_brush` sets the preset of the Krita view
and does not change raster strokes. Omit `preset` on `paint_stroke`: native `paintLine` strokes are
deferred (opt-in `OC_KRITA_EXPERIMENTAL_NATIVE_STROKE=1`) because Krita 6.0.x segfaulted on them in
the background bridge. `list_brush_presets`, `set_brush`, selections, opacity, blend modes, canvas
ops and `describe_filter` are live-verified on Krita 6.x. For brush texture, paint in the Krita GUI;
see [Illustration & Painting](../oc-krita-illustration-painting/SKILL.md).

## Snapshot & undo discipline (critical)

Direct pixel writes through `doc_paint_ops` and server-driven `doc_layer_ops` **bypass Krita's
native interactive undo stack**; desktop Ctrl+Z does not reverse them. `doc_history` is the
authoritative undo mechanism.

- Take a `doc_history` snapshot (`action: "snapshot"`) before `paint_stroke`/`flood_fill` batches,
  `merge_down`, `flatten`, `convert_color_space`, large structural reordering, or any cumulative edit.
- Use `doc_history { action: "undo", steps: 1 }` to step back through snapshots (each undo also
  records a reversible `pre-undo` snapshot), `action: "restore"` for a specific snapshot, and
  `action: "diff"` to compare binary `.kra` states before/after a pass.
- **Redo:** `undo` returns `preRestoreSnapshot` (label `pre-undo`). Restore that id with
  `action: "restore"` to bring the undone work back.
- Keep incremental versioned masters (`name_v01.kra`, `name_v02.kra`) for major direction changes.

## Krita 5.x truth table

| Tempting assumption | Actual behavior | Correct response |
| --- | --- | --- |
| All 14 tools need a live Krita bridge | Offline `.kra` paths work without the live bridge: `doc_open` for `.kra`, `doc_inspect`, `doc_save`, `doc_history`, font/cmap discovery and offline merged preview extraction in `doc_render_export { mode: "preview" }`; live painting, layer ops, vector text, filters, animation and bridge previews need `oc_krita_bridge` | Use `krita_status` to see `installed` and `bridge` state; choose offline `.kra` work or the live bridge path explicitly |
| Krita 5.x alone enables painting | Live painting, brush presets, layer ops, vector text, filters, and animation need the bundled authenticated `oc_krita_bridge` PyKrita plugin running over loopback; once installed and enabled, live tools auto-launch a managed silent background Krita (`autoLaunchBridge` in `krita_status`) | Follow the bridge setup workflow below; do not ask for a manual Krita restart after install |
| A filter layer or filter mask works on any selection | Krita `createFilterLayer`/`createFilterMask` need a non-empty selection; an empty selection silently skips the effect | The bridge creates a full-canvas selection when the active one is missing/empty; use `set_selection` for local effects and pass explicit `filter` when needed |
| Documents can be closed programmatically | Upstream Krita/Qt timer crash on programmatic document close | **Never close documents programmatically**; leave the document open and let the user close Krita |
| Repeated destructive direct transforms are safe in one process | Repeated destructive direct transforms in a single Krita process can destabilize state or compound quality loss | Snapshot with `doc_history`, batch purposeful edits, and verify between passes; avoid repeated destructive transforms |
| A successful tool call proves visual correctness | Pixel writes can land on the wrong layer, with wrong pressure/blend mode, or bypass native undo | Verify with `doc_inspect` and visually inspect `doc_render_export { mode: "preview" }` |
| Krita's soft-proofing changes exported pixels | Soft proofing is a **view-only** proofing display | Use the manual soft-proofing and gamut-warning checklist in `../oc-krita-animation-color/SKILL.md` |
| Krita 5.x text can be rasterized early and edited later | Rasterizing text destroys editability | Use `doc_vector_text { op: "addShapesFromSvg" }` on `06-vector-text` and keep it live until final QA |

## Mandatory missing-app / bridge setup workflow

### If `krita_status` shows `installed: false`

1. **Proactively inform the user** that Krita 5.x is not installed on this machine before attempting
   painting or export.
2. Explain what still works **offline without Krita**: `.kra` sessions via `doc_open` (`.kra` only),
   `doc_inspect`, `doc_save`, `doc_history`, font/cmap inspection (`includeFonts: true`,
   `checkFonts: true`), and offline merged preview extraction via
   `doc_render_export { mode: "preview" }`. Painting, brush strokes, live layer/animation
   operations, vector text, filters, and CLI exports/renders **require Krita 5.x**.
3. **Offer to install Krita using `installGuidance.recommendedCommand` ONLY after explicit user
   approval**, never silently (`winget install --id KDE.Krita -e` on Windows). You may also share
   `installGuidance.downloadUrl` for a manual install.
4. After the user confirms installation, call `krita_status { refresh: true }` and re-check
   `installed` and `supported` before continuing.

### If Krita is installed but `bridge.installed` is `false`

1. Explain that live painting, layer operations, vector text, filters, and animation use the bundled
   **authenticated `oc_krita_bridge` PyKrita plugin** (loopback only, `X-OC-Krita-Token`). Offline
   `.kra` `doc_open`/`doc_inspect`/`doc_save`/`doc_history` and offline merged preview extraction
   remain available when it is absent, as do font/cmap checks.
2. **Offer to install it via `krita_bridge_setup { action: "install", confirmInstall: true }` ONLY
   after explicit user approval**, never silently.
3. After installation, **do not ask the user to start or restart Krita**. The next live bridge
   operation silently auto-launches a managed background Krita instance and loads the plugin
   (`autoLaunchBridge` / `backgroundBridgeActive` in `krita_status`; managed lifecycle with idle
   stop, disable with `OC_KRITA_AUTO_LAUNCH=0`). Simply invoke the live tool; call
   `krita_status { refresh: true }` to confirm `bridge.installed` and `bridge.running` only if a
   live call fails. **Only ask the user to restart Krita when Krita is already open while the bridge
   plugin is being updated**, or if the background auto-launch fails/times out.

## Companion skills

| Skill | Load when |
| --- | --- |
| [Illustration & Painting](../oc-krita-illustration-painting/SKILL.md) | Sketch, inking, flats, Alpha-Inherited shading, brush engines, paint-over, glow |
| [Concept Art](../oc-krita-concept-art/SKILL.md) | Value-first thumbnails, silhouettes, lighting studies, variation sheets, storyboards |
| [Vector & Text](../oc-krita-vector-text/SKILL.md) | Editable SVG vector text, font/glyph checks for any script, multilingual type, 9:16 safe zones |
| [Animation & Color](../oc-krita-animation-color/SKILL.md) | 12 fps frame-by-frame animation, PNG sequence export, color space and soft-proofing |

## Non-negotiable rules

1. `krita_status` first; follow the mandatory missing-app and bridge workflows with explicit user
   approval before any installation.
2. Seven semantic layers, live vector text, Alpha Inheritance groups, and `.kra` master vs export
   separation on every document.
3. `doc_history` snapshots before direct pixel writes and destructive operations; Krita native undo
   does not cover them.
4. Never close documents programmatically; avoid repeated destructive direct transforms in one
   process.
5. Visually inspect every `doc_render_export { mode: "preview" }`; all prose in English, on-canvas
   copy in the client's target language.
