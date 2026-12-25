---
name: oc-motion-video-production
description: Plan and produce short-form video, Reels-style edits, kinetic typography, and motion graphics with strong opening hooks, sound-off legibility, intentional pacing, safe zones, and verified exports.
---

# Motion and Video Production Method

Use this method to turn a concept and script into moving deliverables. It is independent of any
particular editor, renderer, or generation service; choose the tools available in the session.

## Workspace layout and assets

Read approved permanent brand memory from `brand/profile.md`, `brand/brand-kit.json`, and
`brand/brand-voice.md` alongside `projects/YYYY-MM-DD-slug/brief.md` (or a top-level `brief.md` in
simple workspaces); never write campaign-specific notes, drafts, or decisions into `brand/`. Work
inside `projects/YYYY-MM-DD-slug/` (date-prefixed ASCII-safe slug for chronological, OS-safe names;
UTF-8 copy in DE/TR/EN), creating only the folders the job needs: `brief.md`, `research/`, `assets/`
(media, cutouts, copied shared/stock assets), `sources/` (HyperFrames projects, MakeMyClip
timelines, NLE XML projects), `exports/` (drafts, WIP renders, alternatives), and `deliverables/`
(approved finals).
Legacy top-level `assets/`, `exports/`, and `deliverables/` remain accepted.

If a user-configured shared media library (`sharedLibraryDir`, for example
`~/OC-Media-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) supplies an asset,
**copy it into** the active project's `assets/` with attribution preserved; never link or hotlink
outside the workspace and do not duplicate `oc-pixabay`'s central deduplicated stock downloads in
`~/.oc-pixabay/library/`.

## 1. Plan the beat sheet

Translate the script or objective into a timed sequence before producing frames:

- **Hook (opening seconds):** present the promise, tension, or visual surprise immediately.
- **Development:** show the value proposition or demonstration in one clear idea per beat.
- **Proof:** add a concrete detail, comparison, or result that supports the claim.
- **Close:** land the call to action and hold long enough to be read.

Assign an approximate duration to each beat and note which words must appear on screen.

## 2. Design for the viewing environment

Most short-form video is watched on a phone, often without sound:

- Put essential text in high-contrast captions sized for small screens.
- Keep one focal point per beat so motion reinforces the message instead of competing with it.
- Avoid placing captions, logos, or calls to action where platform interface elements overlap.
- Respect the requested aspect ratio throughout, and check both full-frame and cropped views.
- Make the opening frame strong enough to work as a thumbnail.

## 3. Use motion with intent

- Match tempo and easing to the brand character: measured for calm identities, brisk for energetic
  launches.
- Give cuts a reason: change angle, scale, or subject to advance the story, not to fill time.
- Keep kinetic typography readable; animate in, settle, and hold long enough to be absorbed.
- Use transitions sparingly and consistently across the piece.
- Design the final frame intentionally, especially when the clip loops.

## 4. Produce from approved components

- Work from the approved script, supplied assets, and established visual system.
- Maintain consistent color treatment, type style, and logo handling with the rest of the campaign.
  When a brand or motion project needs an open-source font that is not installed locally, use
  `oc_fonts` (`list` / `search` / `install` with `checkText` for the real copy in any script) to
  install only the needed family and weights locally so HyperFrames (`@font-face`) and FFmpeg
  (`fontsdir=`) render reliably offline without font substitution.
- If on-screen wording needs tightening for clarity or timing, keep the meaning and flag the change
  against the approved copy record.
- Use only authorized media and clearly original generated elements.

### Tool selection matrix (no overlap)

Pick exactly one primary production path per job, then verify with FFmpeg:

| Job | Tool | Output location |
| --- | --- | --- |
| Pre-edit scene detection, shot rhythm, reference keyframes | **PySceneDetect (`oc-scene-analysis`, `scenedetect-headless`)** — CPU-only, isolated Python env via `/oc-doctor`; `detect-adaptive`, `detect-content`, `detect-threshold`, `list-scenes`, `save-images -n 1`/`-n 3`, optional `split-video`; inspect keyframes before handoff | `research/scenes/<video-slug>/` (competitor/reference) or `assets/scenes/<video-slug>/` (raw client footage) |
| Talking-head and multi-source editing, transcript edits, silence/retake removal, J/L-cuts, word-highlighted captions, 9:16/1:1/4:5 reframe, -14 LUFS loudness, NLE XML | **MakeMyClip Editor** (upstream `editor` skill / `makemyclip-editor` MCP, `@makemyclip/editor`, Node >= 24) — interactive browser timeline via `clip ui` (previewable in the OpenCode Desktop right Browser pane); DaVinci Resolve / Premiere Pro / Final Cut Pro XML export | Timelines and NLE XML in `sources/`, drafts in `exports/`, approved finals in `deliverables/` |
| From-scratch HTML/CSS/SVG motion graphics, product commercials, kinetic typography | **HyperFrames** (used directly upstream, never forked) via the `hyperframes` CLI and upstream skills; inspect live HTML previews in the side Browser | Projects in `sources/`, renders in `exports/`, approved finals in `deliverables/` |
| Hand-drawn frame-by-frame animation (12 fps PNG sequences) | **Krita 5 (`oc-krita`, `oc-krita-animation-color`)** — `configure_timeline`, `set_current_frame`, `add_blank_frame`, `duplicate_frame`, `export_frame_sequence`; encode numbered PNG frames with FFmpeg | `.kra` master in `sources/`, frame sequences/drafts in `exports/`, approved finals in `deliverables/` |
| Custom filters (`blackdetect`/`freezedetect`), bespoke audio mixing, format transcoding, `ffprobe` QC | **FFmpeg (`oc-ffmpeg-production`)** — system `ffmpeg`/`ffprobe` CLI, H.264/AAC delivery encoding, UTF-8 subtitle burn-in | Drafts in `exports/`, approved finals in `deliverables/` |

**Shared environment reuse:** MakeMyClip must always reuse the system FFmpeg via
`MAKEMYCLIP_FFMPEG_PATH` and the single central `whisper.cpp` runtime via
`MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL` (`~/.cache/oc-media/whisper/ggml-small.bin`
with default XDG cache, or the path reported by `oc_doctor`'s `whisper-model` item, managed by
`/oc-doctor`). Never download duplicate Whisper models. For voiceover and synced captions outside
the editor, `oc-voiceover-captions` covers hardware-aware TTS selection, DE/TR/EN text
normalization, 9:16 safe zones, ducking, and loudness mastering.

**Single-owner transcription and loudness (CPU / <= 4 GB VRAM):** transcribe each source **once**
with the central `whisper-cli` or MakeMyClip's shared model, never both, then reuse the cached
`.srt` and JSON word timestamps. Normalize loudness **once** on the final mix with a single owner —
either MakeMyClip (-14 LUFS) or `oc-ffmpeg-production` two-pass `loudnorm`, never both — and avoid
double `loudnorm` passes or redundant H.264/AAC re-encodes.

Render frame-accurate scenes or editor timelines first, then assemble and verify the
platform-ready file with FFmpeg when custom filters, muxing, captions, or re-encoding are needed.

## 5. Verify the export

Check every rendered or live preview before delivery:

- The file lands in `projects/YYYY-MM-DD-slug/exports/` for drafts or
  `projects/YYYY-MM-DD-slug/deliverables/` for approved finals (legacy top-level paths accepted),
  with HyperFrames projects, MakeMyClip timelines, and NLE XML in `sources/`.
- Exact aspect ratio, resolution, and duration match the brief.
- Opening hook, captions, proof, and closing CTA all appear and are legible.
- Safe zones are clear of platform UI and edge cropping.
- Audio, if present, is balanced and does not conflict with the visual beats; captions carry the
  message when muted.
- No frame ends mid-word, mid-motion, or on an unintended blank.

## 6. Present for review

Open the finished clip or live HTML/SVG motion preview, state the format, duration, and ratio, and
note any variations supplied. If a comparison helps, place the candidate beside the reference or a
previous cut so reviewers can judge pacing and legibility directly.

## Quality checklist

- Hook lands in the opening seconds.
- One visual idea per beat and a clear closing action.
- Captions readable without sound at phone size.
- Safe zones and ratios checked on the final export.
- `ffprobe` and frame spot-checks confirm codec, `yuv420p`, ratio, fps, audio, and captions.
- Motion character matches the brand and the campaign concept.
