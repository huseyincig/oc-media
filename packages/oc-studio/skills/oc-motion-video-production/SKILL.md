---
name: oc-motion-video-production
description: Plan and produce short-form video, Reels-style edits, kinetic typography, and motion graphics with beat-locked cuts, layered local sound design, spoken-video execution, 9:16 safe zones, intentional pacing, and verified exports.
---

# Motion and Video Production Method

Use this method to turn a concept and script into moving deliverables. It is independent of any
particular editor, renderer, or generation service; choose the tools available in the session,
preferring already-installed local capabilities.

## Workspace layout and assets

Read approved permanent brand memory from `brand/profile.md`, `brand/brand-kit.json`, and
`brand/brand-voice.md` alongside `projects/YYYY-MM-DD-slug/brief.md` (or a top-level `brief.md` in
simple workspaces); never write campaign-specific notes, drafts, or decisions into `brand/`. Work
inside `projects/YYYY-MM-DD-slug/` (date-prefixed ASCII-safe slug for chronological, OS-safe names;
UTF-8 copy in DE/TR/EN), creating only the folders the job needs: `brief.md`, `research/`, `assets/`
(media, cutouts, copied shared/stock assets), `sources/` (HyperFrames projects, MakeMyClip
timelines, NLE XML projects), `exports/` (drafts, WIP renders, alternatives), and `deliverables/`
(approved finals). Legacy top-level `assets/`, `exports/`, and `deliverables/` remain accepted.

If a user-configured shared media library (`sharedLibraryDir`, for example
`~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) supplies an asset,
**copy it into** the active project's `assets/` with attribution preserved; never link or hotlink
outside the workspace and do not duplicate `oc-pixabay`'s central deduplicated stock downloads in
`~/.oc-pixabay/library/`.

## 1. Plan the beat sheet

Translate the script or objective into a timed sequence before producing frames:

- **1.5 s hook:** present the promise, tension, or visual surprise immediately; make frame 1 work
  as a thumbnail and keep the <= 6-word on-screen hook distinct from the spoken hook.
- **Shot rhythm variety (establish -> kinetic callout -> product zoom/detail -> CTA):** alternate
  wide establishing frames, bold kinetic text, tight product detail, and a held closing call to
  action so a visual reset lands every 2-4 s.
- **Development:** show the value proposition or demonstration in one clear idea per beat.
- **Proof:** add a concrete detail, comparison, or result that supports the claim.
- **Close:** land the call to action inside 9:16 safe zones and hold long enough to be read.

Assign an approximate duration to each beat and note which words must appear on screen.

## 2. Design for the viewing environment

Most short-form video is watched on a phone, often without sound:

- Put essential text in high-contrast captions sized for small screens (2-4 words per beat, max 2
  lines, <= 20 chars/s, inside 9:16 burned-in caption safe zones: top ~150 px, bottom 260-320 px,
  right 180-240 px for the action rail, left >= 96 px).
- Keep one focal point per beat so motion reinforces the message instead of competing with it.
- Avoid placing captions, logos, or calls to action where platform interface elements overlap.
- Respect the requested aspect ratio throughout, and check both full-frame and cropped views.
- Make the opening frame strong enough to work as a thumbnail.

## 3. Motion discipline: beat-locked, layered, intentional

Adapted as a conceptual motion discipline for HyperFrames, MakeMyClip, and FFmpeg (no external
renderer framework required):

- **Beat-locked cuts and kinetic transitions:** derive `beats`, `downbeats`, `bpm`, `sections`,
  `onsets`, `loudness`, and `silence` locally with HyperFrames and snap cuts, kinetic text
  reveals, camera moves, and transitions to those JSON timestamps rather than guessing frame
  numbers. Reserve the biggest visual resets for downbeats or energy drops.
- **Layered sound design:** build a three-stem mix — voiceover, ducked music bed, and subtle SFX
  snapped to `beats`/`downbeats`/`onsets` timestamps. Place them as `<audio>` elements in the
  HyperFrames composition HTML, or with FFmpeg `adelay` + `amix` (sidechain ducking via
  `oc-ffmpeg-production`). Keep speech intelligible; never let music or SFX fight the narration.
- **Music and SFX sources:** HyperFrames' bundled royalty-free SFX
  (`media-use/audio/assets/sfx/*.mp3`, e.g. `whoosh-cinematic.mp3`, `impact-bass-1.mp3`, `pop.mp3`,
  `riser.mp3`, `click-soft.mp3`), workspace or `shared-assets/{music,sfx}/` libraries, or subtle
  FFmpeg-synthesized cues when no library file exists. `oc-pixabay` has images and videos only.
- **Intentional pacing and camera choreography:** match tempo and easing to the brand character
  (measured for calm identities, brisk for energetic launches); vary scale, angle, and framing
  across establish -> kinetic callout -> product zoom/detail -> CTA; give every cut a story reason.
- **Readability:** animate type in, settle, and hold long enough to be absorbed; use transitions
  sparingly and consistently; design the final frame deliberately, especially when the clip loops.
- **Camera-move recipes:** check `hyperframes catalog` first; for gaps, load
  `references/shotcraft-motion-recipes.md` on demand.

### Sound design craft

1. Lay the voiceover first; it sets timing and stays on top.
2. Add the music bed, ducked under speech.
3. Snap a few purposeful SFX to beats and visual hits (transition, reveal, CTA); leave silence too.
4. Run an audio-only QA pass with `hyperframes audio --export-mix review.m4a` before the full video
   render: check intelligibility, ducking, SFX level, and the tail.
5. Finish with one two-pass `loudnorm` on the final mix (single owner, §6).

## 4. HyperFrames built-in local commands (no cloud upload)

HyperFrames is used directly upstream, never forked. Its CLI already ships the local
analysis, audio, registry, and verification commands below — use them instead of hand-rolling
equivalents or uploading media to a paid cloud service.

### Three operational tiers

`--local-only` means offline; it is **not** a synonym for "free online". Confirm flags with `--help`.

1. **100% offline (`--local-only` / local CLI):** `beats`, `audio --quality=local --json`,
   `audio --export-mix`, `measure` (`probe`, `cuts`, `events --map`, `frames`, `extract`, `curve`,
   `energy`, `look`, `face`, `hands`, `sync`), `diff`, `check`, `media-treatment`,
   `normalize-audio --target --write`, the 19 bundled SFX, local grades/LUTs, and local `catalog`
   search.
2. **Free online (no sign-in, no credits):**
   - `media-use resolve --type sfx`: Openverse CC0/CC-BY. Record the creator attribution for CC-BY;
     save reusable effects into `shared-assets/sfx/`.
   - `media-use resolve --type logo`: `theSVG`, then GitHub org avatar, then favicon.
   - `hyperframes capture <url> --skip-vision` (`--local-file` for local HTML; URL mode rejects
     `localhost` and private IPs). **Always pass `--skip-vision` in free flows**, otherwise Gemini
     or OpenRouter keys found in `.env` can be billed.
   - `oc_icons` (Lucide SVGs), `oc_fonts`, and `oc-pixabay` (needs its Pixabay API key).
3. **Paid / sign-in (explicit user opt-in only):** HeyGen catalog (`bgm`/`image`/`icon`),
   `media-use generate`, `reverse-any-video` and `style-sampling` (HyperFrames Pro), and `capture`
   AI vision captioning.

| Command | Purpose |
| --- | --- |
| `hyperframes beats <audio> --json` | Local beat timestamps for beat-locked cuts and kinetic transitions |
| `hyperframes audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json` | 100% local beat, energy/drop, loudness, and silence analysis; **always `--quality=local`**, never cloud/HeyGen upload; no Librosa needed |
| `hyperframes audio <file> --place-at <timestamp>` | Analyze audio as if placed at that offset; does **not** add it to a composition |
| `hyperframes tts "<text or file>" --voice <id> --lang <code>` | Optional offline Kokoro-82M voiceover (e.g. `--voice af_heart`); needs Python `kokoro-onnx` + `soundfile` or `HYPERFRAMES_PYTHON`; check `--help` |
| `hyperframes normalize-audio --target <audio-element-id> --write` | Adjust one audio clip's volume inside a composition (dry run without `--write`); not final-mix loudness |
| `hyperframes catalog` / `hyperframes add` | Browse and add from ~450 editable registry blocks before hand-building a scene from scratch |
| `hyperframes check` | Structural/technical verification of a HyperFrames composition |
| `hyperframes audio --export-mix review.m4a` | Export the composition mix for audio-only review |
| `hyperframes measure <probe\|cuts\|events\|...>` | Local reference/render measurement (see `oc-scene-analysis`) |
| `hyperframes diff` | Frame comparison for revision and reference QA (see `oc-brand-guardian-qa`) |
| `hyperframes capture <url> --skip-vision` | Pull production assets, sections, fonts, tokens, and Lottie from a site |
| `hyperframes compare` | Compare two or more composition variants |
| `hyperframes grade-compare --for <target>` with `--grades` or `--luts` | Compare color grades or LUTs |
| `hyperframes keyframes` | Inspect animation keyframes of authored compositions (`--selector`, `--runtime gsap\|css\|anime`); does not extract video frames |
| `hyperframes snapshot` | Capture a composition snapshot for live/review presentation |

**Audio/snapshot cloud guards:** `hyperframes audio` defaults to `--quality local` (free/local).
Do **not** pass `--quality best` (which uploads audio to HeyGen's paid audio service) or
`hyperframes snapshot --describe` (which calls the Gemini API) unless explicitly approved by the
user.

**Data and process infographics:** where `oc_infographic` is available, render with
`mode: "hyperframes"` for a timed HyperFrames composition holding a static frame (author any GSAP
timeline separately in HyperFrames Studio if motion is desired) or `mode: "static"` for a still,
then mount it in the video or export a 2x PNG with `hyperframes snapshot` (confirm flags with
`--help`). Install icons
with `oc_icons` first; rendering is offline with local fonts. Its `<foreignObject>` text needs
HyperFrames or a browser, not Inkscape. DSL rules and attribution are in the
`oc-art-direction-design` reference `infographic-design-guide.md`.
With `action: "render"`, pass a unique `compositionId` (defaults to `"main"`) whenever mounting an
infographic inside another HyperFrames video composition so timelines never collide. For portable
`@font-face` embedding in standalone infographic HTML (beyond OS system fonts), copy the chosen
`oc_fonts` files into `<workspace>/assets/fonts/`. `@antv/infographic` loads strictly from the
managed `oc-studio` npm prefix (`oc_doctor_apply`, optional target `antv-infographic`); untrusted
client workspace `node_modules` copies are ignored.

**Upstream HyperFrames core skills:** keep HyperFrames' upstream core skills intact (`hyperframes`,
`hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`) so
`hyperframes skills` never reports a missing core skill. Use local HyperFrames features (including
`media-use` local mixing, built-in SFX, and LUTs), and skip paid cloud generation calls unless the
user explicitly supplies API keys or credits. `remotion-to-hyperframes` is an optional on-demand
upstream skill, loaded **only** to port existing Remotion, Lottie, Three.js, or Motion Canvas code,
never for new compositions.

**Browsing vs capture:** the Desktop Browser (`tools.browser.*`) is for interactive research,
navigation, and live UI screenshots; `hyperframes capture` pulls production assets. Neither is a
system-wide desktop screen recorder.

## 5. Spoken-video execution (mandatory unless silent is explicitly requested)

Whenever a brief requests spoken narration, voiceover Reels/Shorts, or talking captions, execute
the full chain instead of treating audio as optional:

1. **TTS:** Turkish: `seslen-tts` when `oc_doctor` reports it installed, else `edge-tts`
   (doctor-managed local CLI, online voices); other languages: `edge-tts`; optional offline
   `hyperframes tts` (Kokoro locales). Paid cloud TTS (Azure/ElevenLabs) is strictly opt-in.
   See `oc-voiceover-captions` for routing, script normalization, and licensing.
2. **Caption alignment:** `edge-tts --write-subtitles` or a single central `whisper-cli`
   (`ggml-small.bin`) pass (not the English-only `hyperframes transcribe` default for other
   languages); deliver UTF-8 `.srt`/`.ass` inside 9:16 safe zones.
3. **Beat sync:** `hyperframes beats <audio> --json` or
   `hyperframes audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json`;
   snap visual cuts, kinetic type, and SFX to `beats`/`downbeats`/`onsets`.
4. **Ducked music + SFX mix:** combine the three stems as described in §3, with one final-mix
   loudness owner (§6).
5. **`ffprobe` QC:** confirm an audible voice stream, correct codec/duration/sample rate, caption
   timing, loudness, and clean tail (see `oc-ffmpeg-production` and `oc-brand-guardian-qa`).

## 6. Tool selection matrix (no overlap)

Pick exactly one primary production path per job, then verify with the owning QA tool:

| Job | Sole owner / tool | Output location |
| --- | --- | --- |
| Pre-edit scene detection, shot rhythm, reference keyframes for raw/competitor footage | **`oc-scene-analysis` (PySceneDetect, `scenedetect-headless`)** — CPU-only, isolated Python env via `/oc-doctor`; `detect-adaptive`, `detect-content`, `detect-threshold`, `list-scenes`, `save-images -n 1`/`-n 3`, optional `split-video`; `hyperframes keyframes` only inspects animation keyframes of authored compositions | `research/scenes/<video-slug>/` (competitor/reference) or `assets/scenes/<video-slug>/` (raw client footage) |
| Talking-head and multi-source editing, transcript edits, silence/retake removal, J/L-cuts, word-highlighted captions, 9:16/1:1/4:5 reframe, -14 LUFS loudness, NLE XML | **MakeMyClip Editor** (upstream `editor` skill / `makemyclip-editor` MCP, `@makemyclip/editor`, Node >= 24) — interactive browser timeline via `clip ui` (previewable in the OpenCode Desktop right Browser pane); DaVinci Resolve / Premiere Pro / Final Cut Pro XML export | Timelines and NLE XML in `sources/`, drafts in `exports/`, approved finals in `deliverables/` |
| From-scratch HTML/CSS/SVG motion graphics, product commercials, kinetic typography, local beat/audio analysis, local TTS, registry blocks | **HyperFrames** (upstream CLI + upstream skills, never forked) — commands in §4; inspect live HTML previews in the side Browser | Projects in `sources/`, renders in `exports/`, approved finals in `deliverables/` |
| Ready-made data, process, or comparison infographics (still, or timed HyperFrames composition holding a static frame) | **`oc_infographic`** (AntV, offline), rendered by HyperFrames; any GSAP motion timeline is authored separately in HyperFrames Studio | Compositions in `sources/`, renders in `exports/`, approved finals in `deliverables/` |
| Hand-drawn frame-by-frame animation (12 fps PNG sequences) | **Krita 5+ (`oc-krita`, `oc-krita-animation-color`)** — `configure_timeline`, `set_current_frame`, `add_blank_frame`, `duplicate_frame`, `export_frame_sequence`; encode numbered PNG frames with FFmpeg | `.kra` master in `sources/`, frame sequences/drafts in `exports/`, approved finals in `deliverables/` |
| Standalone muxing, sidechain ducking, ASS subtitle burn-in, `blackdetect`/`freezedetect`, transcoding, `ffprobe` QC | **FFmpeg (`oc-ffmpeg-production`)** — system `ffmpeg`/`ffprobe` CLI, H.264/AAC delivery encoding, two-pass `loudnorm` only when FFmpeg owns loudness | Drafts in `exports/`, approved finals in `deliverables/` |

**Shared environment reuse:** MakeMyClip must always reuse the system FFmpeg via
`MAKEMYCLIP_FFMPEG_PATH` and the single central `whisper.cpp` runtime via
`MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL` (`~/.cache/oc-studio/whisper/ggml-small.bin`
with default XDG cache, or the path reported by `oc_doctor`'s `whisper-model` item, managed by
`/oc-doctor`). Never download duplicate Whisper models. For voiceover and synced captions outside
the editor, `oc-voiceover-captions` covers local TTS routing, DE/TR/EN text normalization, 9:16
safe zones, ducking, and loudness ownership.

**Single-owner transcription and loudness (CPU / <= 4 GB VRAM):** transcribe each source **once**
with the central `whisper-cli` or MakeMyClip's shared model, never both, then reuse the cached
`.srt` and JSON word timestamps. Normalize final-mix loudness **once**: MakeMyClip (-14 LUFS) for
its timelines, otherwise (including HyperFrames renders) `oc-ffmpeg-production` two-pass
`loudnorm`; never double `loudnorm` passes or redundant H.264/AAC re-encodes.

Render frame-accurate scenes or editor timelines first, then assemble and verify the
platform-ready file with FFmpeg when custom filters, muxing, captions, or re-encoding are needed.

### Hardware profile

Before the first encode or render, call `oc_doctor` once with `{ section: "hardware" }` and reuse
the result for the session. Apply its `ffmpegInputArgs` and `ffmpegVideoArgs` as a set; never
combine a hardware encoder with `-crf`. If `h264_vaapi` is selected and the job already uses
`-vf` (scaling/subtitles), append `format=nv12,hwupload` to the end of that single `-vf` chain
instead of passing two `-vf` flags (FFmpeg only keeps the last `-vf`). Stay within
`maxHeavyConcurrentJobs`, use
`whisperThreads` for Whisper, and cap HyperFrames concurrency at `hyperframesConcurrency`
(confirm the current HyperFrames flag with `--help` before passing it). If the profile is
unavailable or a hardware encode fails, fall back cleanly to `libx264` with `-crf` and one heavy
job at a time.

## 7. Verify the export

Check every rendered or live preview before delivery:

- The file lands in `projects/YYYY-MM-DD-slug/exports/` for drafts or
  `projects/YYYY-MM-DD-slug/deliverables/` for approved finals (legacy top-level paths accepted),
  with HyperFrames projects, MakeMyClip timelines, and NLE XML in `sources/`.
- Exact aspect ratio, resolution, and duration match the brief.
- Opening 1.5 s hook, captions, proof, and closing CTA all appear and are legible.
- Safe zones are clear of platform UI and edge cropping.
- Spoken deliverables contain an audible voiceover over a ducked bed, with captions carrying the
  message when muted; audio does not conflict with the visual beats.
- For HyperFrames outputs, `hyperframes check` (plus `compare` / `grade-compare` when there are
  variants or grades to choose between) backs up the visual and `ffprobe` review.
- No frame ends mid-word, mid-motion, or on an unintended blank.

## 8. Present for review

Open the finished clip or live HTML/SVG motion preview, state the format, duration, and ratio, and
note any variations supplied. If a comparison helps, place the candidate beside the reference or a
previous cut so reviewers can judge pacing and legibility directly.

## Quality checklist

- 1.5 s hook lands immediately; shot rhythm varies across establish -> kinetic callout -> product
  zoom/detail -> CTA with a clear closing action.
- Cuts and kinetic transitions snap to local `beats`/`downbeats`/`onsets` JSON timestamps
  (`--quality=local`, no cloud upload, no Librosa).
- VO + ducked music + subtle licensed SFX layered on visual beats (`<audio>` elements or FFmpeg).
- Spoken chain executed (TTS -> caption alignment -> beat sync -> ducked mix -> `ffprobe` QC)
  unless silent video was explicitly requested.
- Only local HyperFrames commands used (no unapproved paid cloud generation calls).
- Captions readable without sound at phone size; safe zones and ratios checked on the final export.
- `ffprobe` and frame spot-checks confirm codec, `yuv420p`, ratio, fps, audible audio, and captions.
- Final-mix loudness normalized once by a single owner (§6).
- Motion character matches the brand and the campaign concept.
