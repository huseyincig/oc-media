---
name: oc-local-image-prep
description: Prepare 100% local, zero-API-key image assets on standard desktop CPU and <= 4 GB VRAM hardware by upscaling with realesrgan-ncnn-vulkan first and removing backgrounds with rembg second, then handing clean sRGB PNGs to design and motion tools.
---

# Local Image Preparation Method

Use this method to turn low-resolution or background-cluttered client photos into clean,
high-resolution cutouts without cloud uploads or API keys. It is role-agnostic and tuned for a
standard desktop machine with CPU or <= 4 GB VRAM.

All example paths use `projects/YYYY-MM-DD-slug/assets/{raw,work,clean}` inside the active
campaign project. Top-level `assets/` remains accepted for reusable brand assets in simple
workspaces; never migrate existing work just to match the fuller layout.

Output of this method is `projects/YYYY-MM-DD-slug/assets/clean/*.png`, ready for handoff to GIMP
(`oc-gimp`), Inkscape (`oc-inkscape`), Krita (`oc-krita`), or upstream HyperFrames compositions.

## 1. Canonical pipeline order (order is critical)

```text
projects/YYYY-MM-DD-slug/assets/raw/
  --> 1) Inspect
  --> 2) Upscale FIRST (realesrgan-ncnn-vulkan) --> projects/YYYY-MM-DD-slug/assets/work/
  --> 3) Remove background SECOND (rembg)       --> projects/YYYY-MM-DD-slug/assets/clean/*.png
```

**Why upscaling must come before background removal:** `realesrgan-ncnn-vulkan` reconstructs detail
across the entire raster. If `rembg` runs first, the upscaler enlarges and sharpens the alpha
fringe, color bleed, and ragged edge of the rough mask into a visible halo. Upscaling the original
photo first gives the segmentation model more real edge information (hair, fabric, glass, product
contours) and produces a cleaner alpha boundary. The only exception is an image already at or above
target resolution, where upscaling is skipped entirely.

### Step 1: Inspect the source

Before running any tool, record:

- **Dimensions and target canvas:** e.g., a 480x640 phone or WhatsApp photo destined for a
  `1080x1350` carousel slide or `1080x1920` vertical frame. Note whether upscaling is actually
  needed (source smaller than target or visibly soft).
- **Compression artifacts:** JPEG blocking, chroma bleeding, motion blur, and heavy noise. Upscaling
  cannot recover detail lost to blur, but it can suppress blocking; flag unusable sources for
  replacement rather than shipping a mushy enlargement.
- **Subject edge complexity:** clean geometric product vs. hair, fur, translucent glass, or
  reflective metal (these need alpha matting in Step 3).
- **Color profile and background:** background contrast against the subject and any mandatory
  branding colors that must be preserved.

### Step 2: Upscale FIRST with `realesrgan-ncnn-vulkan`

Use the Vulkan NCNN binary; it is local, zero-API-key, and needs no PyTorch. Before the first
upscale, call `oc_doctor` once with `{ section: "hardware" }` and pass its `realesrganTileSize`
as `-t`, reusing the result for the session; without a profile, use `-t 128`. The examples below
show the concrete low-VRAM `-t 128` form.

```bash
# Photos: 4x reconstruction
realesrgan-ncnn-vulkan \
  -i projects/YYYY-MM-DD-slug/assets/raw/product.jpg \
  -o projects/YYYY-MM-DD-slug/assets/work/product_up.jpg \
  -n realesrgan-x4plus -t 128

# Flat illustrations, packs, or line art
realesrgan-ncnn-vulkan \
  -i projects/YYYY-MM-DD-slug/assets/raw/artwork.png \
  -o projects/YYYY-MM-DD-slug/assets/work/artwork_up.png \
  -n realesrgan-x4plus-anime -t 128
```

| Option | Guidance |
| --- | --- |
| `-n realesrgan-x4plus` | Default for photographs, textures, and real-world product shots |
| `-n realesrgan-x4plus-anime` | Flat illustrations, vector-like graphics, logos, and line art |
| `-t <realesrganTileSize>` | Tile size from the hardware profile (`oc_doctor` with `{ section: "hardware" }`) when available |
| `-t 128` | Default without a profile (<= 4 GB VRAM); first retry after an OOM at a larger profile tile |
| `-t 64` | Retry after an OOM at `-t 128` |
| `-s` | Scale factor (default 4); reduce when 4x overshoots the target canvas |

On OOM, retry at `-t 128`, then `-t 64`. If Vulkan is unavailable or the GPU still throws an OOM
error at `-t 64`, retry on a smaller input crop, or fall back to GIMP 3 high-quality interpolation
(`LoHalo` or `NoHalo` in the Scale Image dialog; see Section 3). Keep the upscaled intermediate in
`projects/YYYY-MM-DD-slug/assets/work/` so the original
`projects/YYYY-MM-DD-slug/assets/raw/` file remains untouched.

### Step 3: Remove background SECOND with `rembg`

Run `rembg` on the **upscaled** image, never on the original before upscaling.

```bash
# General products and clean subjects (ONNX CPU, 0 VRAM, typically ~1-3 s)
rembg i -m isnet-general-use \
  projects/YYYY-MM-DD-slug/assets/work/product_up.jpg \
  projects/YYYY-MM-DD-slug/assets/clean/product.png

# Hair, fur, glass, or fine translucent edges: alpha matting + color decontamination
rembg i -m isnet-general-use -a \
  projects/YYYY-MM-DD-slug/assets/work/portrait_up.jpg \
  projects/YYYY-MM-DD-slug/assets/clean/portrait.png

# Fallback model when isnet-general-use misses the subject
rembg i -m u2net \
  projects/YYYY-MM-DD-slug/assets/work/product_up.jpg \
  projects/YYYY-MM-DD-slug/assets/clean/product.png
```

- `isnet-general-use` is the default general-purpose model for products and most subjects.
- `-a` enables alpha matting, which also decontaminates background color bleed around hair, fur,
  glass, and soft edges.
- `u2net` is the fallback if the primary model produces holes or drops part of the subject.
- CPU ONNX execution runs through `[cpu,cli]` with 0 VRAM, typically around 1-3 s per image on a
  standard desktop CPU; no GPU or API key is required.

### Step 4: Verify and hand off

Check every `projects/YYYY-MM-DD-slug/assets/clean/*.png` before it enters a layout:

- **Alpha channel:** real transparent background (not white or checkerboard baked into RGB), clean
  binary or smooth matte edges, no leftover islands or holes in the subject.
- **Edges and halos:** inspect at 100% zoom over both a light and a dark checkerboard or matte.
  Dark or white fringe means color decontamination or a fresh cutout pass is needed.
- **Color and format:** sRGB PNG, correct dimensions for the target canvas, no unexpected gamma
  shift, and no lossy re-compression of the final cutout.
- **Handoff:** pass `projects/YYYY-MM-DD-slug/assets/clean/*.png` to GIMP (`oc-gimp`) for retouching
  or compositing, Inkscape (`oc-inkscape`) for vector layouts, Krita (`oc-krita`) for painting, or
  upstream HyperFrames for motion scenes. Preserve the clean cutout so a layout revision never
  requires redoing the pipeline.

## 2. Isolated environment policy

Never install `rembg` (or its ONNX runtime dependencies) into global system Python or into the
embedded Python bundled with GIMP or Krita. Mixing packages into those interpreters can break the
host applications and their MCP bridges.

Use one of these isolated installers instead (the same commands `/oc-doctor` applies in one approved
batch):

```bash
uv tool install "rembg[cpu,cli]"
# or
pipx install "rembg[cpu,cli]"
# or a dedicated managed venv (never the system or app-embedded Python)
```

Prefer the `[cpu,cli]` extra for zero-VRAM reliability on <= 4 GB VRAM machines.
`realesrgan-ncnn-vulkan` is a standalone executable and does not need a Python environment. Both
local CLIs are discoverable via `/oc-doctor` (slash command) or `oc_doctor` (read-only check) and
installable through one approved
`oc_doctor_apply { confirm: true, targets: ["realesrgan", "rembg"] }` batch fix. That tool exists
only in the coordinator/primary session; a subagent reports missing tools back instead. On Windows, allow
any UAC prompt or PATH refresh, then re-check with `oc_doctor` before starting tool-dependent work.

## 3. Fallback policy when a CLI is unavailable

If `realesrgan-ncnn-vulkan` or `rembg` is missing or fails:

1. Run `/oc-doctor` or `oc_doctor` (read-only) and offer the single batch install/fix
   (`oc_doctor_apply { confirm: true, targets: ["realesrgan", "rembg"] }`, coordinator/primary
   session only) after user approval; a subagent reports back instead.
2. If the user declines or the tool remains unavailable, fall back cleanly to **GIMP 3 (`oc-gimp`)**
   for manual foreground-select / path masks and edge feathering, plus high-quality interpolation
   for enlargement: in GIMP 3's Scale Image dialog choose **LoHalo** or **NoHalo** interpolation
   (do not conflate these with Lanczos; Lanczos is not a GIMP 3 interpolation option here).
3. State clearly which fallback was used and that edge quality may be lower than the preferred
   pipeline; never claim the neural upscaler or segmentation model ran.

## Quality checklist

- Source inspected for dimensions, compression artifacts, and target canvas before processing.
- Upscaling ran FIRST with `realesrgan-ncnn-vulkan` (photo `x4plus`, flat art `x4plus-anime`,
  `-t` from `realesrganTileSize` via `oc_doctor { section: "hardware" }`, else `-t 128`; OOM
  retries at `-t 128`, then `-t 64`).
- Background removal ran SECOND with `rembg` (`isnet-general-use`, `-a` for difficult edges,
  `u2net` fallback); **never** before upscaling.
- Alpha, halos, and sRGB PNG output verified over light and dark backgrounds.
- Final `projects/YYYY-MM-DD-slug/assets/clean/*.png` handed off to GIMP, Inkscape, Krita, or
  HyperFrames with `projects/YYYY-MM-DD-slug/assets/raw/` preserved (top-level `assets/` accepted
  for reusable brand assets, not migrated).
- `rembg` installed only in an isolated environment (`uv tool`, `pipx`, or managed venv), never in
  system or app-embedded Python.
- Missing tools reported via `oc_doctor` or cleanly fallen back to GIMP masks and GIMP 3 LoHalo /
  NoHalo interpolation.
