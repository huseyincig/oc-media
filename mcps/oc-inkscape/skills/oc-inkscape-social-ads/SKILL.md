---
name: oc-inkscape-social-ads
description: Design platform-ready social posts, Stories, Reels covers, feed ads, thumbnails, and carousels in Inkscape with exact canvas presets, UI safe zones, 3-second mobile hierarchy, 60-30-10 color balance, multilingual copy checks, and clean layer exports for motion tools.
---

# Inkscape Social & Ad Formats

Use this skill for any social or paid-media visual built with the `oc-inkscape` MCP tools. Start
with [Inkscape Core](../oc-inkscape-core/SKILL.md) for the five-stage design loop, layer names,
and Windows Inkscape 1.4.x gotchas. Load
[Multilingual Typography](../oc-inkscape-typography/SKILL.md) for non-English copy and
[Visual Polish & Critique](../oc-inkscape-visual-polish/SKILL.md) for the review checklist.

Tool names are bare MCP names; OpenCode prefixes them with `oc-inkscape_`. Skill guidance stays in
English; all on-canvas copy is written in the client's target language.

## Exact presets and UI safe zones

Create each canvas with `doc_create` using exact pixel dimensions and a matching `viewBox`. Do not
approximate ratios or resize a finished layout by non-uniform scaling.

The default safe margin is **5% of each axis** (54px on 1080px social canvases), with
preset-specific overrides such as `facebook_feed_ad` 60px, `youtube_thumb` 64px, and `hd_16x9` 96px
(`logo_1024` provides a 1024x1024 square mark canvas with 51px safe margin); use **72-90px** when
the layout needs extra visual breathing room (and match the platform notes below).

| Format | Canvas (`width x height`) | Ratio | Safe-zone notes |
| --- | --- | --- | --- |
| Instagram Feed (portrait) | `1080x1350` | 4:5 | Default 54px safe margin; use 72-90px for extra visual breathing room and avoid edge-cropped text |
| Square Feed | `1080x1080` | 1:1 | Default 54px safe margin; use 72-90px for extra visual breathing room; safe for feed and profile grid |
| Instagram Story / Reels | `1080x1920` | 9:16 | **Static Story / Reels Cover Graphics:** top 250px, bottom 380px, right 140px, left 54px |
| Facebook Feed Ad | `1200x628` | 1.91:1 | Keep 60-80px margin; reserve room for platform ad copy below/aside |
| YouTube Thumbnail | `1280x720` | 16:9 | Keep 64px margin; keep the focal point away from the bottom-right duration stamp |

**Static 9:16 Story / Reels Cover Graphics (`1080x1920`) — UI overlay safe zone (mandatory):**

This is the conservative full-frame UI clearance for static art and headlines. It is **not** the
same standard as burned-in video captions (`ASS`/`SRT`), which use top 150px, bottom 260-320px,
right 180-240px, and left >= 96px (see `oc-voiceover-captions` and `oc-ffmpeg-production`).

- **Top 250px:** profile avatar, account name, progress bar, and close control.
- **Bottom 380px:** reply bar, share/send controls, caption area, and CTA overlays.
- **Right 140px:** vertical action rail (like, comment, share, rotate).
- **Left 54px:** default safe margin (72px used in the practical working box below for extra
  breathing room).
- Place the hero visual, headline, proof/subhead, and CTA pill inside the remaining live area
  (`x: 72..940`, `y: 270..1520` as a practical working box), and confirm with `doc_render_preview`
  using `safeZone: true`.

**Multi-slide carousels:** Keep one ratio and one grid across all slides. Carry a persistent visual
anchor (same logo corner, same headline baseline or color band, recurring motif) so the sequence
reads as one set. Vary the hero element per slide, and place any progress cue or swipe cue inside
the live area, never under platform chrome. Use `<use>` clones from a shared `<defs>` master for
the repeated brand elements so slides stay consistent.

## Thumb-stopping visual hierarchy (3-second mobile scan)

A phone user decides in roughly three seconds. Build one unambiguous reading order:

1. **Hero visual** — one clear focal point occupying the strongest value contrast; it earns the
   first glance.
2. **Headline** — short, highest type contrast, aligned to the grid; readable before any detail.
3. **Proof / subhead** — offer, benefit, social proof, or qualifier at a clearly smaller size.
4. **CTA pill** — single primary action, high-contrast fill, generous padding, no competing buttons.

Practical rules:

- One focal point per frame. If everything shouts, nothing is read.
- Use value and scale for hierarchy first, color second. Check the three-value block-in via
  `doc_render_preview` before polishing.
- Render a small-scale preview (roughly 320px wide equivalent, using `doc_render_preview` region
  zoom / scaled output where supported) and run the 3-second scan: hero -> headline -> proof -> CTA.
  If the order breaks at phone size, fix hierarchy before adding effects.
- On 9:16 and 4:5, stack type in short lines and keep text blocks away from the right action rail
  and bottom controls.

## 60-30-10 color balance

- **60% dominant:** background field, large surface, or quiet negative space.
- **30% supporting:** hero shapes, cards, photographic treatment, secondary surfaces.
- **10% accent:** CTA pill, highlight, badge, or key detail — reserved so it actually pulls the eye.

Verify contrast on the rendered preview, not just in the palette definition: at least **4.5:1** for
body/proof text and **3:1** for large display text. Use a scrim, darkened panel, or isolated quiet
zone when background imagery sits behind type. Remember the Windows Inkscape 1.4.x near-white
auto-dark backdrop caveat from the core skill when judging light-on-light designs.

## Minimum mobile font sizes

At `1080px`-wide canvases (scale proportionally on `1200x628` and `1280x720`):

| Role | Minimum size | Typical range |
| --- | --- | --- |
| Display headline | 64px | 64-96px |
| Proof / subhead | 32px | 32-44px |
| CTA pill label | 28px | 28-36px |
| Fine print / legal | 22px | 22-24px |

Never set meaningful copy below ~22-24px. Check actual rendered sizes with
`doc_inspect { docId, includeGeometry: true, checkFonts: true }` bounds and confirm legibility in
`doc_render_preview`. For German *Komposita*, Turkish diacritics, and width or glyph risks in any
language/script, follow `../oc-inkscape-typography/SKILL.md`.

## Safe-zone preview verification

Run this sequence before every delivery:

1. `doc_inspect { docId, includeGeometry: true, checkFonts: true }` (add `glyphSet` presets when
   applicable; verify any other script's real copy with `oc_fonts { action: "list", checkText }`)
   — verify canvas dimensions, four semantic layers (`01-background`, `02-artwork`,
   `03-typography`, `04-accents`), stable IDs, text nodes, object bounds, and glyph coverage. `includeGeometry: true`
   triggers Inkscape `--query-all` internally; `--query-all` is not a `doc_inspect` argument.
2. `doc_render_preview` with `safeZone: true` and `grid: true` — confirm no essential element
   crosses the top/bottom/right UI overlay zones or outer margins.
3. `doc_render_preview` with region zoom on headline, CTA, and any edge detail — check clipping,
   hyphenation, diacritics, and contrast.
4. Visually inspect the PNGs. Fix with `doc_edit_batch` and `doc_align_distribute` with explicit
   `mode` (`left`, `center_x`, `right`, `top`, `center_y`, `bottom`, `horizontal`, `vertical`),
   `relativeTo: "canvas" | "safe_zone" | "selection" | "target"`, and `targetIds` so background layers
   are never moved; then re-render.
5. Hide guide groups with `display: none`, then `doc_save` and `doc_history` before/after comparison;
   export final assets with `doc_export`.

## Multi-format adaptation without squishing

Adapt by recomposing, never by stretching:

- Derive each format from a shared master system (same palette, type scale, grid rhythm, `<defs>`
  motifs, and semantic layer names), then reposition and re-wrap for the new ratio.
- Keep uniform scaling only. Never apply non-uniform `scale()` to type, logos, or circular motifs.
- Re-run the safe-zone check per format: a 4:5 layout moved to 9:16 must respect the 250/380/140/54px
  static-story overlay zones, not simply center vertically.
- For carousels and campaign sets, compare rendered previews side by side to check visual unity
  and consistent CTA/logo placement.

## Layer-export prep for motion and video tools

Downstream motion tools (such as HyperFrames or FFmpeg compositing) work best with clean, aligned
transparent layers:

- Keep `01-background`, `02-artwork`, `03-typography`, and `04-accents` strictly separated; do not
  mix hero art and type in one layer. Set `display: none` on guide groups before export so guide
  strokes never leak into `layers_png` or other exports.
- Export all visible layers at the **exact** canvas size (`1080x1350`, `1080x1080`, `1080x1920`,
  `1200x628`, or `1280x720`) with `doc_export { profile: "layers_png", outputPath: "exports/<prefix>" }`.
  Files are named `<prefix>-<layerId>.png` using the layer ID (for example
  `exports/layer-01-background.png` with `outputPath: "exports/layer"`), so `outputPath` controls
  the output directory and filename prefix. Use transparent PNGs for foreground layers.
- Provide 2x exports (`profile: "social_png_2x"` or `dpi: 192`) when motion scaling or high-DPI
  playback needs headroom; check that filter regions and clip paths are not cut off at the canvas edge.
- For a clean web SVG, use `profile: "web_svg"` or `format: "plain-svg"` with `pruneDefs: true`;
  standard SVG gradients survive, while Inkscape editor metadata and unused defs are stripped.
- Keep an editable Inkscape SVG master with live text. Use `doc_export` with
  `profile: "print_pdf_text_to_paths"` or `textToPath: true` only on a dedicated export copy for
  print or font-risky client handoff; never destroy the live master.
- Avoid LPEs or filters that a downstream exporter rasterizes unpredictably; verify layer exports
  with `doc_render_preview` or by inspecting the exported images. When LPEs are safe for the target
  export, pass exact `doc_lpe` identifiers (`fillet_chamfer`, `mirror_symmetry`, `power_stroke`,
  `bend`, `envelope`, `offset`, `roughen`, `simplify`, `clone_original`, and the remaining kinds in
  `../oc-inkscape-visual-polish/SKILL.md`) after `doc_path_ops { op: "object_to_path" }`.
- Path cleanup helpers: `doc_path_ops` also supports `combine` (merge selected paths into one
  compound path), `break_apart` (split compound paths), and `fit_page_to_content` (fit the page to
  artwork bounds). Snapshot with `doc_history` first.
- **Campaign path example:** editable SVG masters in `projects/YYYY-MM-DD-slug/sources/`, layer
  exports and drafts in `projects/YYYY-MM-DD-slug/exports/`, and approved finals in
  `projects/YYYY-MM-DD-slug/deliverables/` (for example
  `projects/YYYY-MM-DD-slug/exports/social-01-03-typography.png`; legacy top-level `exports/` and
  `deliverables/` remain accepted for simple workspaces).

## Pre-delivery checklist

- Exact preset dimensions and `viewBox`; correct ratio with no non-uniform scaling.
- Default 5% per-axis safe margin, preset-specific margin, or 72-90px breathing room; for static 9:16
  Story / Reels Cover Graphics, top 250px / bottom 380px / right 140px / left 54px overlay zones
  clear of essential elements (distinct from burned-in video caption clearance).
- Hero -> headline -> proof -> CTA hierarchy survives the 3-second mobile scan.
- 60-30-10 color balance; contrast >= 4.5:1 body and >= 3:1 large text.
- Minimum mobile font sizes met; multilingual glyphs and long compounds verified.
- Semantic layers and IDs intact; guide groups set to `display: none`; `doc_history` before/after
  reviewed; exports visually checked.
