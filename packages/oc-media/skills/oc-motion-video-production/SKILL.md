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
`~/OC-Media-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) supplies an asset,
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
  `onsets`, `loudness`, and `silence` locally with HyperFrames v0.10.68 and snap cuts, kinetic text
  reveals, camera moves, and transitions to those JSON timestamps rather than guessing frame
  numbers. Reserve the biggest visual resets for downbeats or energy drops.
- **Layered sound design:** build a three-stem mix — voiceover, ducked music bed, and subtle SFX
  from `oc-pixabay` positioned on visual beats via `hyperframes audio --place-at` (or standalone
  sidechain ducking in `oc-ffmpeg-production`). Keep speech intelligible; never let music or SFX
  fight the narration.
- **Intentional pacing and camera choreography:** match tempo and easing to the brand character
  (measured for calm identities, brisk for energetic launches); vary scale, angle, and framing
  across establish -> kinetic callout -> product zoom/detail -> CTA; give every cut a story reason.
- **Readability:** animate type in, settle, and hold long enough to be absorbed; use transitions
  sparingly and consistently; design the final frame deliberately, especially when the clip loops.

## 4. HyperFrames v0.10.68 built-in local commands (no cloud upload)

HyperFrames is used directly upstream, never forked. Its v0.10.68 CLI already ships the local
analysis, audio, registry, and verification commands below — use them instead of hand-rolling
equivalents or uploading media to a paid cloud service:

| Command | Purpose |
| --- | --- |
| `hyperframes beats <audio> --json` | Local beat timestamps for beat-locked cuts and kinetic transitions |
| `hyperframes audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json` | 100% local beat, energy/drop, loudness, and silence analysis; **always `--quality=local`**, never cloud/HeyGen upload; no Librosa needed |
| `hyperframes audio --place-at <timestamp>` | Position subtle `oc-pixabay` SFX on visual beats inside a composition |
| `hyperframes tts` | Local Kokoro-82M voiceover for `en-us`, `en-gb`, `es`, `fr-fr`, `hi`, `it`, `pt-br`, `ja`, `zh` (zero extra install); TR/DE/others use `edge-tts` or optional offline `seslen-tts` |
| `hyperframes normalize-audio` | **Sole loudness-normalization owner inside HyperFrames compositions** (-14 LUFS target); never double-normalize with `ffmpeg loudnorm` |
| `hyperframes catalog` / `hyperframes add` | Browse and add from ~450 editable registry blocks before hand-building a scene from scratch |
| `hyperframes check` | Structural/technical verification of a HyperFrames composition |
| `hyperframes compare` / `hyperframes grade-compare` | Candidate-vs-reference and color/grade comparison of HyperFrames outputs |
| `hyperframes keyframes` | Extract keyframes **only from authored HyperFrames compositions** (raw/competitor footage belongs to `oc-scene-analysis` / PySceneDetect) |
| `hyperframes snapshot` | Capture a composition snapshot for live/review presentation |

**Upstream HyperFrames skill allowlist:** use only `hyperframes`, `hyperframes-cli`,
`hyperframes-registry`, and `style-sampling`. **Do NOT use** `media-use` or `reverse-any-video`:
they are denylisted for paid-HeyGen nudging and duplicating local workflows (`oc-pixabay`,
`oc-scene-analysis`, `oc-voiceover-captions`). `npx hyperframes skills update` installs upstream
skills unfiltered, so explicitly ignore the denylisted skills whenever they appear.

## 5. Spoken-video execution (mandatory unless silent is explicitly requested)

Whenever a brief requests spoken narration, voiceover Reels/Shorts, or talking captions, execute
the full chain instead of treating audio as optional:

1. **TTS:** `hyperframes tts` for the nine Kokoro locales; `edge-tts` (doctor-managed local CLI)
   or optional offline CPU ONNX `seslen-tts` / `pocket-tts-turkish` for Turkish, German, and other
   non-Kokoro locales. Cloud TTS (Azure/ElevenLabs) is strictly opt-in, never required. See
   `oc-voiceover-captions` for script normalization and licensing.
2. **Caption alignment:** `edge-tts --write-subtitles`, HyperFrames timing cues, or a single
   central `whisper-cli` (`ggml-small.bin`) pass; deliver UTF-8 `.srt`/`.ass` inside 9:16 safe zones.
3. **Beat sync:** `hyperframes beats <audio> --json` or
   `hyperframes audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json`;
   snap visual cuts, kinetic type, and SFX to `beats`/`downbeats`/`onsets`.
4. **Ducked music + SFX mix:** voiceover stem + ducked music bed + subtle `oc-pixabay` SFX placed
   on visual beats via `hyperframes audio --place-at` inside HyperFrames, or sidechain ducking via
   `oc-ffmpeg-production` for standalone mixes. Inside HyperFrames, `hyperframes normalize-audio`
   is the sole loudness owner; for standalone/MakeMyClip/final muxing, `oc-ffmpeg-production` owns
   two-pass `loudnorm`. Never run both on the same mix.
5. **`ffprobe` QC:** confirm an audible voice stream, correct codec/duration/sample rate, caption
   timing, loudness, and clean tail (see `oc-ffmpeg-production` and `oc-brand-guardian-qa`).

## 6. Tool selection matrix (no overlap)

Pick exactly one primary production path per job, then verify with the owning QA tool:

| Job | Sole owner / tool | Output location |
| --- | --- | --- |
| Pre-edit scene detection, shot rhythm, reference keyframes for raw/competitor footage | **`oc-scene-analysis` (PySceneDetect, `scenedetect-headless`)** — CPU-only, isolated Python env via `/oc-doctor`; `detect-adaptive`, `detect-content`, `detect-threshold`, `list-scenes`, `save-images -n 1`/`-n 3`, optional `split-video`; `hyperframes keyframes` is only for authored HyperFrames compositions | `research/scenes/<video-slug>/` (competitor/reference) or `assets/scenes/<video-slug>/` (raw client footage) |
| Talking-head and multi-source editing, transcript edits, silence/retake removal, J/L-cuts, word-highlighted captions, 9:16/1:1/4:5 reframe, -14 LUFS loudness, NLE XML | **MakeMyClip Editor** (upstream `editor` skill / `makemyclip-editor` MCP, `@makemyclip/editor`, Node >= 24) — interactive browser timeline via `clip ui` (previewable in the OpenCode Desktop right Browser pane); DaVinci Resolve / Premiere Pro / Final Cut Pro XML export | Timelines and NLE XML in `sources/`, drafts in `exports/`, approved finals in `deliverables/` |
| From-scratch HTML/CSS/SVG motion graphics, product commercials, kinetic typography, local beat/audio analysis, local TTS, registry blocks | **HyperFrames v0.10.68** (upstream CLI + allowlisted upstream skills, never forked) — commands in §4; inspect live HTML previews in the side Browser | Projects in `sources/`, renders in `exports/`, approved finals in `deliverables/` |
| Hand-drawn frame-by-frame animation (12 fps PNG sequences) | **Krita 5+ (`oc-krita`, `oc-krita-animation-color`)** — `configure_timeline`, `set_current_frame`, `add_blank_frame`, `duplicate_frame`, `export_frame_sequence`; encode numbered PNG frames with FFmpeg | `.kra` master in `sources/`, frame sequences/drafts in `exports/`, approved finals in `deliverables/` |
| Standalone muxing, sidechain ducking, ASS subtitle burn-in, `blackdetect`/`freezedetect`, transcoding, `ffprobe` QC | **FFmpeg (`oc-ffmpeg-production`)** — system `ffmpeg`/`ffprobe` CLI, H.264/AAC delivery encoding, two-pass `loudnorm` only when FFmpeg owns loudness | Drafts in `exports/`, approved finals in `deliverables/` |

**Shared environment reuse:** MakeMyClip must always reuse the system FFmpeg via
`MAKEMYCLIP_FFMPEG_PATH` and the single central `whisper.cpp` runtime via
`MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL` (`~/.cache/oc-media/whisper/ggml-small.bin`
with default XDG cache, or the path reported by `oc_doctor`'s `whisper-model` item, managed by
`/oc-doctor`). Never download duplicate Whisper models. For voiceover and synced captions outside
the editor, `oc-voiceover-captions` covers local TTS routing, DE/TR/EN text normalization, 9:16
safe zones, ducking, and loudness ownership.

**Single-owner transcription and loudness (CPU / <= 4 GB VRAM):** transcribe each source **once**
with the central `whisper-cli` or MakeMyClip's shared model, never both, then reuse the cached
`.srt` and JSON word timestamps. Normalize loudness **once** with exactly one owner:
`hyperframes normalize-audio` inside HyperFrames compositions, MakeMyClip (-14 LUFS) for
MakeMyClip timelines, or `oc-ffmpeg-production` two-pass `loudnorm` for standalone renders and
final muxing; never double `loudnorm` passes or redundant H.264/AAC re-encodes.

Render frame-accurate scenes or editor timelines first, then assemble and verify the
platform-ready file with FFmpeg when custom filters, muxing, captions, or re-encoding are needed.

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
- For HyperFrames outputs, `hyperframes check` and `compare` / `grade-compare` back up the visual
  and `ffprobe` review; denylisted upstream skills were not used.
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
- VO + ducked music + subtle `oc-pixabay` SFX layered on visual beats via `hyperframes audio --place-at`.
- Spoken chain executed (TTS -> caption alignment -> beat sync -> ducked mix -> `ffprobe` QC)
  unless silent video was explicitly requested.
- Only allowlisted HyperFrames upstream skills used; `media-use` and `reverse-any-video` avoided.
- Captions readable without sound at phone size; safe zones and ratios checked on the final export.
- `ffprobe` and frame spot-checks confirm codec, `yuv420p`, ratio, fps, audible audio, and captions.
- Loudness normalized once by a single owner (`hyperframes normalize-audio`, MakeMyClip, or
  `oc-ffmpeg-production` for standalone/final muxing).
- Motion character matches the brand and the campaign concept.
