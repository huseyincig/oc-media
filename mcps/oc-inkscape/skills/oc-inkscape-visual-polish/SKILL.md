---
name: oc-inkscape-visual-polish
description: Turn flat Inkscape vector drafts into studio-finished vector work using the Elements of Design, gradients, layered shadows, inner shadow and glow, glassmorphism, clipPath, mask, pattern and use backgrounds, markers, DOM Live Path Effects, and a structured visual critique checklist on every preview.
---

# Inkscape Visual Polish & Critique

Use this skill after the layout, hierarchy, and type are sound, to give an Inkscape SVG studio
finish through the `oc-inkscape` MCP tools. Start with
[Inkscape Core](../oc-inkscape-core/SKILL.md) for the five-stage loop, layer discipline, and
Windows Inkscape 1.4.x truth table. Load
[Social & Ad Formats](../oc-inkscape-social-ads/SKILL.md),
[Logo & Brand Marks](../oc-inkscape-logo-brand/SKILL.md), or
[Multilingual Typography](../oc-inkscape-typography/SKILL.md) for domain-specific rules.

Tool names are bare MCP names; OpenCode prefixes them with `oc-inkscape_`. This skill's prose is
in English; on-canvas copy stays in the client's target language.

## Elements of Design come before effects

Inkscape's craft resources (including the Beginners' Guide "Elements of Design") put structure
ahead of decoration. Confirm these five before adding a single gradient:

| Element | What to establish |
| --- | --- |
| **Focal point** | One dominant element that wins the first glance |
| **Value** | Clear dark / mid / light separation; a three-value preview reads correctly |
| **Contrast** | Scale, color, and value contrast that protect the message |
| **Space** | Intentional negative space and breathing room around focal elements and type |
| **Balance & unity** | Consistent grid, palette, type scale, and motif language across the set |

If the three-value block-in fails, fix composition first. Effects amplify hierarchy; they cannot
repair a weak one.

## Practical recipes (`doc_edit_batch` & `doc_lpe`)

Apply one recipe at a time, then `doc_render_preview` and inspect the PNG. Define reusable
resources in `<defs>` so `doc_inspect` and later edits stay clean.

### Multi-stop linear and radial gradients

- Define `<linearGradient>` or `<radialGradient>` in `<defs>` via `doc_edit_batch`; prefer
  `gradientUnits="userSpaceOnUse"` so geometry stays predictable when objects move or resize.
- Use 2-3 stops from a related hue/value ramp. Avoid mixing directly complementary colors
  (for example saturated blue to orange) with a single midpoint — the interpolation turns muddy
  gray. Insert an intentional intermediate stop with a chosen hue instead.
- Keep at least one strong value step so the gradient preserves contrast with overlaid text.

### Layered soft drop shadows, inner shadow, and subtle glow

- Build `<filter>` definitions in `<defs>` with `feGaussianBlur`, `feOffset`, `feFlood`, and
  `feComposite`. Expand the filter region (`x="-25%" y="-25%" width="150%" height="150%"` or
  wider) so shadows and glows are never clipped at the bounding box.
- **Drop shadow:** layered soft shadow (a tight low-opacity contact shadow plus a wider, softer
  ambient shadow) reads more naturally than one heavy black blur. Keep light direction consistent
  across all elements.
- **Inner shadow:** flood the shadow color, composite it to `SourceAlpha` (`operator="in"`),
  offset/blur inward, and composite inside the source (`operator="in"`). Use for recessed cards,
  inset badges, and pressed buttons.
- **Glow:** blur a bright duplicate and composite behind the source at low opacity; reserve for
  focal accents, never body text.
- Filters rasterize on export: verify `doc_render_preview` at final resolution and check PDF/PNG
  output for banding or clipped filter regions.

### Glassmorphism / frosted card accents

- Use a translucent fill (`fill-opacity` about `0.12-0.25`), a thin light top/left edge stroke,
  and a soft drop shadow. Inkscape SVG has no true CSS `backdrop-filter`, so simulate frosting with
  a clipped, softly blurred copy of the background inside the card.
- Keep the background behind the card low-contrast so overlaid type still meets >= 4.5:1 body /
  >= 3:1 large-text contrast. Use restraint: one or two frosted elements per composition.

### `<clipPath>` — hard framing

- Frame photos, gradients, or abstract shapes inside geometric silhouettes or bold display letters
  with `clip-path="url(#...)"` on `02-artwork` objects. Keep the clipped source editable beneath
  the clip definition in `<defs>`.
- Use `doc_edit_batch` to adjust both the clip geometry and the framed content together; verify
  alignment with `doc_render_preview` (`grid: true` and region zoom).

### `<mask>` — soft fades

- Use a luminance `<mask>` containing a white-to-black `<linearGradient>` for soft edge fades,
  vignettes, and text-safe scrims. Remember: white reveals, black hides; gray is partial alpha.
- Choose `<clipPath>` for crisp edges and `<mask>` for feathered transitions. Verify fade endpoints
  so important type is never half-faded.

### `<pattern>` and `<use>` tiled abstract backgrounds

- Define a small vector tile in `<defs>` and reference it with `<pattern patternUnits="userSpaceOnUse">`;
  combine with `<use href="#motif">` clones for larger repeated accents.
- Keep tile contrast low (subtle texture, not a competing focal point) and align tile period to the
  layout grid. Vary density or add a quiet zone behind copy to protect legibility.

### `<marker>` arrows and accents

- Define `<marker>` in `<defs>` with explicit `markerWidth`, `markerHeight`, `refX`, `refY`, and
  `orient="auto"`. Size in `strokeWidth` units or user units deliberately, and set explicit colors
  rather than relying on `context-stroke` support differences between Inkscape and target viewers.
- Verify arrow orientation, tip alignment, and scale in `doc_render_preview`.

### Real DOM Live Path Effects via `doc_lpe`

Live Path Effects (LPEs) are stored as `inkscape:path-effect` definitions in `<defs>` and stay
non-destructive in an Inkscape SVG master. Apply them via
`doc_lpe { docId, targetId, lpe: "<kind>", action: "apply" | "update" | "remove", params: { ... } }`:

The `lpe` argument accepts these **exact MCP identifiers** (pass the identifier, not the Inkscape
UI label):

| `lpe` identifier | Practical use (Inkscape UI name where different) |
| --- | --- |
| `fillet_chamfer` | Corners / Fillet-Chamfer: rounded or chamfered corners on cards and badges without redrawing geometry |
| `mirror_symmetry` | Axis-symmetric ornaments, emblems, and abstract flourishes |
| `power_stroke` | Powerstroke / Taper Stroke: variable-width calligraphic or tapered strokes (`start_offset` / `end_offset` defaults 0) |
| `bend` | Bend Path: curved ribbons, arcs, and badges along a parametric bend path |
| `envelope` | Perspective / Envelope: warp artwork or type into a quadrilateral / perspective frame |
| `offset` | Parallel contour / outlined silhouette for layered accents (`offset` default 4 px) |
| `roughen` | Subtle hand-drawn or organic edge; keep amplitude low for studio polish (`roughness` 1, `iterations` 2 defaults) |
| `simplify` | Reduce excess path nodes non-destructively; compare before/after with `doc_history` |
| `clone_original` | Link a clone of the original path as an LPE-driven duplicate |
| `spiro` | Spirograph-style parametric curve ornaments |
| `sketch` | Sketchy, hand-drawn stroke variation |
| `tiling` | Repeat a tile across the path geometry |
| `attach_path` | Attach a path to another path's anchor / tangent |
| `fill_between_strokes` | Fill the region enclosed between two strokes |
| `rotate_copies` | Radial rotated copies of the target path |
| `pattern_along_path` | Repeat a pattern motif along the target path |
| `ruler` | Parametric measurement marks along a path |
| `measure_segments` | Segment-length measurement annotation |

Common Inkscape UI LPE names map to MCP identifiers as follows: Corners → `fillet_chamfer`,
Powerstroke / Taper Stroke → `power_stroke`, Bend Path → `bend`, Perspective / Envelope →
`envelope`.

- `action` accepts only `"apply"`, `"update"`, or `"remove"` (there is no `"bake"` action).
  `update` merges new `params` over existing `<inkscape:path-effect>` attributes; `remove` detaches
  the effect from the target and deletes its `<defs>` definition only when no other element
  references it. Use `doc_path_ops { op: "object_to_path" }` on a copy to bake flat geometry.
- LPE targets must be `<path>` elements: run `doc_path_ops { op: "object_to_path" }` on shapes
  first. Keep a `doc_history` snapshot before applying or removing LPEs, and before boolean ops.
- Verify each LPE with `doc_inspect { docId, includeGeometry: true, checkFonts: true }` and
  `doc_render_preview`; remove it via `doc_lpe` if it produces artifacts, unexpected node counts,
  or export mismatches.
- Plain SVG (`format: "plain-svg"` with `pruneDefs: true`, or `profile: "web_svg"`) or third-party
  viewers may not preserve live LPEs: keep an Inkscape SVG master and verify exported files
  explicitly.

## Structured Visual Critique Checklist

Execute this checklist on **every** `doc_render_preview` pass and record concrete fixes:

1. **Grid alignment** — render with `grid: true`; check margins, columns, spacing rhythm, and
   consistent object placement across the set. Flag off-grid drift corrected only by eye.
2. **Baseline alignment** — verify type baselines, cap-height/x-height alignment, and optical
   alignment of icons and badges against adjacent text.
3. **Contrast ratio** — confirm >= **4.5:1** for body/proof copy and >= **3:1** for large display
   text (roughly >= 24px bold or >= 32px regular). Check numerical contrast, not just visual
   impression; remember the Windows 1.4.x auto-dark backdrop on near-white previews.
4. **Breathing room** — check negative space around the focal point and text blocks, plus required
   platform safe zones: default 5% of each axis (54px on 1080px social canvases, with preset-specific
   overrides such as `facebook_feed_ad` 60px, `youtube_thumb` 64px, `hd_16x9` 96px; optionally
   72-90px for extra breathing room) and Static 9:16 Story / Reels Cover Graphics UI overlay zones
   of top 250px, bottom 380px, right 140px, left 54px (see
   `../oc-inkscape-social-ads/SKILL.md`). Confirm guide groups are set to `display: none` before export.
5. **Clipping / overlap** — inspect filter regions, `<clipPath>` and `<mask>` edges, text overflow,
   off-canvas objects, and unintended overlaps between layers. Use region zoom on every edge.
6. **White-on-white visibility** — render light/white elements against an explicit contrasting test
   backdrop when the canvas is near-white; never assume a pale preview proves visibility.
7. **Before/after snapshot review** — call `doc_history` to compare the previous and current
   snapshots. Confirm each polish pass improved hierarchy and clarity instead of adding noise;
   restore when a change regressed the design.

## Polish pass workflow

1. `doc_inspect { docId, includeGeometry: true, checkFonts: true }` (plus `glyphSet` presets when
   matching; use `oc_fonts { action: "list", checkText: "<real copy>" }` for any other script) to
   confirm layers, IDs, bounds, and text/glyph health (`includeGeometry: true` triggers Inkscape
   `--query-all` internally; `--query-all` is not a `doc_inspect` argument).
2. `doc_render_preview` (full canvas + `grid: true` + region zoom crops) and visually inspect PNGs.
3. Run the 7-point checklist; write down the top defects in priority order.
4. Apply **one** targeted improvement via `doc_edit_batch` or `doc_lpe`.
5. Re-render and re-check; repeat until no checklist item fails. Avoid stacking effects.
6. Set `display: none` on guide groups, then `doc_save` (repeat saves to the session-owned
   `savedPath` need no `overwrite: true`; other existing files require `overwrite: true`), compare
   with `doc_history`, and call `doc_export` with the appropriate profile (`social_png_2x`,
   `web_svg`, `print_pdf_text_to_paths`, `icon_pack`, `layers_png`) or explicit `format`/`textToPath`,
   and verify the exported files. For campaign work, save editable SVG masters under
   `projects/YYYY-MM-DD-slug/sources/`, drafts and layer exports under
   `projects/YYYY-MM-DD-slug/exports/`, and approved finals under
   `projects/YYYY-MM-DD-slug/deliverables/`.

When cleaning path geometry during polish, `doc_path_ops` also supports `combine` (join selected
paths into one compound path), `break_apart` (split a compound path into individual paths), and
`fit_page_to_content` (resize the page to the artwork bounds). Snapshot with `doc_history` first and
verify bounds with `doc_inspect { includeGeometry: true }`.

## Common polish failures and fixes

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Muddy gray gradient midpoint | Complementary stops interpolated directly | Add a hue-consistent intermediate stop or narrow the hue span |
| Shadow or glow cut off | Default filter region too small | Expand filter `x/y/width/height` in `<defs>` |
| Plain SVG loses gradients | Standard SVG gradients survive `format: "plain-svg"` with `pruneDefs: true` (or `profile: "web_svg"`); only Inkscape editor metadata, unused defs and live LPEs are stripped | Use `web_svg` for clean web graphics; keep the Inkscape SVG master when live LPEs must stay editable; verify via `doc_render_preview` |
| Text illegible over texture | Low contrast, busy tile, or half-faded mask | Add scrim/quiet zone, lower tile contrast, adjust mask gradient |
| Element looks centered but isn't | Mathematical vs optical centering | Nudge optically using `grid: true` preview and `doc_align_distribute` with explicit `mode`, `relativeTo`, and `targetIds` |

## Non-negotiable rules

1. Elements of Design first, effects second.
2. One recipe per pass, `doc_render_preview` + visual PNG inspection after every pass.
3. Full 7-point checklist on every preview; `doc_history` before/after before export.
4. Explicit contrasting backdrop when checking white-on-white or near-white work.
