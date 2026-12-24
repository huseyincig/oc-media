---
name: oc-gimp-masks-compositing
description: Build non-destructive GIMP 3.x layer masks, luminosity masks, product cutouts with knockout_color and edge de-fringing, and multi-layer composites with blend modes, opacity, and contact shadows through the oc-gimp MCP tools.
---

# GIMP Masks & Compositing

Use this skill whenever an image needs selective visibility, cutouts, luminosity-based tonal
masking, or multi-layer compositing in GIMP through `oc-gimp`. Start with
[GIMP Core](../oc-gimp-core/SKILL.md) for the five-stage loop, semantic layers, snapshots, and the
Windows GIMP 3.x truth table. Load [Color & Retouch](../oc-gimp-color-retouch/SKILL.md) for the
adjustments applied under a mask.

Tool names are bare MCP names; OpenCode prefixes them with `oc-gimp_`. All prose is in English;
on-canvas copy stays in the client's target language.

**Craft sources:** GIMP official tutorials on Layer Masks, Luminosity Masks, and GIMP Quickies, plus
the GIMP 3.x manual on layer masks, selections, and GEGL `gegl:color-to-alpha`.

## The core rule: mask, never erase

A layer mask is an 8-bit grayscale companion channel attached to a layer: **white reveals, black
hides, gray is partial alpha**. Editing the mask changes visibility without touching source pixels,
so every decision remains reversible (GIMP Layer Masks tutorial).

| `doc_mask_ops` op | Use |
| --- | --- |
| `add_mask` | Attach a mask initialized as `white`, `black`, `alpha`, `selection`, or `grayscale_copy` |
| `invert_mask` | Swap revealed and hidden regions without repainting |
| `feather_mask` | Soften mask transitions to avoid hard, digital cut edges |
| `levels_mask` | Tighten or open mask contrast (mask density control) |
| `apply_mask` | **Destructive:** bake the mask into layer alpha; snapshot first, use only on a copy |
| `remove_mask` | Discard the mask and restore full layer opacity; snapshot first |
| `knockout_color` | Remove a uniform background color via `gegl:color-to-alpha`; defaults `merge: true` (baked onto the layer), pass `merge: false` to keep a non-destructive GEGL filter |
| `luminosity_lights` / `luminosity_midtones` / `luminosity_darks` | Derive tonal-range masks from the image's luminance |

**`maskType` contract:** `doc_mask_ops` strictly validates `maskType` against
`white | black | alpha | selection | grayscale_copy` for `add_mask`. Use only those values; the
luminosity ops (`luminosity_lights`, `luminosity_midtones`, `luminosity_darks`) are separate op
kinds, not `maskType` strings.

**Mask initialization choices:**

- `white` — start fully visible, then paint black to hide unwanted areas (best for localized
  retouch and vignettes).
- `black` — start fully hidden, then paint white to reveal a specific subject or overlay.
- `alpha` — convert existing layer transparency to a mask so transparent edges become editable.
- `selection` / `mask_from_selection` — turn a `doc_selection_ops` selection into a feathered mask.
- `grayscale_copy` — copy a grayscale image's values into the mask for custom luminance control.

Paint and refine the mask using `doc_selection_ops` (`select_rect`, `select_ellipse`,
`select_by_color`, `select_contiguous`, `grow`, `shrink`, `feather`, `sharpen`, `fill_selection`,
`mask_from_selection`) combined with `feather_mask` and `levels_mask`. Verify with `doc_inspect`
that `hasMask: true` and that the source layer's pixel data is still intact in `doc_history`.

## Luminosity masks (self-feathered tonal adjustments)

Luminosity masks derive their shape from the image's own brightness instead of a hand-drawn
selection, so tonal adjustments feather naturally across highlight, midtone, and shadow transitions
(GIMP Luminosity Masks tutorial).

| Mask | Targets | Typical adjustment under mask |
| --- | --- | --- |
| `luminosity_lights` | Highlights (speculars, bright sky, light product faces) | Recover highlight detail with a gentle negative `exposure` or pulled `curves` |
| `luminosity_midtones` | Midtones (skin, main product surfaces, background field) | `color_balance`, `curves`, or `color_temperature` shifts without touching extremes |
| `luminosity_darks` | Shadows (dark fabric, deep background) | Lift shadows with `levels`/`curves` while protecting highlights |

Recipe:

1. Snapshot with `doc_history`, then `duplicate_layer` on the plate so the adjustment has its own
   layer under `02-artwork`.
2. Call `doc_mask_ops` with `luminosity_lights`, `luminosity_midtones`, or `luminosity_darks` on
   that duplicate (combine with `levels_mask` to tighten the tonal band if needed).
3. Apply `doc_color_grade` (`levels`, `curves`, `exposure`, `color_balance`) to the masked duplicate.
4. Stack multiple masked adjustment duplicates for lights/midtones/darks; set `opacity` with
   `doc_edit_batch { docId, ops: [{ kind: "set_layer_props", ... }] }` to dial intensity.
5. `doc_render_preview` full canvas plus 100% region zoom on high-contrast edges to check for
   halos, banding, or muddy transitions.

Avoid hard `levels_mask` clipping on the mask itself: an overly crisp tonal mask produces visible
transition rings that look worse than the original defect.

## Product cutouts and edge cleanup

For products on white or uniform studio backgrounds, prefer a mask over pixel erasure:

1. `duplicate_layer` the source; keep the original hidden below as a recovery plate.
2. Try `doc_mask_ops { op: "knockout_color" }` (`gegl:color-to-alpha`) to turn the uniform
   background transparent while preserving soft semi-transparent edge pixels. Tune the threshold
   rather than forcing a binary cut. `knockout_color` defaults `merge: true`, which bakes the
   filter onto the layer; pass `merge: false` to keep it as a non-destructive GEGL `DrawableFilter`
   that can be inspected or removed later via `doc_filter_ops`.
3. For complex or non-uniform backgrounds, build a selection with `doc_selection_ops`
   (`select_by_color`, `select_contiguous`, `select_rect`/`select_ellipse` for rough limits), then
   `grow`/`shrink`/`feather` and `mask_from_selection`.
4. **Edge de-fringing and choke:** remove color spill with `doc_color_grade` on a masked duplicate
   (desaturate or neutralize the fringe only), use `shrink` + `feather_mask` to choke a haloed
   edge inward, and `feather` modestly so the edge sits naturally on the new backdrop. Never apply
   heavy `sharpen` to the selection edge — it creates bright/dark outlines.
5. Inspect at **100% region zoom** in `doc_render_preview` against both the final background and a
   contrasting test backdrop; check for white mattes, dark fringes, and jagged stairs.
6. Export the cutout with `doc_export` and `flatten: false`: PNG, WebP, and TIFF preserve full
   alpha. `flatten: true` composites against white and discards transparency, so keep it off for
   transparent deliverables and never flatten the XCF master.

## Multi-layer compositing

- **Import and organize:** `doc_edit_batch` (`import_layer`, `add_layer`, `reorder_layer`,
  `set_layer_props`) places each element on the correct semantic layer:
  `01-background` (backdrop), `02-artwork` (products, shadows, overlays),
  `03-typography` (editable TextLayers), `04-accents` (highlights, badges).
- **Blend modes & opacity:** use `set_layer_props` to set `blendMode` and `opacity`. Use Multiply
  for contact shadows and texture integration, Screen/Soft Light sparingly for light glows, and
  Normal for faithful product color. Keep opacity editable rather than pre-blending pixels.
- **Contact shadows:** put a soft dark elliptical or offset silhouette shadow on its own layer
  **beneath** the product on `02-artwork` (duplicate product, darken via `curves`/`fill_layer`,
  offset and feather the mask, lower opacity). Match light direction across all objects; a tight
  low-opacity contact shadow plus a wider soft ambient shadow reads better than one heavy black
  blur. Never bake the shadow into the cutout.
- **Scrims for type legibility:** a masked dark gradient or low-opacity panel behind `03-typography`
  protects contrast without flattening the photograph.

Verify composition after each pass with `doc_inspect` (`layerCount`, `layers[].blendMode`,
`opacity`, `hasMask`, `visible`) and `doc_render_preview` full canvas + detail crops.

## Selection, transform, and fill helpers

Composite assembly also relies on `doc_selection_ops` and `doc_edit_batch` helpers alongside masks:

| Tool / `kind` | Parameters and use |
| --- | --- |
| `doc_selection_ops` `select_all` | Select the full canvas before a full-layer fill or gradient mask base |
| `doc_selection_ops` `select_none` | Drop the active selection (marching ants) without touching pixels — use this when you only want to deselect |
| `doc_selection_ops` `invert` | Invert the active selection so the area outside a subject receives the adjustment; distinct from `doc_mask_ops` `invert_mask`, which swaps revealed/hidden mask regions |
| `doc_selection_ops` `clear_selection` | **Destructive pixel clear:** runs `edit_clear` on the target drawable within the active selection, not just deselection; snapshot first and use on duplicates |
| `doc_edit_batch` `gradient_fill` | `fromColor`/`toColor`, `gradientType: "linear" \| "radial"`, `direction: "horizontal" \| "vertical" \| "diagonal"`; fill a layer or selection with a gradient for scrims, backdrops, and feathered composite transitions |
| `doc_edit_batch` `scale_layer` | `width`, `height`, optional `localOrigin`; resize a composited element or shadow layer without distorting the whole canvas |
| `doc_edit_batch` `rotate_layer` | `angle` (or `degrees`); rotate a duplicated element or its contact shadow to match the key light |
| `doc_edit_batch` `flip_layer` | `axis: "horizontal" \| "vertical"`; mirror a duplicate element |
| `doc_edit_batch` `trim_to_content` | Crops the whole image to its non-empty content bounds; snapshot before use and re-check UI safe margins after trimming |

## Failure modes and fixes

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| White halo around cutout | Unremoved matte or overly soft alpha | `knockout_color` tuning, `shrink` + modest `feather_mask`, de-fringe on duplicate |
| Visible rings after tonal mask | `levels_mask` clipped the luminosity mask too hard | Soften `feather_mask`, lower adjustment `opacity`, re-check at 100% |
| Source pixels permanently lost | Eraser used instead of a mask, or `apply_mask` on the original | Restore `doc_history` snapshot; work on `duplicate_layer` |
| Shadow looks pasted on | Shadow baked into product or mismatched light direction | Separate shadow layer, feather its mask, lower opacity, align with key light |
| Layer order surprises | Imported layers stacked above type | `reorder_layer` to restore `01-background` → `04-accents` paint order |

## Non-negotiable rules

1. Every selective edit uses a mask on a duplicate; never erase or `apply_mask` on source pixels.
2. `doc_history` snapshot before `apply_mask`, `remove_mask`, or any destructive bake.
3. Verify mask edges at 100% region zoom in `doc_render_preview` on both final and contrasting backdrops.
4. `doc_inspect` confirms `hasMask`, `blendMode`, and `opacity` before export; preserve the XCF master.
