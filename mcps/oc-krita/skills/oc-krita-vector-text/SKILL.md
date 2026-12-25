---
name: oc-krita-vector-text
description: Place editable SVG vector text and shapes in Krita 5.x through the oc-krita MCP server using doc_vector_text addShapesFromSvg on vector layers, font discovery and cmap glyph verification, German typography standards including uppercase Eszett and Komposita wrapping, Turkish and latin_ext diacritics, speech bubbles/callouts/ad overlays, and 9:16 social safe zones.
---

# Krita Vector & Text

Use this skill whenever text, speech bubbles, callouts, or ad overlays are placed on Krita artwork
through `oc-krita`. Start with [Krita Core](../oc-krita-core/SKILL.md) for preflight, the five-stage
loop, semantic layers, snapshot undo, and missing-app/bridge setup. Use
[Illustration & Painting](../oc-krita-illustration-painting/SKILL.md) for the artwork beneath the
type.

**Naming convention:** Tool names are bare MCP names; OpenCode prefixes them with `oc-krita_`.
**Language rule:** All instructions are in English. On-canvas copy is written in the client's target
language and must match approved copy exactly; flag width or spelling problems rather than silently
rewriting copy.
**Craft sources:** Official Krita 5.x manual (`https://docs.krita.org`) — Working with Text, Basic
Concepts (vector layers), General Concepts/Colors.

## The only clean editable text route in Krita 5.x

Krita's text tool stores text as SVG shapes on a **vector layer**. Through MCP, the clean editable
route is `doc_vector_text { op: "addShapesFromSvg" }` on `06-vector-text`, created with
`doc_layer_ops { op: "add_vector_layer" }`. Do **not** paint lettering onto a paint layer or
rasterize vector text before QA: rasterizing permanently destroys editability, font changes, and
glyph verification.

1. Add the vector layer: `doc_layer_ops { op: "add_vector_layer" }` named `06-vector-text`, above
   `05-lineart` and below `07-effects` (or on top when a callout must overlap effects).
2. Discover fonts and verify `cmap` coverage **before** authoring SVG (procedure below).
3. Insert SVG `<text>` / `<tspan>` and shape markup with `doc_vector_text { op: "addShapesFromSvg" }`,
   using an exact installed `font-family`, explicit `font-size`, `fill`, and `text-anchor`.
4. `doc_inspect` confirms `layers[]` vector type and `fontFamiliesReferenced` (the bridge extracts
   families from vector layer SVG shapes; comma-separated fallback lists resolve first installed
   family); `doc_render_export { mode: "preview" }` full canvas and 100% region zoom crops verify
   every glyph.
5. Only after QA and `doc_save` of the `.kra` master may a flattened delivery export be produced via
   `doc_render_export`; keep the live vector text in the master.

## Font discovery & real `cmap` glyph verification

An installed font does **not** guarantee the required characters. Run both checks for every target
language used on canvas:

1. `krita_status { includeFonts: true, checkText: "<real copy>" }` — read exact installed font
   families, formats, and cmap coverage for any language/script; `glyphSet` adds optional `german` /
   `turkish` / `latin_ext` presets. Do not assume automatic substitution. Pass `refresh: true` to
   force re-discovery. If no local family covers the copy, install one via `oc_fonts`
   (`list` / `search` / `install` with `checkText`, keyless, 1 family / max 4 weights). SVG/CSS
   comma-separated fallback lists resolve to the first installed family in order; for editable SVG
   text still author one exact installed family.
2. `doc_vector_text { op: "addShapesFromSvg" }` with the chosen exact family and approved copy. It
   accepts local `#fragment` references and capped raster `data:image/*` URIs; local file paths and
   `data:image/svg+xml` references are stripped during sanitization.
3. `doc_inspect { checkFonts: true }` (plus `glyphSet` presets when applicable) — check `coverage`,
   `missing`, `missingCodePoints`, `complete`, and `ok`; for other scripts verify the real copy with
   `oc_fonts { action: "list", checkText }`.
4. `doc_render_export { mode: "preview" }` at 100% zoom on critical clusters: confirm each glyph is
   the intended character, not a `.notdef` box, blank, or mismatched fallback face.
5. If coverage fails, choose a fully covered family or apply the documented uppercase-Eszett
   fallback; check font licensing before distribution.

## German typography standards (first-class)

Verify all of the following with `doc_inspect { checkFonts: true, glyphSet: "german" }` and in the
rendered preview:

| Requirement | Characters / codepoints |
| --- | --- |
| Umlauts, lower and upper | `ä ö ü Ä Ö Ü` |
| Eszett | `ß` (`U+00DF`) |
| **Uppercase Eszett** | **`ẞ` (`U+1E9E`)** |
| German typographic quotes | `„…“` (`U+201E` opening low, `U+201C` closing high) |
| Euro sign | `€` (`U+20AC`) |
| En-dash | `–` (`U+2013`) for numeric ranges and compound joins |
| Non-breaking space | `\u00A0` before units and currency: `19,90 €`, `50 %` |

- Use German quote orientation `„Text“`, never English curly or straight `"..."` quotes.
- Use decimal comma and German thousands separator as briefed (for example `1.299,00 €`).
- Put a non-breaking space (`\u00A0`) between number and unit/currency in `19,90 €` and `50 %` so
  they never split across lines; never leave a plain space there in final copy.
- Normalize copy to **NFC** before inserting SVG so composed umlauts match font cmap lookups; avoid
  decomposed combining sequences in final SVG text.
- **Uppercase `ß`:** for uppercase-styled German headlines, verify `ẞ` (`U+1E9E`) explicitly. If the
  chosen display font lacks `ẞ`, write `SS` explicitly (for example `STRASSE`, `GROSS`, `GRÜSSE`),
  check visual width and tracking, and record the substitution in delivery notes. Never leave a
  missing glyph or allow an automatic mid-headline font substitution.

### Long German compounds (*Komposita*)

Words such as *Weihnachtsangebote*, *Qualitätsversprechen*, and *Kundenservice-Garantie* are the
main cause of clipped or colliding type on narrow 4:5 and 9:16 canvases.

- Width-check each vector text block against the preset's `safeMarginPx` and the 9:16 UI zones
  before polish; verify in `doc_render_export { mode: "preview" }`.
- Hyphenate only at semantic morpheme boundaries with an explicit visible hyphen (`Qualitäts-` /
  `versprechen`). If approved copy forbids hyphenation, flag the overflow instead of editing text.
- Adjust size or pick a condensed companion cut within the type hierarchy; **never** stretch or
  squeeze SVG text horizontally with non-uniform `transform="scale(...)"` to force a fit.
- Re-check at 100% preview zoom for clipping, edge contact, and collisions with hero art or UI zones.

## Turkish (`ğüşöçıİĞÜŞÖÇ`) and `latin_ext`

- **Turkish** (`glyphSet: "turkish"`): verify `ğ, ş, ı, İ, ö, ü, ç, Ğ, Ş, Ö, Ü, Ç`. Dotless `ı` and
  dotted `İ` are distinct characters; never normalize one into the other or rely on naive case folds.
- **Pan-European** (`glyphSet: "latin_ext"`): verify `é è ê ë ñ ø æ œ ž š č ł` and uppercase forms
  when present, plus local quote forms.
- Confirm glyph shapes and spacing at 100% preview zoom; a font may list a codepoint yet render an
  awkward fallback diacritic.

## Speech bubbles, callouts & ad overlays on illustrated artwork

- Keep bubbles, tails, badges, and ad overlay panels as **vector shapes** on `06-vector-text` (or a
  dedicated vector layer above `05-lineart`), separate from the painted artwork so copy and panel
  geometry stay editable.
- Reserve clear quiet zones or a masked scrim on the artwork behind type; verify contrast at final
  size (>= 4.5:1 for body/proof copy, >= 3:1 for large display text) on the rendered preview.
- Check that bubble tails and pointer callouts land on the intended subject without covering the
  focal face or key silhouette; align baselines consistently across adjacent bubbles.
- Keep every text string as live SVG `<text>` until final QA; do not convert to outlines in the
  `.kra` master.

## 9:16 social safe zones (mandatory)

`doc_create` preset `ig_story_9x16` is 1080 x 1920 at 144 DPI with `safeMarginPx: 54` and
`storySafeZone: { top: 250, bottom: 380, right: 140, left: 54 }`.

| Zone | Pixels | Platform overlay |
| --- | --- | --- |
| Top | 250 | Profile avatar, account name, progress bar, close control |
| Bottom | 380 | Reply bar, share/send controls, caption area, CTA overlays |
| Right | 140 | Vertical action rail (like, comment, share, rotate) |
| Left | 54 | Default safe margin |

Place hero visual, headline, proof/subhead, and CTA inside the remaining live area (roughly
`x: 72..940`, `y: 270..1520`) and confirm with `doc_render_export { mode: "preview" }`.

**Complete `doc_create` preset aliases:** `story` / `reels` → `ig_story_9x16`,
`square` / `ig_post_1x1` → `ig_square_1x1`, `a4_print` → `print_a4_300dpi`,
`animation_12fps` → `anim_1080p_12fps`, and `concept_4k` → `concept_landscape_4k` (canonical
presets also include `ig_post_4x5`, `hd_16x9`, and `custom`).

## Typography preflight checklist

- `krita_status { includeFonts: true, checkText: "<real copy>" }`,
  `doc_inspect { checkFonts: true }`, and `oc_fonts { action: "list", checkText }` confirm exact
  families and cmap coverage for the target script.
- German: `ä ö ü Ä Ö Ü ß ẞ „…“ € –` and `\u00A0` in `19,90 €` / `50 %`; NFC-normalized copy.
- Uppercase `ß` verified as `ẞ` or documented `SS` fallback; long *Komposita* width-checked.
- Turkish `ğüşöçıİĞÜŞÖÇ` and required `latin_ext` glyphs verified at 100% preview zoom.
- All copy lives in editable `addShapesFromSvg` vector text on `06-vector-text`; `.kra` master never
  rasterized before QA.
