---
name: oc-gimp-typography-social
description: Set editable GIMP 3.x TextLayers with verified font cmap coverage, first-class German typography standards and Komposita wrapping, Turkish and latin_ext diacritics, exact social/print canvas presets, and 9:16 UI safe zones through the oc-gimp MCP tools.
---

# GIMP Typography & Social Formats

Use this skill whenever text is placed in a GIMP image or a social/print canvas is prepared through
`oc-gimp`. Start with [GIMP Core](../oc-gimp-core/SKILL.md) for the five-stage loop, semantic
layers, snapshots, and Windows GIMP 3.x specifics. Load
[Export & Critique](../oc-gimp-export-critique/SKILL.md) for the final preview and delivery loop.

Tool names are bare MCP names; OpenCode prefixes them with `oc-gimp_`. This skill's prose is in
English. On-canvas copy is written in the client's target language and must match approved text
exactly; flag width or spelling problems instead of silently rewriting copy.

## Editable GIMP 3.x TextLayers

GIMP 3.x keeps text as live `TextLayer` objects. Use `doc_edit_batch` ops `add_text_layer` and
`edit_text_layer` (plus `set_layer_props` / `reorder_layer` for placement, opacity, and blend mode),
and never rasterize text in the working master.

- Place all TextLayers on `03-typography` in paint order above `01-background` and `02-artwork`,
  below `04-accents` unless an accent deliberately overlaps type.
- `doc_inspect` reports `isText`, `text`, `font`, `fontSize`, and `language` per layer: verify the
  live string, exact family, size, and language tag after every text edit.
- Use `lineSpacing`, `justification` (`left`, `right`, `center`, `fill`), and `letterSpacing` on
  `add_text_layer` / `edit_text_layer`. Compose multi-line blocks as separate lines with controlled
  line spacing rather than relying on automatic wrapping; keep consistent alignment and optical
  baselines.
- Verify contrast at final size: >= **4.5:1** for body/proof copy and >= **3:1** for large display
  text. Add a masked scrim or quiet zone on `02-artwork`/`04-accents` when imagery sits behind type.

## Font discovery and real `cmap` glyph verification

An installed font does **not** guarantee the required characters. Verify before setting type:

1. `gimp_status { includeFonts: true, checkText: "<real copy>" }` — read the exact installed font
   families exposed by the host and their cmap coverage for any language/script; `glyphSet` adds
   optional `german` / `turkish` / `latin_ext` presets. Do not assume a substitution. If no local
   family covers the copy, install one via `oc_fonts { action: "search" | "install", checkText }`
   (keyless, 1 family / max 4 weights).
2. `doc_edit_batch` with `add_text_layer` / `edit_text_layer` using an exact installed family,
   explicit size, and the copy's `language` tag (`"de"`, `"tr"`, etc.).
3. `doc_inspect { checkFonts: true }` (plus `glyphSet` presets when applicable) — confirm coverage
   results (`coverage`, `missing`, `missingCodePoints`, `complete`, `ok`) for every TextLayer; for
   other scripts verify the real copy with `oc_fonts { action: "list", checkText }`.
4. `doc_render_preview` with a 100% region zoom crop on critical glyph clusters: confirm each glyph
   renders as the intended character, not a `.notdef` box, blank, or fallback typeface.
5. If coverage fails, choose a fully covered family or apply an explicit, documented fallback
   policy (see uppercase Eszett below); check font licensing before distribution.

## German typography standards (first-class)

Verify all of the following with
`doc_inspect { checkFonts: true, glyphSet: "german" }` and visually in `doc_render_preview`:

| Requirement | Characters / codepoints |
| --- | --- |
| Umlauts (lower and upper) | `ä ö ü Ä Ö Ü` |
| Eszett | `ß` (`U+00DF`) |
| **Uppercase Eszett** | **`ẞ` (`U+1E9E`)** |
| German typographic quotes | `„…“` (`U+201E` opening low, `U+201C` closing high) |
| Euro sign | `€` (`U+20AC`) |
| En-dash | `–` (`U+2013`) for numeric ranges and compound joins |
| Non-breaking space | `\u00A0` before units and currency: `19,90 €`, `50 %` |

- Use German quote orientation `„Text“`, never English curly quotes or straight `"..."`.
- Use the decimal comma and German thousands separator as briefed (for example `1.299,00 €`).
- Keep a non-breaking space (`\u00A0`) between number and unit/currency so `19,90 €` and `50 %`
  never break across lines; never use a plain space there in final copy.
- Set `language: "de"` on German TextLayers so hyphenation and spellcheck behave correctly.
- **Uppercase `ß`:** for uppercase-styled German headlines, verify `ẞ` (`U+1E9E`) explicitly.
  If the chosen display font lacks `ẞ`, write `SS` explicitly (for example `STRASSE`, `GROSS`,
  `GRÜSSE`), check visual width and tracking, and record the substitution in delivery notes. Never
  leave a missing glyph or allow an automatic mid-headline font substitution.

### Long German compounds (*Komposita*)

Words such as *Weihnachtsangebote*, *Qualitätsversprechen*, and *Kundenservice-Garantie* are the
most common cause of clipped or colliding type on narrow 4:5 and 9:16 canvases.

- Width-check each TextLayer with `doc_inspect { checkFonts: true, glyphSet: "german" }` and the
  rendered preview against the preset's `safeMarginPx` and 9:16 UI safe zones *before* polish.
- Hyphenate only at semantic morpheme boundaries with an explicit visible hyphen — for example
  `Qualitäts-` / `versprechen` or `Kundenservice-` / `Garantie`. If approved copy forbids
  hyphenation, flag the overflow rather than silently editing the text.
- Adjust size or pick a condensed companion cut within the type hierarchy; **never** stretch or
  squeeze TextLayers horizontally to force a fit.
- Re-check with 100% region zoom `doc_render_preview` for clipping, edge contact, and collisions
  with the hero element or UI overlay zones.

## Turkish and pan-European diacritics

- **Turkish** (`glyphSet: "turkish"`, `language: "tr"`): verify
  `ğ, ş, ı, İ, ö, ü, ç, Ğ, Ş, Ö, Ü, Ç`. Dotless `ı` and dotted `İ` are distinct characters; never
  normalize one into the other or rely on naive case conversion.
- **Pan-European** (`glyphSet: "latin_ext"`): verify `é è ê ë ñ ø æ œ ž š č ł` and uppercase forms
  when present, plus local quote forms.
- Confirm glyph shapes and spacing at 100% region zoom; a font may include a codepoint yet render
  an awkward fallback diacritic.

## Exact canvas presets

Create each canvas with `doc_create` using the exact preset name (or explicit dimensions/DPI).
Never approximate ratios or non-uniformly scale a finished layout.

| Preset | Size (px) | DPI | `safeMarginPx` | Notes |
| --- | --- | --- | --- | --- |
| `ig_post_4x5` | 1080 x 1350 | 144 | 54 | Instagram Feed 4:5; 72-90px for extra breathing room |
| `ig_square_1x1` | 1080 x 1080 | 144 | 54 | Square feed / profile grid |
| `ig_story_9x16` | 1080 x 1920 | 144 | 54 | Story/Reels; mandatory UI safe zones below |
| `facebook_feed_ad` | 1200 x 628 | 144 | 60 | Reserve space for platform ad copy |
| `youtube_thumb` | 1280 x 720 | 144 | 64 | Keep focal point away from bottom-right duration stamp |
| `a4_print_300dpi` | 2480 x 3508 | 300 | 118 | A4 print at 300 DPI; use print export profiles |
| `hd_16x9` | 1920 x 1080 | 144 | 96 | Full HD 16:9 landscape |

Accepted aliases: `fb_ad` → `facebook_feed_ad`, `a4_portrait` / `a4_print` → `a4_print_300dpi`,
`story` / `reels` → `ig_story_9x16`, `square` / `ig_post_1x1` → `ig_square_1x1`.

### Static 9:16 Story / Reels Cover Graphics (`1080x1920`) — UI safe zones (mandatory)

This is the conservative full-frame UI clearance for static art and headlines. It is **not** the
same standard as burned-in video captions (`ASS`/`SRT`), which use top 150px, bottom 260-320px,
right 180-240px, and left >= 96px (see `oc-voiceover-captions` and `oc-ffmpeg-production`).

| Zone | Pixels | Platform overlay |
| --- | --- | --- |
| Top | 250 | Profile avatar, account name, progress bar, close control |
| Bottom | 380 | Reply bar, share/send controls, caption area, CTA overlays |
| Right | 140 | Vertical action rail (like, comment, share, rotate) |
| Left | 54 | Default safe margin (72px in the practical working box for extra breathing room) |

Place the hero visual, headline, proof/subhead, and CTA inside the remaining live area (practical
working box roughly `x: 72..940`, `y: 270..1520`), and confirm with `doc_render_preview`. Keep the
3-second mobile reading order intact: hero -> headline -> proof -> CTA.

## Typography preflight checklist

- `gimp_status { includeFonts: true, glyphSet }` and
  `doc_inspect { checkFonts: true, glyphSet }` confirm exact families and `cmap` coverage.
- German: `ä ö ü Ä Ö Ü ß ẞ „…“ € –` and `\u00A0` in `19,90 €` / `50 %`; `language: "de"`.
- Uppercase `ß` handled with true `ẞ` or an explicit documented `SS` fallback.
- Long *Komposita* width-checked; no clipping or UI safe-zone collisions on 9:16 / 4:5.
- Turkish `ğ ş ı İ ö ü ç` with `language: "tr"` and any `latin_ext` glyphs verified in rendered PNG.
- All copy lives in editable TextLayers on `03-typography`; XCF master is never flattened.
