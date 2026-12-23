---
name: oc-krita-concept-art
description: Explore visual ideas quickly in Krita 5.x through the oc-krita MCP server with value-first speedpaint thumbnails, 3-value silhouette and focal composition studies, key/fill/rim lighting and mood exploration, variation and turnaround sheets, and storyboard thumbnails with snapshot-driven iteration.
---

# Krita Concept Art

Use this skill for rapid visual exploration, composition and lighting studies, design variations,
character/environment turnarounds, and storyboard thumbnails in Krita through `oc-krita`. Start with
[Krita Core](../oc-krita-core/SKILL.md) for preflight, the five-stage loop, semantic layers,
snapshot undo, and missing-app/bridge setup. Load
[Illustration & Painting](../oc-krita-illustration-painting/SKILL.md) when a chosen direction moves
into finished painting, and [Animation & Color](../oc-krita-animation-color/SKILL.md) for timeline
and color-space work.

**Naming convention:** Tool names are bare MCP names; OpenCode prefixes them with `oc-krita_`.
**Language rule:** Prose is in English; on-canvas annotations stay in the client's target language.
**Craft sources:** Official Krita 5.x manual (`https://docs.krita.org`) — Basic Concepts, General
Concepts/Colors, Flat Coloring, Clipping/Alpha Inheritance, and Animation.

## Exploration principles

- **Value before color, color before detail.** A thumbnail that fails in grayscale will not be saved
  by rendering or texture.
- **Time-box each pass.** Keep speedpaint thumbnails small and fast so multiple directions can be
  compared in one session; avoid polish loops during exploration.
- **Snapshot every branch.** Direct pixel writes bypass Krita native undo, so call `doc_history`
  before each variation or lighting pass and use `doc_history` to compare alternatives side by side.
- **Never close documents programmatically** (upstream Qt timer crash); avoid repeated destructive
  direct transforms in one Krita process.

## 1. Value-first speedpaint thumbnails

1. `doc_create` with a compact `custom` canvas (for example 600 x 400 or 480 x 854 matching the
   target aspect ratio) or work on a dedicated thumbnail document; use RGBA U8 for fast iterations.
2. On `01-background`, set a neutral mid-value field with `doc_paint_ops { op: "gradient_fill" }` or
   `flood_fill`, then block the primary masses on `03-flats` using 2-4 broad programmatic
   `paint_stroke` passes (or interactive GUI presets; see
   [Illustration & Painting](../oc-krita-illustration-painting/SKILL.md)).
3. Ignore lineart, texture, and typography at this stage; judge the value read in a
   `doc_render_export { mode: "preview" }` at thumbnail scale.
4. Snapshot the accepted direction with `doc_history`, then branch to the next thumbnail variation.

## 2. 3-value silhouette & focal composition studies

Reduce the scene to **dark / mid / light** before introducing hue:

| Value group | Role | Layer |
| --- | --- | --- |
| Dark | Silhouette, foreground framing, contact shadow | `03-flats` dark pass |
| Mid | Supporting forms, secondary masses, environment | `01-background` / `03-flats` mid pass |
| Light | Focal accent, lit plane, negative-space breathing room | `04-shading` light child or `03-flats` highlight |

- Place the focal point on a deliberate hierarchy: primary silhouette reads first, secondary shapes
  point toward it, and light value is reserved for the area that must attract the eye.
- Preview at small scale with `doc_render_export { mode: "preview" }`; if the subject or focal
  gesture collapses, correct value grouping before adding any color.
- For silhouette clarity, temporarily apply `doc_filter_color { op: "desaturate" }` on a duplicate
  and compare; restore from `doc_history` or discard the duplicate after review.
- Check rule-of-thirds / golden-path balance and edge contact with the frame; adjust via
  `doc_layer_ops { op: "reorder_layer" }` or new strokes rather than non-uniform scaling.

## 3. Lighting & mood exploration

Keep key, fill, and rim light physically and graphically separated on layers so each mood can be
tested without repainting the whole image:

1. Create `04-shading` as a group layer with `doc_layer_ops { op: "add_group_layer" }` and add child
   layers `key-light`, `fill-light`, `rim-light`, and `ambient-shadow` with `inheritAlpha: true`
   (Alpha Inheritance clips them to the underlying mass).
2. Paint the **key light** on its own `Screen`/`Normal` child with the dominant direction and warm or
   cool temperature; paint **fill** at low opacity on a separate child so shadow planes retain
   readable form; reserve **rim light** for a thin high-contrast edge that separates silhouette from
   background.
3. Test mood variants with `doc_filter_color { op: "color_balance" }`, `hsv_adjustment`, `curves`,
   or `levels` on `07-effects` filter layers or a duplicate; snapshot before each variant and compare
   previews via `doc_history`.
4. Keep one light direction per study; check `clippedHighlightsRatio` and `clippedShadowsRatio` in
   preview diagnostics so mood grading does not crush blacks or blow out the focal light.

## 4. Variation & turnaround sheets

1. `doc_create` a wide sheet (for example `hd_16x9` 1920 x 1080 or an explicit multi-column `custom`
   canvas) and define a consistent ground line, eye line, and scale grid on a clearly named guide
   layer; lower its opacity via `doc_layer_ops { op: "set_layer_props" }`.
2. Build each angle or design variation on its own named group or paint layer (`add_group_layer` /
   `add_paint_layer`) so alternatives can be reordered, hidden, or compared without merging.
3. Keep proportions locked across views: reuse the same silhouette proportions, landmark spacing,
   and palette; use `doc_paint_ops { op: "set_selection" }` to constrain edits to a single cell and
   `clear_selection` when done.
4. Add short target-language annotations only on `06-vector-text` via
   `doc_vector_text { op: "addShapesFromSvg" }`; see
   [Vector & Text](../oc-krita-vector-text/SKILL.md) for glyph verification.
5. `doc_render_export { mode: "preview" }` full sheet plus cell crops to check alignment, consistent
   scale, and legible annotations before `doc_save`.

## 5. Storyboard thumbnails & animatics

1. For static boards, lay out sequential panels on a `hd_16x9` or custom sheet, one panel per named
   layer/group, with clear camera framing, silhouette read, and directional arrows or target-language
   caption notes on `06-vector-text`.
2. For a timed beat test, `doc_create` with preset `anim_1080p_12fps` (1920 x 1080, 72 DPI,
   `fps: 12`), then use `doc_animation_ops`: `configure_timeline` for the shot range,
   `set_current_frame`, `add_blank_frame` for new beats, `duplicate_frame` + targeted edits for
   holds, and `toggle_onion_skin` to check continuity between poses.
3. Use `export_frame_sequence` or `doc_render_export` with profile `animation_frames_png` for
   numbered PNG handoff; see [Animation & Color](../oc-krita-animation-color/SKILL.md).

## Concept-art QA checklist

- Value read holds at thumbnail size and in grayscale; 3-value silhouette separates focal point.
- Key / fill / rim are on distinct layers with one consistent light direction per study.
- Variations and turnarounds share locked proportions, ground line, and palette.
- Every branch has a `doc_history` snapshot; alternatives compared in preview, not from tool args.
- Approved direction saved as an editable `.kra` master before moving to finished painting.
