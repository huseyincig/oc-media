---
name: oc-voiceover-captions
description: Produce multilingual voiceover and synced Reels/Shorts captions with primary Turkish seslen-tts (optional doctor target "seslen-tts") and doctor-managed edge-tts, optional offline engines (HyperFrames Kokoro-82M, Turkish ONNX), central whisper.cpp word-level transcription, 9:16 safe-zone caption design, single-owner loudness and ducking, licensing checks, and FFmpeg/HyperFrames/MakeMyClip handoff.
---

# Voiceover and Synced Captions Method

Use this method whenever a deliverable needs spoken voiceover, narration, or captions synced to
speech. It is role-agnostic and local-first: prefer engines already installed, keep the stack light
for CPU or <=4 GB VRAM machines, and hand the finished audio and caption files to HyperFrames,
MakeMyClip Editor, or `oc-ffmpeg-production`.

**Spoken-video rule:** when a brief requests spoken narration, voiceover Reels/Shorts, or talking
captions (unless silent video is explicitly requested), execute the full chain in §4 — TTS ->
caption alignment -> beat sync -> ducked music + SFX mix -> `ffprobe` QC. Never deliver an
accidentally silent "spoken" video.

## 1. Engine selection matrix (local-first, no redundant installs)

Choose the smallest local engine that meets the language, quality, and licensing needs; do not
install multiple TTS stacks for one job.

| Need | Engine | Install / runtime | License / delivery note |
| --- | --- | --- | --- |
| **Default for English, German and other languages; Turkish fallback** and fast synced subtitles | **`edge-tts`** | Doctor-managed local CLI in an isolated environment via `/oc-doctor`; `--write-media` + `--write-subtitles` in one call | No API key or model weights; needs internet (the script is sent to Microsoft's online speech service) |
| Optional offline: English (`en-us`, `en-gb`) and `es`, `fr-fr`, `hi`, `it`, `pt-br`, `ja`, `zh` | `hyperframes tts` (Kokoro-82M) | Needs Python `kokoro-onnx` + `soundfile` (isolated env, or point `HYPERFRAMES_PYTHON` at one) | Local ONNX, 0 VRAM |
| **Primary Turkish (expressive, local CPU ONNX)** | **`seslen-tts`** | Optional doctor target `"seslen-tts"` (explicit-only; isolated venv); ~330 MB pure ONNX Runtime, no PyTorch, 0 VRAM; 16 voices, 9 emotions, auto emotion, Turkish stress and question intonation | Code MIT; voice weights CC BY-SA 4.0 (attribution / share-alike) |
| Offline Turkish voice cloning / CLI | `pocket-tts-turkish` (optional: `uv tool install pocket-tts-turkish`) | ~440 MB; `pocket-tts-turkish generate`; 1.5-2 s voice cloning, 5 emotions | CC-BY-4.0; attribution and voice consent required |
| Turkish commercial local 48 kHz option | `FreyaTTS-small` (`freyavoice/freya-tts-small`, optional) | ~1.8 GB VRAM; 48 kHz output | Apache-2.0 |
| Optional offline Turkish, single voice | EMA Lightning (`ema-lightning`) | Optional `oc_doctor_apply` target `"ema-lightning"`; isolated CPU-only venv; 8.6M params, 48 kHz | Apache-2.0; **one voice, Turkish only** |
| **Strictly opt-in commercial upgrade** | Microsoft Azure AI Speech / ElevenLabs (`elevenlabs/elevenlabs-mcp`) | Cloud service; paid plan and explicit client approval | **Never required**; use only when the client explicitly requests an SLA-backed vendor or commercial voice cloning |
| Local word-level subtitles (any Whisper language) | Central `whisper.cpp` (`whisper-cli` + `ggml-small.bin`), managed via `/oc-doctor` | ~466 MiB multilingual `ggml-small.bin`, CPU-friendly, no GPU or API cost; see central Whisper path callout below | Works on client footage and TTS tracks; never download a second Whisper model |

**Routing rule:** If the script must stay local or synthesis must be offline, never use
`edge-tts`; use installed `seslen-tts` or EMA Lightning for Turkish and `hyperframes tts` for
Kokoro locales, and ask before installing if no suitable local engine is installed. Otherwise,
for Turkish use `seslen-tts` when `oc_doctor` reports it installed (else `edge-tts`); for
English, German, and other languages use `edge-tts`. If CC BY-SA 4.0 weights are not acceptable,
use `edge-tts` or EMA Lightning (Apache-2.0, offline). Never install an engine without approval;
the optional target is `seslen-tts`. Paid cloud TTS APIs are strictly opt-in, never a prerequisite
for delivery.

```bash
# Default: doctor-managed edge-tts
edge-tts --voice tr-TR-EmelNeural --text "Onaylanmış metin." \
  --write-media vo_tr.mp3 --write-subtitles vo_tr.srt

# Primary Turkish when installed (doctor target "seslen-tts"): always run the exact seslen-tts
# path reported by oc_doctor, so an unmanaged copy on PATH cannot shadow the verified managed
# install (invoke the reported path in place of the bare seslen-tts below)
seslen-tts --sesler
seslen-tts "Onaylanmış metin." -s <voice> -o vo_tr.wav
seslen-tts --help  # confirm emotion/style flags before use; first synthesis may download weights (~330 MB)

# Optional offline Kokoro: text or file is positional (no --text); --voice is a voice id,
# --lang the language code. Confirm flags with `hyperframes tts --help`.
hyperframes tts "Your approved script." --voice af_heart --lang en-us --output vo_en.wav
```

**Isolated environment policy:** `/oc-doctor` installs `edge-tts` in an isolated environment. If an
optional Python engine or dependency (`kokoro-onnx`, `soundfile`, `pocket-tts-turkish`) must be
installed manually, use
`uv tool install <pkg>`, `pipx install <pkg>`, or a dedicated managed venv only after user
confirmation — never global system Python or the embedded Python bundled with GIMP or Krita, which
can break the host applications and their MCP bridges.

> **Central Whisper path (single reference):** The central `whisper.cpp` runtime (`whisper-cli`;
> `MAKEMYCLIP_WHISPER_PATH` in MakeMyClip/MCP configuration) and its single `ggml-small.bin` model
> are installed and verified through `/oc-doctor` / `oc_doctor`, not via Python packages.
> `MAKEMYCLIP_WHISPER_MODEL` is set in the `makemyclip-editor` MCP server environment, **not**
> exported to the general agent shell, so never rely on `$MAKEMYCLIP_WHISPER_MODEL` in direct shell
> commands. Read the literal model path from `oc_doctor`'s `whisper-model` item, honoring
> `XDG_CACHE_HOME` when set (Linux default `~/.cache/oc-studio/whisper/ggml-small.bin`; Windows
> `%LOCALAPPDATA%\oc-studio\cache\whisper\ggml-small.bin`). Reuse this exact shared model for every
> transcription job and never download duplicate Whisper models.

`edge-tts` voice examples:

- German: `de-DE-SeraphinaMultilingualNeural`, `de-DE-FlorianMultilingualNeural`,
  `de-DE-KatjaNeural`, `de-DE-ConradNeural`.
- Turkish: `tr-TR-EmelNeural`, `tr-TR-AhmetNeural`.
- English: `en-US-AvaMultilingualNeural`.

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
- **Pronunciation copy vs caption copy:** Keep two texts. In the TTS input only, spell English
  and tech loanwords as they sound in Turkish (`workflow` -> `vörkflov`, `online` -> `onlayn`,
  `cloud` -> `klaud`). Captions keep the approved original spelling. Take only the timing from
  `whisper-cli` (for `seslen-tts`) or `--write-subtitles`, then restore the cue text from the
  approved script. Listen to brand names before delivery.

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

Align captions from the synthesis path when possible (`edge-tts --write-subtitles` or opt-in Azure
`WordBoundary` events). For recorded or generated audio
without word timing, transcribe locally with the central `whisper.cpp` CLI (`whisper-cli`) and
cache the word/segment timestamps:

```bash
# 1) Prepare 16 kHz mono PCM WAV when the source is another format or sample rate
ffmpeg -i vo_track.mp4 -vn -ac 1 -ar 16000 -c:a pcm_s16le vo_track_16k.wav

# 2) Transcribe once with the single central model shared with MakeMyClip, using the
#    literal path from oc_doctor's whisper-model item (see the central Whisper path callout).
#    -l accepts any Whisper language code (e.g. de, tr, en, ja, ar) or auto;
#    -ojf/-sow give segment and word timestamps; -osrt writes UTF-8 SRT
whisper-cli -m "<whisper-model-path>" -f vo_track_16k.wav -l de -ojf -osrt -sow
```

**`small.en` guard:** `hyperframes transcribe` defaults to the English-only `--model small.en`. For
Turkish, German, or any non-English audio, always use local `whisper-cli` with the multilingual
`ggml-small.bin`, or pass `--model small --language <code>` explicitly.

**Voice Activity Detection:** `whisper-cli --vad` (Whisper.cpp 1.9.6) skips silence and reduces
hallucinated text. It needs a separate Silero VAD model passed with `--vad-model <path>`; check
`whisper-cli --help`, and leave VAD off when that model is not available.

Replace `<whisper-model-path>` with the exact path from the central Whisper path callout above and
never re-transcribe the same source when handing footage to MakeMyClip: pass the cached 16 kHz WAV,
`.srt`, and JSON word timestamps instead. Read the JSON timestamp sidecars for word boundaries and
use the UTF-8 `.srt` as the caption base, fixing unusual proper nouns against the approved script;
never ship raw ASR errors.

## 4. Spoken-video execution and single-owner loudness

**Mandatory chain for spoken deliverables** (unless silent video is explicitly requested):

1. **Synthesize:** Turkish: `seslen-tts` when `oc_doctor` reports it installed, else `edge-tts`;
   other languages: `edge-tts`; otherwise an optional offline engine from §1.
2. **Align captions:** use `--write-subtitles` or a single central `whisper-cli` word-timestamp
   pass; write UTF-8 `.srt`/`.ass` inside 9:16 safe zones.
3. **Beat sync:** run `hyperframes beats <audio> --json` or
   `hyperframes audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json`
   (100% local, never cloud/HeyGen upload); snap cuts and kinetic text to `beats`, `downbeats`,
   and `onsets` timestamps.
4. **Mix:** voiceover stem + ducked music bed + subtle SFX snapped to beat timestamps, as `<audio>`
   elements in the HyperFrames composition HTML or with FFmpeg `adelay` + `amix`.
   (`hyperframes audio --place-at` only analyzes audio as if at that offset; it places nothing.)
   Source audio from HyperFrames' bundled royalty-free SFX (`media-use/audio/assets/sfx/*.mp3`),
   workspace or `shared-assets/{music,sfx}/` libraries, or subtle FFmpeg-synthesized cues when no
   file exists. `oc-pixabay` has images and videos only, no audio.
5. **QC:** `ffprobe` confirms an audible voice stream and tail integrity; check loudness and caption
   timing before delivery.

**Single loudness-normalization owner (never double-normalize):**

| Production path | Sole loudness owner | Rule |
| --- | --- | --- |
| MakeMyClip timeline | MakeMyClip (-14 LUFS) | Hand off clean stems/mix; no second `loudnorm` |
| HyperFrames renders, standalone renders, final muxing | `oc-ffmpeg-production` two-pass `ffmpeg loudnorm` (-14 LUFS, <= -1.0 dBTP) | Only when the mix is not already normalized |

`hyperframes normalize-audio --target <audio-element-id> --write` (dry run without `--write`) only
adjusts one clip's volume inside a composition; it does not replace final-mix loudness.

Prepare every voiceover as a clean, unnormalized stem before mixing:

- High-pass speech at 80 Hz (`highpass=f=80`) to remove rumble without thinning the voice.
- Light compression helps consistent intelligibility: for example
  `acompressor=threshold=-18dB:ratio=3:attack=10:release=120`.
- Leave **-1.5 dBTP stem headroom** so the path's single loudness owner can land at -14 LUFS
  integrated and <= -1.0 dBTP final container in one pass, avoiding repeat normalization or
  redundant H.264/AAC re-encodes on CPU / <= 4 GB VRAM hardware.
- Export the speech stem at 48 kHz stereo PCM (or 48 kHz stereo AAC 192 kbps on final delivery).

**Handoff:**

- **HyperFrames composition:** give the approved voice stem, music stem, caption file, and
  `beats`/`audio` JSON timing cues so scene beats and text reveals land on spoken words. Keep
  HyperFrames' upstream core skills intact and use local commands only (no unapproved paid cloud
  generators).
- **MakeMyClip Editor (upstream `editor` skill / `makemyclip-editor` MCP):** for talking-head or
  transcript-driven edits, hand the 16 kHz WAV, cached word timestamps, and `.srt` so transcript
  cuts, silence/retake removal, and word-highlighted captions reuse the same central model; keep
  editable timelines in `projects/YYYY-MM-DD-slug/sources/`.
- **`oc-ffmpeg-production`:** pass rendered scenes or footage plus voice/mixed stems and `.srt`/`.ass`
  for standalone sidechain ducking (when applicable), final muxing, UTF-8 caption burn-in,
  H.264/AAC encoding (only when FFmpeg owns loudness), and `ffprobe` QC.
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
| Audible voiceover | Spoken-video deliverable has a real, non-silent voice stream aligned with the captions |
| Audio duration and tail integrity | `ffprobe` stream `start_time` aligned and voice ends cleanly within the video with no clipped tail |
| Speech and caption sync | Caption cue starts/ends verified against synthesis subtitles / `whisper-cli` word timestamps and spot-checked at cue boundary frames |
| Codec and format | 48 kHz stereo AAC 192 kbps; final container verified by `oc-ffmpeg-production` |
| Loudness | Integrated around -14 LUFS, final container <= -1.0 dBTP, -1.5 dBTP stem headroom; normalized once by the designated owner only |
| Glyphs | Burned-in frames render every character of the target script with no boxes or garbling |
| Caption layout | 2-4 words per beat, max 2 lines, <= 20 chars/s, inside 9:16 safe zones, clear of the action rail |
| Licensing | Local default path or explicitly approved opt-in cloud upgrade recorded in delivery notes |

## 6. Local-first delivery and opt-in commercial upgrades

- **Default path (no API keys):** Turkish: `seslen-tts` when `oc_doctor` reports it installed,
  otherwise `edge-tts`; English, German and other languages: `edge-tts` (doctor-managed CLI
  backed by Microsoft's online voices). **Offline alternatives:** `hyperframes tts` (Kokoro-82M),
  EMA Lightning (Turkish), and `pocket-tts-turkish`.
- **Strictly opt-in commercial upgrades:** Microsoft Azure AI Speech (paid S0+ tier for a formal
  commercial SLA with `WordBoundary` timestamps; free F0 tier for internal testing only) or an
  ElevenLabs commercial plan. Use only when the client explicitly requests a paid SLA-backed vendor
  or commercial voice cloning and approves vendor, voice, and cost. Cloud TTS is never required.
- **Attribution and share-alike:** `seslen-tts` code is MIT; its voice weights are CC BY-SA 4.0
  (first synthesis may download weights, ~330 MB), `pocket-tts-turkish` is CC-BY-4.0,
  `FreyaTTS-small` is Apache-2.0, and third-party or cloned voices require explicit consent.
  Record the engine, voice, license, and attribution in the delivery notes.
- **Final gate:** verify audible voiceover, loudness (single owner), sync, caption timing,
  preview-frame glyphs, and license coverage before final presentation.

## Quality checklist

- Engine selected from the matrix (Turkish: `seslen-tts` when installed, else `edge-tts`; offline
  when the script must stay local); `seslen-tts` via optional doctor target `"seslen-tts"`; other
  optional Python engines only in isolated `uv tool` / `pipx` / managed venvs, never system or
  GIMP/Krita Python.
- Script normalized for German/Turkish (or English) before synthesis, with phonetic TTS copy kept
  separate from approved caption copy; no raw symbols left for TTS.
- Spoken-video chain executed end to end (TTS -> captions -> local beat sync -> ducked mix ->
  `ffprobe` QC) unless silent video was explicitly requested.
- Voiceover mastered to 48 kHz stereo AAC 192 kbps at -14 LUFS (-1.5 dBTP stem headroom, final
  container <= -1.0 dBTP) with ducked music; normalized once by the §4 owner.
- Captions are UTF-8 without BOM, synced to word timings (<= 20 chars/s), max 2 lines, inside 9:16 safe zones.
- Burned-in preview frames checked for Turkish/German glyphs, cue timing alignment, and right-rail clearance.
- Paid cloud TTS (Azure/ElevenLabs) used only when explicitly opted in and approved.
