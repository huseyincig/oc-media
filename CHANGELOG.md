# Changelog

All notable changes to **OC-Studio** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-26

First npm release of OC-Studio as a single package (`oc-studio@0.1.0`, npm-only; no GitHub Release): a native OpenCode V2 multi-agent media production studio verified on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, covering 2,487 automated tests across 130 files in 5 workspaces.

### Added

#### Server plugin and agency orchestration

- OpenCode V2 server plugin (peer `@opencode/plugin >=2.6.0 <3`) with six agency roles — `creative-director`, `brand-strategist`, `copywriter`, `art-director`, `motion-designer`, `brand-guardian` — all defaulting to `balanced` effort, plus adaptive effort (`low` / `balanced` / `deep`) and session effort locks (`/oc-low`, `/oc-balanced`, `/oc-deep`, `/oc-auto`).
- `oc_delegate` for sequential or parallel work assignment with a self-contained brief, explicit effort, and up to 5 role-agnostic `skills` per delegation; Worker Watchdog with real-progress and loop detection (steer/interrupt with recovery telemetry).
- 3-layer agency workspace (`sharedLibraryDir` -> client/channel workspace -> `projects/YYYY-MM-DD-slug/`) with `/oc-init-client` scaffolding and durable brand memory under `brand/`.

#### Creative Lab independent council

- Independent Creative Lab council (`oc-creative-lab`): blind, parallel seat ideation through the hidden read-only `creative-lab-seat` participant, named cliché anti-goals, mechanism deduplication, anonymized critique, a Pareto frontier written to `projects/YYYY-MM-DD-slug/concepts.md`, an approval gate, and a `storyboard.md` handoff; already-concrete requests skip the council.
- Seat method skills `oc-creative-ideation` and `oc-creative-critique`, with quorum of at least 2 usable seats and a labelled single-model divergent path below 2 distinct models.

#### Native Rune Desktop Studio (`contract = "1.23"`)

- Native Rune Desktop Studio (zero-build CommonJS, `gui-experimental/plugin.toml` `contract = "1.23"`, capabilities `server-rpc`, `embeds`, `clipboard-read`): Preview, Compare with Before/After curtain, Assets, Team (Overview Donut, Canvas Flow Graph, Horizontal Timeline, Creative Lab, Queue), Inspect, and live HyperFrames / MakeMyClip editors.
- Cross-plugin contract `oc-studio.studio.v1` (fallback `oc-studio.studio`) for independent GUI plugins, with EN/TR locale parity (470 keys).

#### Bundled local media MCP servers (50 tools)

- `oc-inkscape` (14 tools): Inkscape 1.4.x/1.5+ vector, logo, print and PDF work with layered SVG editing, path ops, LPEs, previews and named export profiles.
- `oc-gimp` (14 tools): GIMP 3.x headless photo retouching, masks and compositing, color grading, NDE filter stacks and export profiles.
- `oc-krita` (14 tools): Krita 5+ digital painting, concept art and 2D animation — offline `.kra` path plus an authenticated loopback PyKrita bridge (`127.0.0.1` only, no `eval`, documents never closed programmatically); native `preset` strokes remain an explicit Krita 6+ experiment (`OC_KRITA_EXPERIMENTAL_NATIVE_STROKE=1`), raster fallback by default.
- `oc-pixabay` (8 tools): Pixabay stock photos, illustrations, vectors and B-roll video with token-lean slim hits, a 24h disk cache, workspace downloads and `ATTRIBUTION.md` ledgers (no hotlinking).
- All four servers are bundled inside the single `oc-studio` npm package (no separate MCP npm packages) and wired by `/oc-doctor` to `node_modules/oc-studio/mcps/oc-<name>/dist/index.js` for npm users (Node.js `>=20` on `PATH` is the runtime prerequisite).

#### Bundled skills and production tools

- 14 role-agnostic agency skills under `packages/oc-studio/skills/` (creative direction, Creative Lab, ideation, critique, brand strategy research, social growth research, advertising copywriting, art direction and design, local image preparation, scene analysis, motion and video production, FFmpeg production, voiceover and captions, brand Guardian QA) and 16 MCP skills (5 Inkscape + 5 GIMP + 5 Krita + 1 Pixabay).
- Production tools: `oc_fonts` (keyless font search/install with real `checkText` glyph checks), `oc_icons` (keyless Lucide SVG icons), `oc_infographic` (offline AntV infographics for HyperFrames/Browser), and `oc_qa_check` (technical delivery QA with SHA-256 proofs in `qa-report.json`).

#### Hardware- and language-aware `/oc-doctor`

- `/oc-doctor` / `oc_doctor` / `oc_doctor_apply`: read-only environment probes (hardware profile and production languages saved to `oc-studio.json`), one approved batch fix (`confirm: true`, then automatic re-verification), Krita PyKrita bridge installation, central `whisper.cpp` (`whisper-cli` + single `ggml-small.bin`), isolated Python CLIs (`rembg`, `scenedetect-headless`, `edge-tts`), HyperFrames / MakeMyClip / FFmpeg guidance, and explicit-only opt-ins that are never in `"all"` (`tesseract`, `ema-lightning`, `seslen-tts`, `cmudict`, `antv-infographic`, `oc-studio-models`, `repo-update`).
- Declarative `upstream-manifest.json` as the single source of truth for external tool/model versions, SHA-256 digests, download URLs and version policies (HyperFrames, MakeMyClip, whisper.cpp, Real-ESRGAN, tessdata, Whisper model, CMUdict, and host floors), with `npm run check:upstream` drift checking; no silent background updates.

#### Turkish voiceover and pronunciation pipeline

- Turkish voiceover chain: `seslen-tts` (primary, isolated venv) when installed, else `edge-tts`; offline options `hyperframes tts` (Kokoro-82M) and EMA Lightning; central multilingual `whisper.cpp` for synced captions.
- CMUdict local pronunciation pipeline for Turkish TTS: the `cmudict` doctor target installs the SHA-256-pinned CMUdict dictionary (and license) so Turkish TTS can use English pronunciation data locally.

#### Declarative configuration and model fallback

- Layered `oc-studio.json` (`global` + `roles`): `defaultEffort`, `directorId`, `assetDirs`, `sharedLibraryDir`, `productionLanguages`, `watchdog` (including `maxInterruptAttempts` and `maxAlternationRepeats`), `hardware` concurrency overrides, `creativeLab` (`models`, `variantsByModel`), `toolSurfaces`, `qa`, `fallback`, and per-role `mode` / `model` / `defaultEffort` / `variantsByEffort` / `promptFile` / `defaultSkills` / `disabled` / `permissions`.
- Single-hop model fallback: `roles.<id>.fallback` (one backup model with its own `variantsByEffort`) is used only when the primary is unavailable or cooling down (rate limit, repeated transient error, deprecated model) — never after quota, payment, account or authentication errors.
- Copyable OpenCode Go preset in `examples/oc-studio.opencode-go.json` (with user model assignments, custom roles and effort locks preserved; existing roles with a model are never auto-upgraded) and the full default example in `examples/oc-studio.example.json`.

### Security

- Workspace containment on every file read, write, preview and cleanup path, including symlink-escape guards; `sharedLibraryDir` stays read-only metadata outside asset scanning and MCP write boundaries.
- Subprocesses are spawned with `shell: false` and explicit `argv` arrays; user or manifest input is never interpolated into a shell.
- External downloads enforce HTTPS, host allowlists, byte caps and redirect limits with SHA-256 verification against `upstream-manifest.json`; `GITHUB_TOKEN` is sent only to `api.github.com`.
- Creative Lab seats are read-only and blind: seats receive only the shared brief, never write production files, and final concepts reach production only through the `concepts.md` approval gate.
- Secret environment values are scrubbed from tool output and reports; prompt, bidi and control-character sanitization is applied to model-facing text.
- Fail-closed classification: authentication, quota, payment and permission errors never trigger model fallback, silent downgrade or unapproved installs; doctor installs require explicit `confirm: true`.

[Unreleased]: https://github.com/huseyincig/oc-studio/commits/main
[0.1.0]: https://www.npmjs.com/package/oc-studio/v/0.1.0
