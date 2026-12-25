---
name: oc-inkscape-typography
description: Set multilingual type in Inkscape with real cmap glyph verification, first-class German standards (Eszett/uppercase Eszett, quotes, Euro, non-breaking spaces, long Komposita), Turkish and pan-European diacritic safety, tspan rhythm, text-on-path badges, outlined headlines, and non-destructive textToPath export.
---

# Inkscape Multilingual Typography

Use this skill whenever text is placed in an Inkscape document through the `oc-inkscape` MCP
tools, especially for German, Turkish, or other European client copy. Start with
[Inkscape Core](../oc-inkscape-core/SKILL.md) for the five-stage design loop and Windows
Inkscape 1.4.x gotchas. Tool names below are bare MCP names; OpenCode prefixes them with
`oc-inkscape_`.

This skill's instructions are in English. On-canvas copy is written in the client's target
language and must match approved text exactly; flag length or spelling problems instead of silently
rewriting it.

## Font discovery and real `cmap` glyph verification

A font being installed does **not** mean it contains the glyphs the copy needs. Verify coverage
before laying out type:

1. `inkscape_status { includeFonts: true }` (optionally with `fontQuery`, `glyphSet`, `checkText`)
   — read the installed font families/styles exactly as the host exposes them, plus the Inkscape
   version and platform. `glyphSet` offers `german` / `turkish` / `latin_ext` presets; pass
   `checkText` with the real copy for any language/script. Choose families that exist on the
   machine; avoid assumed substitutions. If no local family covers the copy, use `oc_fonts`
   (`list` / `search` / `install` with `checkText`, 1 family / max 4 weights, keyless Google
   Fonts/Fontsource) to install a covered family before laying out type.
2. `doc_create` / `doc_open` / `doc_write_svg` — place real `<text>` nodes on `03-typography`
   with explicit `font-family`, `font-weight`, `font-style`, and `font-size`. Do not fake type with
   raw paths in the master.
3. `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet }` (run any matching
   presets; for other scripts verify the real copy with `oc_fonts { action: "list", checkText }`
   against the family used) — confirm real `cmap` coverage, live bounds, and any missing codepoints.
   `includeGeometry: true` triggers Inkscape `--query-all` internally; `--query-all` is not a
   `doc_inspect` argument.
4. `doc_render_preview` with region zoom on the critical glyph clusters — visually confirm that
   each glyph renders as the intended character, not a `.notdef` box, blank, or fallback typeface.
5. If coverage fails, switch to a fully covered font or apply an explicit, documented fallback
   policy (see uppercase Eszett below). Check font licensing before distribution or
   `textToPath` / `print_pdf_text_to_paths` handoff.

## German client typography standards (first-class)

German copy has specific typographic requirements that must be verified on every document.

### Mandatory character verification

Verify all of the following with
`doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "german" }` and visually in
`doc_render_preview`:

| Requirement | Characters / codepoints |
| --- | --- |
| Umlauts (lower and upper) | `ä ö ü Ä Ö Ü` |
| Eszett | `ß` (`U+00DF`) |
| **Uppercase Eszett** | **`ẞ` (`U+1E9E`)** |
| German typographic quotes | `„…“` (`U+201E` opening low, `U+201C` closing high) |
| Euro sign | `€` (`U+20AC`) |
| En-dash | `–` (`U+2013`) for numeric ranges and compound joins |
| Non-breaking space | `U+00A0` before units and currency: `19,90 €`, `50 %` |

- Use German quote orientation `„Text“`, never English curly quotes or straight `"..."`.
- Use the decimal comma and German thousands separator as briefed (for example `1.299,00 €`).
- Keep a non-breaking space (`U+00A0`) between number and unit/currency so `19,90 €` and `50 %`
  never break across lines. Never use a plain space there in final copy.
- Confirm that `ß` and `ẞ` are distinct glyphs and not substituted with `ss` unless the fallback
  policy below applies.

### Uppercase Eszett (`ẞ`) and fallback policy

- For uppercase-styled German headlines or all-caps wordmarks, **mandatory verification of
  `ẞ` (`U+1E9E`)** is required when the copy contains `ß` in uppercase styling.
- Prefer a display font whose `cmap` contains `ẞ`; confirm via
  `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "german" }` and
  region-zoom `doc_render_preview`.
- **Fallback policy:** When the chosen display font lacks `ẞ` and uppercase styling is requested,
  write `SS` explicitly instead (for example `STRASSE`, `GROSS`, `GRÜSSE`), verify the visual
  width and spacing, and record the substitution in the delivery notes. Never leave a missing
  glyph, and never allow an automatic font substitution that changes the typeface mid-headline.
- Do not apply an all-caps transform to `ß` without checking the rendered result; different
  engines map it differently.

### Long German compound words (*Komposita*)

German compounds such as **Weihnachtsangebote**, **Qualitätsversprechen**, and
**Kundenservice-Garantie** are much wider than English equivalents and are the most common cause
of clipped or colliding type on narrow 9:16 and 4:5 canvases.

- **Proactive width check:** After placing each text node, call
  `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "german" }` and compare
  the text bounding box in `geometry` (user units) against its frame and the format's safe margins
  (54px = 5% default on 1080px social canvases; 9:16 reserves top 250px, bottom 380px, right 140px)
  *before* polishing or exporting. `includeGeometry: true` triggers Inkscape `--query-all` internally
  and converts its px output to user units; `--query-all` is not a `doc_inspect` argument.
- **Deliberate semantic hyphenation:** Break only at real morpheme/compound boundaries, never
  mid-syllable. Use explicit `<tspan>` lines with a visible hyphen, for example
  `Qualitäts-` / `versprechen` or `Kundenservice-` / `Garantie`. If the approved copy forbids
  hyphenation, flag the overflow instead of silently changing the copy.
- **Optical font scaling:** When a compound is too wide, reduce font size slightly or choose a
  condensed companion cut within the type hierarchy, and adjust tracking optically. **Never**
  apply non-uniform horizontal `scale()` to squeeze letters.
- Re-check with `doc_render_preview` (`grid: true` and region zoom) on 9:16 / 4:5 canvases to
  confirm no word clips, touches the edge, collides with a hero element, or enters a UI safe zone.

## Turkish and pan-European diacritic safety

- Turkish set to verify with `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "turkish" }`:
  `ğ, ş, ı, İ, ö, ü, ç` plus uppercase `Ğ, Ş, Ö, Ü, Ç`.
  Dotless `ı` and dotted `İ` are distinct characters; never normalize one into the other or rely
  on naive uppercase/lowercase conversion.
- Pan-European set to verify with `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "latin_ext" }`
  when copy requires it: `é è ê ë à â å ñ ø æ œ ž š č ł` and their uppercase forms, plus guillemets
  or local quotes.
- Confirm glyph shapes and kerning with `doc_render_preview` region zoom; some fonts include the
  codepoint but render an ugly fallback diacritic.

## Multi-line `<tspan>` vertical rhythm

Inkscape `<text>` does not auto-wrap. Compose lines explicitly with `<tspan>` on `03-typography`:

- Use line-height ratios of **1.05-1.15 for display** headlines and **1.35-1.5 for body** copy
  (line-height `= font-size x ratio`, set via explicit `y` or `dy` on each `<tspan>`).
- Keep `text-anchor` consistent within a block; align baselines with
  `doc_align_distribute` (explicit `mode`, `relativeTo`, `targetIds`) or exact `y` values, and set
  `xml:space="preserve"` when intentional spaces matter.
- Check optical alignment of punctuation, umlauts, and oversized caps in `doc_render_preview`
  with `grid: true`; mathematically aligned text can look uneven.

## `textPath` curved emblems and badges

- Define the curve in `<defs>` (for example `<path id="badge-arc" .../>`) and place text with
  `<textPath href="#badge-arc" startOffset="50%" text-anchor="middle">`.
- For bottom-arc text, define a reversed path so letters read left-to-right upright; verify reading
  direction visually.
- Keep the text editable on `03-typography` and the guide path in `<defs>` (hidden, not stroked).
- Validate with `doc_inspect { docId, includeGeometry: true, checkFonts: true }` bounds and
  `doc_render_preview` region zoom; check spacing at the arc ends and any diacritics on curved
  baselines.

## `paint-order: stroke fill` crisp outlined headlines

- Set `paint-order: stroke fill markers` (or `paint-order: stroke fill`) so the stroke paints
  **behind** the fill. Counters and letterforms stay crisp instead of being eaten by the stroke.
- Add `stroke-linejoin: round` for clean corners; keep stroke width modest on smaller type and
  preserve >= 4.5:1 body / >= 3:1 large-text contrast against the background.
- For high-contrast emphasis, combine a subtle outer stroke or halo with a scrim rather than an
  overly thick outline. Review in `doc_render_preview`.

## Non-destructive `textToPath` export

- Keep the working Inkscape SVG master with **live `<text>`** on `03-typography`.
- For print PDF or font-risky client handoff, call
  `doc_export { profile: "print_pdf_text_to_paths" }` (or `textToPath: true` on any export) on an
  export copy so the recipient does not need the font installed.
- `doc_path_ops { op: "text_to_path" }` is a separate path operation on selected objects; never
  apply it to the live-text master.
- Verify conversion on the exported copy with
  `doc_inspect { docId, includeGeometry: true, checkFonts: true }` and `doc_render_preview`; confirm
  the master is unchanged via `doc_history`.
- **Never** use `text-convert-to-glyphs` on Windows Inkscape 1.4.x (known crasher; see core
  skill), and never flatten the live master.

## Typography preflight checklist

- `inkscape_status { includeFonts: true }` (optionally `fontQuery`, `glyphSet`, `checkText`) confirms
  exact installed families; `doc_inspect { docId, includeGeometry: true, checkFonts: true }` and
  `oc_fonts { action: "list", checkText: "<real copy>" }` confirm coverage and bounds for any script.
- German: `ä ö ü Ä Ö Ü ß ẞ „…“ € –` and non-breaking spaces in `19,90 €` / `50 %` verified.
- Uppercase `ß` handled with true `ẞ` or explicit documented `SS` fallback.
- Long *Komposita* width-checked with `doc_inspect`; no clipping or safe-zone collisions on 9:16 / 4:5.
- Turkish `ğ ş ı İ ö ü ç` and any `latin_ext` characters verified in rendered PNG.
- `tspan` line-height ratios, `textPath` direction, `paint-order: stroke fill`, and contrast checked.
- Live-text master saved; `textToPath: true` / `profile: "print_pdf_text_to_paths"` applied only to
  export copies.
