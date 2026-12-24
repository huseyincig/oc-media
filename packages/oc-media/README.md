# oc-media

Pure OpenCode V2 AI creative agency orchestration plugin and Rune Desktop Studio.

## Requirements

- OpenCode Desktop / host v2.6.x; peer dependency `@opencode/plugin >=2.6.0 <3` (lockfile: `2.6.7`).
- Node.js with npm for workspace builds and tests.

## Package exports

Declared in `package.json`:

| Export | Target | Purpose |
| --- | --- | --- |
| `.` | `dist/index.js` + `dist/index.d.ts` | Server plugin, roles, delegation, and previews |
| `./server` | `dist/index.js` + `dist/index.d.ts` | Alias of the server plugin entry |
| `./rpc` | `dist/rpc.js` + `dist/rpc.d.ts` | RPC surface used by the Desktop Studio |
| `./gui-experimental` | `gui-experimental/plugin.toml` | Rune Desktop GUI manifest (contract `1.23`) |

Published package files include `dist`, `prompts`, `skills`, `examples`, `gui-experimental`,
`README.md`, and `LICENSE`. The GUI manifest follows the default-deny capability model: any
privileged host capability the Studio needs is declared explicitly in `plugin.toml`.

## Agency roles

Role prompts live in `prompts/`. Each prompt states the role's remit, working method, and
division of labor, without artificial tool bans or software-engineering processes.

| Role file | Responsibility |
| --- | --- |
| `creative-director.md` | Primary agent: brief analysis, sequential or parallel `oc_delegate` planning with `effort: "low" \| "balanced" \| "deep"`, synthesis, and preview presentation |
| `brand-strategist.md` | Client website, product, and identity analysis; competitor Instagram, Facebook, and Reddit research via the built-in Browser and installed web/social MCPs; audience insight and creative brief |
| `copywriter.md` | Campaign concepts, taglines, ad copy, Instagram and Facebook posts and carousels, Reels scripts, hooks, and CTAs |
| `art-director.md` | Visual direction, social posts, Stories, ads, graphic design, photo editing, and original adaptation of reference designs using installed design MCPs or skills |
| `motion-designer.md` | Reels, short promotional videos, animations, and motion graphics using installed motion or video MCPs or skills |
| `brand-guardian.md` | Pre-delivery review of brand consistency, typography, readability, aspect ratios (9:16, 4:5, 1:1, 16:9), UI safe zones, and copy-visual alignment |

Every role prompt includes the requirement:

> Always reply to the user in the language they write in (e.g., Turkish, English, etc.).

## Bundled methodology skills

Each skill in `skills/` has valid YAML frontmatter (`name`, `description`) and teaches reusable
creative craft without hardcoding concrete role names or embedding external application code or
installers:

- `skills/oc-creative-direction/SKILL.md` - brief framing, message hierarchy, effort calibration,
  dependency sequencing, synthesis.
- `skills/oc-brand-strategy-research/SKILL.md` - brand audit, competitive landscape, audience
  insight, evidence hygiene, creative brief.
- `skills/oc-advertising-copywriting/SKILL.md` - angles, hooks, message arcs, format adaptation,
  claim verification.
- `skills/oc-art-direction-design/SKILL.md` - visual territory, reference adaptation, composition,
  type and color systems, exports.
- `skills/oc-motion-video-production/SKILL.md` - beat sheets, sound-off legibility, pacing, safe
  zones, export checks.
- `skills/oc-brand-guardian-qa/SKILL.md` - severity-ranked pre-delivery review and regression
  checks.

## Commands and desktop capabilities

The agency workflow centers on two plugin tools plus native OpenCode Desktop capabilities:

- `oc_delegate`: assign a role a self-contained brief, selecting sequential or parallel execution
  and `effort: "low" | "balanced" | "deep"`.
- `oc_media_preview`: present deliverables in **Studio Preview**, **Split Compare** (candidate
  beside a brief, reference, or earlier version), or **Browser** mode.
- `tools.browser.*`: the built-in side Browser for client and competitor websites, public social
  research, and live HTML, SVG, or HyperFrames previews.
- `open_file`: open a produced file in the Desktop session.
- `Session media`: attach and inspect visual or video media in the session.

Production tools such as Krita, GIMP, Inkscape, HyperFrames, FFmpeg, or image and video generation
are not bundled into the plugin; they are connected independently as optional MCP modules or skills.
See `../../mcps/README.md`.

## Configuration schema

`oc-media.json` is resolved in layers, with later layers overriding earlier ones: bundled defaults
(`src/config.ts`), user-level settings (`$XDG_CONFIG_HOME/opencode/oc-media.json` or
`~/.config/opencode/oc-media.json` across Windows, macOS, and Linux, with a Windows fallback to
`%APPDATA%\opencode\oc-media.json` only if the primary file is absent), workspace/project
configuration (`.opencode/oc-media.json`, falling back to `<workspace>/oc-media.json`), and plugin
options.

The implemented shape has two top-level objects: `global` (`defaultEffort`, `directorId`,
`assetDirs`) and `roles`, an object keyed by role ID (not an array). Each role entry accepts
`mode`, `model`, `defaultEffort`, `variantsByEffort`, `promptFile`, `defaultSkills`, `disabled`,
and `permissions` (plus optional `name`, `description`, and `instructions`). Default effort modes
are `"auto"`, `"low"`, `"balanced"`, and `"deep"`; `variantsByEffort` maps each tier to a model
variant such as `"low"`, `"medium"`, or `"high"`. Optional MCP modules are registered in
`opencode.json` under `mcp`.

The JSON below is an abbreviated excerpt of
[`examples/oc-media.example.json`](examples/oc-media.example.json), which contains the full
six-role default configuration:

```json
{
  "global": {
    "defaultEffort": "auto",
    "directorId": "creative-director",
    "assetDirs": ["assets", "outputs", "exports", "deliverables", "."]
  },
  "roles": {
    "creative-director": {
      "mode": "primary",
      "model": null,
      "defaultEffort": "balanced",
      "variantsByEffort": {
        "low": "low",
        "balanced": "medium",
        "deep": "high"
      },
      "promptFile": "prompts/creative-director.md",
      "defaultSkills": ["oc-creative-direction"],
      "disabled": false,
      "permissions": {}
    },
    "brand-strategist": {
      "mode": "subagent",
      "model": null,
      "defaultEffort": "balanced",
      "variantsByEffort": {
        "low": "low",
        "balanced": "medium",
        "deep": "high"
      },
      "promptFile": "prompts/brand-strategist.md",
      "defaultSkills": ["oc-brand-strategy-research"],
      "disabled": false,
      "permissions": {}
    }
  }
}
```

## Desktop Studio features

The `gui-experimental` surface provides the Studio experience for reviewing creative output:

- **Studio Preview**: inspect a single deliverable at its intended aspect ratio.
- **Split Compare**: compare two versions, or a deliverable against a brief or reference.
- **Browser**: open live HTML/SVG or motion previews in the Desktop side Browser.
- **Session media**: surface media produced during a session for quick review and handoff.

Studio capabilities are declared in `gui-experimental/plugin.toml`, and the Studio's types are
checked with `npm run typecheck:gui` from the repository root.

## Development scripts

Run from the repository root:

```powershell
npm run typecheck --workspace=packages/oc-media
npm run typecheck:gui
npm run build --workspace=packages/oc-media
npm run test --workspace=packages/oc-media
```

Or run `npm run verify` to check every workspace at once. All text files in this package follow the
workspace convention of 500 lines maximum per file.

### Local loading and live updates

Register the package directory in a project's `.opencode/opencode.json` or global
`~/.config/opencode/opencode.json` with a `file:///` URL (use forward slashes on Windows):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["file:///C:/path/to/oc-media/packages/oc-media"]
}
```

OpenCode V2 watches `gui-experimental/` live, while the server plugin loads compiled `dist/`
artifacts: after editing server-side TypeScript sources under `src/`, run `npm run build
--workspace=packages/oc-media` and reload or restart the OpenCode server. After editing
`prompts/*.md`, `skills/oc-*/SKILL.md`, or `oc-media.json`, reload or restart the server.
Run `opencode plugin list` to confirm `oc-media` is registered, and approve/enable the GUI part in
OpenCode Desktop **Settings › Extensions › Plugins** if prompted so the **OC-Media Studio** panel
and `oc_media_preview` tool become available in sessions.

Once published, `"plugins": ["oc-media"]` loads the package by name. See the
[root README](../../README.md) for installation steps.
