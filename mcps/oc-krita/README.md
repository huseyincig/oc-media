# oc-krita

`oc-krita` is an optional, zero-dependency module that connects OpenCode V2 to a local Krita
installation through 14 MCP tools and 5 modular, role-agnostic digital painting skills. It is
intended for any agent creating illustrations, concept art, editable vector text on artwork,
frame-by-frame 2D animation, and web or print raster exports in Krita.

**Version floor:** Krita **5+** (`major >= 5`) is the minimum supported version for the offline
`.kra` path, CLI previews/exports, and the PyKrita bridge. Krita **6+** is required only for the
live-verified native-stroke experiments (`Node.paintLine` with a `preset` brush; see
[Native and raster strokes](#native-and-raster-strokes)) — raster strokes work on 5+.

The module does not install Krita or bundle fonts. It operates only on files you authorize, and
`skills/` contains guidance only — no executable code. Tool names and type contracts are grounded
in `src/types.ts`; build the server to produce `dist/index.js`.

This server is **bundled inside the single `oc-studio` npm package** — it is not published as a
separate npm package. For npm users the primary setup is installing `oc-studio` and running
`/oc-doctor`, which wires `node_modules/oc-studio/mcps/oc-krita/dist/index.js` and its skill
directory automatically. The manual registration snippets below use checkout paths
(`mcps/oc-krita/dist/index.js`) for contributor/development setups.

## Prerequisites

- **Krita 5+** (`major >= 5`) installed locally. Windows 11 with Krita 5.x is the primary target;
  Linux and macOS expose the same 14-tool surface, but verify host paths and bridge discovery
  with `krita_status`. Krita 6+ is needed only for the live-verified native-stroke experiments.
- **OpenCode V2 2.6.x** (the workspace targets host 2.6.7).
- **Node.js >= 20 on `PATH`** — runtime prerequisite: the bundled server is invoked via `node`
  (`node_modules/oc-studio/mcps/oc-krita/dist/index.js` for npm installs); npm is additionally
  needed only if you build the local MCP server or run tests.
- Fonts for the client's target language installed on the host (see font verification below).

## Setup (Windows 11)

1. Install Krita 5+ and confirm it launches from the same user account that runs OpenCode Desktop.
2. Build the local server if `dist/index.js` is not present:

   ```powershell
   npm install
   npm run build --workspace=oc-krita
   ```

3. Register **both** the MCP server under OpenCode V2's `mcp.servers` map and the skill directory
   in `~/.config/opencode/opencode.json` (user level) or `.opencode/opencode.json` (project level).
   Replace `C:/.../oc-studio` with your actual checkout path, using forward slashes:

   ```json
   {
     "mcp": {
       "servers": {
         "oc-krita": {
           "type": "local",
           "command": ["node", "C:/.../oc-studio/mcps/oc-krita/dist/index.js"]
         }
       }
     },
     "skills": ["C:/.../oc-studio/mcps/oc-krita/skills"]
   }
   ```

   **OpenCode V2 schema ONLY:** server names belong inside `"mcp": { "servers": { ... } }` — never
   place them directly under `"mcp"` — and never write the V1 `"enabled": true` field. V2 servers are
   on by default; use `"disabled": true` only to intentionally turn a registered server off.

   You can also register the server via the V2 CLI (add `--global` to write the user-level config):

   ```powershell
   opencode mcp add oc-krita -- node C:/.../oc-studio/mcps/oc-krita/dist/index.js
   opencode mcp add --global oc-krita -- node C:/.../oc-studio/mcps/oc-krita/dist/index.js
   ```

   **OpenCode V2.6.7 Code Mode:** `oc-krita` is a standard MCP server. In Code Mode either set
   `"codemode": false` on the `oc-krita` server entry to expose its 14 tools directly, or discover and
   invoke them through `execute` / `search()` (the pinned inline catalog). Both route to the same
   bridge/offline tools.

   OpenCode V2 defaults `protocol` to `"auto"` (probes `2026-07-28` and falls back to standard MCP
   `initialize`), which connects cleanly with `oc-krita`.

4. Reload OpenCode Desktop and confirm the 14 tools appear as `oc-krita_<tool>` in a session.
5. Run a non-destructive smoke check: call `oc-krita_krita_status`, then inspect an existing `.kra`
   with `oc-krita_doc_inspect` or call `oc-krita_doc_create` with a temporary canvas.

   **Windows 11 Krita paths:** plugins live in `%APPDATA%\krita\pykrita\`, while Krita reads
   `%LOCALAPPDATA%\kritarc` for plugin enablement (`[python] enable_oc_krita_bridge=true`).
   `krita_status` reports the exact plugin and `kritarc` paths used on this host.

## Setup (Linux / macOS)

Prerequisites and `opencode.json` keys are identical. Use POSIX paths with the same V2 `mcp.servers`
and `skills` registration:

```json
{
  "mcp": {
    "servers": {
      "oc-krita": {
        "type": "local",
        "command": ["node", "/absolute/path/to/oc-studio/mcps/oc-krita/dist/index.js"]
      }
    }
  },
  "skills": ["/absolute/path/to/oc-studio/mcps/oc-krita/skills"]
}
```

On Linux, Krita resolves fonts through fontconfig; install target-language fonts at the system or
user level, then discover them with
`krita_status { includeFonts: true, glyphSet: "german" | "turkish" | "latin_ext" }` and verify
coverage with `doc_inspect { checkFonts: true, glyphSet }` before setting type.

## Hybrid offline + authenticated loopback bridge

`oc-krita` works in two modes:

- **Offline path (no bridge required):** `.kra` `doc_open`/`doc_inspect`/`doc_save`, `doc_history`
  snapshot management, font/cmap discovery, offline merged-image preview extraction with region and
  downscale support, plus CLI previews and exports when Krita 5+ is installed. `doc_render_export`
  offline previews work directly from `.kra`; supplying an explicit `filter` to
  `add_filter_layer`/`add_filter_mask` uses the fixed `gaussian blur` and `unsharp` libkis IDs.
- **Live PyKrita bridge path:** brush presets and strokes, live layer/namespace operations, editable
  SVG vector text, animation frames and onion skin, and direct color/filter operations inside a
  running Krita session. The bundled `oc_krita_bridge` PyKrita plugin serves an **authenticated
  loopback HTTP endpoint bound to `127.0.0.1` only**, using an `X-OC-Krita-Token` header read from a
  local discovery file. The bridge uses explicit Krita Python API calls — **no `eval`** of arbitrary
  code — and documents are **never closed programmatically** (upstream Qt timer crash).

### Missing Krita 5+ — mandatory workflow

If `krita_status` returns `installed: false`, proactively inform the user that offline `.kra` and
font inspection still works while painting, previews, and exports require Krita 5+. Offer to
install via `installGuidance.recommendedCommand` (`winget install --id KDE.Krita -e` on Windows)
**only after explicit user approval**, never silently; you may also share
`installGuidance.downloadUrl`. After installation, call `krita_status { refresh: true }`.

### Bridge missing — mandatory workflow

If Krita is installed but `bridge.installed` is `false`, explain that live painting, layer
operations, vector text, filters, and animation use the bundled authenticated `oc_krita_bridge`
PyKrita plugin. Offer to install it via
`krita_bridge_setup { action: "install", confirmInstall: true }` **only after explicit user
approval**. The next live bridge call then auto-launches Krita; ask the user to restart Krita only
if it was already open during the bridge update or if auto-launch fails. After that live call, run
`krita_status { refresh: true }` to confirm `bridge.installed` and `bridge.running`.

### Permissions and safe operation

Grant write/export permissions explicitly in `opencode.json` or via session approval prompts; do not
disable approvals globally for tools that write files or launch external applications. Work on
copies of client masters, take `doc_history` snapshots before direct pixel writes and destructive
operations (pixel writes bypass Krita native undo), and visually verify every preview and export.

## 14-tool reference

| Tool | What it does |
| --- | --- |
| `krita_status` | Reports Krita binary/version/platform/`supported`, `installGuidance`, and `bridge` discovery; `includeFonts: true` (optional `glyphSet`) lists fonts and cmap coverage; `refresh: true` re-detects |
| `krita_bridge_setup` | Installs/enables the bundled authenticated `oc_krita_bridge` PyKrita plugin (`action: "install"`, `confirmInstall: true`) and reports bridge state |
| `doc_create` | Creates a new `.kra` working document from a canvas preset or explicit dimensions/DPI/color model/depth |
| `doc_open` | Opens an existing `.kra` or image as the working document |
| `doc_inspect` | Inspects dimensions, DPI, color model/depth/profile, layer tree, frames/FPS, referenced fonts; `checkFonts: true` / `glyphSet` verify cmap coverage |
| `doc_save` | Saves the editable `.kra` master and a snapshot checkpoint |
| `doc_history` | `list`, `snapshot`, `undo`, `restore`, `diff` on document history snapshots |
| `doc_open_in_krita` | Opens the working document in the desktop Krita application |
| `doc_layer_ops` | `add_paint_layer`, `add_vector_layer`, `add_group_layer`, `add_filter_layer` (explicit `filter` supported), `add_transparency_mask`, `add_filter_mask` (explicit `filter` supported), `import_file_layer`, `duplicate_layer`, `delete_layer`, `reorder_layer`, `set_layer_props` (`opacity` 0..1), `merge_down`, `flatten`, `crop_canvas`, `resize_canvas` (`x`, `y`, `width`, `height`; max 16384 px per side, 64 MP) |
| `doc_paint_ops` | `list_brush_presets`, `set_brush`, `paint_stroke` (raster; native with `preset` is opt-in), `paint_shape`, `flood_fill`, `gradient_fill`, `erase_stroke`, `clear_layer`, `set_selection` (`bounds`, `ellipse` or polygon `points`; `mode`: `replace`/`add`/`subtract`/`intersect`), `clear_selection`, `invert_selection`, `grow_selection`, `shrink_selection`, `feather_selection` (`radius` 1..500) |
| `doc_vector_text` | `addShapesFromSvg` — the clean editable SVG vector shapes and text route in Krita 5.x |
| `doc_filter_color` | `levels`, `curves`, `hsv_adjustment`, `color_balance`, `gaussian_blur`, `unsharp_mask`, `sharpen`, `desaturate`, `invert`, `convert_color_space`, plus read-only `list_filters` and `describe_filter` (the filters behind these ops only) |
| `doc_animation_ops` | `configure_timeline`, `set_current_frame`, `add_blank_frame`, `duplicate_frame`, `remove_frame`, `toggle_onion_skin`, `export_frame_sequence` |
| `doc_render_export` | `mode: "preview"` PNG previews with clipping/luma diagnostics, and delivery exports via formats/profiles |

### Native and raster strokes

`paint_stroke` without `preset` uses the built-in raster painter (`engine: "raster"`).

**Native strokes are deferred.** `Node.paintLine` segfaulted the background bridge on live Krita
6.0.1 (Ubuntu) and 6.0.5 (macOS), so a `preset` stroke is refused by default. Pass
`fallback: "raster"` to paint with the raster painter. To experiment anyway, set
`OC_KRITA_EXPERIMENTAL_NATIVE_STROKE=1` in the environment of the Krita process; it can crash Krita
and lose unsaved work.

Live-verified on Krita 6.x: `list_brush_presets`, `set_brush`, selections, opacity, blend modes,
canvas ops and `describe_filter`.

When opted in, `preset` uses the Krita brush engine (`engine: "native"`), which needs Krita 6.0+
(`Node.paintLine`), a paintable layer and the target document open in a Krita view on a desktop
display (never under the `offscreen`/`minimal` Qt platforms, where Krita can crash). Documents held
only by the background bridge have no view; open the working copy with `doc_open_in_krita` first.
Otherwise the call fails with `NATIVE_STROKE_UNAVAILABLE`, unless `fallback: "raster"` is passed,
which returns a `fallbackReason`. Native results report `pixelsChanged` and warn when nothing moved.

### File naming

Keep one stem across master and exports: `sources/campaign_v01.kra` →
`exports/campaign_v01.png`, with ratio variants such as `campaign_v01-1080x1920.png`.

### Canvas presets and export profiles

`doc_create` presets: `ig_post_4x5` (1080x1350, 144 DPI), `ig_square_1x1` (1080x1080, 144 DPI),
`ig_story_9x16` (1080x1920, 144 DPI; top 250px / bottom 380px / right 140px UI safe zones),
`hd_16x9` (1920x1080, 144 DPI), `concept_landscape_4k` (3840x2160, 300 DPI, RGBA U16),
`print_a4_300dpi` (2480x3508, 300 DPI, RGBA U16), `anim_1080p_12fps` (1920x1080, 72 DPI, 12 fps),
plus `custom`. Aliases: `story` / `reels`, `square`, `a4_print`, `animation_12fps`, `concept_4k`.

`doc_render_export` formats: `png`, `jpg`, `jpeg`, `webp`, `tiff`, `psd`, `pdf`, `kra`. Profiles:
`social_png_2x`, `web_jpg`, `print_tiff_300dpi`, `layers_png`, `animation_frames_png` (routed to
frame-sequence export via bridge `export_frame_sequence` or CLI `--export-sequence`).

## 5-skill overview

All skills are strictly in English and role-agnostic; they instruct agents to write on-canvas copy
in the client's target language.

| Skill | Focus |
| --- | --- |
| [oc-krita-core](./skills/oc-krita-core/SKILL.md) | Five-stage painting loop, `.kra` master vs export, 7-layer semantic stack (`04-shading` group layer), Alpha Inheritance, `doc_history` undo, Krita 5.x offline/bridge truth table, missing-app/bridge workflows |
| [oc-krita-illustration-painting](./skills/oc-krita-illustration-painting/SKILL.md) | Sketch, inking, Multiply/Colorize flats, Alpha-Inherited shading, programmatic strokes/fills and interactive brush engines, filter glow, mirror/silhouette QA |
| [oc-krita-concept-art](./skills/oc-krita-concept-art/SKILL.md) | Value-first speedpaint thumbnails, 3-value silhouettes, key/fill/rim mood studies, variation/turnaround sheets, storyboards |
| [oc-krita-vector-text](./skills/oc-krita-vector-text/SKILL.md) | `addShapesFromSvg` editable text, font/cmap verification, German/Turkish standards, speech bubbles and ad overlays, 9:16 safe zones |
| [oc-krita-animation-color](./skills/oc-krita-animation-color/SKILL.md) | 12 fps frame-by-frame animation, onion skin, RAM discipline, numbered PNG sequence handoff, color space and manual soft-proofing |

## Multilingual font verification

A font being installed does not guarantee required glyphs. Discover with
`krita_status { includeFonts: true, glyphSet: "german" | "turkish" | "latin_ext" }`, verify with
`doc_inspect { checkFonts: true, glyphSet }`, and confirm visually in `doc_render_export { mode: "preview" }`:

- **German:** `ä ö ü Ä Ö Ü ß`, uppercase `ẞ` (`U+1E9E`), quotes `„…“` (`U+201E`/`U+201C`),
  `€`, en-dash `–`, NFC normalization, `\u00A0` in `19,90 €` / `50 %`, and *Komposita* wrapping.
- **Turkish:** `ğ, ş, ı, İ, ö, ü, ç` and uppercase forms; dotless `ı` and dotted `İ` stay distinct.
- **Pan-European:** `latin_ext` diacritics such as `é è ê ë ñ ø æ œ ž š č ł`.

See `skills/oc-krita-vector-text/SKILL.md` for the full rules.

## Craft references

Skills are grounded in the official Krita 5.x manual at `https://docs.krita.org` (Basic Concepts,
General Concepts/Colors, Flat Coloring, Inking, Brush Engines, Clipping/Alpha Inheritance, Working
with Text, Soft Proofing, Animation).

## Development and test commands

From the workspace root:

```powershell
npm install
npm run build --workspace=oc-krita
npm run typecheck --workspace=oc-krita
npm run test --workspace=oc-krita
npm run verify
```

Conventions: every file <= 500 lines (documentation files target <= 260 lines). Documentation is in
English, strictly role-agnostic with no role names in `skills/**/SKILL.md`, and all tool references
are grounded in the 14 MCP tools listed above.

## Related documentation

- [Modular MCPs and registration](../README.md)
- [Repository overview](../../README.md)
