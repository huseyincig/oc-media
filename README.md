# <img src="docs/assets/logo.svg" alt="OC-Studio" width="36" align="absmiddle" /> OC-Studio

[![npm version](https://img.shields.io/npm/v/oc-studio?color=cb3837&logo=npm&logoColor=white)](https://www.npmjs.com/package/oc-studio)
[![npm downloads](https://img.shields.io/npm/dm/oc-studio?color=blue&logo=npm&logoColor=white)](https://www.npmjs.com/package/oc-studio)
[![OpenCode: V2 (>=2.6.0)](https://img.shields.io/badge/OpenCode-V2%20(%3E%3D2.6.0)-10b981?logo=terminal&logoColor=white)](https://opencode.ai)
[![Host baseline: v2.6.7 verified](https://img.shields.io/badge/Host%20baseline-v2.6.7%20verified-10b981?logo=checkmarx&logoColor=white)](#-verification--live-acceptance)
[![Rune GUI: contract 1.23](https://img.shields.io/badge/Rune%20GUI-contract%201.23-8b5cf6)](packages/oc-studio/gui-experimental/plugin.toml)
[![Tests: 2487 Passing](https://img.shields.io/badge/Tests-2487%20Passing-339933?logo=githubactions&logoColor=white)](#-verification--live-acceptance)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](packages/oc-studio/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178c6?logo=typescript&logoColor=white)](packages/oc-studio/tsconfig.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Verification](#-verification--live-acceptance) · [Highlights](#-key-highlights) · [Installation](#-installation) · [Rune Desktop Studio](#-rune-desktop-studio) · [Roles & Skills](#-agency-roles-creative-lab--skills) · [MCP Servers & Tools](#-bundled-local-mcp-servers--production-tools) · [Architecture](#-architecture--production-lifecycle) · [Configuration & Security](#-configuration--security) · [Validation](#-validation-testing--packaging) · [License](#-license) · [Türkçe](README.tr.md) · [Changelog](CHANGELOG.md)

OC-Studio is a native OpenCode V2 multi-agent media production studio shipped as a single npm package (`oc-studio`): six agency roles coordinated by a Creative Director, an independent Creative Lab council for open-ended briefs, a native Rune Desktop Studio for previewing and comparing campaign work, 14 bundled methodology skills, and 4 bundled local MCP servers (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`) with 16 MCP skills. External creative applications remain optional local installs wired by `/oc-doctor`.

It is built for 4 GB VRAM machines: free/local tools are first-class, no local LLM or paid external media API is ever required, and heavy or optional tools (`tesseract`, `ema-lightning`, `seslen-tts`, `antv-infographic`) stay explicit opt-ins. Hardware- and language-aware setup, declarative upstream pins, and a Turkish voiceover pipeline with local CMUdict pronunciation keep repeatable brief-to-deliverable work reproducible across Windows, Linux, and macOS.

## 📊 Verification & Live Acceptance

![OC-Studio v0.1.0 verification and cross-OS acceptance results](docs/assets/verification-overview.svg)

> **Verified 26 December 2026** on OpenCode `v2.6.7` with Rune Desktop GUI `contract = "1.23"`: **2,487 automated tests across 130 files / 5 workspaces**, cross-OS Doctor verification (Ubuntu, macOS, Windows), live Windows Desktop `v2.6.7` screenshots, and live macOS `seslen-tts` + CMUdict + `whisper-cli` verification. Honestly **NOT_RUN** for this release: exhaustive live Desktop layout regression on every OS/GUI combination, paid cloud TTS/media APIs (explicit opt-in only, never required), and commercial-use clearance of third-party stock assets (the user’s responsibility per provider terms). Full release history: [CHANGELOG.md](CHANGELOG.md).

## ✨ Key Highlights

- **Single npm package** — `oc-studio@0.1.0` bundles the server plugin, RPC surface, Rune Desktop Studio, 6 roles, 14 skills, and 4 MCP servers (50 tools); no separate MCP npm packages.
- **Creative Lab council** — blind multi-model ideation, anonymized critique, and a Pareto `concepts.md` frontier before production; concrete requests skip it.
- **Native Rune Studio** — Preview, Compare with Before/After curtain, Assets, Team, Inspect, and live HyperFrames/MakeMyClip editors; EN/TR locale parity (470 keys).
- **Local-first toolchain** — Inkscape, GIMP 3, Krita 5+, Pixabay, HyperFrames (pinned upstream), MakeMyClip, FFmpeg/ffprobe, PySceneDetect, and central `whisper.cpp`; 4 GB VRAM friendly, zero API keys required for the core path.
- **Hardware- & language-aware `/oc-doctor`** — one approved batch fix, declarative `upstream-manifest.json` pins with SHA-256 verification, no silent background updates.
- **Turkish voiceover** — `seslen-tts` / `edge-tts` chain with central `whisper.cpp` captions and a local CMUdict pronunciation dictionary.
- **Safe delegation** — Worker Watchdog with real-progress/loop detection, single-hop model fallback, and effort locks (`/oc-low`, `/oc-balanced`, `/oc-deep`, `/oc-auto`).

## 📦 Installation

**Prerequisites:** OpenCode V2 (`>=2.6.0 <3`; verified `v2.6.7`, peer `@opencode/plugin >=2.6.0 <3`) and **Node.js `>=20` on `PATH`** — a runtime prerequisite for the 4 bundled MCP servers, which `/oc-doctor` invokes via `node`. External applications (Inkscape, GIMP, Krita, …) are local installs the doctor can offer to set up.

### 1. Install from npm (recommended)

Add the plugin with `opencode plugin add oc-studio`, or declare it in `~/.config/opencode/opencode.json` (honoring `XDG_CONFIG_HOME`) or a project’s `.opencode/opencode.json` — bare `"oc-studio"` for the latest release, or pinned `"oc-studio@0.1.0"`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["oc-studio"]
}
```

Reload OpenCode Desktop (approve `gui-experimental` in **Settings › Extensions › Plugins** if prompted), then run `/oc-doctor` in a session: it detects your hardware and production languages, wires the bundled `oc-inkscape` / `oc-gimp` / `oc-krita` / `oc-pixabay` servers (from `node_modules/oc-studio/mcps/oc-<name>/dist/index.js`) and their skill directories into `opencode.json`, installs Krita’s bundled PyKrita bridge, and offers a single approved batch fix (`oc_doctor_apply`) for missing local tools. Re-run `/oc-doctor` after any install before tool-dependent work.

Manage the installation with `opencode plugin list`, `opencode plugin check` (checks npm for updates; skips local paths and exact pins), and `opencode plugin update`.

### 2. Development checkout (contributors)

```bash
git clone https://github.com/huseyincig/oc-studio
cd oc-studio
npm ci && npm run verify
```

Register the local package instead with a `file:///` URL (forward slashes on Windows), e.g. `"plugins": ["file:///C:/path/to/oc-studio/packages/oc-studio"]`, then build after editing `src/` (`npm run build --workspace=packages/oc-studio`) and reload the server. Prebuilt `packages/oc-studio/dist/` artifacts are tracked in git, so a fresh checkout loads directly.

## 🎨 Rune Desktop Studio

The native Rune Desktop Studio (`gui-experimental/`, `plugin.toml` `contract = "1.23"`) is the review surface for campaign work inside OpenCode Desktop:

- **Preview** — inspect a single deliverable at its intended aspect ratio, with session media for quick handoff.
- **Compare** — Split Compare of two versions (or a deliverable against a brief/reference) plus a Before/After curtain for revision diffs.
- **Assets** — workspace assets by project, with Research captures and icon badges; masters in `projects/<id>/sources/` pair with their exports automatically.
- **Team** — the configured agency at a glance: Overview Donut, Canvas Flow Graph, Horizontal Timeline, Creative Lab seat status, and the Queue of delegated work.
- **Inspect** — per-asset / per-worker / per-tab detail panels for session-owned state.
- **Live Editors** — HyperFrames compositions and MakeMyClip timelines previewed in place (Desktop side Browser) before export.
- **EN/TR parity** — `locales/en.json` and `locales/tr.json` keep identical key sets (470 keys); every status and counter reflects real backend/file state.

## 🎯 Agency Roles, Creative Lab & Skills

| Role | Responsibility |
| --- | --- |
| `creative-director` | Primary coordinator: brief intake, `oc_delegate` planning (sequential/parallel, explicit effort), Creative Lab chairing, synthesis, previews |
| `brand-strategist` | Client/competitor/social research, audience insight, brand memory, campaign strategy and creative brief |
| `copywriter` | Hooks, scripts, ad copy, captions, social posts and carousels, brand voice |
| `art-director` | Static design, Inkscape/GIMP/Krita visuals, carousels, photo editing, infographics |
| `motion-designer` | HyperFrames motion graphics, MakeMyClip/FFmpeg editing, audio and voiceover |
| `brand-guardian` | Visual/text/brand/technical QA and delivery sign-off |

All six roles default to `balanced` effort (`low` / `balanced` / `deep` per delegation, overridable by session locks and `#variant` pins). Each role supports a primary model plus a single-hop `fallback`; user-owned assignments, custom roles and effort locks are never mutated silently. `oc_delegate` accepts up to 5 `skills` per delegation.

**Creative Lab (independent council).** For open-ended briefs the Creative Director chairs blind, parallel seats (read-only `creative-lab-seat`, never final production): independent ideation with named cliché anti-goals, mechanism deduplication, anonymized critique, and a Pareto frontier in `projects/YYYY-MM-DD-slug/concepts.md`, followed by an approval gate and `storyboard.md` handoff. Quorum is at least 2 usable seats; below 2 distinct models it runs a labelled single-model divergent pass instead of claiming a multi-model council. Already-concrete production requests skip it. Method: `oc-creative-lab`, `oc-creative-ideation`, `oc-creative-critique`.

**14 bundled skills** (`packages/oc-studio/skills/`, role-agnostic): `oc-creative-direction`, `oc-creative-lab`, `oc-creative-ideation`, `oc-creative-critique`, `oc-brand-strategy-research`, `oc-social-growth-research`, `oc-scene-analysis`, `oc-advertising-copywriting`, `oc-art-direction-design`, `oc-local-image-prep`, `oc-motion-video-production`, `oc-ffmpeg-production`, `oc-voiceover-captions`, `oc-brand-guardian-qa`.

Work is organized in the 3-layer workspace: optional read-only `global.sharedLibraryDir` → the client/channel session workspace (durable `brand/` memory at the root; open this root, not a campaign subfolder) → `projects/YYYY-MM-DD-slug/` per campaign. Simple one-off tasks need no scaffolding; `/oc-init-client` creates the starter layout non-destructively.

## 🔧 Bundled Local MCP Servers & Production Tools

The four MCP servers are **bundled inside the single `oc-studio` npm package** — they are not separate npm packages. `/oc-doctor` wires them automatically (`node_modules/oc-studio/mcps/oc-<name>/dist/index.js` for npm installs, `mcps/oc-<name>/dist/index.js` from a checkout); Node.js `>=20` on `PATH` runs them.

| Server | Tools | MCP skills | Local tool |
| --- | --- | --- | --- |
| `oc-inkscape` | 14 | 5 (core loop, social/ads, logo/brand, typography, visual polish) | Inkscape 1.4.x/1.5+ (vector, logo, print, PDF) |
| `oc-gimp` | 14 | 5 (core loop, masks/compositing, color/retouch, typography/social, export critique) | GIMP 3.x (photo retouch, compositing, masks) |
| `oc-krita` | 14 | 5 (core loop, illustration/painting, concept art, vector text, animation/color) | Krita 5+ (`major >= 5`; 6+ for live-verified native-stroke experiments), offline `.kra` + authenticated loopback PyKrita bridge |
| `oc-pixabay` | 8 | 1 (`oc-pixabay-stock`) | Pixabay API (stock photos/illustrations/vectors/B-roll, 24h cache, attribution ledger) |

Total: **50 MCP tools + 16 MCP skills**, zero runtime dependencies.

Plugin production tools: `oc_delegate` (role delegation with effort and skills), `oc_doctor` / `oc_doctor_apply` (read-only environment check / explicit approved batch fixes), `oc_fonts` (keyless font search/install with real `checkText` glyph checks), `oc_icons` (keyless Lucide SVGs), `oc_infographic` (offline AntV infographics), and `oc_qa_check` (technical delivery QA with SHA-256 proofs). Slash commands: `/oc-doctor`, `/oc-init-client`, `/oc-auto`, `/oc-low`, `/oc-balanced`, `/oc-deep`.

Upstream tools are used directly, never forked: HyperFrames (version pinned in `upstream-manifest.json`, refresh with `npx hyperframes skills update`), MakeMyClip Editor (`@makemyclip/editor`, Node >= 24, reusing system FFmpeg and the central `whisper.cpp`), and system FFmpeg/ffprobe guided by `oc-ffmpeg-production`. PySceneDetect (`scenedetect-headless`) and `rembg` run CPU-only in doctor-managed isolated environments, while `realesrgan-ncnn-vulkan` uses a Vulkan GPU (≤ 4 GB VRAM) with GIMP scaling fallback.

## 🧱 Architecture & Production Lifecycle

```mermaid
flowchart LR
  U[User] --> CD[Creative Director]
  CD --> CL[Creative Lab Council - blind seats]
  CD --> SP[Specialists - strategist, copywriter, art director, motion designer, guardian]
  SP --> MCP[Bundled MCPs - 50 tools]
  SP --> LT[Local Tools - HyperFrames, MakeMyClip, FFmpeg]
  MCP --> APP[Local apps - Inkscape, GIMP, Krita, Pixabay, Browser]
  CD --> GUI[Rune Desktop Studio - contract 1.23]
  GUI --> U
```

The server plugin (`.` / `./server`), RPC surface (`./rpc`), and Rune GUI (`./gui-experimental`, publishing `oc-studio.studio.v1` with fallback `oc-studio.studio`) stay separate entrypoints with bounded lifecycle and single ownership. Production runs brief → research/brand memory → Creative Lab (when open-ended) → specialist production via MCPs and local tools → `oc_qa_check` and Brand Guardian review → Studio preview and delivery sign-off.

Repository layout (contributors): root `package.json` (npm workspaces `packages/*` + `mcps/*`, excluding `mcps/_template`), `packages/oc-studio/` (`src/`, `prompts/`, `skills/`, `gui-experimental/`, `tests/`), `mcps/` (`README.md` contract, `_template/` starter, `oc-inkscape|oc-gimp|oc-krita|oc-pixabay` servers + skills), and [CHANGELOG.md](CHANGELOG.md).

## 🧰 Configuration & Security

`oc-studio.json` resolves in layers (later wins): bundled defaults (`src/config.ts`) → user level (`$XDG_CONFIG_HOME/opencode/oc-studio.json` or `~/.config/opencode/oc-studio.json`; Windows `%APPDATA%` fallback only if the primary file is absent) → project (`.opencode/oc-studio.json`, else `<workspace>/oc-studio.json`) → plugin options. Two top-level objects: `global` and `roles` (keyed by role ID, not an array).

- `global` keys: `defaultEffort` (`auto` global; each role defaults to `balanced`), `directorId`, `assetDirs` (default `["assets","outputs","exports","deliverables","brand","projects"]`), `sharedLibraryDir` (optional, read-only metadata — never scanned, never an MCP write boundary), `productionLanguages`, `hardware` (`profile`, `preferredVideoEncoder`, `realesrganTileSize`, plus `maxHeavyConcurrentJobs` 1–8, `whisperThreads` 1–32, `hyperframesConcurrency` 1–8 overrides), `watchdog` (`enabled`, `checkIntervalMs`, `silentWarnMs`, `graceAfterNudgeMs`, `activeToolMultiplier`, `maxIdenticalToolCalls`, `maxRepeatedClauses`, `maxInterruptAttempts` 1–5, `maxAlternationRepeats` 2–10), `creativeLab` (`models`, `variantsByModel`), `toolSurfaces` (launch/list timeouts, `maxManagedClipProcesses`), `qa` (`totalTimeoutMs`), `fallback` (rate-limit/transient/deprecated cooldowns).
- `roles.*` keys: `mode`, `model`, `defaultEffort`, `variantsByEffort`, `fallback` (single hop `{model, variantsByEffort}` or `null`; used when the primary is missing/cooling down, never after auth/quota/payment errors), `promptFile`, `defaultSkills`, `disabled`, `permissions`, plus optional `name`, `description`, `instructions`. MCP modules register in `opencode.json` under `mcp`, not here.
- **OpenCode Go preset:** [`examples/oc-studio.opencode-go.json`](packages/oc-studio/examples/oc-studio.opencode-go.json) is the directly copyable recommended preset (also offered by the explicit-only `oc-studio-models` doctor target). Migration note: roles that already have a model are never auto-upgraded — copy `model` / `variantsByEffort` / `fallback` / `global.creativeLab` from the preset manually, or remove those keys and apply `oc-studio-models` again. Full defaults: [`examples/oc-studio.example.json`](packages/oc-studio/examples/oc-studio.example.json).

Trust boundaries: workspace containment with symlink-escape guards on every file path; subprocesses via `shell: false` and explicit `argv`; HTTPS-only downloads with host allowlists, byte caps, redirect limits and SHA-256 verification (`GITHUB_TOKEN` only to `api.github.com`); Creative Lab seats are read-only and blind to production files; secrets are scrubbed from tool output; auth/quota/permission failures fail closed (no fallback, no silent install). Details: [packages/oc-studio/README.md](packages/oc-studio/README.md), [mcps/README.md](mcps/README.md).

## ✅ Validation, Testing & Packaging

`npm run verify` runs all 8 checks in sequence:

1. `typecheck` — TypeScript across workspaces
2. `typecheck:gui` — Rune Desktop Studio surface
3. `build` — workspace builds plus the 4 MCP bundles
4. `test` — all workspace test suites (2,487 tests / 130 files for `0.1.0`)
5. `check:prompts` — prompt budgets
6. `check:package` — declared exports/files ship correctly
7. `check:secrets` — secret hygiene
8. `check:repo` — repository hygiene, terminology, EN/TR locale parity

Also run `npm run check:upstream` for manifest drift, and release-gate with `npm run release:check` / `npm pack --dry-run --workspace=packages/oc-studio` before publishing (see [CHANGELOG.md](CHANGELOG.md)). Source modules under `packages/oc-studio/src/`, `packages/oc-studio/gui-experimental/`, `mcps/*/src/`, and `scripts/` stay ≤ 500 lines; compiled `dist/` is tracked in git and kept in sync. Passing unit/mock tests never proves live Desktop layout — unrun live checks are reported as `NOT_RUN`.

## 📄 License

[MIT](LICENSE)
