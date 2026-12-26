# oc-studio

Pure OpenCode V2 AI creative agency orchestration plugin, Rune Desktop Studio, and bundled local
media MCP servers.

Current npm release: **`0.1.0`** (`oc-studio@0.1.0`, npm-only — no GitHub Release). Release history is
kept in the root [CHANGELOG.md](https://github.com/huseyincig/oc-studio/blob/main/CHANGELOG.md).

## Quick start (single npm package)

Install from npm with `opencode plugin add oc-studio`, or add bare `"oc-studio"` (latest) or pinned
`"oc-studio@0.1.0"` to `plugins` as shown below. The four bundled MCP servers run via `node`, so
**Node.js `>=20` on `PATH` is a runtime prerequisite** for npm installs (not only for building).

Add the plugin to a project's `.opencode/opencode.json` or global
`~/.config/opencode/opencode.json` (honoring `XDG_CONFIG_HOME` when set):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["oc-studio"]
}
```

Reload OpenCode Desktop (approve `gui-experimental` in **Settings › Extensions › Plugins** if
prompted), then run `/oc-doctor` in a session to wire the bundled MCP paths and skill directories
into `opencode.json`, install Krita's bundled PyKrita bridge, and verify local tools (offering a
single approved batch fix for missing applications). No separate MCP npm packages are needed.

The single `oc-studio` package bundles:

- The server plugin (`dist/`), RPC surface, and Rune Desktop Studio GUI (`gui-experimental/`).
- Six agency roles (`prompts/`), one hidden Creative Lab seat prompt, and fourteen bundled
  methodology skills (`skills/`, including `oc-creative-lab`, `oc-creative-ideation`, and
  `oc-creative-critique`).
- Four zero-dependency MCP servers with `bin` entries (`oc-inkscape`, `oc-gimp`, `oc-krita`,
  `oc-pixabay`), their skills, and Krita's PyKrita bridge source under `mcps/oc-krita/pykrita`.

## Requirements

- OpenCode Desktop / host v2.6.x; peer dependency `@opencode/plugin >=2.6.0 <3` (lockfile: `2.6.7`).
- Node.js >= 20 on `PATH` as a **runtime prerequisite**: the bundled MCP servers are invoked via
  `node` (`node_modules/oc-studio/mcps/oc-<name>/dist/index.js` for npm installs), so npm users
  need Node `>=20` even without building from source; npm is also used for workspace builds and
  tests. Prebuilt `dist/` artifacts are tracked in git for the local checkout. External applications
  (Inkscape, GIMP, Krita, etc.) are installed separately as local tools, wired by `/oc-doctor`.

## Package exports

Declared in `package.json`:

| Export | Target | Purpose |
| --- | --- | --- |
| `.` | `dist/index.js` + `dist/index.d.ts` | Server plugin, roles, delegation, and previews |
| `./server` | `dist/index.js` + `dist/index.d.ts` | Alias of the server plugin entry |
| `./rpc` | `dist/rpc.js` + `dist/rpc.d.ts` | RPC surface used by the Desktop Studio |
| `./gui-experimental` | `gui-experimental/plugin.toml` | Rune Desktop GUI manifest (contract `1.23`) |

Published package files (`files` in `package.json`) include `dist`, `mcps`, `prompts`, `skills`,
`examples`, `gui-experimental`, `upstream-manifest.json`, `README.md`, `CHANGELOG.md`, and
`LICENSE`. `prepack` runs `scripts/bundle-mcps.mjs` to populate `mcps/` with the four built MCP
servers, their skills, and Krita's PyKrita bridge source, and to copy the root `CHANGELOG.md` into
the package. The GUI manifest follows the default-deny capability model: any
privileged host capability the Studio needs is declared explicitly in `plugin.toml`, and the GUI
publishes `oc-studio.studio.v1` (with fallback `oc-studio.studio`) for cross-plugin extensions.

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

Creative Lab ideation and critique use one hidden internal participant, `creative-lab-seat`
(`prompts/creative-lab-seat.md`), reached only through the validated `oc_delegate` seat branch
(`agent: "creative-lab-seat"`, `seatModel`, `seatRound: "ideation" | "critique"`, `seatLens`,
`seatLabel`). It is not a seventh production role: seats work blind from a shared brief, never run
final production, and hand chosen concepts back through `concepts.md` / `storyboard.md`. The chair
may draw `seatModel` values from the optional `global.creativeLab.models` pool described under
Configuration schema; with fewer than 2 distinct bare models it runs a labelled single-model
divergent pass instead of claiming a multi-model council.

Every role prompt includes the requirement:

> Always reply to the user in the language they write in (e.g., Turkish, English, etc.).

## 3-Layer agency workspace

The prompts and methodology skills standardize a three-layer layout for multi-client, multi-campaign
work. Top-level `assets/`, `exports/`, and `deliverables/` remain accepted for legacy or simple
single-project workspaces; no migration is required.

1. **Layer 1 — Optional Shared Media Library (`global.sharedLibraryDir`):** an implemented optional
   `oc-studio.json` global key (`~` expansion supported) pointing to a user-configured read-only
   resource pool (for example
   `~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`). `getState`
   resolves it as **read-only metadata** for the Studio Team view; it is never added to
   `assetDirs`, never scanned as workspace media, and never inside MCP write boundaries.
   `oc_fonts` additionally reads `<sharedLibraryDir>/fonts` and optionally mirrors installed fonts
   there when the directory exists. When a shared asset is used in a campaign, **copy it into**
   `projects/YYYY-MM-DD-slug/assets/` and preserve attribution; never link or hotlink outside the
   workspace. Do not create a duplicate stock archive inside `sharedLibraryDir`:
   `oc-pixabay` already manages central deduplicated stock downloads
   (`~/.oc-pixabay/library/`) and exports selected assets into the active project.
2. **Layer 2 — Active Session Workspace Root (one OpenCode workspace per client/channel, e.g. a
   `clients/<client>/` or `personal/<channel>/` directory opened as the session root):** permanent
   approved brand memory directly at workspace root in `brand/`:
   - `brand/profile.md` — company/channel profile, products/services, website, social handles,
     target audience.
   - `brand/brand-kit.json` — palette, typography, logo rules, visual constraints.
   - `brand/brand-voice.md` — tone, form of address, slogans, do/don't copy rules.

   Client-scoped reusable assets live in `assets/` (`logos/`, `products/`, `images/`, `videos/`,
   `templates/`). **Strict memory boundary:** only approved permanent brand facts go into `brand/`;
   campaign briefs, competitor research, drafts, and one-off creative decisions stay inside
   `projects/YYYY-MM-DD-slug/`. Set up a client/channel with the registered `/oc-init-client` slash
   command (non-destructive starter scaffold for `brand/`, `assets/` subfolders, and `projects/`,
   plus starter brand memory files; existing files are never overwritten) or simply describe the
   client/project in natural language and create the needed folders automatically.
3. **Layer 3 — Per-Campaign Project Folder (`projects/YYYY-MM-DD-slug/`):** a date-prefixed ASCII-safe
   slug prevents same-month collisions, sorts chronologically, and stays OS-safe across
   Linux/macOS/Windows; actual copy and content stay UTF-8 in the target language and script
   (DE/TR/EN examples). Subfolders are created **incrementally** (only what the job needs, no empty
   folder bloat for a single post): `brief.md` (objective, deliverables, constraints), `research/`
   (campaign-only competitor/reference research), `assets/` (campaign media, cutouts, copied
   shared/stock assets), `sources/` (editable masters: `.kra`, `.xcf`, `.svg`, HyperFrames projects,
   video edit timelines), `exports/` (drafts, WIP renders, alternatives), `deliverables/` (approved
   final delivery files).

**OpenCode session workspace and Studio active-project focus:** the plugin resolves the active
session's `location.directory` as the workspace root. That directory **must be the client/brand root
containing `brand/` and `projects/`** (for example `clients/acme/`), **not** a campaign subfolder
`projects/<id>/`: opening a campaign subfolder hides `brand/` and removes Studio's project selector,
which is rendered only when `projects/<id>/` folders are discovered at the workspace root.

Studio discovers assets under `global.assetDirs` (default `["assets", "outputs", "exports",
"deliverables", "brand", "projects"]`), pairs editable masters in `projects/<id>/sources/` with
exports in the same project's `exports/` or `deliverables/`, and exposes a project selector
(All, `__brand__`, and each `projects/<id>/` campaign). The `__brand__` brand & assets scope (labeled
"Brand & Shared" in the Studio UI) filters **top-level `brand/` and `assets/` only**;
`sharedLibraryDir` stays outside workspace scanning and is copy-in only. Its resolved path appears
in `getState().sharedLibraryDir` as informational metadata and is never added to `assetDirs` or MCP
write boundaries (`oc_fonts` separately reads `<sharedLibraryDir>/fonts` and optionally mirrors
installed fonts there when the directory exists).

## Bundled methodology skills

Each skill in `skills/` has valid YAML frontmatter (`name`, `description`) and teaches reusable
creative craft without hardcoding concrete role names or embedding external application code or
installers:

- `skills/oc-creative-direction/SKILL.md` - brief framing, message hierarchy, effort calibration,
  dependency sequencing, synthesis.
- `skills/oc-creative-lab/SKILL.md` - chair method for the Creative Lab council (Skip / Fast /
  Full modes, blind independent `creative-lab-seat` ideation via `oc_delegate` with `seatModel`,
  `seatRound`, `seatLens`, and `seatLabel`, bare-model distinctness with a labelled single-model
  divergent path below 2 distinct models, mechanism clustering and anonymization, fresh-context
  critique seat, quorum of at least 2 usable seats with one retry, Pareto `concepts.md`, and
  `storyboard.md` handoff; templates in `references/council-templates.md`).
- `skills/oc-creative-ideation/SKILL.md` - role-agnostic blind ideation method for one seat:
  audience insight, optional divergent-mechanism toolkit, anti-cliché checks, format-appropriate
  openings (no universal duration rule for static work), temporary lenses, and compact Idea Cards.
- `skills/oc-creative-critique/SKILL.md` - role-agnostic critique method for one seat: decision
  partner (not final deliverable QA) using mechanism-first evaluation, the logo-swap anti-cliché
  test, format-appropriate opening tests, decisive falsification against the simplest strong
  alternative, soft bands, and a Pareto frontier.
- `skills/oc-brand-strategy-research/SKILL.md` - brand audit, competitive landscape, audience
  insight, evidence hygiene, creative brief.
- `skills/oc-social-growth-research/SKILL.md` - hybrid Desktop Browser + `yt-dlp` discovery,
  workspace-local `brand-kit.json` / `brand-voice.md`, Reels/Shorts/Carousel/YouTube format
  architecture, authorized long-form repurposing, multilingual natural copy hygiene (DE/TR/EN
  examples).
- `skills/oc-advertising-copywriting/SKILL.md` - angles, hooks, message arcs, format adaptation,
  claim verification.
- `skills/oc-art-direction-design/SKILL.md` - visual territory, reference adaptation, composition,
  type and color systems, exports.
- `skills/oc-local-image-prep/SKILL.md` - 100% local, zero-API-key raster prep for <= 4 GB VRAM:
  `realesrgan-ncnn-vulkan` 4x upscale FIRST, `rembg` background removal SECOND,
  `assets/raw/` -> `assets/clean/*.png`, isolated environment and GIMP fallback policy.
- `skills/oc-scene-analysis/SKILL.md` - CPU-only PySceneDetect (`scenedetect-headless`) shot/scene
  boundary detection, `list-scenes` CSV, `save-images` reference keyframes, visual review, and
  `research/scenes/` vs. `assets/scenes/` output paths, with an FFmpeg fallback.
- `skills/oc-motion-video-production/SKILL.md` - beat sheets, sound-off legibility, pacing, safe
  zones, non-overlapping tool matrix (PySceneDetect, MakeMyClip Editor, HyperFrames, FFmpeg),
  export checks.
- `skills/oc-ffmpeg-production/SKILL.md` - role-agnostic FFmpeg/ffprobe delivery recipes: social
  profiles, H.264/AAC, -14 LUFS loudness, UTF-8 subtitles, `blackdetect`/`freezedetect`,
  verification, and system FFmpeg reuse by MakeMyClip.
- `skills/oc-voiceover-captions/SKILL.md` - role-agnostic multilingual voiceover and synced caption
  method: hardware-aware ONNX-first TTS selection, central `whisper.cpp`
  (`whisper-cli` + `ggml-small.bin`) word-level transcription for any Whisper language,
  speech-ready text normalization, 9:16 caption safe zones, music ducking and loudness mastering,
  licensing checks.
- `skills/oc-brand-guardian-qa/SKILL.md` - severity-ranked pre-delivery review, video delivery QA,
  and regression checks.

## Commands and desktop capabilities

The agency workflow uses the plugin's own tools (`oc_delegate`, `oc_studio_preview`, `oc_fonts`,
`oc_qa_check`, `oc_doctor`, `oc_doctor_apply`) alongside native OpenCode Desktop capabilities:

- `oc_delegate`: assign a role a self-contained brief, selecting sequential or parallel execution
  and `effort: "low" | "balanced" | "deep"`.
- `oc_studio_preview`: present deliverables in **Studio Preview**, **Split Compare** (candidate
  beside a brief, reference, or earlier version), or **Browser** mode.
- `oc_fonts`: `list` / `search` / `install` keyless open-source Google Fonts / Fontsource families
  with real `checkText` glyph checks for any language/script (1 family, max 4 weights per install);
  installed fonts are immediately available to Inkscape, GIMP, Krita, FFmpeg, and HyperFrames.
- `oc_icons`: fetch and cache keyless Lucide SVG icons (visible to `creative-director`,
  `art-director`, and `motion-designer`).
- `oc_infographic`: list AntV templates and render offline data/process infographics for
  HyperFrames/Browser (visible to `creative-director`, `art-director`, and `motion-designer`).
- `oc_qa_check`: automated technical QA on finished files (streams, black/frozen/silent ranges,
  expected dimensions/duration) with SHA-256 proofs in `qa-report.json`; it does not judge content
  quality (director and Brand Guardian only).
- `oc_doctor` / `oc_doctor_apply`: read-only environment check and explicit approved batch fixes
  (including explicit-only `repo-update` and `oc-studio-models`; `"seslen-tts"` is an optional
  target, never in `"all"`).
- `tools.browser.*`: the built-in side Browser for client and competitor websites, public social
  research, and live HTML, SVG, or HyperFrames previews.
- `open_file`: open a produced file in the Desktop session.
- `Session media`: attach and inspect visual or video media in the session.
- `/oc-init-client`: an implemented registered slash command that non-destructively scaffolds
  `brand/`, `assets/` (`logos/`, `products/`, `images/`, `videos/`, `templates/`), and `projects/`
  plus starter `brand/profile.md`, `brand/brand-kit.json`, and `brand/brand-voice.md` in the session
  workspace; existing files are preserved. Clients and campaigns can also be created through
  natural-language requests without this command.
- Slash commands (all six): `/oc-doctor` (environment check and wiring, see below), `/oc-init-client`
  (above), and the effort locks `/oc-low`, `/oc-balanced`, `/oc-deep`, `/oc-auto`. An effort lock
  takes precedence over a per-delegation `effort` (and switches the session model variant when
  available); `/oc-auto` clears the lock. Without a lock, a `#variant` pinned on a role's `model`
  wins over the delegation's `effort`, which wins over the role's `defaultEffort`.

### Which tool for which job

| Need | Tool / integration |
| --- | --- |
| Vector graphics, logos, print, PDF | Inkscape via bundled `oc-inkscape` MCP |
| Photo retouching, compositing, masks | GIMP 3 via bundled `oc-gimp` MCP |
| Digital painting, illustration, concept art, 2D frame animation | Krita 5 via bundled `oc-krita` MCP (live ops auto-launch a silent managed background bridge) |
| Stock photos, illustrations, vectors, B-roll video | Pixabay via bundled `oc-pixabay` MCP (24h cache, workspace download, attribution) |
| Pre-edit scene boundaries, shot rhythm, reference keyframes | PySceneDetect (`scenedetect-headless`) via bundled `oc-scene-analysis`; outputs in `research/scenes/<video-slug>/` or `assets/scenes/<video-slug>/` |
| Talking-head / multi-source video editing, transcript edits, silence/retake removal, J/L-cuts, word-highlighted captions, NLE XML | MakeMyClip Editor (`@makemyclip/editor`, upstream `editor` skill / `makemyclip-editor` MCP, Node >= 24) with `clip ui` browser timeline; system FFmpeg and central `whisper.cpp` reuse |
| Programmatic motion graphics, kinetic typography, Reels scenes | Upstream HyperFrames CLI + upstream skills |
| Voiceover, narration, spoken Reels, synced captions, multilingual transcription (TR/DE/EN examples) | Turkish `seslen-tts` (optional doctor target `"seslen-tts"`) when `oc_doctor` reports it installed, else `edge-tts`; `edge-tts` for other languages (free online; no API key); optional offline `hyperframes tts` (Kokoro-82M) or EMA Lightning (Turkish); paid cloud TTS strictly opt-in; central `whisper.cpp` (`whisper-cli` + `ggml-small.bin`) via bundled `oc-voiceover-captions` |
| Custom filters (`blackdetect`/`freezedetect`), bespoke audio mixing, transcoding, `ffprobe` QA | System FFmpeg/ffprobe CLI + bundled `oc-ffmpeg-production` |
| Hybrid social/video research, brand memory, growth formats, long-form repurposing | Desktop Browser (`tools.browser.*`) + `yt-dlp` + bundled `oc-social-growth-research` |
| 4x raster upscale and background removal (<= 4 GB VRAM, 0 API keys) | `realesrgan-ncnn-vulkan` then `rembg` + bundled `oc-local-image-prep` |
| Fonts for any language/script (keyless search, bounded install, real `checkText` glyph checks) | `oc_fonts` (`list` / `search` / `install`, 1 family / max 4 weights per call, optional `<sharedLibraryDir>/fonts` mirroring) |
| Lucide SVG icons (keyless, on demand) | `oc_icons` (visible to `creative-director`, `art-director`, and `motion-designer`) |
| Data, process, comparison infographics (still, or timed HyperFrames composition holding a static frame; any GSAP motion is authored separately) | `oc_infographic` (AntV, offline; visible to `creative-director`, `art-director`, and `motion-designer`) |

External applications are not bundled into the plugin; their four zero-dependency MCP servers
(`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`), skills, and Krita's PyKrita bridge source are
bundled in `oc-studio` and wired by `/oc-doctor` (see `../../mcps/README.md` for the module contract
in a git checkout). HyperFrames (`heygen-com/hyperframes`) is used directly via its
upstream CLI and skills (refresh with `npx hyperframes skills update`) and is never forked here;
its rendered scenes pass through FFmpeg delivery and QA when needed. MakeMyClip Editor
(`@makemyclip/editor`, Node >= 24) is used directly via its upstream `editor` skill and
`makemyclip-editor` MCP (interactive `clip ui` timeline previewable in the OpenCode Desktop right
Browser pane); it always reuses system FFmpeg via `MAKEMYCLIP_FFMPEG_PATH` and the single central
`whisper.cpp` runtime via `MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL` (set in the
`makemyclip-editor` MCP server environment, not the agent shell). `oc_doctor`'s `whisper-model`
item reports the single central model path: `~/.cache/oc-studio/whisper/ggml-small.bin` on
Linux/macOS or `%LOCALAPPDATA%\oc-studio\cache\whisper\ggml-small.bin` on Windows (~466 MiB
multilingual TR/DE/EN, CPU-friendly, no GPU or API cost); pass that literal path to direct
`whisper-cli` commands. FFmpeg and `ffprobe` are used directly as installed system CLIs guided by
`skills/oc-ffmpeg-production/SKILL.md`. PySceneDetect (`scenedetect-headless`) runs CPU-only in an
isolated Python environment managed by `/oc-doctor` (never global system pip or GIMP/Krita Python;
zero GPU/API/LLM requirement). Auto-Editor is intentionally excluded: licensing limits plus native
`blackdetect`/`freezedetect` and MakeMyClip silence/retake removal already cover that workflow.

### Environment check and batch fixes

`/oc-doctor` (or `oc_doctor`) runs a read-only check of local applications and MCPs. Missing or
outdated items are presented in the user's language with one choice: install/fix all or selected
targets. A single `oc_doctor_apply` (`confirm: true`) then performs the batch install/fix silently
(including installing Krita's bundled PyKrita bridge source), wires the four bundled
`oc-inkscape`, `oc-gimp`, `oc-krita`, and `oc-pixabay` MCP server paths and their skill directories
into `opencode.json` (`mcp.servers` and `skills`) via the `opencode-config` target, and
automatically re-verifies the environment. On Windows, allow any UAC elevation prompt, expect a
PATH refresh or new session for newly installed CLIs. A live `oc-krita` bridge operation silently
auto-launches Krita in the background once the PyKrita plugin is installed and enabled
(`autoLaunchBridge` in `krita_status`, `OC_KRITA_AUTO_LAUNCH=0` to disable); only restart Krita if
it is already open while updating the bridge plugin or if auto-launch fails. Re-check with
`oc_doctor` before starting tool-dependent work.

On first setup that one question also asks — as a multi-select — which languages you produce in
and tunes recommendations to your hardware profile (see `global.hardware` below); the choice is
saved as `global.productionLanguages` in `oc-studio.json`. It is an optimization, never a
restriction: later work in another language reuses installed engines (including the single
shared central `ggml-small.bin`) and prepares only what is missing. Install plans list upfront
downloads separately from first-use weights (for example Seslen voice/recognizer models fetched
on first run, unless already cached).

Doctor-managed local CLI targets also include `yt-dlp` (public metadata and authorized client pulls),
`realesrgan` (`realesrgan-ncnn-vulkan` upscaling), `rembg` (isolated CPU/ONNX background removal via
`uv tool` / `pipx` / managed venv, never global system or app-embedded Python),
`scenedetect-headless` (CPU-only PySceneDetect in an isolated Python environment), central
`whisper.cpp` (`whisper-cli` + single `ggml-small.bin`), and `@makemyclip/editor` (Node >= 24).
`edge-tts` is the doctor-managed online TTS CLI. The five optional explicit-only targets
`tesseract`, `ema-lightning`, `seslen-tts` (primary Turkish TTS), `cmudict` (CMUdict English
pronunciation dictionary for Turkish TTS), and `antv-infographic` are installed only when
selected by name, never via `"all"`. If a local image CLI is missing, fall back to GIMP 3 masks and
LoHalo/NoHalo scaling; if `scenedetect` is
missing, `oc-scene-analysis` falls back to FFmpeg `select='gt(scene,0.3)'` keyframe extraction.

`/oc-doctor` also probes an optional, explicit-only `oc-studio-models` recommendation. It reads the
declarative recommended preset from
[`examples/oc-studio.opencode-go.json`](examples/oc-studio.opencode-go.json), matches it against the
live model catalog, and only marks it fixable when at least one unconfigured role's model is
available (filtering `variantsByEffort` to advertised variants). A role `fallback` is written only when
the same provider offers that model, and is never promoted to primary; `global.creativeLab` is written
only when no config layer defines it (`{ "models": [] }` counts) and at least two of its models are in
the catalog. Apply it explicitly with
`oc_doctor_apply` (`targets: ["oc-studio-models"], confirm: true`) to project
(`.opencode/oc-studio.json`) or global (`~/.config/opencode/oc-studio.json`) `oc-studio.json`; existing
global settings, custom roles, already-configured role models, and any `fallback` (including `null`)
are preserved. `"all"` never includes `oc-studio-models`.

**Migrating from the earlier preset:** the doctor does not upgrade roles that already have a model; it
reports `already_ok` when all of them do. To adopt the current distribution, copy `model`,
`variantsByEffort`, `fallback`, and `global.creativeLab` from the preset into your `oc-studio.json`, or
remove those keys and apply `oc-studio-models` again.

`repo-update` is a second explicit-only doctor target
(`oc_doctor_apply` with `targets: ["repo-update"], confirm: true`), never included in `"all"`. For
local git checkouts with a clean working tree, it runs `git pull --ff-only`, `npm install`, and
`npm run build` to update the checkout and rebuild `dist/`; it is not applicable to npm-installed
packages.

## Configuration schema

`oc-studio.json` is resolved in layers, with later layers overriding earlier ones: bundled defaults
(`src/config.ts`), user-level settings (`$XDG_CONFIG_HOME/opencode/oc-studio.json` or
`~/.config/opencode/oc-studio.json` across Windows, macOS, and Linux, with a Windows fallback to
`%APPDATA%\opencode\oc-studio.json` only if the primary file is absent), workspace/project
configuration (`.opencode/oc-studio.json`, falling back to `<workspace>/oc-studio.json`), and plugin
options.

The implemented shape has two top-level objects: `global` (`defaultEffort`, `directorId`,
`assetDirs`, optional `sharedLibraryDir`, optional `watchdog`, optional `hardware`, optional
`productionLanguages`, optional `creativeLab`, optional `toolSurfaces`, optional `qa`, optional
`fallback`) and `roles`, an object keyed by role ID (not an array).
`assetDirs` defaults to `["assets", "outputs", "exports", "deliverables", "brand", "projects"]`.
`global.sharedLibraryDir` is optional (`~` expansion is resolved in `getState`); it is exposed as
read-only metadata for Studio and is never added to `assetDirs` or MCP write boundaries, while
`oc_fonts` reads `<sharedLibraryDir>/fonts` and optionally mirrors installed fonts there when the
directory exists. Optional `global.creativeLab.models` is an array of bare model identifiers the
chair may draw `seatModel` values from for Creative Lab seats; it does not configure production
roles, and the distinct-model and quorum rules in `oc-creative-lab` still apply. Optional
`global.creativeLab.variantsByModel` maps a bare `provider/model` to per-tier seat variants. Each role
entry accepts `mode`, `model`, `defaultEffort`, `variantsByEffort`, `fallback`,
`promptFile`, `defaultSkills`, `disabled`, and `permissions` (plus optional `name`, `description`,
and `instructions`). Default effort modes are `"auto"`, `"low"`, `"balanced"`, and `"deep"`;
`variantsByEffort` maps each tier to a model variant such as `"low"`, `"medium"`, or `"high"`.
Optional MCP modules are registered in `opencode.json` under `mcp`. All six bundled roles default to
`"balanced"`.

`roles.<id>.fallback` is `{ "model": "provider/model[#variant]", "variantsByEffort": { ... } }`, or
`null` to disable it. It is a single hop, used when the role's `model` is missing from the catalog or
cooling down after a rate limit, a repeated transient error, or a deprecated model (never after quota,
payment, account, or authentication errors). The fallback uses only its own variant map. Switching a
running session requires the same provider as `model`; a cross-provider fallback applies to delegations.

`global.hardware` is optional and tunes heavy local work to the machine: `profile` (`"auto"` by
default, or `"compact"`, `"standard"`, or `"workstation"`), `preferredVideoEncoder` (a verified
FFmpeg encoder name), and `realesrganTileSize` (the `realesrgan-ncnn-vulkan -t` tile size; `0` or
32–1024). The tiers resolve the `auto` profile as `compact` (small tiles, one heavy job at a
time), `standard` (balanced concurrency and tile sizes), or `workstation` (higher heavy-job
concurrency and automatic tile size, `0`, letting Real-ESRGAN choose). Call `oc_doctor` with
`{ section: "hardware" }` once before the
first encode or upscale for the fast-path resolved profile — verified
`ffmpegInputArgs`/`ffmpegVideoArgs`, `maxHeavyConcurrentJobs`, `whisperThreads`,
`hyperframesConcurrency`, and `realesrganTileSize` — and reuse it for the session; when it is
unavailable, fall back to `libx264` and one heavy job at a time. `maxHeavyConcurrentJobs` (1–8),
`whisperThreads` (1–32), and `hyperframesConcurrency` (1–8) override the tier-derived values.

### Optional limits

Every key below is optional. Out-of-range numbers are clamped and non-numbers ignored, both with a
warning.

| Key | Default | Range | Effect |
| --- | --- | --- | --- |
| `global.watchdog.maxInterruptAttempts` | `2` | 1–5 | Failed interrupt calls tolerated per worker turn |
| `global.watchdog.maxAlternationRepeats` | `5` | 2–10 | Cap on A-B repeats before an alternating tool cycle counts; `maxIdenticalToolCalls` applies when lower |
| `global.hardware.maxHeavyConcurrentJobs` | by tier | 1–8 | Recommended concurrent heavy jobs |
| `global.hardware.whisperThreads` | by CPU and tier | 1–32 | Recommended `whisper.cpp` threads |
| `global.hardware.hyperframesConcurrency` | by CPU and tier | 1–8 | Recommended HyperFrames concurrency |
| `global.toolSurfaces.launchTimeoutMs` | `15000` | 3000–120000 | Preview tool launch timeout |
| `global.toolSurfaces.listTimeoutMs` | `6000` | 1000–60000 | Tool status, list, and stop command timeout |
| `global.toolSurfaces.maxManagedClipProcesses` | `4` | 1–8 | Concurrent managed MakeMyClip processes |
| `global.qa.totalTimeoutMs` | `600000` | 30000–3600000 | Total `oc_qa_check` time budget |
| `global.fallback.rateLimitCooldownMs` | `300000` | 60000–900000 | Cooldown after a rate limit without a retry-after hint |
| `global.fallback.transientCooldownMs` | `120000` | 30000–600000 | Cooldown after a repeated transient error |
| `global.fallback.deprecatedCooldownMs` | `3600000` | 60000–86400000 | Cooldown after a deprecated-model error |

`toolSurfaces` is read when the plugin loads, so reload after changing it.

The JSON below shows the built-in `global` defaults plus the optional `sharedLibraryDir` key.
The full six-role default configuration is in
[`examples/oc-studio.example.json`](examples/oc-studio.example.json); a directly copyable recommended
provider preset is available in
[`examples/oc-studio.opencode-go.json`](examples/oc-studio.opencode-go.json):

```json
{
  "global": {
    "defaultEffort": "auto",
    "directorId": "creative-director",
    "assetDirs": ["assets", "outputs", "exports", "deliverables", "brand", "projects"],
    "sharedLibraryDir": "~/OC-Studio-Workspace/shared-assets"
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
      "defaultSkills": ["oc-creative-direction", "oc-creative-lab"],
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
      "defaultSkills": ["oc-brand-strategy-research", "oc-social-growth-research", "oc-scene-analysis"],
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
- **Assets**: list captures under Research and badge icons for quick review.
- **Team**: show the configured agency team view, including read-only shared-library metadata.

Studio capabilities are declared in `gui-experimental/plugin.toml` (which publishes the
`oc-studio.studio.v1` cross-plugin contract, with fallback `oc-studio.studio`), and the Studio's
types are checked with `npm run typecheck:gui` from the repository root.

## Development scripts

Run from the repository root:

```powershell
npm run typecheck --workspace=packages/oc-studio
npm run typecheck:gui
npm run build --workspace=packages/oc-studio
npm run test --workspace=packages/oc-studio
```

Or run `npm run verify` to check every workspace at once (`typecheck`, `typecheck:gui`, `build`,
`test`, `check:prompts`, `check:package`, `check:secrets`, `check:repo`). The `<= 500 lines` limit
applies to source modules under `src/`, `gui-experimental/`, `mcps/*/src/`, and `scripts/` — not to
every text file in the package. Before publishing, the maintainer runs `npm run release:check` and
`npm pack --dry-run --workspace=packages/oc-studio`; see the root
[CHANGELOG.md](https://github.com/huseyincig/oc-studio/blob/main/CHANGELOG.md).

### Local git-checkout development and live updates

For development from source, clone `https://github.com/huseyincig/oc-studio` and register
`packages/oc-studio` in a project's `.opencode/opencode.json` or global
`~/.config/opencode/opencode.json` with a `file:///` URL (use forward slashes on Windows):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["file:///C:/path/to/oc-studio/packages/oc-studio"]
}
```

OpenCode V2 watches `gui-experimental/` live, while the server plugin loads compiled `dist/`
artifacts: after editing server-side TypeScript sources under `src/`, run `npm run build
--workspace=packages/oc-studio` and reload or restart the OpenCode server. After editing
`prompts/*.md`, `skills/oc-*/SKILL.md`, or `oc-studio.json`, reload or restart the server.
Run `opencode plugin list` to confirm `oc-studio` is registered, and approve/enable the GUI part in
OpenCode Desktop **Settings › Extensions › Plugins** if prompted so the **OC-Studio** panel
and `oc_studio_preview` tool become available in sessions.

This `file:///` registration loads `packages/oc-studio` from the local git checkout. For the
single-package npm distribution, use `"plugins": ["oc-studio"]` as in the Quick start. See the
[root README](../../README.md) for installation steps.
