---
name: oc-scene-analysis
description: Detect shot and scene boundaries, split videos into scenes, extract representative reference keyframes, and analyze pre-edit structure, pacing, color look, and audio hits of client or reference videos locally with CPU-only PySceneDetect and HyperFrames measure/audio.
---

# Scene Analysis Method

Use this method whenever video structure needs to be understood before editing: finding shot
boundaries, measuring pacing and shot rhythm, splitting a video into scenes, or capturing
reference keyframes for visual inspection. It is role-agnostic, CPU-only, and needs no GPU, API
key, or LLM call.

## 1. Where results belong (3-Layer workspace)

Work inside the active campaign folder `projects/YYYY-MM-DD-slug/` (date-prefixed ASCII-safe slug,
UTF-8 copy in DE/TR/EN) and create only the folders the job needs:

| Source | Output path | Use case |
| --- | --- | --- |
| Competitor or reference video | `projects/YYYY-MM-DD-slug/research/scenes/<video-slug>/` | Hook patterns, visual transitions, shot rhythm, structural notes |
| Raw client footage (pre-edit) | `projects/YYYY-MM-DD-slug/assets/scenes/<video-slug>/` | Cut points, take selection, visual structure before assembly |

Keep source videos in `projects/YYYY-MM-DD-slug/assets/raw/` (or `research/` for public reference
material when authorized), and never write campaign-specific scene analysis into `brand/`. Legacy
top-level `assets/`, `exports/`, and `deliverables/` remain accepted for simple workspaces.

## 2. Tooling and ownership

**Single ownership:** PySceneDetect (`scenedetect-headless`) owns scene/shot boundary detection and
reference keyframes for **raw client footage and competitor videos**. `hyperframes keyframes`
inspects animation keyframes in **authored HyperFrames compositions**; it does not extract video
frames or analyze footage. When handing off to HyperFrames, keep its upstream core skills
intact and prefer local workflows (`oc-scene-analysis` owns raw footage detection; avoid unapproved
paid cloud generation calls).

`scenedetect-headless` (PySceneDetect CLI, `scenedetect`) is the default detector. It runs on CPU
with zero GPU, API, or LLM requirement and is managed in an **isolated Python environment** via
`/oc-doctor` / `oc_doctor` (read-only check) followed by a single approved
`oc_doctor_apply { confirm: true, targets: ["scenedetect"] }`. That tool exists only in the
coordinator/primary session; a subagent reports the missing tool back instead.

- Never install `scenedetect-headless` with global system `pip`, and never into the embedded Python
  bundled with GIMP or Krita; mixing packages into those interpreters can break host applications
  and their MCP bridges.
- On Windows, allow any UAC or PATH refresh notice, then re-check `scenedetect version` in a new
  session before running detection.
- Reuse the extracted CSV and keyframes; do not re-run detection on the same unchanged video.

## 3. Choose the detector

| Detector | Use for | Typical signal |
| --- | --- | --- |
| `detect-adaptive` | **Default** for ads, Reels, fast-cut social video | Adaptive threshold over a local window; handles changing scene brightness and rapid cuts |
| `detect-content` | General editorial footage, interviews, product demos | Global content-change score between consecutive frames |
| `detect-threshold` | Fade-to-black, hard cuts, commercial breaks | Frame luminance dropping below a fixed threshold |

### Default: adaptive detection + timestamps + keyframes

```bash
# Competitor / reference analysis -> research/scenes/<video-slug>/
scenedetect -i projects/YYYY-MM-DD-slug/assets/raw/reference.mp4 \
  -o projects/YYYY-MM-DD-slug/research/scenes/reference \
  detect-adaptive list-scenes save-images -n 3
```

### General editorial footage

```bash
# Raw client footage pre-edit analysis -> assets/scenes/<video-slug>/
scenedetect -i projects/YYYY-MM-DD-slug/assets/raw/client_take.mp4 \
  -o projects/YYYY-MM-DD-slug/assets/scenes/client_take \
  detect-content list-scenes save-images -n 1
```

### Fade-to-black / commercial-break boundaries

```bash
scenedetect -i projects/YYYY-MM-DD-slug/assets/raw/broadcast.mp4 \
  -o projects/YYYY-MM-DD-slug/assets/scenes/broadcast \
  detect-threshold list-scenes save-images -n 1
```

### Command building blocks

- `list-scenes` writes the scene list with start/end timecodes and frame numbers (CSV) into the
  `-o` output directory; use it for beat mapping and cut-point selection.
- `save-images -n 1` writes one representative keyframe per scene (quick structural scan);
  `save-images -n 3` writes three frames spread across each scene (hook, middle, exit) for pacing,
  transition, and visual-rhythm review.
- Add `split-video` to the same command chain when separate scene clips are needed as editable
  inputs, for example:
  `scenedetect -i <video> -o <out_dir> detect-adaptive list-scenes save-images -n 1 split-video`.
- When detection produces too many micro-scenes, prefer `detect-content` or `detect-threshold` over
  ad-hoc threshold guessing; note the chosen detector in the analysis notes so results stay
  reproducible.

## 4. Visual review before handoff

Inspect the extracted keyframes and the `list-scenes` CSV before any editing starts:

- **Opening hook:** does frame 1 carry a visual surprise, clear subject, or readable on-screen hook?
- **Shot rhythm:** note the average time between visual resets (for short-form social, typically
  2-4 s) and flag long static stretches.
- **Transitions and boundaries:** check hard cuts, fades, wipes, and accidental black frames; verify
  that cut points do not land mid-word or mid-action.
- **Structure:** map hook, stakes, demonstration, proof, and close onto scene timestamps.
- **Legibility:** check whether faces, products, logos, and captions survive the intended crop
  (9:16, 4:5, 1:1, or 16:9).

Use the Desktop side Browser (`tools.browser.*`), `open_file`, or `oc_studio_preview` to view the
keyframes as a contact sheet or split comparison. Save compact structural notes beside the CSV in
the same `research/scenes/<video-slug>/` or `assets/scenes/<video-slug>/` folder.

### Numbered shot sheet

Use one numbering across the sheet, `shots.json`, and revision requests:

1. Run detection with `save-images -n 1`, or keep the first image of each scene from an `-n 3` run
   (`*-Scene-NNN-01.jpg`).
2. Copy those first keyframes in scene order to a gap-free sequence `shots/001.jpg`,
   `shots/002.jpg`, ...
3. Tile them, reading left to right and top to bottom; set rows to `ceil(count / 4)`:

   ```bash
   ffmpeg -framerate 1 -i shots/%03d.jpg -vf "scale=480:-2,tile=4x<rows>:padding=8" \
     -frames:v 1 shot_sheet.jpg
   ```

4. Save `shots.json` beside the sheet, with times in seconds taken from the `list-scenes` CSV and
   `frame` as the keyframe path relative to that file:

   ```json
   [{ "n": 1, "start": 0.0, "end": 2.4, "frame": "shots/001.jpg" }]
   ```

Position in the grid carries the number, so no `drawtext` filter or system font is needed.

**Handoff:** pass the cut-point timestamps and reviewed keyframes to the selected production path —
MakeMyClip Editor for talking-head or transcript-driven cuts, HyperFrames for from-scratch motion
graphics (where `hyperframes beats` / `audio --quality=local --json` take over beat-sync on the
authored audio, and `hyperframes keyframes` applies only to the resulting composition), or
`oc-ffmpeg-production` for standalone muxing, sidechain ducking, ASS burn-in, and delivery QC.

### Local reference video intelligence

For a deeper read of a reference video (no HyperFrames Pro, no upload):

1. **Boundaries and keyframes:** PySceneDetect, as in §3.
2. **Picture:** `hyperframes measure` with `probe` (format), `cuts` (cut rhythm), `events --map`,
   `frames`, `curve` and `energy` (pacing curve), `look` (color), and `sync` (picture/audio timing).
3. **Sound:** `hyperframes audio <file> --quality=local --json` for the audio-hit map, saved as
   `research/audio-analysis.json`.
4. **Summarize** into `projects/YYYY-MM-DD-slug/research/scenes.json` (`scenes` and `cuts` arrays,
   `fps`, `duration` in seconds, plus pacing, look, and audio hits) and keep raw measurements in
   `research/measure.json`. Both are readable in OC-Studio Preview.

Confirm subcommand arguments with `hyperframes measure --help`. Label which tool produced each
value, and omit anything a command did not report. Borrow rhythm and technique, not the source's
branding or footage.

## 5. Fallback when `scenedetect` is missing

If `scenedetect` is unavailable, report it and recommend installing `scenedetect-headless` through
`/oc-doctor` (isolated Python environment). If the user declines or installation is not yet
possible, use FFmpeg's coarse scene-change filter as a fallback:

```bash
ffmpeg -i <video> -vf "select='gt(scene,0.3)',scale=640:-2" \
  -vsync vfr -q:v 3 <out_dir>/fallback_%03d.jpg
```

This extracts representative frames around visual changes, but it does **not** produce adaptive
scene detection, a `list-scenes` CSV, or per-scene keyframe sets. State clearly that the FFmpeg
fallback was used, keep the output in the same `research/scenes/<video-slug>/` or
`assets/scenes/<video-slug>/` folder, and do not claim PySceneDetect ran.

## Quality checklist

- Outputs land in `projects/YYYY-MM-DD-slug/research/scenes/<video-slug>/` (reference) or
  `projects/YYYY-MM-DD-slug/assets/scenes/<video-slug>/` (raw client footage).
- Detector matches the footage (`detect-adaptive` default for fast-cut social, `detect-content`
  editorial, `detect-threshold` fades/commercial breaks) and is recorded in the notes.
- `list-scenes` CSV plus `save-images -n 1` or `-n 3` keyframes are present and visually inspected
  for hook, pacing, transitions, and shot rhythm before editing handoff.
- `scenedetect-headless` is installed only in an isolated Python environment via `/oc-doctor`;
  FFmpeg `select='gt(scene,0.3)'` fallback is labeled as a fallback.
- PySceneDetect owns scene boundaries for raw/competitor footage; `hyperframes measure` adds pacing,
  look, and sync data; `hyperframes keyframes` is reserved for authored HyperFrames compositions.
