# OC-Studio

OC-Studio is a pure OpenCode V2 AI creative agency workspace. It coordinates role-based creative
collaboration inside OpenCode Desktop and provides a Rune Desktop Studio for previewing, comparing,
and presenting campaign work.

The single `oc-studio` npm package ships everything needed for the workflow: the orchestration
plugin, the Rune Desktop Studio GUI, six agency roles, fourteen bundled methodology skills
(including `oc-creative-lab`), four zero-dependency local MCP servers (`oc-inkscape`, `oc-gimp`,
`oc-krita`, `oc-pixabay`) with their skills, and Krita's PyKrita bridge source. External creative
applications remain optional local installs.

## Quick start (single npm package)

Prerequisites: OpenCode Desktop / host v2.6.x. No separate MCP npm packages are needed.

1. Add the plugin to a project's `.opencode/opencode.json` or global
   `~/.config/opencode/opencode.json` (honoring `XDG_CONFIG_HOME` when set):

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["oc-studio"]
   }
   ```

2. Reload OpenCode Desktop (approve `gui-experimental` in **Settings › Extensions › Plugins** if
   prompted), then run `/oc-doctor` in a session. `/oc-doctor` checks local tools, wires the
   bundled `oc-inkscape`, `oc-gimp`, `oc-krita`, and `oc-pixabay` MCP server paths and their skill
   directories into `opencode.json`, installs Krita's bundled PyKrita bridge, and offers a single
   approved batch fix for missing local applications (`oc_doctor_apply`). Re-run `/oc-doctor`
   after any install to verify the environment before tool-dependent work.

For editing this repository from a git checkout instead, see
[Local git-checkout development](#local-git-checkout-development-windows-linux-macos).

## Who this is for

- Creative teams and solo operators running campaigns from OpenCode Desktop on Windows.
- Studio leads assembling a repeatable brief-to-deliverable workflow.
- Contributors adding a new local tool integration as a self-contained MCP module.

## Repository layout

```text
oc-studio/
|-- package.json                  # npm workspaces root and verification scripts
|-- tsconfig.base.json            # shared TypeScript settings
|-- packages/
|   `-- oc-studio/                 # core OpenCode V2 plugin and Desktop Studio
|       |-- prompts/              # six agency role prompts
|       |-- skills/               # fourteen bundled, role-agnostic methodology skills
|       |-- gui-experimental/     # Rune Desktop Studio manifest and UI
|       |-- src/                  # plugin source, RPC, and configuration
|       `-- tests/                # vitest suite
|-- mcps/
|   |-- README.md                 # module contract and registration guide
|   |-- _template/                # starting point for a new module
|   `-- oc-*/                     # four zero-dependency MCP servers + skills + PyKrita bridge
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

### Core plugin (`packages/oc-studio`)

The package exports `.` (and `./server` as an alias), `./rpc`, and `./gui-experimental`:

- The server plugin orchestrates agency roles, configuration, delegation, and previews.
- The RPC surface supports the Desktop Studio and host integration.
- The GUI surface ships as a Rune plugin manifest (`plugin.toml`, contract `1.23`) and is
  loaded by OpenCode Desktop under `./gui-experimental`; it publishes the cross-plugin contract
  `oc-studio.studio.v1` (with fallback `oc-studio.studio`).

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

See `packages/oc-studio/README.md` for the full role and command description, and
`packages/oc-studio/prompts/` for the authoritative prompt text.

### 3-Layer agency workspace

The role prompts and bundled skills organize multi-client work in three layers (top-level `assets/`,
`exports/`, and `deliverables/` remain accepted for legacy/simple workspaces):

| Layer | Path | Role |
| --- | --- | --- |
| 1. Optional Shared Media Library | `global.sharedLibraryDir` (implemented optional `oc-studio.json` key, e.g. `~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) | Read-only cross-client asset pool resolved in `getState` as informational metadata; never added to `assetDirs` or MCP write boundaries and never scanned as workspace media. `oc_fonts` additionally reads `<sharedLibraryDir>/fonts` and optionally mirrors installed fonts there when the directory exists; `oc_icons` likewise mirrors freshly downloaded pinned Lucide SVGs into `<sharedLibraryDir>/icons/lucide/` (never promoting custom client workspace SVGs). Copy any used asset into the active campaign's `assets/` with attribution, never link/hotlink, and do not create a duplicate stock archive (`oc-pixabay` manages `~/.oc-pixabay/library/` and exports into the active project) |
| 2. Client / Personal Channel | Active session workspace root (one OpenCode workspace per client/channel, e.g. a `clients/<client>/` or `personal/<channel>/` directory opened as the session root) | Permanent approved brand memory directly at workspace root in `brand/profile.md`, `brand/brand-kit.json`, `brand/brand-voice.md`, plus reusable client assets in top-level `assets/` (`logos/`, `products/`, `images/`, `videos/`, `templates/`); strict memory boundary keeps campaign briefs, competitor research, drafts, and one-off decisions out of `brand/` |
| 3. Per-Campaign Project | `projects/YYYY-MM-DD-slug/` | Date-prefixed ASCII-safe slug (chronological, collision-free, OS-safe; UTF-8 DE/TR/EN content); subfolders created incrementally: `brief.md`, `research/`, `assets/`, `sources/`, `exports/`, `deliverables/` |

Initialize a client/channel with the registered `/oc-init-client` slash command (non-destructive
starter scaffold for `brand/`, `assets/` subfolders, and `projects/` plus starter brand memory files;
existing files are never overwritten) or simply describe the client/project in natural language and
create the needed folders automatically.

**OpenCode session workspace:** point the session at the **client/brand root containing `brand/` and
`projects/`** (for example `clients/acme/`), **not** a campaign subfolder `projects/<id>/`. Opening a
campaign subfolder hides `brand/` and removes Studio's project selector, which appears only when
`projects/<id>/` folders are discovered at the workspace root. OC-Studio resolves the session's
`location.directory` as the workspace root and discovers files under `global.assetDirs` (default
`["assets", "outputs", "exports", "deliverables", "brand", "projects"]`), pairing masters in
`projects/<id>/sources/` with exports in the same project. The `__brand__` brand & assets scope
(labeled "Brand & Shared" in the Studio UI) filters **top-level `brand/` and `assets/` only**; `sharedLibraryDir` stays outside workspace scanning and is copy-in only. See
[the plugin package guide](packages/oc-studio/README.md) and
[the Studio extension addendum](packages/oc-studio/docs/studio-extension-contract.md) for details.

### Bundled methodology skills

Fourteen role-agnostic skills under `packages/oc-studio/skills/` teach reusable craft: **Creative Lab
Council** (`oc-creative-lab`), `oc-creative-ideation` (creative ideation), `oc-creative-critique`
(creative critique), creative direction, brand strategy research, social growth research,
advertising copywriting, art direction and design, local image preparation, scene analysis, motion
and video production, FFmpeg production and delivery, voiceover and synced captions, and
pre-delivery quality review. `oc-creative-lab` (**Creative Lab Council**) handles open-ended briefs
with blind multi-model ideation, named cliché anti-goals, mechanism deduplication, anonymized
critique, and a Pareto concept frontier written to `projects/YYYY-MM-DD-slug/concepts.md`, followed
by an approval gate and `storyboard.md` handoff; already-concrete production requests skip it.
Together they chain
OpenCode Desktop Browser + `yt-dlp` discovery, workspace-local brand memory, 100% local raster
upscaling (`realesrgan-ncnn-vulkan`) and background removal (`rembg`), CPU-only PySceneDetect
(`scenedetect-headless`), MakeMyClip Editor (`@makemyclip/editor`), central `whisper.cpp`
(`whisper-cli` + `ggml-small.bin`), MCPs, upstream HyperFrames (version pinned in
`packages/oc-studio/upstream-manifest.json`), FFmpeg, and local-first
voiceover/captions (`hyperframes tts`, `edge-tts`, optional `seslen-tts`). None
of their skill bodies name a concrete agency role or embed external application code or installers
(the folder identifier `oc-brand-guardian-qa` is a name, not a role binding), so any contributor can
use them alongside their own tools.

`oc-art-direction-design` includes on-demand craft references for
[static design](packages/oc-studio/skills/oc-art-direction-design/references/static-design-recipes.md),
[carousels](packages/oc-studio/skills/oc-art-direction-design/references/carousel-design-recipes.md),
and
[infographics](packages/oc-studio/skills/oc-art-direction-design/references/infographic-design-guide.md).
Their anti-slop notes are advisory craft guidance, not a delivery score or gate.

### Bundled local MCP modules (`mcps/*`)

`mcps/oc-inkscape`, `mcps/oc-gimp`, `mcps/oc-krita`, and `mcps/oc-pixabay` are four
zero-dependency local MCP servers with their own skills (plus Krita's PyKrita bridge source under
`mcps/oc-krita/pykrita`). `scripts/bundle-mcps.mjs` copies them into `packages/oc-studio/mcps/` at
pack time, so the single `oc-studio` npm package ships them all; `/oc-doctor` wires their paths in
`opencode.json`. The external applications themselves are still local installs. See
`mcps/README.md` for the module contract and Windows registration examples.

## Toolchain and environment setup

### Which tool for which job

| Need | Tool / integration |
| --- | --- |
| Vector graphics, logos, print, PDF | Inkscape 1.4.x/1.5+ via bundled `oc-inkscape` MCP |
| Data, process, comparison infographics (still, or timed HyperFrames composition holding a static frame; any GSAP motion is authored separately) | `oc_infographic` (AntV Infographic, offline) rendered via HyperFrames or the Desktop Browser, not Inkscape |
| Photo retouching, compositing, masks | GIMP 3.x via bundled `oc-gimp` MCP |
| Digital painting, illustration, concept art, 2D frame animation | Krita 5+ via bundled `oc-krita` MCP + PyKrita bridge |
| Stock photos, illustrations, vectors, B-roll video | Pixabay via bundled `oc-pixabay` MCP (24h cache, workspace download, attribution) |
| Pre-edit scene boundaries, shot rhythm, reference keyframes | CPU-only PySceneDetect (`scenedetect-headless`) guided by bundled `oc-scene-analysis`; `research/scenes/<video-slug>/` or `assets/scenes/<video-slug>/` (`hyperframes keyframes` is only for authored HyperFrames compositions) |
| Talking-head / multi-source editing, transcript edits, silence/retake removal, J/L-cuts, word-highlighted captions, NLE XML | MakeMyClip Editor (`@makemyclip/editor`, upstream `editor` skill / `makemyclip-editor` MCP, Node >= 24) with `clip ui` browser timeline |
| Programmatic motion graphics, kinetic typography, Reels scenes, local beat/audio analysis, local TTS | Upstream HyperFrames CLI (version pinned in `packages/oc-studio/upstream-manifest.json`) + allowlisted skills (`hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`; never forked) |
| Voiceover, narration, spoken Reels, synced captions, TR/DE/EN transcription | Turkish `seslen-tts` (optional doctor target `"seslen-tts"`) when `oc_doctor` reports it installed, else `edge-tts` (online voices); `edge-tts` for other languages; optional offline `hyperframes tts` (Kokoro-82M; needs `kokoro-onnx` + `soundfile`) or EMA Lightning (Turkish, single voice); cloud Azure/ElevenLabs strictly opt-in. Central `whisper.cpp` (`whisper-cli` + `ggml-small.bin`) via `oc-voiceover-captions` (`hyperframes transcribe` defaults to English-only `small.en`) |
| Custom filters (`blackdetect`/`freezedetect`), bespoke audio mixing, transcoding, `ffprobe` QA | System FFmpeg/ffprobe CLI guided by bundled `oc-ffmpeg-production` |
| Hybrid social/video discovery, brand memory, Reels/Shorts/Carousel/YouTube formats, long-form repurposing | Desktop side Browser (`tools.browser.*`) + `yt-dlp` guided by bundled `oc-social-growth-research` |
| Local 4x upscale and product background removal (0 API keys, <= 4 GB VRAM) | `realesrgan-ncnn-vulkan` then `rembg` guided by bundled `oc-local-image-prep`; `assets/raw/` -> `assets/clean/*.png` |
| Lucide SVG icons (keyless, on demand) | `oc_icons`; cached in `assets/icons/lucide/` and `shared-assets/icons/lucide/` |
| Official brand logos | `media-use resolve --type logo` (`theSVG`, then GitHub org avatar, then favicon) |
| Website assets, fonts, tokens, Lottie | `hyperframes capture <url> --skip-vision` (`--local-file` for local HTML) |
| Reference analysis and revision diff | `hyperframes measure` with PySceneDetect; `hyperframes diff` |
| Fonts for any language/script (keyless search, bounded install, real `checkText` glyph checks) | `oc_fonts` (`list` / `search` / `install`; 1 family, max 4 weights per call; optional `<sharedLibraryDir>/fonts` mirroring) |
| Client and competitor websites, live HTML or motion previews | Desktop side Browser (`tools.browser.*`) |
| Deliverable review, Split Compare | `oc_studio_preview` |

### Clean upstream strategy

- **Inkscape, GIMP 3, Krita 5+, Pixabay:** connected through the four zero-dependency MCP servers
  bundled in `oc-studio` (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`), wired by
  `/oc-doctor`; no separate MCP npm packages are needed. Once the `oc_krita_bridge` plugin is
  installed and enabled, `oc-krita` silently auto-launches a managed background Krita on demand
  for live bridge operations (`autoLaunchBridge` / `backgroundBridgeActive` in `krita_status`,
  10-minute idle stop,
  disable with `OC_KRITA_AUTO_LAUNCH=0`); no manual Krita restart is needed. Only ask for a restart
  when Krita is already open while updating the bridge plugin or if auto-launch fails.
- **PySceneDetect (`scenedetect-headless`):** CPU-only shot/scene detection in an isolated Python
  environment managed by `/oc-doctor` (never global system pip or GIMP/Krita Python; zero
  GPU/API/LLM requirement), guided by `packages/oc-studio/skills/oc-scene-analysis/SKILL.md`.
- **MakeMyClip Editor (`@makemyclip/editor`):** used directly via its upstream `editor` skill and
  `makemyclip-editor` MCP (Node >= 24; interactive `clip ui` timeline previewable in the OpenCode
  Desktop right Browser pane). Always reuses the installed system FFmpeg via
  `MAKEMYCLIP_FFMPEG_PATH` and the single central `whisper.cpp` runtime via
  `MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL` (set in the `makemyclip-editor` MCP
  server environment, not the agent shell). `oc_doctor`'s `whisper-model` item reports the single
  central model path: `~/.cache/oc-studio/whisper/ggml-small.bin` on Linux/macOS or
  `%LOCALAPPDATA%\oc-studio\cache\whisper\ggml-small.bin` on Windows (~466 MiB multilingual
  TR/DE/EN, CPU-friendly, no GPU or API cost); pass that literal path to direct `whisper-cli`
  commands and never download duplicate Whisper models. Keep timelines and DaVinci Resolve /
  Premiere Pro / Final Cut Pro XML in `projects/YYYY-MM-DD-slug/sources/`, drafts in `exports/`,
  approved finals in `deliverables/`.
- **HyperFrames (version pinned in `packages/oc-studio/upstream-manifest.json`):** used directly
  upstream from `heygen-com/hyperframes` via its CLI and upstream skills; refresh with
  `npx hyperframes skills update`. It is never forked into this repo.
  Built-in local commands are used directly: `beats <audio> --json` and
  `audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json`
  (100% local beat-sync and energy/drop detection, never cloud/HeyGen upload, no Librosa),
  `audio --place-at`, `tts` (Kokoro-82M for `en-us`, `en-gb`, `es`, `fr-fr`, `hi`, `it`, `pt-br`,
  `ja`, `zh`), `normalize-audio`, `catalog` / `add` (~450 editable registry blocks), `check`,
  `compare`, `grade-compare`, `keyframes` (authored compositions only), and `snapshot`.
  **Upstream core skills:** keep HyperFrames' full upstream core skill set intact (`hyperframes`,
  `hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`)
  so `hyperframes` never reports a missing core skill; prefer local workflows (`oc-pixabay`,
  `oc-scene-analysis`, `oc-voiceover-captions`, `media-use` local mixing/SFX/LUTs) and skip paid
  cloud generation calls unless explicitly approved. Rendered scenes pass through FFmpeg for standalone muxing,
  subtitles, platform re-encoding, and `ffprobe` QA when needed.
  **Three tiers:** offline (`--local-only` / local CLI: `beats`, `audio`, `measure`, `diff`,
  `check`, local SFX/LUTs); free online with no sign-in (`media-use resolve --type sfx|logo`,
  `capture --skip-vision`); and paid/sign-in by explicit opt-in only (HeyGen catalog,
  `media-use generate`, HyperFrames Pro `reverse-any-video` / `style-sampling`, AI vision
  captioning). `capture` URL mode rejects `localhost`/private IPs, and neither it nor the Desktop
  Browser records the whole desktop.
- **FFmpeg / ffprobe:** used directly as installed system CLIs, guided by the bundled
  `packages/oc-studio/skills/oc-ffmpeg-production/SKILL.md` (H.264/AAC profiles, standalone
  sidechain ducking, ASS/SRT burn-in, `blackdetect`/`freezedetect`, and `ffprobe` verification).
  No FFmpeg MCP fork is required. **Single loudness owner:** MakeMyClip for its timelines,
  otherwise two-pass `ffmpeg loudnorm` (`hyperframes normalize-audio` only adjusts one clip's
  volume) — never double-normalize. Auto-Editor is intentionally
  excluded due to licensing limits and because FFmpeg native filters plus MakeMyClip
  silence/retake removal cover the same workflow.

### `/oc-init-client`

`/oc-init-client` is an implemented, registered slash command for non-destructive client workspace
setup in the active session workspace. It creates missing `brand/`, `assets/` (`logos/`, `products/`,
`images/`, `videos/`, `templates/`), and `projects/` folders plus starter `brand/profile.md`,
`brand/brand-kit.json`, and `brand/brand-voice.md` files, and reports existing entries as skipped
without overwriting them. It is a convenience shortcut; clients and campaign projects can also be
created naturally in conversation.

### `/oc-doctor`, `oc_doctor`, and `oc_doctor_apply`

For setup, missing local applications or MCPs, and tool updates, use `/oc-doctor` or call
`oc_doctor` for a **read-only** environment check. The coordinator presents the missing or outdated
items in the user's language and asks **once** whether to install/fix all of them or only selected
targets. After that single choice, `oc_doctor_apply` (`confirm: true`) performs the batch
install/fix without further per-item prompts and automatically re-verifies the environment.

On first setup that one question also asks — as a multi-select — which languages you produce in
and tunes recommendations to your hardware profile; the choice is saved as
`global.productionLanguages` in `oc-studio.json`. It is an optimization, never a restriction:
later work in another language reuses installed engines (including the single shared central
`ggml-small.bin`) and prepares only what is missing. Install plans list upfront downloads
separately from first-use weights (for example Seslen voice/recognizer models fetched on first
run, unless already cached).

Caveats worth stating honestly: on Windows an installer may trigger a UAC elevation prompt, a
newly installed CLI may require a PATH refresh or new session before it is visible, and a live
`oc-krita` bridge operation auto-launches Krita silently in the background once the PyKrita plugin
is installed and enabled (no manual restart unless Krita is already open during a bridge update).
Follow any restart or elevation notice returned by the doctor and re-run the check before
tool-dependent work.

Doctor-managed local CLI targets also include `yt-dlp` (public metadata and authorized client pulls),
`realesrgan` (`realesrgan-ncnn-vulkan` 4x upscale), `rembg` (isolated CPU/ONNX background removal),
`scenedetect-headless` (CPU-only PySceneDetect in an isolated Python environment), `edge-tts`
(local TTS CLI installed and probed by `/oc-doctor` in an isolated environment for TR/DE and fast
synced subtitles), central `whisper.cpp` (`whisper-cli` + single `ggml-small.bin`), and
`@makemyclip/editor` (Node >= 24); `rembg`, `scenedetect-headless`, and `edge-tts` are installed via
`uv tool` / `pipx` / a managed venv, never into system or app-embedded Python. When a local image CLI is unavailable, fall back cleanly to GIMP 3
masks and LoHalo/NoHalo scaling; when `scenedetect` is unavailable, `oc-scene-analysis` falls back to
FFmpeg `select='gt(scene,0.3)'` keyframe extraction.

Five optional targets can be requested by name: `tesseract` (advisory OCR for delivery QA),
`ema-lightning` (offline Turkish TTS in an isolated CPU-only venv), `seslen-tts` (primary Turkish
TTS in an isolated venv), `cmudict` (CMUdict English pronunciation dictionary for Turkish TTS),
and `antv-infographic` (for `oc_infographic`); none is included in `"all"`. AntV output carries HTML text in SVG `<foreignObject>`, so it is rendered by
HyperFrames or a browser, offline with local Lucide SVGs and fonts; use `oc-inkscape` for editable
SVG.

The optional `oc-studio-models` target is explicit-only and is never included in `targets: ["all"]`.
When the live model catalog supports the recommended models, `/oc-doctor` can suggest the
declarative role model & variant preset in
[`packages/oc-studio/examples/oc-studio.opencode-go.json`](packages/oc-studio/examples/oc-studio.opencode-go.json)
and ask whether to apply it to project (`.opencode/oc-studio.json`) or global
(`~/.config/opencode/oc-studio.json`) `oc-studio.json`; existing role model assignments, fallbacks,
Creative Lab settings, and custom roles are preserved, and unavailable models and unsupported variants
are filtered out.

Existing preset users are not upgraded automatically, because roles that already have a model are left
alone. See the migration note under
[Commands and desktop capabilities](packages/oc-studio/README.md#commands-and-desktop-capabilities).

`repo-update` is a second explicit-only doctor target (`oc_doctor_apply` with
`targets: ["repo-update"], confirm: true`), never included in `"all"`. It applies only to local git
checkouts, requires a clean working tree, and runs `git pull --ff-only`, `npm install`, and
`npm run build` to update the checkout and rebuild `dist/`.

## Local git-checkout development (Windows, Linux, macOS)

For development from source, clone `https://github.com/huseyincig/oc-studio` and register
`packages/oc-studio` directly. Prerequisites: OpenCode Desktop v2.6.x (the workspace targets host
2.6.7). Node.js with npm is only needed if you edit TypeScript sources or run the test suite;
prebuilt `packages/oc-studio/dist/` artifacts are tracked in git so a fresh checkout can be loaded
directly.

1. Register the local package in a project's `.opencode/opencode.json` (project-local) or in your
   global V2 config (`~/.config/opencode/opencode.json`, honoring `XDG_CONFIG_HOME` when set), using
   a `file:///` URL with forward slashes:

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["file:///C:/path/to/oc-studio/packages/oc-studio"]
   }
   ```

   The `file:///` form loads `packages/oc-studio` from this local git checkout; for the single npm
   package, use `"plugins": ["oc-studio"]` as in the Quick start above.

   OpenCode V2 watches the `gui-experimental/` GUI surface live, while the server plugin loads
   compiled `dist/` artifacts: after editing `packages/oc-studio/src/`, run
   `npm run build --workspace=packages/oc-studio` and reload or restart the OpenCode server.
   You can verify registration with `opencode plugin list`, which lists `oc-studio` as a `local`
   plugin pointing at `packages/oc-studio`.

2. **Desktop GUI approval (`OC-Studio` & `oc_studio_preview`):** OpenCode Desktop may ask you
   to approve or enable the `gui-experimental` part in **Settings › Extensions › Plugins** before
   rendering the **OC-Studio** panel and exposing the GUI-registered `oc_studio_preview` tool
   in a session.

3. **If you modify sources locally:** install workspace dependencies and run the full check suite:

   ```powershell
   npm install
   npm run verify
   ```

   Set `OPENCODE_BIN` if your OpenCode V2 CLI is not on `PATH` or in the default Windows Rune
   Desktop location (`%APPDATA%\rune-opencode.stable\cli\*\opencode-cli.exe`). After editing
   server-side TypeScript sources under `packages/oc-studio/src/`, run
   `npm run build --workspace=packages/oc-studio` and reload or restart the OpenCode server. After
   editing `packages/oc-studio/prompts/*.md`, `packages/oc-studio/skills/oc-*/SKILL.md`, or
   `oc-studio.json`, reload or restart the OpenCode server so updated instructions or settings take
   effect.

   See `mcps/README.md` for the module contract and Windows `opencode.json` registration examples.

## Layered `oc-studio.json` configuration

`oc-studio.json` configures agency behavior in layers, with later layers overriding earlier ones:

1. Bundled defaults defined in `packages/oc-studio/src/config.ts`.
2. User-level configuration: `$XDG_CONFIG_HOME/opencode/oc-studio.json` when `XDG_CONFIG_HOME` is
   set, otherwise `~/.config/opencode/oc-studio.json` across Windows, macOS, and Linux (on Windows,
   `%APPDATA%\opencode\oc-studio.json` is also checked as a fallback only if the primary file does
   not exist).
3. Workspace/project configuration: `.opencode/oc-studio.json`, or `<workspace>/oc-studio.json` when
   the former is absent.
4. Plugin options passed to the plugin.

The implemented shape has two top-level objects: `global` (`defaultEffort`, `directorId`,
`assetDirs`, optional `sharedLibraryDir`, optional `watchdog`, optional `hardware`, optional
`productionLanguages`, optional `creativeLab`, optional `toolSurfaces`, optional `qa`, optional
`fallback`) and `roles`, an object keyed by role ID rather than an array. See the [Configuration schema](packages/oc-studio/README.md#configuration-schema) in
`packages/oc-studio/README.md`. `assetDirs` defaults to
`["assets", "outputs", "exports", "deliverables", "brand", "projects"]`. `global.sharedLibraryDir`
is optional (`~` expansion is resolved in `getState`); it is read-only Studio metadata and is never
added to `assetDirs` or MCP write boundaries, while `oc_fonts` reads `<sharedLibraryDir>/fonts` and
optionally mirrors installed fonts there when the directory exists. `oc_icons` also mirrors freshly
downloaded pinned Lucide SVGs into `<sharedLibraryDir>/icons/lucide/`, never promoting custom client
workspace SVGs. Each role entry accepts
`mode`, `model`, `defaultEffort`, `variantsByEffort`, `fallback`, `promptFile`, `defaultSkills`, `disabled`, and
`permissions` (plus optional `name`, `description`, and `instructions`). Optional MCP modules are
registered in `opencode.json` under `mcp`, not in `oc-studio.json`.

`global.watchdog` configures the Worker Watchdog (`enabled`, `checkIntervalMs`, `silentWarnMs`,
`graceAfterNudgeMs`, `activeToolMultiplier`, `maxIdenticalToolCalls`, `maxRepeatedClauses`). It
supervises delegated child subagents by **real progress and loop detection** rather than blind
wall-clock cuts: streamed reasoning/output deltas and tool/shell activity keep a working specialist
alive, a silent worker is nudged and given a grace window extended while a tool is active, and
identical tool calls or repeated clauses trigger loop detection. When a genuinely frozen or looping
worker is interrupted, the watchdog injects an `oc-studio-worker-recovery` note with telemetry
(`reason`, `phase`, `reasoningChars`, `toolCount`, `lastTool`) so the Creative Director can retry
once in a fresh child session.

All six bundled roles default to `"balanced"` effort. `roles.<id>.fallback` names a single backup model
(with its own `variantsByEffort`) for when the primary is unavailable or cooling down, and
`global.creativeLab.variantsByModel` sets per-tier variants for council seats. The optional, clamped
limits in `global.watchdog`, `global.hardware`, `global.toolSurfaces`, `global.qa`, and
`global.fallback` are listed under
[Optional limits](packages/oc-studio/README.md#optional-limits).

The snippet below shows the built-in `global` defaults plus the optional `sharedLibraryDir` key.
The full six-role default configuration is in
[`packages/oc-studio/examples/oc-studio.example.json`](packages/oc-studio/examples/oc-studio.example.json):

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

## Adaptive effort: Low / Balanced / Deep

Effort is chosen per delegation through `oc_delegate` with
`effort: "low" | "balanced" | "deep"`, matched to the stakes of the work:

| Level | When to use | Expected depth |
| --- | --- | --- |
| Low | Quick drafts, single-format checks, confirming a direction | One pass, concise output, few variants |
| Balanced | Standard campaign assets with one review cycle | Concept, production, targeted revision |
| Deep | Brand-defining work, multi-format campaigns, unfamiliar markets | Research, multiple angles, explicit review loop |

The coordinating role states the chosen level and why, then adjusts only if new information changes
the risk. `/oc-low`, `/oc-balanced`, `/oc-deep`, and `/oc-auto` set a session effort lock that takes
precedence over a per-delegation `effort` (and switches the session model variant when available);
`/oc-auto` clears the lock. Without a lock, a `#variant` you pin on a role's `model` wins over the
delegation's `effort`, which in turn wins over the role's `defaultEffort`.

## Desktop capabilities used by the workflow

- **Side Browser (`tools.browser.*`)**: inspect client and competitor websites, research public
  social pages, and check live HTML, SVG, or motion previews.
- **`open_file`**: open produced files directly in the Desktop session.
- **`Session media`**: attach and review visual or video material within the session.
- **`oc_studio_preview`**: show deliverables in Studio Preview, Split Compare, or Browser mode.
  Preview summarizes recognized analysis and QA JSON (beats, scenes, QA, OCR, diff) next to the
  related work; Compare offers quick pairs for same-folder, same-type siblings such as
  `concept-a.*` / `concept-b.*`; Assets lists captures under Research and badges icons.
- **`oc_icons`**: fetch and cache Lucide SVG icons without an API key.
- **`oc_infographic`**: list AntV templates and render offline HyperFrames-ready infographics
  (available to `creative-director`, `art-director`, and `motion-designer`).
- **`oc_delegate`**: assign work to roles sequentially or in parallel with an explicit effort level.
- **`oc_fonts`**: `list` / `search` / `install` keyless open-source fonts with real `checkText` glyph
  checks for any language/script (1 family, max 4 weights per install).
- **`oc_qa_check`**: automated technical QA on finished files (streams, black/frozen/silent ranges,
  expected dimensions/duration) with SHA-256 proofs in `qa-report.json`; it does not judge content
  quality (director and Brand Guardian only).
- **`oc_doctor` / `oc_doctor_apply`**: read-only environment check and explicit approved batch fixes
  (including explicit-only `repo-update`).

## Project convention: 500 lines maximum per file

Every file in this workspace is capped at **500 lines**. The limit keeps agent prompts, skills,
and documentation readable in one pass and reviewable in a single diff. When adding material,
split by concern rather than growing a single file toward the cap.

## Further reading

- [Plugin package guide](packages/oc-studio/README.md)
- [Role prompts](packages/oc-studio/prompts/)
- [Bundled skills](packages/oc-studio/skills/)
- [Modular MCPs and registration](mcps/README.md)
