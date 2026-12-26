# Modular MCPs and Skills

`mcps/` holds optional, independent integrations for local creative tools. The four MCP servers
below are **bundled inside the single `oc-studio` npm package** — they are not published as
separate npm packages (there is no standalone npx install for any of them). OC-Studio does not bundle or
install the external applications themselves; each module connects to a tool that is already
present on the user's machine, and is activated only when registered in `opencode.json`. For npm
users, `/oc-doctor` is the primary setup: it wires `node_modules/oc-studio/mcps/oc-<name>/dist/index.js`
and the matching skill directories automatically (Node.js `>=20` on `PATH` is the runtime
prerequisite — the servers are invoked via `node`). The checkout paths in this guide
(`mcps/oc-<name>/dist/index.js`) are the contributor/development manual option.

This design keeps the core agency role prompts and methodology skills portable across studios with
different toolchains. Inkscape, GIMP 3, Krita 5, and Pixabay stock sourcing use modular
`mcps/oc-*` servers here. HyperFrames and FFmpeg are deliberately **not** forked into `mcps/`:
HyperFrames runs directly via its CLI and skills (refresh with `npx hyperframes skills update`),
and FFmpeg/ffprobe run directly as system CLIs guided by the bundled
`packages/oc-studio/skills/oc-ffmpeg-production/SKILL.md`.

### Which tool for which job

| Need | Tool / integration |
| --- | --- |
| Vector graphics, logos, print, PDF | Inkscape 1.4.x/1.5+ via `oc-inkscape` |
| Photo retouching, compositing, masks | GIMP 3.x via `oc-gimp` |
| Digital painting, illustration, concept art, 2D frame animation | Krita 5+ via `oc-krita` (`major >= 5`; 6+ for live-verified native-stroke experiments) |
| Stock photos, illustrations, vectors, B-roll video | Pixabay via `oc-pixabay` (24h cache, workspace download, attribution) |
| Programmatic motion graphics, kinetic typography, Reels scenes | HyperFrames CLI + skills |
| Cuts, 9:16 reframe, audio mix, subtitles, encoding, `ffprobe` QA | System FFmpeg/ffprobe + `oc-ffmpeg-production` |

HyperFrames exports frame-accurate HTML/CSS/GSAP motion scenes; FFmpeg handles final assembly,
-14 LUFS audio, UTF-8 subtitle burn-in, platform re-encoding, and `ffprobe` QA when a
platform-ready video is required.

### Missing tools: `/oc-doctor`, `oc_doctor`, `oc_doctor_apply`

For environment setup, missing local applications or MCPs, and updates, run `/oc-doctor` or
`oc_doctor` for a **read-only** check. Missing items are presented in the user's language with one
choice: install/fix all or selected targets. A single `oc_doctor_apply` (`confirm: true`) then
performs the batch install/fix silently and automatically re-verifies the environment.

Windows caveats: installers may trigger a UAC elevation prompt, a newly installed CLI may need a
PATH refresh or new session, and Krita's PyKrita bridge auto-launches Krita silently in the
background once installed and enabled (restart Krita only if it was already open during bridge
install/update; `OC_KRITA_AUTO_LAUNCH=0` disables auto-launch). Follow any notice from the doctor
and re-run the check before tool-dependent work.

## Module contract

Each directory under `mcps/` (except `_template`) is one self-contained module:

```text
mcps/<module>/
|-- package.json          # workspace package metadata and optional scripts
|-- README.md             # what the module provides and how to configure it
|-- src/                  # MCP server implementation, when the tool needs a server
`-- skills/               # optional tool-specific SKILL.md files
```

Rules for every module:

- Own its dependencies and configuration; do not modify `packages/oc-studio` to add a tool.
- Expose tool capabilities through MCP so roles can discover them at session time.
- Keep any tool-specific `SKILL.md` scoped to that tool; the bundled `packages/oc-studio/skills/`
  stay role-agnostic and tool-independent.
- Document prerequisites, permissions, and supported operations in the module README.
- Respect the 500-lines-maximum-per-file workspace convention and keep all documentation in English.

The root `package.json` includes `mcps/*` in `workspaces` and excludes `mcps/_template`.

## Available modules

| Module | What it provides |
| --- | --- |
| [`oc-inkscape/`](./oc-inkscape/README.md) | Zero-dependency Inkscape 1.4.x/1.5+ MCP server (14 tools) plus 5 role-agnostic vector design skills: core loop, social/ad formats, logo and brand marks, multilingual typography, and visual polish. |
| [`oc-gimp/`](./oc-gimp/README.md) | Zero-dependency GIMP 3.x headless Python-Fu MCP server (14 tools) plus 5 role-agnostic raster/photo skills: core loop, masks & compositing, color grading & retouch, typography & social, and export critique. |
| [`oc-krita/`](./oc-krita/README.md) | Zero-dependency Krita 5+ hybrid MCP server (14 tools) + authenticated loopback PyKrita bridge plugin + offline `.kra` inspector plus 5 role-agnostic illustration/animation skills: core loop, illustration & painting, concept art, vector text, and 2D animation & color management. |
| [`oc-pixabay/`](./oc-pixabay/README.md) | 8-tool stock sourcing MCP server (photos, illustrations, vectors, B-roll video) + role-agnostic `oc-pixabay-stock` skill: token-lean slim hits, 24h disk cache, free cached pagination/detail, and `workspace_path` downloads into `assets/stock/` or `projects/YYYY-MM-DD-slug/assets/stock/` with project-scoped `ATTRIBUTION.md` compliance. |

See each module's README for OpenCode V2 `mcp.servers` + `skills` registration, multilingual font
verification, and Windows 11 notes.

## Creating a new module from `_template`

1. Copy `mcps/_template/` to `mcps/<module-name>/` (lowercase letters, digits, and hyphens).
2. Update `package.json` (`name`, `description`, scripts) and `README.md` for the target tool.
3. Implement the MCP server under `src/` or adapt the example server listed by `opencode.json`.
4. Replace or extend `skills/example-tool/SKILL.md` with guidance that matches the real tool API.
5. Register the module in Windows `opencode.json`, reload OpenCode Desktop, and verify the tools
   appear in a session.
6. Add tests or a smoke check demonstrating the module's tool list and error handling.

See `mcps/_template/README.md` for the template's checklist.

## `opencode.json` registration examples

**Primary setup (npm users):** install the single `oc-studio` package (`opencode plugin add
oc-studio` or `"oc-studio"` / `"oc-studio@0.1.0"` in `plugins`) and run `/oc-doctor` — it wires the
bundled servers from `node_modules/oc-studio/mcps/oc-<name>/dist/index.js` (and their `skills/`
directories) into `opencode.json` automatically. **Contributor/development manual option:** the
checkout snippets below point at `mcps/oc-<name>/dist/index.js` inside a git clone. Node.js `>=20`
on `PATH` runs all four servers in both cases.

On Windows (OpenCode V2), user configuration lives at `~/.config/opencode/opencode.json` (or
`opencode.jsonc`, honoring `XDG_CONFIG_HOME` when set), with project-level overrides in
`.opencode/opencode.json` inside the workspace. Register MCP servers under `mcp.servers` (OpenCode
V2 does not place server names directly under `mcp`, and servers are enabled by default unless
`"disabled": true` is set); OpenCode prefixes tool names with `<server>_<tool>`.

The snippets below are illustrative templates. Replace each command, script path, and argument with
the actual installed executable or package for your machine, and confirm the exact MCP server
package name from its documentation before use. For npm installs the bundled equivalents are
`node_modules/oc-studio/mcps/oc-inkscape/dist/index.js`, `node_modules/oc-studio/mcps/oc-gimp/dist/index.js`,
`node_modules/oc-studio/mcps/oc-krita/dist/index.js`, and `node_modules/oc-studio/mcps/oc-pixabay/dist/index.js`
(with matching `.../skills` directories).

```json
{
  "mcp": {
    "servers": {
      "oc-inkscape": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-inkscape/dist/index.js"]
      },
      "oc-gimp": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-gimp/dist/index.js"]
      },
      "oc-krita": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-krita/dist/index.js"]
      },
      "oc-pixabay": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-pixabay/dist/index.js"],
        "protocol": "legacy"
      }
    }
  },
  "skills": [
    "C:/path/to/oc-studio/mcps/oc-inkscape/skills",
    "C:/path/to/oc-studio/mcps/oc-gimp/skills",
    "C:/path/to/oc-studio/mcps/oc-krita/skills",
    "C:/path/to/oc-studio/mcps/oc-pixabay/skills"
  ]
}
```

Register only the `oc-*` modules you actually use. `oc-pixabay` takes its key from
`PIXABAY_API_KEY` or `~/.config/opencode/oc-pixabay.json` (see its README). HyperFrames and FFmpeg
are invoked as CLIs rather than as forked MCP servers in this repository.

OpenCode V2 defaults `"protocol"` to `"auto"` (probes `2026-07-28` and falls back to standard MCP
`initialize`). You can optionally add `"protocol": "legacy"` for classic MCP servers to skip the
initial discovery probe, or register servers with `opencode mcp add --global <name> -- <command...>`.

OpenCode V2.6.7 Code Mode may expose MCP tools through the `execute` tool with discovery via
`search()` instead of listing every `<server>_<tool>` as a direct tool. Set `"codemode": false` on a
server entry when you want its tools available directly, or call them from Code Mode with
`execute`/`search()`.

If a module ships its own prebuilt local server in `mcps/<module>/dist/`, point that module's
command at its entry instead of `src/index.ts`.

### Permissions and safe operation

- Grant tool permissions explicitly in `opencode.json` or via session prompts; do not disable
  approvals globally for tools that write files or launch external applications.
- Local MCP servers inherit the user's desktop privileges, so only register modules from sources
  you trust and pin versions where possible.
- If a module is absent or fails to start, the core agency workflow still works: roles fall back to
  producing briefs, copy, direction, and previews without that tool.
- Use the built-in side Browser (`tools.browser.*`), `open_file`, `Session media`, and
  `oc_studio_preview` for review regardless of which local tools are registered.

## Related documentation

- [Repository overview](../README.md)
- [Core plugin guide](../packages/oc-studio/README.md)
- [Template module](./_template/README.md)
- [CHANGELOG](../CHANGELOG.md)
