/** ffprobe/ffmpeg argument building and output parsing for QA checks. */
import type { QaExpect, QaFileResult, QaFinding, QaMediaKind } from "./qa-types.js";

const KINDS: Record<string, QaMediaKind> = {
  mp4: "video", webm: "video", mov: "video", mkv: "video", avi: "video", m4v: "video", mpg: "video", mpeg: "video",
  mp3: "audio", wav: "audio", ogg: "audio", m4a: "audio", flac: "audio", aac: "audio", opus: "audio", aif: "audio", aiff: "audio",
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", bmp: "image", tif: "image", tiff: "image", avif: "image",
};

export const PLAYLIST_PATTERN = /\.(?:m3u8?|concat|ffconcat|mpd|pls)$/i;

/** Demuxers that read only the named file; playlist demuxers (concat, hls, dash) stay excluded. */
const FORMATS = [
  "mov", "matroska", "avi", "mpeg", "mp3", "wav", "ogg", "flac", "aac", "aiff", "gif",
  "image2", "png_pipe", "jpeg_pipe", "webp_pipe", "bmp_pipe", "tiff_pipe",
].join(",");

export const mediaKindOf = (path: string): QaMediaKind =>
  KINDS[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "other";

const inputArgs = (absPath: string): string[] => ["-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS, "-i", `file:${absPath}`];

export const probeArgs = (absPath: string): string[] => [
  "-v", "error", "-print_format", "json", "-show_format", "-show_streams", ...inputArgs(absPath),
];

export function decodeArgs(absPath: string, hasVideo: boolean, hasAudio: boolean): string[] {
  return [
    // -xerror: without it a corrupted packet is only logged and ffmpeg still exits 0.
    "-hide_banner", "-nostdin", "-nostats", "-xerror", "-v", "info", ...inputArgs(absPath),
    ...(hasVideo ? ["-map", "0:V:0", "-vf", "blackdetect=d=0.5,freezedetect=d=2"] : ["-vn"]),
    ...(hasAudio ? ["-map", "0:a:0", "-af", "silencedetect=d=2"] : ["-an"]),
    "-sn", "-dn", "-f", "null", "-",
  ];
}

type StreamInfo = Pick<QaFileResult, "width" | "height" | "durationSec" | "hasVideo" | "hasAudio">;

const positive = (value: unknown): number | undefined => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/** Returns undefined when the probe output describes no streams. */
export function parseProbe(stdout: string): StreamInfo | undefined {
  let data: any;
  try {
    data = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const streams: any[] = Array.isArray(data?.streams) ? data.streams : [];
  if (streams.length === 0) return undefined;
  const video = streams.find((stream) => stream?.codec_type === "video" && !stream.disposition?.attached_pic);
  const rotation = video?.side_data_list?.find((entry: any) => entry?.rotation !== undefined)?.rotation ?? video?.tags?.rotate;
  const turned = Math.abs(Number(rotation) || 0) % 180 === 90;
  const width = positive(turned ? video?.height : video?.width);
  const height = positive(turned ? video?.width : video?.height);
  const durationSec = positive(data.format?.duration);
  return {
    hasVideo: Boolean(video),
    hasAudio: streams.some((stream) => stream?.codec_type === "audio"),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(durationSec ? { durationSec } : {}),
  };
}

const finding = (
  asset: string, severity: QaFinding["severity"], code: string, message: string, location?: string,
): QaFinding => ({ source: "oc_qa_check", severity, code, message, asset, ...(location ? { location } : {}) });

export const blocker = (asset: string, code: string, message: string): QaFinding => finding(asset, "blocker", code, message);
export const warning = (asset: string, code: string, message: string, location?: string): QaFinding =>
  finding(asset, "warning", code, message, location);

// Anchored to the filter's own log prefix so file metadata echoed by ffmpeg cannot match.
const DETECTIONS = [
  { code: "black", label: "Black frames", pattern: /^\[[^\]]*blackdetect[^\]]*\] black_start:\s*(-?[\d.]+)/gm },
  { code: "freeze", label: "Frozen picture", pattern: /^\[[^\]]*freezedetect[^\]]*\] lavfi\.freezedetect\.freeze_start:\s*(-?[\d.]+)/gm },
  { code: "silence", label: "Silence", pattern: /^\[[^\]]*silencedetect[^\]]*\] silence_start:\s*(-?[\d.]+)/gm },
];

export function detectionFindings(asset: string, stderr: string): QaFinding[] {
  const log = stderr.replace(/\r/g, "\n");
  return DETECTIONS.flatMap(({ code, label, pattern }) => {
    const starts = [...log.matchAll(pattern)].map((match) => `${Math.max(0, Number(match[1])).toFixed(1)}s`);
    if (starts.length === 0) return [];
    return [warning(asset, code, `${label} detected (${starts.length}x).`, `from ${starts.slice(0, 5).join(", ")}`)];
  });
}

/** Missing expected streams and `expect` mismatches. */
export function expectationFindings(file: QaFileResult, expected: QaExpect = {}): QaFinding[] {
  const { path, kind } = file;
  const found: QaFinding[] = [];
  const block = (code: string, message: string): void => void found.push(blocker(path, code, message));
  if (kind === "audio" ? !file.hasAudio : !file.hasVideo) {
    block("missing-stream", `No ${kind === "audio" ? "audio" : "picture"} stream found.`);
  }
  if (kind !== "audio") {
    for (const side of ["width", "height"] as const) {
      const wanted = expected[side];
      if (wanted !== undefined && file[side] !== wanted) block(side, `Expected ${side} ${wanted}, got ${file[side] ?? "unknown"}.`);
    }
  }
  if (kind === "image") return found;
  const { minDurationSec: min, maxDurationSec: max, audio } = expected;
  const duration = file.durationSec;
  const got = duration === undefined ? "unknown" : `${duration.toFixed(2)} s`;
  if (min !== undefined && !(duration !== undefined && duration >= min)) block("min-duration", `Expected at least ${min} s, got ${got}.`);
  if (max !== undefined && !(duration !== undefined && duration <= max)) block("max-duration", `Expected at most ${max} s, got ${got}.`);
  if (audio !== undefined && audio !== Boolean(file.hasAudio)) {
    block("audio", audio ? "Expected an audio stream." : "Expected no audio stream.");
  }
  return found;
}
