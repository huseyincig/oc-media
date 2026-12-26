---
name: oc-art-direction-design
description: Translate a creative concept into a cohesive visual territory, layouts, photo treatments, and platform-ready assets with clear hierarchy, original reference adaptation, and practical export checks.
---

# Art Direction and Design Method

Use this method to define visual direction and produce designed assets that work together as a set.
It is tool-independent: choose whatever design or image tooling is available in the session.

## Workspace layout and assets

Read approved permanent brand memory from `brand/profile.md`, `brand/brand-kit.json`, and
`brand/brand-voice.md`; never write campaign-specific briefs, research, drafts, or one-off creative
decisions into `brand/`. Keep campaign work inside `projects/YYYY-MM-DD-slug/` (date-prefixed
ASCII-safe slug for chronological sorting and OS-safe names; UTF-8 content in DE/TR/EN), creating
only the folders the job needs: `brief.md`, `research/`, `assets/` (campaign media, cutouts, copied
shared/stock assets), `sources/` (editable masters: `.svg`, `.xcf`, `.kra`), `exports/` (drafts and
alternatives), and `deliverables/` (approved finals). Legacy top-level `assets/`, `exports/`, and
`deliverables/` remain accepted for simple workspaces.

When a user-configured shared media library (`sharedLibraryDir`, for example
`~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) supplies an asset,
**copy it into** the active project's `assets/` with attribution preserved; never link or hotlink
outside the workspace and do not create a duplicate stock archive — `oc-pixabay` already manages
central deduplicated downloads in `~/.oc-pixabay/library/` and exports selected assets into the
active project.

## 1. Establish the visual territory

Before making individual assets, define a small visual system:

- **Mood and character:** the feeling the work should carry, expressed in concrete visual qualities.
- **Composition:** grid, focal point, negative space, and how the eye moves through the frame.
- **Metaphor first:** prefer a visual metaphor that carries the message over a generic grid layout (pattern from OpenDesign, MIT).
- **Type system:** one or two complementary families, size hierarchy, and consistent alignment.
  Before introducing new fonts, check local/shared fonts with `oc_fonts { action: "list" }` or
  search the free keyless catalog with `oc_fonts { action: "search", checkText: "<real copy>" }`.
  Install only the 1–2 needed families and required weights (default `[400, 700]`, never bulk-download)
  via `oc_fonts { action: "install", family, weights, checkText }` so Inkscape, GIMP, Krita, FFmpeg,
  and HyperFrames share the verified local TTF/OTF files across every language and script.
- **Icons and brand marks:** use `oc_icons` for keyless, on-demand Lucide SVGs
  (`{ action: "search", query }`, then `{ action: "install", names }`; cached in
  `assets/icons/lucide/` and `shared-assets/icons/lucide/`, `stroke="currentColor"`). For official third-party logos use
  `media-use resolve --type logo` (`theSVG` first, with avatar/favicon fallbacks); check that the
  result is the official mark and follow the owner's trademark rules.
- **Color roles:** dominant, supporting, accent, and text colors with sufficient contrast.
- **Imagery treatment:** cropping style, lighting, texture, and color grading rules.

Write these down as brief rules so every asset in the set can be checked against them.

**Numeric starting points:** 60-30-10 color roles with at most three colors plus neutrals; headline
at least 3× body size; 1.618 as a useful split or scale ratio; WCAG contrast `>= 4.5:1` for body text
and `>= 3:1` for large text and UI elements.

**Craft references (load on demand):**

- [`references/static-design-recipes.md`](references/static-design-recipes.md): ad and social sizes,
  poster and banner archetypes, device mockups, YouTube thumbnails.
- [`references/carousel-design-recipes.md`](references/carousel-design-recipes.md): angle briefing,
  slide archetypes, swipe rhythm, format presets.
- [`references/infographic-design-guide.md`](references/infographic-design-guide.md): topology-based
  layouts, evidence pack, anti-slop craft, AntV DSL.

**Infographics:** where available, `oc_infographic` covers ready-made data, process, and comparison
graphics offline (`templates` -> install icons with `oc_icons` -> `render` -> `hyperframes snapshot`
or a HyperFrames video). Its `<foreignObject>` text renders in HyperFrames or a browser, not
Inkscape; use `oc-inkscape` for custom or editable SVG and print work.

## 2. Adapt references originally

Study supplied references and brand assets for principles, not pixels.

Pick the right web tool: the Desktop Browser (`tools.browser.*`) for interactive research,
navigation, and live UI screenshots; `hyperframes capture <url> --skip-vision` (or `--local-file`
for local HTML) to pull production assets, sections, fonts, tokens, and Lottie (URL mode rejects
`localhost` and private IPs). Neither records the whole desktop.

- Identify what makes a reference work (rhythm, contrast, framing, hierarchy, restraint).
- Recombine those principles with the client's own identity, product, and message.
- Use authorized client assets or clearly original created imagery.
- Avoid reproducing proprietary artwork, distinctive lockups, or recognizable compositions from
  another brand.
- For low-resolution client photos or product cutouts, follow `oc-local-image-prep` first:
  upscale with `realesrgan-ncnn-vulkan`, then remove the background with `rembg` inside the active project (`assets/raw/` ->
  `assets/clean/*.png`) so clean sRGB PNGs enter compositing without alpha halos.

The test is whether the result could belong only to this client.

## 3. Design for the placement

Start with the exact delivery ratio and viewing context:

- Vertical short-form and story formats, portrait feed formats, square posts, and landscape visuals
  each demand different margins and focal placement.
- Reserve space around edges and lower or upper bands where platform controls may appear.
- Check the headline and offer at thumbnail or phone size, not only at full resolution.
- Keep a clear separation between background imagery and text, using contrast, scrims, or quiet
  zones so words stay legible.

## 4. Build in coherent sets

Campaign assets are judged together:

- Repeat consistent spacing, alignment, type scale, and color roles across the set.
- Vary composition enough to avoid a monotonous feed while keeping a recognizable system.
- Match any supplied copy exactly; flag spelling, length, or placement problems instead of silently
  rewriting approved text.
- Treat photos consistently in crop, color temperature, and retouching level.

## 5. Prepare practical deliverables

- Export at the requested aspect ratios and resolution into `projects/YYYY-MM-DD-slug/exports/` for
  drafts or `projects/YYYY-MM-DD-slug/deliverables/` for approved finals (legacy top-level paths
  remain accepted), with clear file names that identify format and variant.
- Share one stem between master and exports so OC-Studio can trace them: `campaign_v01.<master>` ->
  `campaign_v01.<ext>` or `campaign_v01-1080x1920.<ext>` (also `@2x`, `@3x`, `-web`, `-print`).
- Keep editable structure where possible in `projects/YYYY-MM-DD-slug/sources/` (or top-level
  `sources/`) so revisions are quick and consistent.
- Verify exports after writing: dimensions, cropping, clipped text, color shifts, and readable type.
- Show candidates for review in a preview that reflects the intended viewing size and ratio.

## 6. Review against the brief

Before declaring work finished, check:

- Does the dominant visual support the central message rather than decorate around it?
- Is the offer, headline, and call to action readable in the first glance?
- Are logo usage, palette, typography, and image treatment faithful to the identity?
- Do all variants use the correct ratio and keep essential elements inside safe zones?
- Is every asset original and cleared for the client's use?

## Quality checklist

- Written visual rules precede individual layouts.
- Composition and type hierarchy guide attention to the message.
- References are translated into original client-specific work.
- Safe zones, ratios, and thumbnail legibility verified on every export.
- Deliverables are consistently named and ready for review.
