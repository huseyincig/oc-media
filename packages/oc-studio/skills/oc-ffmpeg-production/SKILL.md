---
name: oc-ffmpeg-production
description: Assemble, encode, mix, subtitle, and verify video deliverables with FFmpeg and ffprobe using reproducible H.264/AAC recipes, -14 LUFS social loudness, multilingual UTF-8 captions, and platform delivery profiles.
---

# FFmpeg Production and Delivery Method

Use this method whenever local video needs cutting, reframing, audio mixing, subtitle burn-in,
platform re-encoding, or objective technical QA. It is tool-specific to the system `ffmpeg` and
`ffprobe` CLIs, and independent of any creative role or upstream motion renderer.

## 1. Ownership and pairing with upstream producers

HyperFrames (used directly upstream, never forked into this repository) renders
frame-accurate HTML/CSS/GSAP motion scenes through its CLI and upstream core skills
(keep all upstream core skills intact; avoid unapproved paid cloud generation calls). MakeMyClip Editor (upstream `editor` skill / `makemyclip-editor` MCP) handles
talking-head and multi-source editing in an interactive browser timeline. This method owns
standalone muxing, sidechain ducking, ASS/SRT burn-in, and `ffprobe` QC — with zero overlap:

- **HyperFrames:** generated motion graphics, kinetic typography, local `beats`/`audio` analysis,
  optional `tts`, `catalog`/`add` registry blocks, `check`/`compare`/`grade-compare`, `keyframes`,
  and `snapshot`. `normalize-audio` adjusts single clips, not final-mix loudness (§4).
- **MakeMyClip Editor:** transcript-driven cuts, silence/retake removal, J/L-cuts, word-highlighted
  captions, 9:16/1:1/4:5 reframe, its own -14 LUFS loudness pass, and NLE XML export. It reuses
  this same **system FFmpeg** via `MAKEMYCLIP_FFMPEG_PATH` (plus central `whisper.cpp` via
  `MAKEMYCLIP_WHISPER_PATH` and `MAKEMYCLIP_WHISPER_MODEL`) — do not install a second FFmpeg.
- **FFmpeg (this skill):** standalone muxing, sidechain ducking (`sidechaincompress`), two-pass
  `loudnorm` for final mixes not already normalized,
  `blackdetect`/`freezedetect`, final assembly of rendered scenes or numbered frames, 9:16
  reframing, UTF-8 ASS/SRT subtitle burn-in, platform re-encoding, and `ffprobe` QC.
- **`oc-scene-analysis`:** PySceneDetect owns raw client footage and competitor-video scene
  detection and reference keyframes; `hyperframes keyframes` only inspects animation keyframes of
  authored HyperFrames compositions.

Treat HyperFrames renders and MakeMyClip exports as high-quality master inputs, not automatically
finished social uploads. Pass them through the delivery profile, loudness, subtitle, and
verification steps below when a platform-ready file is required. Numbered PNG sequences (for
example from 2D frame animation) follow the same delivery path via
`ffmpeg -framerate <fps> -i frame_%04d.png ...`.

## 2. Delivery profiles

| Placement | Ratio | Resolution | Frame rate | Notes |
| --- | --- | --- | --- | --- |
| Instagram Reels / Stories | 9:16 | 1080x1920 | 30 or 60 fps | For burned-in video captions, clear top ~150 px, bottom 260-320 px, right 180-240 px, left >= 96 px; static cover graphics use the separate 250/380/140/54 px static standard |
| Instagram Feed | 4:5 | 1080x1350 | 30 fps | Higher feed occupancy than 1:1; check lower caption overlay area |
| Square feed | 1:1 | 1080x1080 | 30 fps | Center key subject; consistent across feeds |
| YouTube / Landscape | 16:9 | 1920x1080 | 30 or 60 fps | Standard player and presentation ratio |

Confirm the requested profile before encoding. Every dimension must be even for `yuv420p`, and
square pixels (`setsar=1`) should be set so display aspect ratio matches the target ratio.

## 3. Canonical H.264/AAC encoding recipe

Master (highest quality for archive, later edits, and re-encoding):

```bash
ffmpeg -i master_input.mov \
  -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1" \
  -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ar 48000 -ac 2 \
  -movflags +faststart master.mp4
```

Social delivery (re-encode from the master to the target profile):

```bash
ffmpeg -i master.mp4 \
  -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1" \
  -r 30 -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -ar 48000 -ac 2 \
  -movflags +faststart delivery_reel_9x16.mp4
```

- `libx264` + `-pix_fmt yuv420p` maximizes player compatibility; `-movflags +faststart` moves the
  moov atom to the front for progressive playback.
- `-crf 18` for masters, `-crf 23` for social delivery; lower CRF means higher quality and size.
- `scale=trunc(iw/2)*2:trunc(ih/2)*2` guarantees even dimensions for odd-sized inputs.
- For a 9:16 reframe from landscape, `scale=...:force_original_aspect_ratio=increase` followed by
  `crop=1080:1920` fills the frame; check that faces, logos, and captions survive the crop before
  finalizing. Use `force_original_aspect_ratio=decrease` with padded background only when cropping
  would cut essential content.
- Keep AAC at 192k, 48 kHz, stereo (`-ar 48000 -ac 2`) for consistent platform ingestion.
- Trim precisely with `-ss <time> -to <time>` on the input, and avoid `-shortest` unless a shorter
  audio or video stream is intentionally allowed to end the file.

## 4. Audio loudness and mixing

**Single loudness owner (never double-normalize):** MakeMyClip owns -14 LUFS for its timelines.
This method owns two-pass `loudnorm` for everything else (HyperFrames renders, standalone renders,
final muxing) **only when the mix is not already normalized**.
`hyperframes normalize-audio --target <audio-element-id> --write` only adjusts one clip's volume
inside a composition.

Where this method owns loudness, target **-14 LUFS integrated** and **-1 dBTP true peak**. Use
two-pass `loudnorm` so the measurement-derived values avoid the dynamic mode's pumping artifacts.

Pass 1 — measure:

```bash
ffmpeg -i mixed.wav -af "loudnorm=I=-14:TP=-1:LRA=11:print_format=json" -f null -
```

Pass 2 — map the pass 1 JSON fields to filter options: `input_i` -> `measured_I`, `input_tp` ->
`measured_TP`, `input_lra` -> `measured_LRA`, `input_thresh` -> `measured_thresh`, and
`target_offset` -> `offset`:

```bash
ffmpeg -i mixed.wav \
  -af "loudnorm=I=-14:TP=-1:LRA=11:measured_I=<input_i>:measured_TP=<input_tp>:measured_LRA=<input_lra>:measured_thresh=<input_thresh>:offset=<target_offset>:linear=true:print_format=summary" \
  -c:a aac -b:a 192k -ar 48000 -ac 2 normalized.m4a
```

Duck background music under voiceover with `sidechaincompress` before loudness normalization
(input 0 = voiceover, input 1 = music bed):

```bash
ffmpeg -i voiceover.wav -i music.wav -filter_complex \
  "[0:a]asplit=2[vo][vo_key];[1:a]volume=-18dB[bg];[bg][vo_key]sidechaincompress=threshold=0.03:ratio=4:attack=20:release=300[bg_ducked];[vo][bg_ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.89[aout]" \
  -map "[aout]" -c:a pcm_s16le -ar 48000 -ac 2 mixed.wav
```

- `threshold`, `ratio`, `attack`, and `release` control how firmly the music recedes; tune by ear
  while keeping speech intelligible.
- Run the two-pass `loudnorm` on `mixed.wav`, then mux the normalized audio into the final video
  with `-c:v copy` when the video stream is already final.
- Verify the result with `ffmpeg -i delivery.mp4 -af "loudnorm=I=-14:TP=-1:LRA=11:print_format=json" -f null -`.

### Voice cleanup and silence gaps

For raw voice recordings, apply light FFT denoise before compression and mixing:

```bash
ffmpeg -i raw_voice.wav -af "highpass=f=80,afftdn=nr=12:nf=-30" -c:a pcm_s16le voice_clean.wav
```

Tune `nf` (noise floor, dB) by ear; too much reduction sounds watery. Keep the original file.

List silent gaps to plan tight cuts:

```bash
ffmpeg -i voice_clean.wav -af "silencedetect=noise=-35dB:d=0.4" -f null -
```

Use the reported `silence_start`/`silence_end` times, adjust threshold and duration to the
recording, and leave small handles so words and breaths are not clipped.

## 5. UTF-8 subtitle burn-in (any language/script)

Save captions as UTF-8 (`SRT` for plain timed lines, `ASS` for styled typography). Verify glyph
coverage for the real caption copy with `oc_fonts { action: "list", checkText: "<real copy>" }`;
if no local font covers it, search the keyless catalog with
`oc_fonts { action: "search", checkText: "<real copy>" }` and install one family plus needed weights
(default `[400, 700]`, max 4 weights) via `oc_fonts { action: "install", family, weights, checkText }`.
Reference that exact installed family in `force_style` or the ASS style and pass `fontsdir=<dir>`
when loading a custom font; render a test frame to confirm no missing-glyph boxes appear for any
script (German `äöüÄÖÜßẞ„“€–` and Turkish `ğüşöçıİĞÜŞÖÇ` are covered by the same real-copy check).

**Windows filter path escaping:** use forward slashes and escape the drive colon with a backslash
inside single quotes, for example `subtitles='C\:/path/subs.srt'`. Escape any additional colons in
directories the same way (`C\:/Users/name/proj/subs.srt`).

For pixel-accurate 9:16 safe zones, prefer `.ass` with explicit `PlayResX: 1080` and
`PlayResY: 1920`. FFmpeg converts SRT onto a `384x288` PlayRes canvas, so `force_style` sizes are
**not** video pixels: on 1080x1920, horizontal values scale by about 2.8 and vertical by about 6.7.

SRT burn-in with explicit UTF-8 encoding and `384x288`-scaled values (about 93 px text, 280 px
bottom, 98 px left, 180 px right):

```bash
ffmpeg -i master.mp4 \
  -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2,subtitles='C\:/path/subs.srt':charenc=UTF-8:force_style='FontName=Segoe UI,FontSize=14,MarginV=42,MarginL=35,MarginR=64,Outline=1'" \
  -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart \
  -c:a aac -b:a 192k -ar 48000 -ac 2 captioned.mp4
```

ASS burn-in (styling, `PlayRes`, margins, and safe zones live in the ASS file):

```bash
ffmpeg -i master.mp4 -vf "ass='C\:/path/subs.ass'" \
  -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart captioned.mp4
```

- **Burned-In Video Captions (`ASS`/`SRT` on `1080x1920`):** place captions above the bottom UI band
  (`MarginV` around 260-320 px), reserve at least 96 px on the left and 180-240 px on the right to
  clear the social action rail, and ~150 px at the top, keeping lines short enough to avoid wrapping
  into controls. Do not use the static cover-graphics clearance (top 250 px, bottom 380 px, right
  140 px, left 54 px) for burned-in captions; those are separate standards. For ASS files prepared
  via `oc-voiceover-captions`, preserve the ASS safe-zone skeleton verbatim.
- If libass reports font substitution or missing glyphs, re-check the real copy with `oc_fonts`,
  specify an installed font with full coverage, save the file as UTF-8 without a conflicting legacy
  codepage declaration, and re-check an extracted frame containing the affected characters.
- Burn-in is irreversible; retain the clean master and the `.srt`/`.ass` source alongside the
  captioned delivery.

## 6. Verification checklist

Run `ffprobe` on every final file and assert the fields against the brief:

```bash
ffprobe -v error -print_format json -show_format -show_streams delivery_reel_9x16.mp4
```

| Check | Expected assertion |
| --- | --- |
| Video codec | `codec_name: "h264"` |
| Pixel format | `pix_fmt: "yuv420p"` |
| Dimensions | exact `width` x `height` for the delivery profile, both even |
| Aspect ratio | `sample_aspect_ratio: "1:1"` and matching `display_aspect_ratio` (9:16, 4:5, 1:1, 16:9) |
| Frame rate | `r_frame_rate` and `avg_frame_rate` match 30/1 or 60/1 |
| Duration | `format.duration` and matching `stream.duration` within tolerance of the brief |
| Audio | `codec_name: "aac"`, `sample_rate: "48000"`, `channels: 2` |
| Loudness | integrated -14 LUFS, true peak at or below -1 dBTP |

Extract frames for visual inspection, not just metadata checks:

```bash
ffmpeg -ss 00:00:01 -i delivery.mp4 -frames:v 1 -q:v 2 hook_frame.jpg
ffmpeg -i delivery.mp4 -vf "fps=1/2,scale=270:-2,tile=3x5" -frames:v 1 contact_sheet.jpg
ffmpeg -skip_frame nokey -i delivery.mp4 -vsync vfr keyframe_%02d.jpg
```

Inspect the opening hook, representative midpoints, subtitle glyph rendering, UI safe zones, and
the last frame. Confirm no clipped text, unintended blanks, mid-word cuts, or garbled diacritics.

### Native black and freeze detection (no Auto-Editor needed)

FFmpeg's built-in `blackdetect` and `freezedetect` filters detect black stretches and frozen
segments natively, so an Auto-Editor-style dependency is intentionally unnecessary:

```bash
ffmpeg -i master.mp4 -vf "blackdetect=d=0.1:pix_th=0.10" -an -f null - 2>&1 | grep black_start
ffmpeg -i master.mp4 -vf "freezedetect=n=-60dB:d=2" -an -f null - 2>&1 | grep freeze_start
```

Use the reported start/end times to trim or flag unwanted stretches, then inspect the surrounding
frames before cutting. For scene boundaries and representative keyframes before editing, use
`oc-scene-analysis` (`scenedetect-headless`); these native filters target black and static stretches
specifically.

### Targeted scene-range revision

When a change is confined to some scenes of an already rendered video:

1. Fix the originating source scene (composition, timeline, or design master), not the export.
2. Re-render only the affected range when the producer supports it, extended to whole scene
   boundaries.
3. Splice at those boundaries with codec, profile, dimensions, `pix_fmt`, frame rate, and audio
   sample rate and channels matching the untouched parts.
4. Verify with `ffprobe` (streams and total duration), then watch and listen across both joins and
   confirm audio sync through the end.

If a range render is unsupported, the change shifts timing or a transition or audio bed across the
boundaries, or a join fails verification, run the full render and state why.

## 7. Missing FFmpeg

If `ffmpeg` or `ffprobe` is unavailable, suggest running `/oc-doctor` or calling `oc_doctor` for a
read-only environment check. Present missing items in the user's language, ask once whether to
install/fix all or selected targets, and then run a single
`oc_doctor_apply { confirm: true, targets: ["ffmpeg"] }`. That tool exists only in the
coordinator/primary session; a subagent reports the missing tool back instead. On Windows, an installation may trigger UAC elevation and require a PATH refresh before the CLI is
visible in a new session; re-run `ffmpeg -version` and `ffprobe -version` to confirm.

## Quality checklist

- Delivery profile (ratio, resolution, fps) matches the brief and has square, even dimensions.
- `libx264` / `yuv420p` / `+faststart` and AAC 192k 48 kHz stereo verified by `ffprobe`.
- CRF 18 master preserved; CRF 23 used for social delivery.
- Voiceover intelligible over ducked music; -14 LUFS / -1 dBTP verified with only one loudness
  normalization owner (§4).
- UTF-8 burned-in captions use an `oc_fonts` `checkText`-verified font for the target script, the
  video-caption safe zones (150 / 260-320 / 180-240 / >= 96 px), and correctly escaped Windows
  paths.
- Extracted frames visually inspected for glyphs, safe zones, and clean start/end frames.
- `blackdetect`/`freezedetect` used for black or frozen stretches (no Auto-Editor needed), and
  MakeMyClip reuses this system FFmpeg via `MAKEMYCLIP_FFMPEG_PATH`.
