---
name: oc-inkscape-core
description: Load for any vector design task in Inkscape through the oc-inkscape MCP server; provides the five-stage human vector design loop, semantic layer discipline, parametric shape and clone craft, safe batch editing, Windows Inkscape 1.4.x gotchas, and links to the four companion skills.
---

# Inkscape Core: Human Vector Design Loop

Use this skill whenever you create, edit, inspect, or export an SVG with Inkscape. It is
role-agnostic: any agent working in Inkscape can follow it. Load the relevant companion skill for
social formats, logos, multilingual typography, or surface polish.

**Naming convention:** Tool names below are the bare MCP names exposed by `oc-inkscape`. In an
OpenCode session they are prefixed with `oc-inkscape_` (for example `oc-inkscape_doc_inspect`).

**Language rule:** All skill instructions are in English. Design copy is written in the client's
target language (German, English, Turkish, or as briefed); never translate approved client copy.

## The 14 tools at a glance

| Tool | Purpose |
| --- | --- |
| `inkscape_status` | Preflight: Inkscape version/binary, environment readiness; `includeFonts: true` (plus optional `fontQuery`, `glyphSet`, `checkText`) lists installed fonts |
| `doc_create` | Create a new SVG with an exact canvas preset or explicit size/viewBox |
| `doc_open` | Open an existing SVG as the working document |
| `doc_inspect` | Read layer tree, IDs, text nodes; `includeGeometry: true` runs Inkscape `--query-all` internally, `checkFonts: true` + `glyphSet` verify glyph coverage |
| `doc_save` | Persist the editable Inkscape SVG master |
| `doc_history` | Inspect, compare, and restore snapshots / undo checkpoints |
| `doc_open_in_inkscape` | Open the current document in the desktop Inkscape application |
| `doc_edit_batch` | Apply multiple targeted DOM edits in one batch; supports `$0`/`$1` references |
| `doc_write_svg` | Replace a document with complete authored SVG markup |
| `doc_align_distribute` | Align/distribute explicit `targetIds` against `canvas`, `safe_zone`, `selection`, or `target` |
| `doc_path_ops` | Boolean ops, `object_to_path`, inset/outset, simplify, `trace_bitmap` |
| `doc_lpe` | Apply, update, or remove DOM Live Path Effects on `<path>` targets (18 accepted `lpe` kinds; see `../oc-inkscape-visual-polish/SKILL.md`) |
| `doc_render_preview` | Render PNG previews with grid, safe zones, region zoom, backdrop control |
| `doc_export` | Export SVG, PDF, and PNG via 5 profiles, layer exports, and `textToPath` |

## The 5-Stage Human Vector Design Loop

Treat each stage as a gate. Do not skip visual review or rely on a command's exit code.

### Stage 1 — Brief, Preset & Font Preflight

1. Fix the brief in writing before drawing: target language, exact copy, canvas ratio, placement,
   brand colors/fonts, and required deliverables.
2. Call `inkscape_status { includeFonts: true }` (optionally with `fontQuery`, `glyphSet`, `checkText`)
   to confirm the Inkscape binary and version, available font families, and any host limitations.
   Record the real version (Windows 1.4.x and 1.5+ differ in CLI behavior).
   - **If `installed` is `false`:** Proactively inform the user that Inkscape is not installed on
     this machine, explain which pure-SVG tools still work (`doc_create`, `doc_open`, `doc_edit_batch`,
     `doc_write_svg`, `doc_align_distribute`, `doc_lpe`, `doc_save`, `doc_history`, and `doc_inspect`
     DOM/cmap font audit) versus which require Inkscape (`doc_render_preview`, `doc_export`,
     `doc_path_ops`, `doc_inspect` with `includeGeometry: true`, `doc_open_in_inkscape`), and
     **offer to install Inkscape using `installGuidance.recommendedCommand` only after explicit
     user approval** (never install silently) or provide `installGuidance.downloadUrl`. Once
     installed, call `inkscape_status { refresh: true }` before continuing.
3. Call `doc_create` with the exact preset (including `logo_1024` for a 1024x1024 square brand
   mark canvas) or explicit `width`/`height` and `viewBox`, or `doc_open` on a **copy** of an
   existing master. Never mutate an original client file in place.
4. Preflight fonts before setting type: verify the exact family and real-copy `cmap` coverage for
   any script with `inkscape_status { includeFonts: true, fontQuery: "<family>", checkText: "<real copy>" }`
   and `doc_inspect { docId, includeGeometry: true, checkFonts: true }` (`glyphSet` adds optional
   `german` / `turkish` / `latin_ext` presets). If no local family covers the copy, install one via
   `oc_fonts { action: "search" | "install", checkText: "<real copy>" }`. See
   `../oc-inkscape-typography/SKILL.md`.
5. Establish the safe margins and UI overlay zones for the target format: the default safe-margin
   overlay is **5% of each axis** (`safeMarginRatio: 0.05` in `doc_render_preview` — for example
   54px on a 1080px axis), with preset-specific `safeMarginPx` values such as `facebook_feed_ad`
   60px, `youtube_thumb` 64px, and `hd_16x9` 96px; use 72-90px on 1080px social canvases for extra
   visual breathing room. `ig_story_9x16` uses dedicated **Static 9:16 Story / Reels Cover
   Graphics** UI clearance (top 250px, bottom 380px, right 140px, left 54px) instead of a uniform
   margin; burned-in video captions use a different clearance (see `oc-voiceover-captions`). Call
   `doc_render_preview` with `grid: true` (and `safeZone: true` for social formats) to confirm the
   empty canvas geometry.

### Stage 2 — Grid & Value Block-In

Rough massing before details. Work with simple parametric shapes on the page grid:

- Place the focal point first, then supporting masses and negative space.
- Build a three-value study (dark / mid / light) before adding gradient, texture, or type polish.
- Assign roles by color and value, not by decoration; check that the eye lands on the message.
- Use `doc_edit_batch` for rapid placement and `doc_align_distribute` for grid alignment, always
  passing explicit `targetIds` and `mode` plus `relativeTo` so background layers are never moved.
- Render early with `doc_render_preview` (`grid: true`) and confirm balance and focal hierarchy
  before refining any single element.

### Stage 3 — Semantic Layer Discipline

Use the same four ordered layers on every document so exports and downstream tools are predictable:

| Layer | Contains |
| --- | --- |
| `01-background` | Solid fields, gradients, patterns, photographic or abstract backdrops |
| `02-artwork` | Hero illustration, product shapes, icons, geometric construction |
| `03-typography` | All live `<text>` / `<tspan>` nodes and text-on-path emblems |
| `04-accents` | CTA pills, highlights, badges, markers, small ornaments |

- Layer order is paint order: `01-background` is bottom, `04-accents` is top.
- Give every meaningful object a stable, descriptive `id` (for example `hero-product`,
  `headline-de`, `cta-pill`). Clear, stable IDs make `doc_inspect`, `$0` batch references, and
  per-layer `doc_export` reliable.
- Put construction guides in a clearly named guide group and set `display: none` on that group
  before export; hidden groups are skipped by `layers_png` and never leak guide strokes into exports.
- Verify the structure with `doc_inspect` after major edits.

### Stage 4 — Closed-Loop Visual Critique

A render is evidence, not decoration. Run this loop on every meaningful revision:

1. `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "german" | "turkish" | "latin_ext" }`
   — confirm layer IDs, object bounds, live text nodes, and glyph coverage (`includeGeometry: true`
   triggers Inkscape `--query-all` internally; `--query-all` is not a `doc_inspect` argument).
2. `doc_render_preview` — request a full-canvas PNG plus `grid: true` and region zoom crops for
   headline, focal element, and edge/safe-zone details. Use `safeZone` overlays where applicable.
3. **Visually inspect the returned PNG** (open the image with the session's image-reading or preview
   capability). Never declare a design correct from XML alone.
4. Critique against the Elements of Design, the target format's safe zones, type legibility, and
   the structured checklist in `../oc-inkscape-visual-polish/SKILL.md`.
5. Fix concrete defects with `doc_edit_batch` and `doc_align_distribute`; re-render and re-inspect
   until each defect is resolved. Log what changed between passes.

### Stage 5 — Verified Polish & Export

1. `doc_save` the editable Inkscape SVG master before exporting. Repeat saves to the session-owned
   `savedPath` need no `overwrite: true`; saving over any other existing workspace file requires
   `overwrite: true`.
2. Call `doc_history` to compare before/after snapshots; confirm the polish pass improved clarity
   rather than adding noise. Restore a snapshot if a change regressed the design.
3. Call `doc_export` for each required deliverable, using one of the five named profiles:
   `social_png_2x`, `web_svg`, `print_pdf_text_to_paths`, `icon_pack`, `layers_png`.
   Use `profile: "print_pdf_text_to_paths"` or `textToPath: true` only on an export copy for
   print/client handoff; keep the master with live text. For a clean web SVG use
   `profile: "web_svg"` or `format: "plain-svg"` with `pruneDefs: true`. With `profile: "layers_png"`,
   files are named `<prefix>-<layerId>.png` (for example `exports/layer-01-background.png` when
   `outputPath: "exports/layer"`), so `outputPath` controls the directory and prefix.
   **Campaign path example:** editable SVG masters in `projects/YYYY-MM-DD-slug/sources/`, WIP and
   layer exports in `projects/YYYY-MM-DD-slug/exports/`, and approved finals in
   `projects/YYYY-MM-DD-slug/deliverables/`; legacy top-level `exports/` and `deliverables/` remain
   accepted for simple workspaces. Keep one filename stem from master to export:
   `sources/campaign_v01.svg` → `exports/campaign_v01.png`; a ratio variant appends its size,
   `campaign_v01-1080x1920.png`.
4. Verify exported files: dimensions, alpha channel, text conversion, clipping, and visual match to
   the approved preview. Use `doc_render_preview` on the final document once more when needed.
5. Optionally call `doc_open_in_inkscape` to leave the final master open for human review.

## Parametric shapes, clones, and raw paths

- **Prefer parametric shapes** (`rect`, `ellipse`, `circle`, `polygon`/`star`, `spiral`) for editable
  masters: corner radius, star points, and proportions stay adjustable via `doc_edit_batch`.
- **Convert to a raw path only when required:** `doc_path_ops { op: "object_to_path" }` before
  applying a Live Path Effect (LPE targets must be `<path>` elements); booleans auto-prepend Inkscape's
  internal `object-to-path` action; or on a dedicated export copy (`doc_export` with
  `profile: "print_pdf_text_to_paths"` or `textToPath: true` for print). Flattening everything early
  destroys editability.
- **Additional `doc_path_ops`:** `combine` (`path-combine`) joins multiple selected paths into one
  compound path while keeping subpaths; `break_apart` (`path-break-apart`) splits a compound path
  back into individual paths; `fit_page_to_content` runs select-all then `page-fit-to-selection` to
  resize the page to the artwork bounds (no `targetIds` needed). Snapshot with `doc_history` before
  any of these path operations and verify geometry with `doc_inspect { includeGeometry: true }`.
- **Use `<use>` clones** for repeated motifs, icons, and card tiles: define one master in `<defs>`
  and place transformed `<use href="#master">` instances. Edits to the master propagate to all
  clones; files stay smaller and visually consistent. When instances need different colors, define
  separate color masters or use inherited `fill`/`stroke` on the `<use>` element where the master
  does not hardcode paint.
- **Repeats:** `doc_edit_batch` op `create_tile_clones` builds one group of linked `<use>` tiles
  (max 400). `layout: "grid"` takes `rows`, `cols`, `stepX`, `stepY` and optional `rowShift`
  (cumulative per row), `rotationStep`, `scaleStep` (both accumulate per tile); `layout: "radial"`
  takes `count`, `centerX`, `centerY` and optional `startAngle`, `sweep`. A visible source is tile 0;
  a source in `<defs>` or a hidden group yields every tile (required for a non-zero `startAngle`),
  placed in `02-artwork` unless `parentId` names another visible group.
- Keep `<defs>` organized (gradients, filters, clip paths, masks, patterns, symbols, path-effect
  definitions) so `doc_inspect` and export checks remain readable.

## `doc_edit_batch` vs `doc_write_svg`

| Use `doc_edit_batch` | Use `doc_write_svg` |
| --- | --- |
| Targeted changes to an existing document | Authoring a new document from complete SVG markup |
| Moving, restyling, or adding a few objects | Large structural rebuild that is cleaner to express as source |
| `$0` intra-batch references between operations | Deterministic regeneration from a known template |
| Safe incremental iteration with `doc_history` rollback | Only after saving a snapshot of the prior document |

**`$0` / `$1` intra-batch references:** `$0`, `$1`, ... refer to element IDs created earlier in the
same batch in creation order (`$0` = the first created element, `$1` = the second, and so on). Use
them in `targetId`, `parentId`, `sourceId`, or `url(#$0)` style values so a gradient, clone, or
follow-up style change can target a just-created element without a separate round trip. Keep
batches short and purposeful; if a batch fails, inspect with `doc_inspect` and roll back via
`doc_history` instead of guessing which operations applied.

**Argument quick reference** (all tool arguments are camelCase; `action` belongs to `doc_history`
and `doc_lpe`, while `op` belongs to `doc_edit_batch` and `doc_path_ops`):

| Argument | Where used | Example |
| --- | --- | --- |
| `docId` | Every document tool | `"doc-abc123"` |
| `ops` | `doc_edit_batch` | `[{ op: "create_text", ... }, { op: "create_gradient", ... }]` |
| `op` | `doc_edit_batch` ops, `doc_path_ops` | `"create_text"`, `"object_to_path"`, `"union"` |
| `targetIds` | `doc_align_distribute`, `doc_path_ops` | `["headline", "cta-pill"]` |
| `action` | `doc_history`, `doc_lpe` | `"snapshot"`, `"apply"`, `"remove"` |
| `fontFamily` (and other camelCase op fields) | `doc_edit_batch` create/update ops | `fontFamily: "Inter"`, `fontSize: 56`, `textAnchor: "middle"` |

**`doc_align_distribute` contract:** always pass explicit `mode`, `relativeTo`, and `targetIds`:

```text
doc_align_distribute {
  docId,
  mode: "left" | "center_x" | "right" | "top" | "center_y" | "bottom" | "horizontal" | "vertical",
  relativeTo: "canvas" | "safe_zone" | "selection" | "target",
  targetIds: ["headline", "cta-pill"],
  referenceId: "<id>"   // required when relativeTo: "target"
}
```

`relativeTo: "page"` and `"grid"` are not accepted. Distribution uses `mode: "horizontal"` or
`"vertical"` (`distribute_h` / `distribute_v` are not valid `mode` values). Explicit `targetIds`
prevent background layers and guide groups from being moved.

**`doc_write_svg` safety:** preserve the four semantic layers, stable IDs, `viewBox`, namespaces,
`<defs>`, and any approved client metadata. Never overwrite a client's original file with an
unreviewed full replacement; save a versioned copy first (`name_v01.svg`, `name_v02.svg`).

## Safe undo and snapshots

- Save before risky operations (booleans, full replacement, `print_pdf_text_to_paths` / `textToPath: true`,
  `doc_path_ops { op: "text_to_path" }`, `trace_bitmap`), and use `doc_history` to compare or restore.
  Do not rely on interactive Ctrl+Z in headless runs.
- Work on copies for experiments; keep versioned masters so review can compare alternatives.
- Check permissions before writing outside the workspace or overwriting an existing deliverable.
- Confirm a file exists and is valid after `doc_save` or `doc_export` before reporting success.

## Windows Inkscape 1.4.x truth table (and 1.5+ caveats)

| Tempting assumption | Actual behavior on Windows Inkscape 1.4.x | Correct response |
| --- | --- | --- |
| Exit code 0 means the action succeeded | Inkscape CLI often exits 0 even when an action failed, was ignored, or wrote nothing | Verify with `doc_inspect`, `doc_render_preview`, and output file checks; never trust exit code 0 alone |
| Booleans accept live shapes | `union`, `difference`, `intersection`, `division`, `exclusion` can no-op or misbehave on non-path objects | `doc_path_ops` booleans auto-prepend Inkscape's internal `object-to-path`; you can also call `doc_path_ops { op: "object_to_path" }` on **both** operands first; keep pre-boolean geometry in `doc_history` |
| `text-convert-to-glyphs` is a safe text-to-path variant | Known crasher/hang on Windows 1.4.x | Avoid it completely; use `doc_export` with `profile: "print_pdf_text_to_paths"` or `textToPath: true` on an export copy, keeping the live master (`doc_path_ops { op: "text_to_path" }` is a distinct path operation) |
| `--query-all` values are document user units | Inkscape reports query output in px, which can differ from `viewBox` user units depending on document scale/DPI | `doc_inspect { docId, includeGeometry: true }` triggers `--query-all` internally and returns both `px` and converted `user` boxes in `geometry`; assert against `user` |
| Near-white preview means the artwork is pale | Windows Inkscape can apply an auto-dark backdrop to near-white previews, distorting white-on-white judgment | Render an explicit contrasting test backdrop and check numeric contrast before concluding visibility |
| A CLI call implicitly targets the active document | Headless/CLI calls can target the wrong file or a stale window state | Pass explicit document paths, object IDs, and output paths; verify the resulting file |
| Inkscape 1.5+ behaves identically | 1.5+ changes CLI/action details and LPE availability | Read the version from `inkscape_status` and verify critical operations on the installed host |

## Companion skills

| Skill | Load when |
| --- | --- |
| [Social & Ad Formats](../oc-inkscape-social-ads/SKILL.md) | Designing feed posts, Stories, Reels covers, thumbnails, carousels, or layer exports for motion |
| [Logo & Brand Marks](../oc-inkscape-logo-brand/SKILL.md) | Constructing logos, monograms, icons, tracing bitmaps, or running legibility stress tests |
| [Multilingual Typography](../oc-inkscape-typography/SKILL.md) | Setting copy in any language/script, checking glyphs, or handling long compounds |
| [Visual Polish & Critique](../oc-inkscape-visual-polish/SKILL.md) | Adding depth, gradients, masks, patterns, LPEs, or running the visual critique checklist |

## Non-negotiable rules

1. `inkscape_status { includeFonts: true }` first; verify every action with
   `doc_inspect { docId, includeGeometry: true, checkFonts: true }` or `doc_render_preview`.
2. Four semantic layers and stable IDs on every document; hide guide groups with `display: none` before export.
3. Never ship an unreviewed PNG; visually inspect every `doc_render_preview` result.
4. Never convert the live text master to paths, and never use `text-convert-to-glyphs`; use
   `doc_export` with `profile: "print_pdf_text_to_paths"` or `textToPath: true` on export copies.
5. `doc_path_ops { op: "object_to_path" }` before LPEs or booleans (booleans auto-prepend Inkscape's
   internal `object-to-path`); `doc_history` snapshots before destructive changes.
6. Always pass explicit `mode`, `relativeTo`, and `targetIds` to `doc_align_distribute`.
7. Write design copy in the client's target language; keep this skill's guidance in English.
