# oc-gimp

`oc-gimp` is an optional, zero-dependency module that connects OpenCode V2 to a local GIMP 3.x
installation through 14 MCP tools and 5 modular, role-agnostic photo/raster skills. It is intended
for any agent editing photos, building product cutouts and composites, setting multilingual type,
or exporting social and print raster assets in GIMP.

The module does not install GIMP or bundle fonts. It operates only on files you authorize, and
`skills/` contains guidance only — no executable code. Tool names and type contracts are grounded
in `src/types.ts`; build the server to produce `dist/index.js`.

This server is **bundled inside the single `oc-studio` npm package** — it is not published as a
separate npm package. For npm users the primary setup is installing `oc-studio` and running
`/oc-doctor`, which wires `node_modules/oc-studio/mcps/oc-gimp/dist/index.js` and its skill
directory automatically. The manual registration snippets below use checkout paths
(`mcps/oc-gimp/dist/index.js`) for contributor/development setups.

## Prerequisites

- **GIMP 3.0+** installed locally. Windows 11 with GIMP 3.x is the primary target; headless batch
  uses `gimp-console-3.x.exe`. Legacy GIMP 2.10 reports `supported: false` and is not supported.
  Linux and macOS with GIMP 3.x expose the same 14-tool surface, but verify host paths with
  `gimp_status`.
- **OpenCode V2 2.6.x** (the workspace targets host 2.6.7).
- **Node.js >= 20 on `PATH`** — runtime prerequisite: the bundled server is invoked via `node`
  (`node_modules/oc-studio/mcps/oc-gimp/dist/index.js` for npm installs); npm is additionally
  needed only if you build the local MCP server or run tests.
- Fonts for the client's target language installed on the host (see font verification below).

## Setup (Windows 11)

1. Install GIMP 3.x and confirm the console binary (`gimp-console-3.x.exe`) is discoverable from
   the same user account that runs OpenCode Desktop.
2. Build the local server if `dist/index.js` is not present:

   ```powershell
   npm install
   npm run build --workspace=oc-gimp
   ```

3. Register **both** the MCP server (under OpenCode V2's `mcp.servers` map — server names must
   never be placed directly under `mcp`, and V2 servers are on by default unless `"disabled": true`
   is set) and the skill directory in `~/.config/opencode/opencode.json` (user level) or
   `.opencode/opencode.json` (project level). Replace `C:/.../oc-studio` with your actual checkout
   path, using forward slashes:

   ```json
   {
     "mcp": {
       "servers": {
         "oc-gimp": {
           "type": "local",
           "command": ["node", "C:/.../oc-studio/mcps/oc-gimp/dist/index.js"]
         }
       }
     },
     "skills": ["C:/.../oc-studio/mcps/oc-gimp/skills"]
   }
   ```

   Never use the V1 `enabled` field in OpenCode V2 configuration; use `"disabled": true` only when
   you intentionally want to turn a registered server off.

   You can also register the server via the V2 CLI:

   ```powershell
   opencode mcp add oc-gimp --global -- node C:/.../oc-studio/mcps/oc-gimp/dist/index.js
   ```

   OpenCode V2 defaults `protocol` to `"auto"` (probes `2026-07-28` and falls back to standard MCP
   `initialize`), which connects cleanly with `oc-gimp`. You may optionally add
   `"protocol": "legacy"` to skip the initial discovery probe.

   OpenCode V2.6.7 exposes MCP tools through Code Mode (`execute` scripts; discover unpinned tools
   with `search()` such as `search("oc-gimp")`). Add `"codemode": false` to the `oc-gimp` server
   entry when you want direct tool calls without Code Mode.

4. Reload OpenCode Desktop and confirm the 14 tools appear as `oc-gimp_<tool>` in a session.
5. Run a non-destructive smoke check: call `oc-gimp_gimp_status`, then `oc-gimp_doc_create` with a
   temporary canvas and `oc-gimp_doc_render_preview`.

## Setup (Linux / macOS)

Prerequisites and `opencode.json` keys are identical. Use POSIX paths with the same `mcp.servers`
and `skills` registration:

```json
{
  "mcp": {
    "servers": {
      "oc-gimp": {
        "type": "local",
        "command": ["node", "/absolute/path/to/oc-studio/mcps/oc-gimp/dist/index.js"]
      }
    }
  },
  "skills": ["/absolute/path/to/oc-studio/mcps/oc-gimp/skills"]
}
```

On Linux, GIMP resolves fonts through fontconfig; install target-language fonts at the system or
user level, discover them with `gimp_status { includeFonts: true, glyphSet: "german" | "turkish" | "latin_ext" }`,
and verify coverage with `doc_inspect { checkFonts: true, glyphSet }` before setting type.

### Missing or unsupported GIMP — mandatory workflow

When `gimp_status` returns `installed: false` (or `supported: false` for legacy 2.10), proactively
inform the user of the exact capability split: `gimp_status`, `doc_history`, and `doc_save` work
without GIMP 3.x (alongside brief/copy planning and preset selection), while `doc_create`,
`doc_open`, `doc_inspect`, `doc_edit_batch`, `doc_mask_ops`, `doc_selection_ops`,
`doc_color_grade`, `doc_filter_ops`, `doc_render_preview`, `doc_export`, and `doc_open_in_gimp`
require GIMP 3.x. Offer to install GIMP 3 via `installGuidance.recommendedCommand`
(`winget install --id GIMP.GIMP.3 -e` on Windows) **only after explicit user approval**, never
silently; you can also share `installGuidance.downloadUrl`. After installation, call
`gimp_status { refresh: true }` before continuing.

### Permissions and safe operation

Grant write/export permissions explicitly in `opencode.json` or via session approval prompts; do
not disable approvals globally for tools that write files or launch external applications. Work on
copies of client masters, use `doc_history` snapshots as rollback checkpoints (GIMP 3.x batch has
no scriptable undo; `doc_save` persists the editable `.xcf` master), and visually verify every
`doc_render_preview` and export before delivery.

## 14-tool reference

| Tool | What it does |
| --- | --- |
| `gimp_status` | Reports GIMP binary/version, `installed`/`supported`, `installGuidance`; `includeFonts: true` with `fontQuery`, `glyphSet`, `checkText` lists fonts and checks cmap coverage; `refresh: true` re-detects |
| `doc_create` | Creates a new GIMP image from a canvas preset or explicit dimensions/DPI |
| `doc_open` | Opens an existing image as the working document |
| `doc_inspect` | Inspects dimensions, DPI, precision, `colorProfile`, layers, masks, TextLayers, NDE filters, selection; `samples` (max 16, `radius` 0–50) returns sRGB `rgba`/`hex`; `checkFonts: true` / `glyphSet` verify coverage; `includeHistogram: true` adds clipping/luma diagnostics |
| `doc_save` | Persists the editable `.xcf` master (does not create a history checkpoint) |
| `doc_history` | Lists, compares, or restores document history snapshots |
| `doc_open_in_gimp` | Opens the working document in the desktop GIMP application |
| `doc_edit_batch` | Applies batched layer, canvas, transform, fill, and text ops (`add_text_layer`, `edit_text_layer` with `lineSpacing`/`justification`/`letterSpacing`, `import_layer`, `set_layer_props`, `crop`, `scale_image`, and more) |
| `doc_mask_ops` | Layer masks (`white`, `black`, `alpha`, `selection`, `grayscale_copy`), `luminosity_lights`/`midtones`/`darks`, `feather_mask`, `levels_mask`, `apply_mask`, `knockout_color` |
| `doc_selection_ops` | Geometric/color selections, `select_polygon` (`points`: 3–1024), `grow`/`shrink`/`feather`/`sharpen`, fill, `mask_from_selection` |
| `doc_color_grade` | `levels`, `curves`, `exposure`, `brightness_contrast`, `hue_saturation`, `color_balance`, `color_temperature`, `desaturate`, `auto_white_balance`, `stretch_contrast`, `invert`; pixel-path results report `destructive: true` and `fallbackReason` |
| `doc_filter_ops` | Manages GEGL NDE `DrawableFilter` stacks (`add_filter`, read-only `list_filters`, in-place `edit_filter`, `remove_filter`, `merge_filters`) and luminosity-focused `smart_sharpen` |
| `doc_render_preview` | Renders PNG previews with full canvas, 100% region zoom (clipped to canvas as `effectiveRegion`; fully outside is an error), `safeZone` / `grid` overlays, `maxDimension` scaling, clipping/luma diagnostics and `inlineImage` (base64) by default |
| `doc_export` | Exports PNG/JPG/WebP/TIFF/PDF/XCF via 6 named profiles; `width`, `height`, `dpi`, and `flatten` control the delivered output |

### Presets and export profiles

`doc_create` presets: `ig_post_4x5` (1080x1350), `ig_square_1x1` (1080x1080),
`ig_story_9x16` (1080x1920; top 250px / bottom 380px / right 140px UI safe zones),
`facebook_feed_ad` (1200x628), `youtube_thumb` (1280x720), `a4_print_300dpi` (2480x3508),
`hd_16x9` (1920x1080), plus `custom`. See
[Typography & Social](./skills/oc-gimp-typography-social/SKILL.md) for DPI, margins, and aliases.

`doc_export` profiles: `social_png_2x`, `social_jpg_web`, `social_webp`, `print_tiff_300dpi`,
`print_pdf_300dpi`, and `layers_png`. The `layers_png` profile exports one PNG per visible
top-level layer only (group children are not exported separately); colliding sanitized layer names
receive numeric suffixes (`-2`, `-3`, ...). See
[Export & Critique](./skills/oc-gimp-export-critique/SKILL.md) for selection rules and master
preservation.

### Working conventions

- **Iterative filter loop:** `list_filters` → `edit_filter { layer, index | filterName, props?,
  opacity?, visible? }` → `doc_render_preview`. Duplicate filter names require `index`.
- **NDE on text and masked layers:** keep filters live. If an effect is clipped at the layer
  bounds, pad with a layer group created in desktop GIMP (no tool creates groups) and filter it.
- **Unified filename stem:** `sources/campaign_v01.xcf` → `exports/campaign_v01.png`; ratio
  variants are `campaign_v01-1080x1920.png`.

## 5-skill overview

All skills are strictly in English and role-agnostic; they instruct agents to write on-canvas copy
in the client's target language. Start from the task router in
[oc-gimp-core](./skills/oc-gimp-core/SKILL.md#task-router), which maps task phrases to the five
skills (routing pattern adapted from LevyBytes, Apache-2.0).

| Skill | Focus |
| --- | --- |
| [oc-gimp-core](./skills/oc-gimp-core/SKILL.md) | Five-stage design loop, XCF master vs export, semantic layers, snapshot undo, Windows GIMP 3.x truth table, missing-app workflow |
| [oc-gimp-masks-compositing](./skills/oc-gimp-masks-compositing/SKILL.md) | Layer masks, luminosity masks, `knockout_color` cutouts and de-fringing, blend modes, opacity, contact shadows |
| [oc-gimp-color-retouch](./skills/oc-gimp-color-retouch/SKILL.md) | Histogram-first Levels/Curves/Exposure, white balance, copy-layer retouch, luminosity `smart_sharpen`, B&W craft, NDE filters |
| [oc-gimp-typography-social](./skills/oc-gimp-typography-social/SKILL.md) | Editable TextLayers, `cmap` glyph checks, German/Turkish standards, exact presets, 9:16 UI safe zones |
| [oc-gimp-export-critique](./skills/oc-gimp-export-critique/SKILL.md) | Render-inspect-fix loop, clipping critique, delivery profiles, resize-and-sharpen-last, untouched XCF master |

## Craft references

Skills are grounded in the official GIMP tutorials at `https://gimp.org/tutorials/` (Layer Masks,
Luminosity Masks, Basic Color Curves, Tone Mapping with Exposure, Smart Sharpening, GIMP Quickies)
and the GIMP 3.x manual at `https://docs.gimp.org/3.0/`.

## Development and test commands

From the workspace root:

```powershell
npm install
npm run build --workspace=oc-gimp
npm run typecheck --workspace=oc-gimp
npm run test --workspace=oc-gimp
npm run verify
```

Conventions: every file <= 500 lines (documentation files target <= 260 lines), documentation in
English, strictly role-agnostic with no role names in `skills/**/SKILL.md`, and all tool references
grounded in the 14 MCP tools listed above.

## Related documentation

- [Modular MCPs and registration](../README.md)
- [Repository overview](../../README.md)
