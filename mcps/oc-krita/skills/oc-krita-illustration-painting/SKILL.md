---
name: oc-krita-illustration-painting
description: Paint illustrated artwork in Krita 5.x through the oc-krita MCP server using sketch to inking, Multiply flat colors on dedicated paint layers, Alpha-Inherited shading inside Group Layers, programmatic strokes/shapes/fills plus interactive Krita brush presets across pixel/smudge/chalk/ink/watercolor engines, non-destructive filter layers for glow and grading, and mirror-view and silhouette QA via preview renders.
---

# Krita Illustration & Painting

Use this skill for finished illustration, character and scene painting, inking, flat coloring, and
paint-over work in Krita through `oc-krita`. Start with [Krita Core](../oc-krita-core/SKILL.md)
for the five-stage loop, semantic layer stack, snapshot undo, truth table, and missing-app/bridge
setup (including offline `.kra` `doc_open`/`doc_inspect`/`doc_save`/`doc_history` and offline
preview). Load [Vector & Text](../oc-krita-vector-text/SKILL.md) when adding on-canvas copy and
[Animation & Color](../oc-krita-animation-color/SKILL.md) for color-space and print/web delivery.

**Naming convention:** Tool names are bare MCP names; OpenCode prefixes them with `oc-krita_`.
**Language rule:** Prose is in English; on-canvas copy stays in the client's target language.
**Craft sources:** Official Krita 5.x manual (`https://docs.krita.org`) — Basic Concepts, Flat
Coloring, Inking, Brush Engines, and Clipping/Alpha Inheritance.

## Painting sequence at a glance

| Phase | Layer(s) | Primary tools |
| --- | --- | --- |
| 1. Sketch & composition | `02-sketch` | `doc_paint_ops` (`paint_stroke`), `doc_layer_ops` |
| 2. Lineart / inking | `05-lineart` | Programmatic `paint_stroke` / `paint_shape`; GUI ink presets |
| 3. Flat colors | `03-flats` | `flood_fill`, `paint_stroke`, `set_layer_props` (blend mode) |
| 4. Alpha-inherited shading | `04-shading` group | `add_group_layer`, `set_layer_props` (`inheritAlpha`) |
| 5. Paint-over & texture | `03-flats` / `04-shading` | Programmatic `paint_stroke` / `erase_stroke`; GUI brush-engine presets |
| 6. Atmosphere & grading | `07-effects` | `add_filter_layer`, `add_filter_mask`, `doc_filter_color` |
| 7. QA | All | `doc_render_export { mode: "preview" }`, `doc_inspect`, `doc_history` |

Take a `doc_history` snapshot at the start of each phase. Direct pixel writes bypass Krita's native
undo stack, so snapshots are the only reliable rollback.

## 1. Sketch & composition

1. On `02-sketch`, block gesture, proportions, and perspective with low-opacity programmatic
   `paint_stroke` passes with light pressure values; for interactive pencil/chalk texture in the
   Krita GUI, discover a preset with `list_brush_presets` and select it with `set_brush`
   (see section 5).
2. Establish the silhouette and value masses before any detail; lower `02-sketch` opacity via
   `doc_layer_ops { op: "set_layer_props" }` or hide it once lineart and flats are established.
3. `doc_render_export { mode: "preview" }` to confirm focal point and negative space.

## 2. Lineart / Inking

Krita's Inking guidance treats lineart as a clean, deliberate pass above the colors, with weight
driven by stylus pressure rather than uniform-width strokes.

- Create `05-lineart` above `03-flats` and `04-shading` with `doc_layer_ops { op: "add_paint_layer" }`.
- Draw contours and interior details with `doc_paint_ops { op: "paint_stroke" }` pressure values
  (tapered entry/exit, thicker weight on shadow-side and foreground edges, lighter weight on lit and
  receding edges). For interactive ink-engine lineart in the Krita GUI, choose a preset with
  `list_brush_presets` + `set_brush`.
- For closed, uniform graphic contours, `doc_paint_ops { op: "paint_shape" }` or SVG shapes on a
  vector layer (`doc_vector_text { op: "addShapesFromSvg" }`) are cleaner than freehand strokes.
- Inspect at 100% preview zoom for gaps, overshoots, and stray pressure spikes; fix on `05-lineart`
  with `erase_stroke` rather than flattening the lineart.

## 3. Flat Colors (Multiply workflow)

Krita's Flat Coloring workflow separates lineart from color so flats stay clean and editable:

1. Create a dedicated paint layer for flats **below** `05-lineart` with
   `doc_layer_ops { op: "add_paint_layer" }` named `03-flats` (use `reorder_layer` if it was created
   above the ink layer). `doc_layer_ops` has no `colorize` op; color flats are built by filling or
   painting on a real paint layer.
2. Paint solid, unshaded color regions on `03-flats`. Use `doc_paint_ops { op: "flood_fill" }` on an
   `alphaLocked: true` flats layer, or a hard-edged `paint_stroke`; enable `set_selection` for bounded
   fills and `clear_selection` afterwards. Block color flats cleanly inside the lineart boundaries,
   then refine tight corners with smaller bounded fills or hard strokes so color does not bleed past
   the ink.
3. **Multiply method:** duplicate or place the lineart over a white-backed color pass and set its
   blend mode to `Multiply` via `doc_layer_ops { op: "set_layer_props" }`. White becomes transparent
   while dark ink darkens the flat colors beneath, which keeps color changes independent of lineart.
4. Verify with `doc_inspect` that `03-flats`, `04-shading`, and `05-lineart` are in paint order, and
   check preview crops for unfilled white gaps, color bleed, and halos along lineart edges.

## 4. Alpha-Inherited Shading & Lighting inside Group Layers

Use `04-shading` as a clipping group so every light and shadow pass stays inside the flats:

1. Create `04-shading` with `doc_layer_ops { op: "add_group_layer" }` (Krita `createGroupLayer`).
2. Add child paint layers for key shadow, ambient occlusion, core shadow, bounce light, and rim
   light (`add_paint_layer`), and set `inheritAlpha: true` on each via `set_layer_props`. Paint
   strokes and fills respect the active document selection and preserve alpha on `alphaLocked`
   layers.
3. Paint broad shadows on a `Multiply` child, lift lit planes with `Screen` or `Overlay` children,
   and vary opacity per pass; Alpha Inheritance clips all children to the group's combined alpha
   without baking a destructive mask.
4. Use `add_transparency_mask` when a single child needs a soft painted falloff independent of the
   group alpha; use `alphaLocked: true` on `03-flats` to protect flat edges while filling.
5. Confirm with `doc_inspect` that `children[]` show the expected `inheritAlpha`, `blendMode`, and
   `opacity`, then review the full-canvas preview for form modeling and light-direction consistency.

## 5. Programmatic strokes vs. interactive brush presets

`doc_paint_ops` draws clean programmatic strokes, shapes, and fills (`paint_stroke`, `paint_shape`,
`flood_fill`, `gradient_fill`, `erase_stroke`, `clear_layer`) on `RGBA U8` paint layers; pressure
values in `points[]` scale the programmatic pen width. `set_brush` selects an installed Krita brush
preset in the Krita view for interactive painting; it does not change raster strokes.
`list_brush_presets` discovers exact preset names — never assume a brush name:

```text
doc_paint_ops { op: "list_brush_presets" }
doc_paint_ops { op: "paint_stroke", ... }                  // raster: clean flats and lines
```

- **Raster** (no `preset`): the default and safe path for all programmatic strokes.
- **Native** (`preset`): deferred. `Node.paintLine` segfaulted Krita 6.0.x in the background bridge,
  so it is refused with `NATIVE_STROKE_UNAVAILABLE` unless the user has set
  `OC_KRITA_EXPERIMENTAL_NATIVE_STROKE=1` for Krita. Do not set it yourself. When brush texture
  is not essential, omit `preset` or pass `fallback: "raster"` and report the `fallbackReason`.
- **Live-verified on Krita 6.x:** `list_brush_presets`, `set_brush`, selections, opacity, blend
  modes, canvas ops and `describe_filter`.

For interactive paint-over in the Krita GUI, choose a preset from these brush engines:

| Engine | Typical use in a paint-over | Pressure behavior |
| --- | --- | --- |
| Pixel | Hard flats, crisp edge cleanup, painterly opaque blocking | Size/opacity taper on entry and exit |
| Smudge | Blending adjacent color planes, softening transitions, atmospheric haze | Strength follows pressure; keep strokes short |
| Chalk | Dry texture, matte grain, broken edges on rock/fabric/skin | Grain breakup at light pressure |
| Ink | Tapered contours, hatching, line-weight accents | Strong size response; avoid uniform-width lines |
| Watercolor | Translucent washes, wet-edge blooms, color variation | Opacity/flow buildup with overlapping passes |

- Keep each engine on its own named layer where revisions are likely; use `erase_stroke` for
  corrective lifts and `clear_layer` only after a `doc_history` snapshot.
- Vary pressure deliberately along a programmatic `paint_stroke` path (light → firm → light) to avoid
  mechanical, uniform marks; interactive engine pressure response follows the selected preset. Check
  stroke edges in a 100% preview crop.

## 6. Filter Layers & Masks for glow and grading

Keep atmospheric effects non-destructive on `07-effects`:

- `doc_layer_ops { op: "add_filter_layer" }` for adjustable grading; `add_filter_mask` or
  `add_transparency_mask` to localize an effect to a light source or region. Pass explicit
  `filter` (for example `gaussian_blur`/`"gaussian blur"` or `unsharp_mask`/`"unsharp"`) when you
  need a specific libkis filter; missing/empty selections are expanded to the full canvas by the
  bridge so the filter layer/mask applies.
- For atmospheric glow: duplicate the light-source shapes onto a separate layer, apply
  `doc_filter_color { op: "gaussian_blur" }`, and set a `Screen` or `Addition` blend mode with low
  opacity; mask it so it does not wash out silhouettes.
- For final grading: `levels`, `curves`, `color_balance`, `hsv_adjustment`, and `unsharp_mask` via
  `doc_filter_color`, keeping the `.kra` master editable and checking for new highlight/shadow
  clipping in preview diagnostics (`clippedHighlightsRatio`, `clippedShadowsRatio`, `meanLuma`).
- Direct `paint_stroke`/`flood_fill` respects the active document selection (outside pixels stay
  unchanged) and `alphaLocked: true` preserves existing layer alpha while updating color.

## 7. Mirror-view balance & silhouette QA

1. `doc_render_export { mode: "preview" }` full canvas to judge composition, value grouping, and
   color harmony; inspect `allBlank`, `meanLuma`, `transparentRatio`, and clipping ratios.
2. **Mirror-balance check:** compare the preview against a horizontally mirrored copy, or call
   `doc_open_in_krita` to open the `.kra` file in the desktop Krita UI and use the mirror-view
   shortcut (`M`) for a manual check (`doc_open_in_krita` only opens the file; it does not toggle
   mirroring automatically). Use either check to expose lopsided mass, awkward gaze direction, and
   off-center focal weight; correct on the affected layer, not by flipping the finished master.
3. **Silhouette check:** on a temporary duplicate, apply `doc_filter_color { op: "desaturate" }` and
   preview at thumbnail scale; the subject and focal gesture must read in two or three value groups
   without internal line detail. Delete the temporary duplicate after review (snapshot first).
4. `doc_history` before/after comparison, then `doc_save` the `.kra` master before any
   `doc_render_export` delivery export.

## 8. Critique, selections, redo and naming

- **Critique loop:** thumbnail → values → composition → color → edges → top-3 fixes. Apply only
  those three, then preview again.
- **Selections:** `set_selection` takes `bounds`, `ellipse` or polygon `points` with `mode`
  `replace`/`add`/`subtract`/`intersect`; refine with `invert_selection`, `grow_selection`,
  `shrink_selection` or `feather_selection` (`radius` 1..500), then `clear_selection`.
- **Redo:** restore the `pre-undo` snapshot returned by `doc_history { action: "undo" }`.
- **Naming:** `sources/campaign_v01.kra` → `exports/campaign_v01.png`; ratio variant
  `campaign_v01-1080x1920.png`.

## Pre-delivery checklist

- Programmatic `doc_paint_ops` strokes/shapes/fills verified in preview; `set_brush` presets used
  for interactive GUI brush-engine passes where needed.
- Dedicated `03-flats` paint layer clean under `05-lineart`; Multiply separation intact.
- `04-shading` children have `inheritAlpha: true` and consistent light direction.
- Glow and grading live on `07-effects` as filter layers/masks; `.kra` master never flattened.
- Mirror balance and silhouette verified via preview; no unreviewed export shipped.
