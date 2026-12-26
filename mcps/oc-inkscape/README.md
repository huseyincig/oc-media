# oc-inkscape

`oc-inkscape` is an optional, zero-dependency module that connects OpenCode V2 to a local
Inkscape installation through 14 MCP tools and 5 role-agnostic vector design skills. It is intended
for any agent designing SVGs, social visuals, logos, multilingual typography, or polished vector
artwork in Inkscape.

The module does not install Inkscape or bundle fonts. It operates only on files you authorize, and
`skills/` contains guidance only — no executable code.

This server is **bundled inside the single `oc-studio` npm package** — it is not published as a
separate npm package (never fetch it as a standalone npx package). For npm users the primary setup is
installing `oc-studio` and running `/oc-doctor`, which wires
`node_modules/oc-studio/mcps/oc-inkscape/dist/index.js` and its skill directory automatically.
The manual registration snippets below use checkout paths (`mcps/oc-inkscape/dist/index.js`) for
contributor/development setups.

## Prerequisites

- **Inkscape** installed locally. Windows 11 with Inkscape 1.4.x is the primary tested target;
  Linux and macOS with Inkscape 1.4.x or 1.5+ use the same tool surface, but verify host-specific
  CLI behavior with `inkscape_status`.
- **OpenCode Desktop / V2 2.6.x** (the workspace targets host 2.6.7).
- **Node.js >= 20 on `PATH`** — runtime prerequisite: the bundled server is invoked via `node`
  (`node_modules/oc-studio/mcps/oc-inkscape/dist/index.js` for npm installs); npm is additionally
  needed only if you build the local MCP server or run tests.
- Fonts for the client's target language installed on the host (see font verification below).

## Setup (Windows 11)

1. Install Inkscape and confirm `inkscape --version` works from the same user account that runs
   OpenCode Desktop.
2. Build the local server if `dist/index.js` is not present:

   ```powershell
   npm install
   npm run build --workspace=oc-inkscape
   ```

3. Register **both** the MCP server (under OpenCode V2's `mcp.servers` map — **not** directly
   under `mcp`, and using optional `"disabled": true` rather than V1 `"enabled"`) and the skill
   directory in `~/.config/opencode/opencode.json` (user level) or `.opencode/opencode.json`
   (project level). Replace `C:/.../oc-studio` with your actual checkout path, using forward slashes:

   ```json
   {
     "mcp": {
       "servers": {
         "oc-inkscape": {
           "type": "local",
           "command": ["node", "C:/.../oc-studio/mcps/oc-inkscape/dist/index.js"]
         }
       }
     },
     "skills": ["C:/.../oc-studio/mcps/oc-inkscape/skills"]
   }
   ```

   You can also register the server via the V2 CLI:

   ```powershell
   opencode mcp add --global oc-inkscape -- node C:/.../oc-studio/mcps/oc-inkscape/dist/index.js
   ```

   OpenCode V2 defaults `protocol` to `"auto"` (probes `2026-07-28` and automatically falls back to
   standard MCP `initialize`), which connects cleanly with `oc-inkscape`. You may optionally add
   `"protocol": "legacy"` to skip the initial discovery probe. In OpenCode V2.6.7 Code Mode, MCP
   tools may be surfaced through `execute` and `search()` instead of direct tool names; set
   `"codemode": false` on the server entry when you want the 14 tools listed directly as
   `oc-inkscape_<tool>`, or call them through `execute`/`search()` in Code Mode. If the package is
   installed from npm instead of a local checkout, there is no separate `oc-inkscape` npm package
   to fetch: run `/oc-doctor` (it wires `node_modules/oc-studio/mcps/oc-inkscape/dist/index.js`
   and the bundled skills), or register that bundled `dist/index.js` path manually.

4. Reload OpenCode Desktop and confirm the 14 tools appear as `oc-inkscape_<tool>` in a session.
5. Run a non-destructive smoke check: call `oc-inkscape_inkscape_status`, then `oc-inkscape_doc_create`
   with a temporary canvas and `oc-inkscape_doc_render_preview`.

## Setup (Linux / macOS)

Prerequisites and `opencode.json` keys are identical. Use POSIX paths and the same `mcp` + `skills`
registration:

```json
{
  "mcp": {
    "servers": {
      "oc-inkscape": {
        "type": "local",
        "command": ["node", "/absolute/path/to/oc-studio/mcps/oc-inkscape/dist/index.js"]
      }
    }
  },
  "skills": ["/absolute/path/to/oc-studio/mcps/oc-inkscape/skills"]
}
```

On Linux, Inkscape resolves fonts through fontconfig; install the client's language fonts at the
system or user level, discover them with `inkscape_status { includeFonts: true, fontQuery: "<family>" }`,
and check coverage with `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "german" | "turkish" | "latin_ext" }`
before setting type. On macOS, grant the terminal / OpenCode process access to the Inkscape binary if
required by the OS.

### Permissions and safe operation

Grant write/export permissions explicitly in `opencode.json` or via session approval prompts; do
not disable approvals globally for tools that write files or launch external applications. Work on
copies of client masters, use `doc_save` and `doc_history` as rollback checkpoints, and verify
every render and export before delivery.

## 14-tool reference

| Tool | What it does |
| --- | --- |
| `inkscape_status` | Reports Inkscape binary/version and host readiness; with `includeFonts: true` (optional `fontQuery`, `glyphSet`, `checkText`) also lists installed fonts and cmap coverage |
| `doc_create` | Creates a new SVG with an exact preset or explicit dimensions/viewBox |
| `doc_open` | Opens an existing SVG as the working document |
| `doc_inspect` | Inspects layers, IDs, bounds, text nodes and glyph coverage; `includeGeometry: true` triggers Inkscape `--query-all` internally, `checkFonts: true` / `glyphSet` verify cmap coverage |
| `doc_save` | Saves the editable Inkscape SVG master (repeat saves to the session-owned `savedPath` need no `overwrite: true`; other existing workspace files require `overwrite: true`) |
| `doc_history` | Lists, compares, or restores document history snapshots |
| `doc_open_in_inkscape` | Opens the working document in the desktop Inkscape application |
| `doc_edit_batch` | Applies multiple DOM edits with `$0`/`$1` intra-batch ID references, including `create_tile_clones` (linked grid/radial `<use>` tiles, max 400) |
| `doc_write_svg` | Replaces a document with complete authored SVG markup |
| `doc_align_distribute` | Aligns/distributes `targetIds` relative to `canvas`, `safe_zone`, `selection`, or `target` |
| `doc_path_ops` | Booleans (`union`, `difference`, `intersection`, `division`, `exclusion`), `object_to_path`, `stroke_to_path`, `text_to_path`, inset/outset, simplify, `trace_bitmap` |
| `doc_lpe` | Applies, updates, or removes DOM Live Path Effects on `<path>` targets (`action: "apply" | "update" | "remove"`) |
| `doc_render_preview` | Renders PNG previews with grid, safe zones, region zoom, backdrop control |
| `doc_export` | Exports SVG, PDF, and PNG via 5 named profiles, including layer exports and `textToPath: true` |

### `doc_export` profiles

All five `profile` values are valid `doc_export` arguments:

| Profile | Behavior |
| --- | --- |
| `social_png_2x` | PNG at 192 DPI for 2x social canvases |
| `web_svg` | Plain SVG (`format: "plain-svg"`) with `pruneDefs: true`; standard SVG gradients survive, while Inkscape editor metadata and unused defs are stripped |
| `print_pdf_text_to_paths` | 300 DPI PDF with `textToPath: true` applied to the export only |
| `icon_pack` | Square PNGs at `[32, 64, 180, 512, 1024]` by default; override with `sizes` |
| `layers_png` | One page-sized PNG per visible top-level layer, named `<prefix>-<layerId>.png` (e.g. `exports/layer-01-background.png` when `outputPath: "exports/layer"`); `outputPath` controls the directory and filename prefix |

You can also pass `format: "plain-svg"` with `pruneDefs: true` directly instead of `profile: "web_svg"`, and
`textToPath: true` on any export call. Hide guide groups with `display: none` before exporting so they
never leak into `layers_png` or other exports.

### Filename convention

Keep one filename stem from master to export: `sources/campaign_v01.svg` →
`exports/campaign_v01.png`; a ratio variant appends its size, `campaign_v01-1080x1920.png`.

Logo geometry guidance (measuring, mirroring, repeats, holes and seams):
[construction reference](./skills/oc-inkscape-logo-brand/references/construction.md).

## 5-skill overview

All skills are strictly in English and role-agnostic; they instruct agents to write on-canvas copy
in the client's target language.

| Skill | Focus |
| --- | --- |
| [oc-inkscape-core](./skills/oc-inkscape-core/SKILL.md) | Five-stage design loop, semantic layers, parametric shapes and `<use>` clones, batch vs full write, Windows 1.4.x truth table |
| [oc-inkscape-social-ads](./skills/oc-inkscape-social-ads/SKILL.md) | Exact social presets, 9:16 UI safe zones, 3-second hierarchy, 60-30-10 color, mobile sizes, layer exports |
| [oc-inkscape-logo-brand](./skills/oc-inkscape-logo-brand/SKILL.md) | Modular grid, optical centering, booleans, monograms/loops, tracing cleanup, 4-way legibility stress test, handoff pack |
| [oc-inkscape-typography](./skills/oc-inkscape-typography/SKILL.md) | Font discovery and `cmap` verification, German standards, *Komposita*, Turkish/pan-European diacritics, `tspan`, `textPath`, `textToPath` export |
| [oc-inkscape-visual-polish](./skills/oc-inkscape-visual-polish/SKILL.md) | Elements of Design, gradients, shadows/inner shadow/glow, clip/mask/pattern/marker, LPEs, 7-point visual critique checklist |

## German and multilingual font verification

A font being installed does not guarantee the required characters. Always discover fonts with
`inkscape_status { includeFonts: true }` (optionally `fontQuery`, `glyphSet`, `checkText`), then check
the document with `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "german" | "turkish" | "latin_ext" }`,
and finally inspect a region-zoom `doc_render_preview`:

- **German:** `ä ö ü Ä Ö Ü ß`, uppercase Eszett `ẞ` (`U+1E9E`), quotes `„…“` (`U+201E`/`U+201C`),
  `€`, en-dash `–`, and non-breaking spaces in `19,90 €` / `50 %`. If a display font lacks `ẞ`
  for uppercase styling, use the documented `SS` fallback rather than a silent substitution.
- **Long compounds (*Komposita*):** width-check words such as *Weihnachtsangebote*,
  *Qualitätsversprechen*, and *Kundenservice-Garantie* with
  `doc_inspect { docId, includeGeometry: true, checkFonts: true, glyphSet: "german" }`. `includeGeometry: true`
  triggers Inkscape `--query-all` internally and converts its px output to viewBox user units in `geometry`.
  Hyphenate only at semantic boundaries on narrow 4:5 / 9:16 canvases.
- **Turkish:** `ğ, ş, ı, İ, ö, ü, ç` (dotless `ı` and dotted `İ` are distinct).
- **Pan-European:** `latin_ext` diacritics such as `é è ê ë ñ ø æ œ ž š č ł`.

See `skills/oc-inkscape-typography/SKILL.md` for the full rules.

## Windows Inkscape 1.4.x reality check

Never trust exit code 0 alone: verify with
`doc_inspect { docId, includeGeometry: true, checkFonts: true }` / `doc_render_preview` and output files.
`doc_path_ops` booleans (`union`, `difference`, `intersection`, `division`, `exclusion`) auto-prepend
Inkscape's internal `object-to-path` action; you can also call `doc_path_ops { op: "object_to_path" }`
explicitly. Avoid the `text-convert-to-glyphs` crasher (use `doc_export` with
`profile: "print_pdf_text_to_paths"` or `textToPath: true` on an export copy; `doc_path_ops { op: "text_to_path" }`
is a separate path operation). `includeGeometry: true` triggers Inkscape `--query-all` internally and
returns both px and viewBox user units. Use an explicit contrasting backdrop because near-white
previews can trigger Inkscape's auto-dark backdrop. The full truth table lives in
`skills/oc-inkscape-core/SKILL.md`.

## Development and test commands

From the workspace root:

```powershell
npm install
npm run build --workspace=oc-inkscape
npm run typecheck --workspace=oc-inkscape
npm run test --workspace=oc-inkscape
npm run verify
```

Conventions: every file <= 500 lines (these docs target <= 420 lines), documentation in English,
strictly role-agnostic with no hardcoded role names in `skills/**/SKILL.md`, and all tool references
grounded in the 14 MCP tools listed above.

## Related documentation

- [Modular MCPs and registration](../README.md)
- [Repository overview](../../README.md)
