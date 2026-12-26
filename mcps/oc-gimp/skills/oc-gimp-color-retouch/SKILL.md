---
name: oc-gimp-color-retouch
description: Apply histogram-first color and tone work in GIMP 3.x through the oc-gimp MCP tools, including non-destructive Levels, Curves and Exposure tone mapping, white balance and cast correction, copy-layer retouch, luminosity-only smart sharpening, B&W conversion craft, and GEGL NDE filter-stack management.
---

# GIMP Color & Retouch

Use this skill for tonal correction, color grading, retouching, sharpening, or black-and-white
conversion in GIMP through `oc-gimp`. Start with [GIMP Core](../oc-gimp-core/SKILL.md) for the
five-stage loop, semantic layers, snapshots, and Windows GIMP 3.x specifics. Load
[Masks & Compositing](../oc-gimp-masks-compositing/SKILL.md) for luminosity masks and cutout
cleanup, and [Export & Critique](../oc-gimp-export-critique/SKILL.md) for the final review loop.

Tool names are bare MCP names; OpenCode prefixes them with `oc-gimp_`. All prose is in English;
on-canvas copy stays in the client's target language.

**Craft sources:** Official GIMP tutorials for Basic Color Curves, Tone Mapping with Exposure,
Smart Sharpening, Luminosity Masks, and GIMP Quickies, plus the GIMP 3.x manual on color tools and
GEGL non-destructive filters.

## Histogram-first workflow

Never grade by eye from a thumbnail. Establish the numeric baseline before any adjustment:

1. `doc_inspect` — note `width`, `height`, `dpiX`/`dpiY`, `baseType`, and `precision` (8-bit vs
   higher precision affects how far shadows and highlights can be pushed without banding).
2. `doc_render_preview` — read the returned PNG diagnostics: `clippedHighlightsRatio`,
   `clippedShadowsRatio`, `meanLuma`, `nearWhiteRatio`, `transparentRatio`, and `allBlank`.
3. Decide the goal from the numbers: recover shadow detail, protect highlight roll-off, neutralize a
   cast, or separate subject from background. Record baseline ratios for before/after comparison.
4. After each adjustment, re-render and compare the same diagnostics plus the visual PNG. Clipping
   must not increase in the channel you are trying to protect.

| Diagnostic | Reading | Typical response |
| --- | --- | --- |
| High `clippedShadowsRatio` | Crushed blacks, lost shadow detail | Lift with `curves`/`levels` black point or `exposure`, ideally under `luminosity_darks` |
| High `clippedHighlightsRatio` | Blown highlights, no roll-off | Pull highlights with `curves`/`exposure`, ideally under `luminosity_lights` |
| High `meanLuma` with near-white `nearWhiteRatio` | Overexposed or pale plate | Lower exposure gently; check for an unintended white background |
| `allBlank: true` | Empty or unrendered image | Fix document/canvas or layer visibility before grading |

## Non-destructive tone mapping (Levels, Curves, Exposure)

`doc_color_grade` exposes `levels`, `curves`, `exposure`, `brightness_contrast`,
`stretch_contrast`, `hue_saturation`, `color_balance`, `color_temperature`, `desaturate`,
`auto_white_balance`, and `invert`.

By default (`merge: false`), GEGL-backed ops — `levels`, `exposure`, `brightness_contrast`,
`hue_saturation`, `color_balance`, `color_temperature`, `desaturate`, `stretch_contrast`, and
`invert` — attach a non-destructive `DrawableFilter` to the target layer (visible in
`doc_inspect` as `layers[].filters`). `curves` and `auto_white_balance` apply directly to the
target layer's pixels, so duplicate the layer or rely on the automatic pre-mutation
`doc_history` snapshot first. Pass `merge: true` on GEGL-backed ops to bake the filter into pixels.
Grade results report `filtered: true` when a non-destructive filter was attached. Any direct pixel
path (including a failed filter falling back) reports `destructive: true` with `fallbackReason`;
read it, and `doc_history` restore if a non-destructive edit was required. A zero-value
`color_balance` is a no-op (`noop: true`, `filtered: false`).

Grade units (out-of-range values are clamped):

| Op | Values |
| --- | --- |
| `levels` | `lowInput`, `highInput`, `lowOutput`, `highOutput` in 0–255 (or 0–1); `gamma` 0.1–10 |
| `hue_saturation` | `hue` -180..180 (degrees); `saturation`, `lightness` -100..100 |
| `color_balance` | `shadows` / `midtones` / `highlights`: `{ cyanRed, magentaGreen, yellowBlue }`, each -100..100 |

These are tool units. `doc_filter_ops { op: "edit_filter" }` takes the filter's own units instead
(for example `gimp:hue-saturation` and `gimp:color-balance` use -1..1).

Sample critical colors (skin, neutral gray, brand swatches) with
`doc_inspect { samples: [{ x, y, radius?, layer? }] }`; it returns sRGB `rgba` (0–255) and `hex`
plus the image `colorProfile`, without modifying the document.

Follow the Basic Color Curves and Tone Mapping with Exposure tutorials:

- **Work on a duplicate or NDE filter, never the original plate:** `duplicate_layer` (or
  `doc_filter_ops { op: "add_filter" }`) and `doc_history` snapshot first. Keep adjustments stacked
  and individually toggleable.
- **Curves:** a restrained S-curve adds midtone contrast while leaving the endpoints anchored;
  lift the low end slightly for shadow recovery instead of pushing the black point up into clipping.
  For backlit subjects, pull the upper quarter of the curve down to restore highlight gradation.
- **Levels:** set input black and white points from the histogram edges (not blindly at 0/255),
  then use the middle gamma slider for overall brightness. `stretch_contrast` is a quick starting
  point only, not a final grade.
- **Exposure:** use `exposure` for global stops of light and `brightness_contrast` for fine
  contrast trim; prefer small increments with `doc_render_preview` between passes so highlights
  never blow out while shadows are lifted.
- **Localize with luminosity masks:** `luminosity_lights`, `luminosity_midtones`, and
  `luminosity_darks` from `doc_mask_ops` self-feather the adjustment across tonal transitions, so
  shadow lifting does not wash out highlights. See
  [Masks & Compositing](../oc-gimp-masks-compositing/SKILL.md).
- **Order matters:** cast/white balance first, then tonal recovery, then local contrast, then final
  sharpening at delivery size.

## Color Balance and white balance cast correction

- Set a neutral reference from a known white/gray object in the scene, or use
  `auto_white_balance` as a first pass and refine manually with `color_temperature` and
  `color_balance`.
- Correct casts across `color_balance` shadows, midtones, and highlights separately: a warm key
  light and cool fill often need opposite corrections in different tonal ranges.
- Use `hue_saturation` to nudge a single out-of-range hue (for example green cast in skin) without
  shifting the whole palette. Avoid global over-saturation; check skin neutrals against a gray card.
- Verify with `doc_render_preview` on the full canvas and a 100% crop of a neutral area; compare
  `meanLuma` and clipping ratios against the pre-grade baseline.

## Copy-layer retouch discipline

- **`duplicate_layer` before every retouch pass** (healing, clone, blemish cleanup, edge
  de-fringing); give the copy a descriptive name and keep the untouched source plate hidden below.
- Use `doc_selection_ops` (`select_rect`, `select_ellipse`, `feather`) to isolate a local work area
  and `doc_mask_ops` to blend the retouch copy into the original non-destructively.
- Toggle layer visibility and use `doc_history` snapshots for before/after review; restore a
  snapshot if the retouch introduces obvious repeats, smears, or texture loss.
- Never retouch on the flattened export, and never bake retouch into `01-background` until final
  handoff on a dedicated copy.

## Luminosity-only `smart_sharpen`

Following the GIMP Smart Sharpening tutorial, sharpen **luminance only** so detail returns without
amplifying color noise, chroma fringes, or sky grain:

1. Snapshot with `doc_history` and `duplicate_layer` the image (or add a sharpening NDE filter).
2. Run `doc_filter_ops { op: "smart_sharpen" }` on the duplicate at restrained radius/amount.
3. Restrict the effect to luminance: mask the duplicate with `luminosity_midtones` /
   `luminosity_lights` (or lower its `opacity` via `set_layer_props`), so flat sky and deep shadow
   noise stay untouched while edges and texture gain definition.
4. Apply at **delivery size as the last step** (see resize-and-sharpen-last in
   [Export & Critique](../oc-gimp-export-critique/SKILL.md)). Never stack repeated sharpen passes.
5. Inspect a **100% region zoom** `doc_render_preview` on fine detail, high-contrast edges, and
   smooth sky; look for halos, ringing, and speckled chroma before accepting.

## Black-and-white conversion craft

A one-click `desaturate` rarely produces a strong monochrome image because color channels convert
to similar gray values:

1. `duplicate_layer` and snapshot; keep the color plate hidden beneath.
2. Use `doc_color_grade { op: "desaturate" }` only as a neutral base, then rebuild tonal separation
   with `curves` and `levels` on the duplicate, or with `color_balance` on a masked copy to darken
   skies and lighten skin/subject tones.
3. Combine with `luminosity_lights` / `luminosity_darks` masks (`doc_mask_ops`) to control highlight
   roll-off and shadow depth locally without crushing blacks.
4. Check `clippedHighlightsRatio` and `clippedShadowsRatio` in `doc_render_preview`, and judge the
   three-value separation (dark / mid / light) at full canvas plus 100% detail crop.

## GEGL NDE filter stack management (`doc_filter_ops`)

GIMP 3.x attaches **non-destructive `DrawableFilter`s** to layers. Manage them through
`doc_filter_ops`:

| Op | Purpose |
| --- | --- |
| `list_filters` | Read-only (no snapshot, no save): `index`, `name`, `operation`, `visible`, `opacity`, `props` |
| `add_filter` | Append a GEGL operation non-destructively |
| `edit_filter` | Change `props`, `opacity` (0–1), or `visible` in place; stack size and order are kept |
| `remove_filter` | Drop a filter that causes artifacts or is no longer needed |
| `merge_filters` | **Destructive:** bake the stack into pixels; snapshot first and only on a copy |
| `smart_sharpen` | Luminance-focused detail recovery |

- `doc_inspect` reports `layers[].filters` (`name`, `operation`, `visible`) so you can verify stack
  order; toggle individual filters with `edit_filter { visible }` before exporting.
- **Iterate, do not stack:** `list_filters` → `edit_filter { layer, index, props }` →
  `doc_render_preview` → repeat until right. Never add a second filter to correct the first.
  Select by `index` (or a unique `filterName`; duplicate names require `index`).
- **Text and masked layers:** keep effects non-destructive (do not `merge_filters` or
  `apply_mask`). If a drop shadow or blur is clipped at the layer bounds, pad by wrapping the layer
  in a layer group in desktop GIMP (`doc_open_in_gimp`; no tool creates groups) and apply the
  filter to the group by name. Confirm the result in a preview.
- Keep filters live in the XCF master; call `merge_filters` only on a handoff copy when a
  downstream consumer cannot read GIMP 3.x NDE filters.
- Verify after each `add_filter` with `doc_render_preview`; a filter that produces halos, banding,
  or unexpected color shifts should be removed rather than compensated with more filters.

## Supporting transform, gradient, and selection ops

Beyond grading ops, `doc_edit_batch` and `doc_selection_ops` expose the geometry and selection
helpers used during retouch setups:

| Tool / `kind` | Parameters and use |
| --- | --- |
| `doc_edit_batch` `gradient_fill` | `fromColor`/`toColor`, `gradientType: "linear" \| "radial"`, `direction: "horizontal" \| "vertical" \| "diagonal"`; fills the target layer (or active selection) with a two-color gradient — useful for neutral test backdrops, masking scrims, and smooth tonal fields |
| `doc_edit_batch` `scale_layer` | `width`, `height`, optional `localOrigin`; resize a duplicated layer to match a plate before retouch blending |
| `doc_edit_batch` `rotate_layer` | `angle` (or `degrees`); rotate a duplicated layer, snapshot first |
| `doc_edit_batch` `flip_layer` | `axis: "horizontal" \| "vertical"`; mirror a duplicate when aligning symmetrical texture or lighting references |
| `doc_edit_batch` `trim_to_content` | Crops the whole image to its non-empty content bounds; snapshot first and verify safe margins afterward |
| `doc_selection_ops` `select_all` / `select_none` / `invert` | Select the whole canvas, drop the selection, or invert the active selection before applying a localized grade or retouch |
| `doc_selection_ops` `clear_selection` | **Clears the target drawable's pixels** (`edit_clear`, within any active selection), not merely the selection outline; use `select_none` to drop the selection, and snapshot before `clear_selection` |

## Non-negotiable rules

1. Histogram and `doc_render_preview` diagnostics before and after every grade.
2. Duplicate layers, masks, and NDE filters — never grade or retouch on source pixels.
3. Recover shadows without raising `clippedHighlightsRatio`; localize lifts with luminosity masks.
4. Sharpen luminance only, at delivery size, and verify at 100% zoom.
5. `doc_history` snapshots before `merge_filters` or any destructive bake; preserve the XCF master.
