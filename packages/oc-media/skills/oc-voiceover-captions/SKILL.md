---
name: oc-voiceover-captions
description: Produce multilingual voiceover and synced Reels/Shorts captions with hardware-aware ONNX-first TTS selection, central whisper.cpp word-level transcription for any Whisper language, speech-ready text normalization, 9:16 safe-zone caption design, loudness and ducking mastering, licensing checks, and FFmpeg/HyperFrames/MakeMyClip handoff.
---

# Voiceover and Synced Captions Method

Use this method whenever a deliverable needs spoken voiceover, narration, or captions synced to
speech. It is role-agnostic and tool-independent: prefer what is already installed, keep the stack
light for CPU or <=4 GB VRAM machines, and hand the finished audio and caption files to
`oc-ffmpeg-production` and upstream HyperFrames timeline composition.

## 1. Engine selection matrix

Choose the smallest engine that meets the language, quality, and licensing needs. Prefer pure ONNX
Runtime or cloud APIs over pulling in PyTorch; do not install multiple TTS stacks for one job. If
the chosen engine is missing, propose one minimal isolated install command (`uv tool` / `pipx` / a
dedicated managed venv) and confirm before running it.

| Need | Engine | Weight / runtime | License / delivery note |
| --- | --- | --- | --- |
| Turkish local and expressive | `seslen-tts` (isolated install: `uv tool install "seslen-tts[hepsi]"`) | ~330 MB pure ONNX Runtime, no PyTorch, 0 VRAM; 16 voices, 9 emotions, auto emotion, Turkish stress and question intonation | Code MIT; voice weights CC BY-SA 4.0 |
| Turkish voice cloning / CLI | `pocket-tts-turkish` (isolated install: `uv tool install pocket-tts-turkish`) | ~440 MB; `pocket-tts-turkish generate`; 1.5-2 s voice cloning, 5 emotions | CC-BY-4.0; include attribution |
| Turkish commercial local 48 kHz option | `FreyaTTS-small` (`freyavoice/freya-tts-small`) | ~1.8 GB VRAM; 48 kHz output | Apache-2.0 |
| English local studio-grade | `kokoro-onnx` + `soundfile` (isolated install: `uv tool install kokoro-onnx soundfile`) | ~300 MB pure ONNX, no PyTorch, 0 VRAM | Verify model card before final delivery |
| German native + fast TR/EN draft + auto subtitles | `edge-tts` (isolated install: `uv tool install edge-tts`) | 0 local model weight; supports `--write-media` and `--write-subtitles` in one call | Draft/internal preview only, not a commercial SLA |
| Commercial SLA final ad delivery | Microsoft Azure AI Speech | Cloud service; paid S0+ tier for formal commercial SLA (`WordBoundary` timestamps); free F0 tier (500K chars/month) for drafts/testing | Paid S0+ for SLA final delivery; F0 for draft/testing |
| Commercial cloning / emotional direction | ElevenLabs (`elevenlabs/elevenlabs-mcp`) | Cloud service | Commercial plan required for client delivery |
| Local word-level subtitles (any Whisper language) | Central `whisper.cpp` (`whisper-cli` + `ggml-small.bin`), managed via `/oc-doctor` | ~466 MiB multilingual `ggml-small.bin`, CPU-friendly, no GPU or API cost; see the single central Whisper path callout below | Works on client footage and TTS tracks; never download a second Whisper model |

**Isolated environment policy** (matches `oc-local-image-prep`): never install `seslen-tts`,
`pocket-tts-turkish`, `kokoro-onnx`, or `edge-tts` into global system Python or into the embedded
Python bundled with GIMP or Krita. Mixing packages into those interpreters can break the host
applications and their MCP bridges. Use one of these isolated installers instead, only after user
confirmation:

```bash
uv tool install edge-tts                 # or any engine package above
# or
pipx install edge-tts
# or a dedicated managed venv (never the system or app-embedded Python)
```

> **Central Whisper path (single reference):** The central `whisper.cpp` runtime (`whisper-cli`;
> `MAKEMYCLIP_WHISPER_PATH` in MakeMyClip/MCP configuration) and its single `ggml-small.bin` model
> are installed and verified through `/oc-doctor` / `oc_doctor`, not via Python packages.
> `MAKEMYCLIP_WHISPER_MODEL` is set in the `makemyclip-editor` MCP server environment, **not**
> exported to the general agent shell, so never rely on `$MAKEMYCLIP_WHISPER_MODEL` in direct shell
> commands. Read the literal model path from `oc_doctor`'s `whisper-model` item, honoring
> `XDG_CACHE_HOME` when set (Linux default `~/.cache/oc-media/whisper/ggml-small.bin`; Windows
> `%LOCALAPPDATA%\oc-media\cache\whisper\ggml-small.bin`). Reuse this exact shared model for every
> transcription job and never download duplicate Whisper models.

`edge-tts` voice examples:

- German: `de-DE-SeraphinaMultilingualNeural`, `de-DE-FlorianMultilingualNeural`,
  `de-DE-KatjaNeural`, `de-DE-ConradNeural`.
- Turkish: `tr-TR-EmelNeural`, `tr-TR-AhmetNeural`.
- English: `en-US-AvaMultilingualNeural`.

```bash
edge-tts --voice de-DE-KatjaNeural --text "Text here." \
  --write-media vo_de.mp3 --write-subtitles vo_de.srt
```

Alias `edge-tts` as a fast draft or language check. For client final delivery, move the approved
script to a licensed path: Azure AI Speech, ElevenLabs, Apache-2.0 FreyaTTS-small, or a local
engine whose license and attribution requirements you have explicitly verified.

## 2. Speech-ready text normalization

Normalize the script before synthesis; do not ask the TTS voice to guess symbols. Keep numbers,
currency, and dates natural for the target language.

### German (`äöüÄÖÜßẞ`)

- Expand abbreviations: `z. B.` -> "zum Beispiel", `u. a.` -> "unter anderem", `MwSt.` ->
  "Mehrwertsteuer", `ca.` -> "circa", `bzw.` -> "beziehungsweise".
- Convert currency, dates, and decimals to spoken forms: `19,90 €` -> "neunzehn Euro neunzig" (or
  "neunzehnneunzig Euro" when the read offers it), `2,5 %` -> "zwei Komma fünf Prozent",
  `1.500` -> "eintausendfünfhundert", `01.03.2026` -> "erster März zweitausendsechsundzwanzig".
- Respect the `Sie`/`du` register from the approved copy; do not switch formality while smoothing
  a line.
- Insert punctuation as deliberate pauses: commas for short beats, periods for full stops, and
  explicit ellipses only where the read should trail off. Avoid unbounded pauses inside a phrase.

### Turkish (`çğıöşüÇĞİÖŞÜ`)

- Use suffix-aware spoken forms: `2026'da` stays "iki bin yirmi altıda"; `%25` -> "yüzde yirmi
  beş"; `1.500 TL` -> "bin beş yüz Türk lirası"; decimals read with "virgül".
- Preserve dotted/dotless `İ`/`I` and `i`/`ı` case distinctions; never apply a non-Turkish
  lowercase operation to the script.
- Keep question particles `mı/mi/mu/mü` and their suffixes attached correctly, and mark question
  intonation with `?`; use commas and periods for natural breathing pauses.
- Split long compound sentences into speakable clauses while preserving the approved meaning.

### English

- Expand units, symbols, and abbreviations the same way; spell out prices, dates, and
  acronyms that the voice would otherwise misread.
- Read numbers and measurements in the intended register, and keep contractions consistent with
  the approved tone.

## 3. 9:16 caption design, timing, and safe zones

Captions are part of the picture. Design them for muted phone viewing and update them in sync with
each spoken phrase.

**Burned-In Video Captions (`ASS`/`SRT` on `1080x1920`)** use a video-specific clearance standard:
top ~150 px, bottom 260-320 px, right 180-240 px, and left >= 96 px. This clears the right action
rail and lower caption band while keeping subtitles readable over motion. It is **distinct** from
**Static 9:16 Story / Reels Cover Graphics** (`top 250 px, bottom 380 px, right 140 px, left 54 px`),
which govern static art and headlines; do not merge the two standards.

- **Format:** deliver UTF-8 `.srt` or `.ass`; write UTF-8 without a BOM so diacritics and
  non-Latin scripts never garble in FFmpeg/libass.
- **Density:** 2-4 words per beat, maximum 2 lines. Break at phrase boundaries, not inside words
  or articles.
- **Timing:** set starts and ends to spoken word boundaries; enforce a reading-speed ceiling of
  **<= 20 characters/second** (roughly 1.0 s minimum for 1-2 short words, scaling up for 3-4 word
  or long compound German/Turkish beats), leave a small gap between beats, and never end mid-word.
- **Burned-in caption safe zones for 1080x1920:** keep captions clear of the top status bar
  (~150 px), the bottom caption and UI band (260-320 px), and the right-side social action rail
  (180-240 px on the right), with left >= 96 px. Use balanced horizontal margins and keep lines
  inset from every edge.
- **Typography:** high-contrast bold sans-serif with a solid outline or box. A white fill and dark
  outline with an accent color for the active word reads cleanly over changing footage.
- **Karaoke / active-word highlight:** optional in `.ass` using `\k`/`\kf` timing per word; keep
  one active color and verify the highlight stays aligned with the spoken word.
- **ASS skeleton:** `PlayResX: 1080`, `PlayResY: 1920`, `Alignment: 2`, `MarginV` around 260-320,
  `MarginL` >= 96, and `MarginR` around 180-240 to clear the action rail. Name an installed font
  with verified coverage of the real caption copy in any script: check with
  `oc_fonts { action: "list", checkText: "<real copy>" }`, and if needed search/install one family
  via `oc_fonts { action: "search" | "install", checkText }` (keyless, bounded to 1 family / 4
  weights).

Align captions from the synthesis path when possible (`edge-tts --write-subtitles` or Azure
`WordBoundary` events). For recorded or generated audio without word timing, transcribe locally
with the central `whisper.cpp` CLI (`whisper-cli`) and cache the word/segment timestamps:

```bash
# 1) Prepare 16 kHz mono PCM WAV when the source is another format or sample rate
ffmpeg -i vo_track.mp4 -vn -ac 1 -ar 16000 -c:a pcm_s16le vo_track_16k.wav

# 2) Transcribe once with the single central model shared with MakeMyClip, using the
#    literal path from oc_doctor's whisper-model item (see the central Whisper path callout).
#    -l accepts any Whisper language code (e.g. de, tr, en, ja, ar) or auto;
#    -ojf/-sow give segment and word timestamps; -osrt writes UTF-8 SRT
whisper-cli -m "<whisper-model-path>" -f vo_track_16k.wav -l de -ojf -osrt -sow
```

Replace `<whisper-model-path>` with the exact path from the central Whisper path callout above and
never re-transcribe the same source when handing footage to MakeMyClip: pass the cached 16 kHz WAV,
`.srt`, and JSON word timestamps instead. Read the JSON timestamp sidecars for word boundaries and
use the UTF-8 `.srt` as the caption base, fixing unusual proper nouns against the approved script;
never ship raw ASR errors.

## 4. Audio mastering, music ducking, and handoff

**Single loudness-normalization owner:** assign final normalization to exactly one path — either
MakeMyClip (-14 LUFS) or `oc-ffmpeg-production` two-pass `loudnorm` — never both. Normalize once on
the final mix and avoid repeat `loudnorm` passes or redundant H.264/AAC re-encodes on CPU / <= 4 GB
VRAM hardware. The stem pass below leaves -1.5 dBTP headroom so the chosen final owner can reach
<= -1.0 dBTP in one pass.

Process every voiceover to a clean stem before mixing:

- High-pass speech at 80 Hz (`highpass=f=80`) to remove rumble without thinning the voice.
- Light compression helps consistent intelligibility: for example
  `acompressor=threshold=-18dB:ratio=3:attack=10:release=120`.
- Target **-14 LUFS integrated** and **-1.5 dBTP pre-encode stem headroom** (leaving margin so
  final AAC container delivery stays comfortably at or below the `-1.0 dBTP` gate in
  `oc-ffmpeg-production`) with two-pass `loudnorm`; deliver 48 kHz stereo AAC at 192 kbps.

```bash
# Pass 1: measure
ffmpeg -i vo_raw.wav -af "highpass=f=80,loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json" -f null -
# Pass 2: apply measured values, then export the voice stem
ffmpeg -i vo_raw.wav \
  -af "highpass=f=80,loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=<I>:measured_TP=<TP>:measured_LRA=<LRA>:measured_thresh=<thresh>:offset=<offset>:linear=true" \
  -ar 48000 -ac 2 -c:a pcm_s16le vo_master.wav
```

Duck the music bed under the voice with `sidechaincompress` before the final loudness pass:

```bash
ffmpeg -i vo_master.wav -i music.wav -filter_complex \
  "[0:a]asplit=2[vo][key];[1:a]volume=-18dB[bg];[bg][key]sidechaincompress=threshold=0.03:ratio=4:attack=20:release=300[ducked];[vo][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.89[aout]" \
  -map "[aout]" -c:a pcm_s16le -ar 48000 -ac 2 mixed.wav
```

If `oc-ffmpeg-production` owns final normalization, apply its two-pass `loudnorm` once to
`mixed.wav` and encode; if MakeMyClip owns it, hand `vo_master.wav`/`mixed.wav` to MakeMyClip
without a second normalization:

```bash
ffmpeg -i mixed.wav -c:a aac -b:a 192k -ar 48000 -ac 2 mix_delivery.m4a
```

**Handoff:**

- Give the upstream HyperFrames timeline the approved voice stem, music stem, caption file, and
  timing cues so scene beats and text reveals can land on spoken words. Never fork HyperFrames.
- For talking-head or transcript-driven edits, hand the 16 kHz WAV, word timestamps, and `.srt`
  to MakeMyClip Editor (upstream `editor` skill / `makemyclip-editor` MCP) so transcript cuts,
  silence/retake removal, and word-highlighted captions reuse the same central model; keep
  editable timelines in `projects/YYYY-MM-DD-slug/sources/`.
- Pass rendered scenes or footage plus `vo_master.wav`/`mixed.wav` and the `.srt`/`.ass` file to
  `oc-ffmpeg-production` for final muxing, UTF-8 caption burn-in, H.264/AAC delivery encoding,
  and `ffprobe` QA.
- Keep source scripts, caption files, and clean stems alongside the delivery so a line or word
  timing change does not require a full re-render.

## 5. QA and verification

Inspect both metadata and rendered frames before delivery:

```bash
# Audio duration, sample rate, channels, codec
ffprobe -v error -show_entries format=duration:stream=codec_name,sample_rate,channels -of json mix_delivery.m4a
# Loudness after the final mix or mux
ffmpeg -i delivery.mp4 -af ebur128=peak=true -f null -
# Tail-clipping and start-offset check: inspect stream start_time and durations
ffprobe -v error -show_entries format=duration:stream=codec_type,start_time,duration -of json delivery.mp4
# Extract frames at specific caption cue timestamps (hook, middle, ending) to confirm visual alignment and glyphs
ffmpeg -ss 00:00:02 -i delivery.mp4 -frames:v 1 glyph_check.png
```

| Check | Expected result |
| --- | --- |
| Audio duration and tail integrity | `ffprobe` stream `start_time` aligned and voice ends cleanly within the video with no clipped tail |
| Speech and caption sync | Caption cue starts/ends verified against `WordBoundary` / `whisper-cli` word timestamps and spot-checked at cue boundary frames |
| Codec and format | 48 kHz stereo AAC 192 kbps; final container verified by `oc-ffmpeg-production` |
| Loudness | Integrated around -14 LUFS; stem headroom -1.5 dBTP, final delivery container at or below -1.0 dBTP |
| Glyphs | Burned-in frames render every character of the target script with no boxes or garbling |
| Caption layout | 2-4 words per beat, max 2 lines, <= 20 chars/s, inside 9:16 safe zones, clear of the action rail |
| Licensing | Delivery path matches the client's commercial requirement |

## 6. Draft vs. commercial delivery checklist

- **Draft/internal:** `edge-tts` and Azure AI Speech free F0 tier (500K chars/month, no formal SLA)
  are useful for pacing, timing, and early captions; mark output as draft and do not present it as
  an SLA-backed final voiceover.
- **Commercial final:** use Microsoft Azure AI Speech paid **S0+** tier (formal SLA with
  `WordBoundary` timestamps), an ElevenLabs commercial plan, or an explicitly Apache-2.0 engine
  such as FreyaTTS-small. Confirm client approval for the chosen vendor and voice.
- **Attribution and share-alike:** `seslen-tts` weights are CC BY-SA 4.0, `pocket-tts-turkish` is
  CC-BY-4.0, and third-party voices or cloned voices require explicit consent. Record the engine,
  voice, license, and attribution in the delivery notes.
- **Final gate:** verify loudness, sync, caption timing, preview-frame glyphs, and license
  coverage before handing off to `oc-ffmpeg-production` for final encoding.

## Quality checklist

- Engine matches language, quality, hardware budget, and commercial license need; any Python
  engine installed only in an isolated `uv tool` / `pipx` / managed venv, never system or
  GIMP/Krita Python.
- Script normalized for German/Turkish (or English) before synthesis; no raw symbols left for TTS.
- Voiceover mastered to 48 kHz stereo AAC 192 kbps at -14 LUFS (-1.5 dBTP stem headroom, final
  container <= -1.0 dBTP) with ducked music; final loudness normalized once by a single owner
  (`oc-ffmpeg-production` or MakeMyClip), never double-processed.
- Captions are UTF-8 without BOM, synced to word timings (<= 20 chars/s), max 2 lines, inside 9:16 safe zones.
- Burned-in preview frames checked for Turkish/German glyphs, cue timing alignment, and right-rail clearance.
- Draft (`edge-tts` / Azure F0) clearly separated from SLA-backed commercially licensed final delivery.
