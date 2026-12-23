# OC-Media

OC-Media is a pure OpenCode V2 AI creative agency workspace. It coordinates role-based creative
collaboration inside OpenCode Desktop and provides a Rune Desktop Studio for previewing, comparing,
and presenting campaign work.

The workspace keeps the orchestration plugin separate from optional creative tool integrations, so a
studio can adopt only the local tools it actually uses.

## Who this is for

- Creative teams and solo operators running campaigns from OpenCode Desktop on Windows.
- Studio leads assembling a repeatable brief-to-deliverable workflow.
- Contributors adding a new local tool integration as a self-contained MCP module.

## Repository layout

```text
oc-media/
|-- package.json                  # npm workspaces root and verification scripts
|-- tsconfig.base.json            # shared TypeScript settings
|-- packages/
|   `-- oc-media/                 # core OpenCode V2 plugin and Desktop Studio
|       |-- prompts/              # six agency role prompts
|       |-- skills/               # six bundled, role-agnostic methodology skills
|       |-- gui-experimental/     # Rune Desktop Studio manifest and UI
|       |-- src/                  # plugin source, RPC, and configuration
|       `-- tests/                # vitest suite
|-- mcps/
|   |-- README.md                 # module contract and registration guide
|   |-- _template/                # starting point for a new module
|   `-- <module>/                 # optional local MCP server + skills
`-- README.md                     # this overview
```

The root `package.json` declares workspaces for `packages/*` and `mcps/*`, excluding
`mcps/_template`. Root scripts:

- `npm run build` - build all workspaces that define a build script.
- `npm run typecheck` - typecheck all workspaces.
- `npm run typecheck:gui` - typecheck the Desktop Studio surface.
- `npm run test` - run all workspace test suites.
- `npm run verify` - run typecheck, GUI typecheck, build, and tests in sequence.

## Architecture

### Core plugin (`packages/oc-media`)

The package exports `.` (and `./server` as an alias), `./rpc`, and `./gui-experimental`:

- The server plugin orchestrates agency roles, configuration, delegation, and previews.
- The RPC surface supports the Desktop Studio and host integration.
- The GUI surface ships as a Rune plugin manifest (`plugin.toml`, contract `1.23`) and is
  loaded by OpenCode Desktop under `./gui-experimental`.

Its peer dependency is `@opencode/plugin >=2.6.0 <3`; the workspace lockfile resolves
`@opencode/plugin@2.6.7`.

### Agency roles

| Prompt | Remit |
| --- | --- |
| `creative-director.md` | Primary coordinator: brief analysis, `oc_delegate` planning and synthesis, previews |
| `brand-strategist.md` | Client and competitor research, audience insight, creative brief |
| `copywriter.md` | Campaign concepts, taglines, ads, social posts and carousels, short-form scripts |
| `art-director.md` | Visual direction, social posts, Stories, ads, graphic design, photo editing, original reference adaptation |
| `motion-designer.md` | Reels, short promotional video, animation, motion graphics |
| `brand-guardian.md` | Pre-delivery consistency, typography, aspect ratio, safe-zone, and alignment review |

See `packages/oc-media/README.md` for the full role and command description, and
`packages/oc-media/prompts/` for the authoritative prompt text.

### Bundled methodology skills

Six role-agnostic skills under `packages/oc-media/skills/` teach reusable craft: creative
direction, brand strategy research, advertising copywriting, art direction and design, motion and
video production, and pre-delivery quality review. They contain no role names or app-specific code,
so any contributor can use them alongside their own tools.

### Optional modular MCPs (`mcps/*`)

Local design and production tools are intentionally independent modules. Each module can provide an
MCP server and its own skills, registered only when installed. See `mcps/README.md` for the module
contract and Windows registration examples.

## OpenCode Desktop installation (Windows, Linux, macOS)

Prerequisites: Node.js with npm, and OpenCode Desktop v2.6.x (the workspace targets host 2.6.7).

1. Install workspace dependencies from the repository root:

   ```powershell
   npm install
   npm run verify
   ```

2. For local development, launch OpenCode Desktop with `--plugin-hot` pointed at this workspace so
   the Rune Desktop GUI half (`gui-experimental/`) live-reloads as files change, without packaging
   an archive:

   ```powershell
   opencode --plugin-hot .
   ```

   Replace `.` with the absolute workspace path if you launch from another directory, and check
   `opencode --help` for the exact flag syntax of your installed Desktop build. `--plugin-hot`
   reloads the GUI half only: edits to server-side `prompts/*.md`, `skills/oc-*/SKILL.md`, or
   `oc-media.json` require a server reload/restart to take effect.

3. To load the plugin persistently, register it in `opencode.json` (typically
   `%APPDATA%\opencode\opencode.json` on Windows, `~/.config/opencode/opencode.json` on
   Linux/macOS, or `.opencode/opencode.json` for a project) and restart the Desktop app. During
   local development on Windows, Linux, or macOS, point `plugins` at the local package directory
   with a `file:///` URL; once the package is published, use `"oc-media"`:

   ```json
   {
     "plugins": ["file:///absolute/path/to/oc-media/packages/oc-media"]
   }
   ```

   ```json
   {
     "plugins": ["oc-media"]
   }
   ```

   On Windows, use forward slashes in the `file:///` URL (for example,
   `file:///C:/path/to/oc-media/packages/oc-media`). See `mcps/README.md` for Windows
   `opencode.json` registration examples, including optional local tool modules.

4. Open the Desktop Studio to review deliverables. After editing a server-side prompt, skill, or
   `oc-media.json`, reload/restart the server so the updated text or configuration is picked up.

## Layered `oc-media.json` configuration

`oc-media.json` configures agency behavior in layers, with later layers overriding earlier ones:

1. Bundled defaults defined in `packages/oc-media/src/config.ts`.
2. User-level configuration: `%APPDATA%\opencode\oc-media.json` on Windows, otherwise
   `~/.config/opencode/oc-media.json`.
3. Workspace/project configuration: `.opencode/oc-media.json`, or `<workspace>/oc-media.json` when
   the former is absent.
4. Plugin options passed to the plugin.

The implemented shape has two top-level objects: `global` (`defaultEffort`, `directorId`,
`assetDirs`) and `roles`, an object keyed by role ID rather than an array. Each role entry accepts
`mode`, `model`, `defaultEffort`, `variantsByEffort`, `promptFile`, `defaultSkills`, `disabled`, and
`permissions` (plus optional `name`, `description`, and `instructions`). Optional MCP modules are
registered in `opencode.json` under `mcp`, not in `oc-media.json`.

The snippet below is an abbreviated excerpt of
[`packages/oc-media/examples/oc-media.example.json`](packages/oc-media/examples/oc-media.example.json),
which contains the full six-role default configuration:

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

## Adaptive effort: Low / Balanced / Deep

Effort is chosen per delegation through `oc_delegate` with
`effort: "low" | "balanced" | "deep"`, matched to the stakes of the work:

| Level | When to use | Expected depth |
| --- | --- | --- |
| Low | Quick drafts, single-format checks, confirming a direction | One pass, concise output, few variants |
| Balanced | Standard campaign assets with one review cycle | Concept, production, targeted revision |
| Deep | Brand-defining work, multi-format campaigns, unfamiliar markets | Research, multiple angles, explicit review loop |

The coordinating role states the chosen level and why, then adjusts only if new information changes
the risk.

## Desktop capabilities used by the workflow

- **Side Browser (`tools.browser.*`)**: inspect client and competitor websites, research public
  social pages, and check live HTML, SVG, or motion previews.
- **`open_file`**: open produced files directly in the Desktop session.
- **`Session media`**: attach and review visual or video material within the session.
- **`oc_media_preview`**: show deliverables in Studio Preview, Split Compare, or Browser mode.
- **`oc_delegate`**: assign work to roles sequentially or in parallel with an explicit effort level.

## Project convention: 500 lines maximum per file

Every file in this workspace is capped at **500 lines**. Prompts target roughly 35-70 lines,
methodology skills roughly 60-140 lines, and READMEs stay well under 300 lines. The limit keeps
agent prompts, skills, and documentation readable in one pass and reviewable in a single diff.
When adding material, split by concern rather than growing a single file toward the cap.

## Further reading

- [Plugin package guide](packages/oc-media/README.md)
- [Role prompts](packages/oc-media/prompts/)
- [Bundled skills](packages/oc-media/skills/)
- [Modular MCPs and registration](mcps/README.md)
