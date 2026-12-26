/** Core shared types and constants for the zero-dependency `oc-krita` MCP server. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject { [key: string]: JsonValue | undefined; }
export type JsonArray = JsonValue[];
export type JsonRpcId = string | number | null;

export interface TextContent { type: "text"; text: string; }
export interface ImageContent { type: "image"; data: string; mimeType: string; }
export type ToolContent = TextContent | ImageContent;
export interface ToolResult { content: ToolContent[]; isError?: boolean; }
export interface ToolContext { requestId?: JsonRpcId; signal?: AbortSignal; }
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonObject;
  handler: (args: JsonObject, context: ToolContext) => Promise<ToolResult> | ToolResult;
}

export interface KritaVersionParts { major: number; minor: number; patch: number; raw: string; }
export interface KritaBinary {
  executablePath: string;
  version: string;
  versionParts: KritaVersionParts;
  platform: NodeJS.Platform;
  source: "env" | "path" | "windows-default" | "registry" | "macos-app" | "flatpak" | "custom";
  supported: boolean;
  rawVersion: string;
}

export interface KritaBridgeDiscovery {
  url: string;
  port: number;
  token: string;
  pid: number;
  kritaVersion?: string;
  bridgeVersion?: string;
  startedAt?: string;
  discoveryPath: string;
}

export interface KritaBridgeStatus {
  installed: boolean;
  enabledInKritaRc: boolean;
  running: boolean;
  pluginDir: string;
  desktopFilePath: string;
  kritaRcPath: string;
  discoveryPath: string;
  url?: string;
  port?: number;
  pid?: number;
  kritaVersion?: string;
  error?: string;
}

export type NamedGlyphSet = "german" | "turkish" | "latin_ext";
export type FontFormat = "truetype" | "opentype" | "ttc" | "unknown";
export interface CmapRange { start: number; end: number; }
export interface FontFaceRecord {
  path: string;
  filePath: string;
  fileName: string;
  format: FontFormat;
  family: string;
  subfamily: string;
  fullName: string;
  postScriptName: string;
  glyphCount: number;
  sizeBytes: number;
  faceIndex: number;
  ranges: CmapRange[];
  error?: string;
}
export interface GlyphCheckResult {
  fontPath: string;
  fontFamily: string;
  text: string;
  total: number;
  covered: number;
  coverage: number;
  missing: string[];
  missingCodePoints: number[];
  complete: boolean;
  ok: boolean;
}

export interface PngInspectionResult {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  sizeBytes: number;
  allBlank: boolean;
  nearWhiteRatio: number;
  transparentRatio: number;
  clippedHighlightsRatio: number;
  clippedShadowsRatio: number;
  meanLuma: number;
  hasAlpha: boolean;
}

export interface SnapshotRecord {
  id: string;
  number: number;
  fileName: string;
  path: string;
  label: string;
  createdAt: string;
  sizeBytes: number;
}
export interface DocumentSession {
  id: string;
  title: string;
  workspaceRoot: string;
  sessionDir: string;
  originalPath: string;
  workingPath: string;
  snapshotsDir: string;
  sourcePath: string | null;
  savedPath: string | null;
  createdAt: string;
  updatedAt: string;
  snapshotCount: number;
  snapshots: SnapshotRecord[];
}
export interface RestoreResult {
  session: DocumentSession;
  restoredSnapshot: SnapshotRecord;
  preRestoreSnapshot: SnapshotRecord;
}
export interface SaveResult {
  path: string;
  relativePath: string;
  sizeBytes: number;
  session: DocumentSession;
}

export type KritaPresetName =
  | "ig_post_4x5"
  | "ig_square_1x1"
  | "ig_story_9x16"
  | "hd_16x9"
  | "concept_landscape_4k"
  | "print_a4_300dpi"
  | "anim_1080p_12fps"
  | "custom";

export interface KritaPresetSpec {
  name: Exclude<KritaPresetName, "custom">;
  label: string;
  width: number;
  height: number;
  dpi: number;
  colorModel: "RGBA" | "GRAYA" | "CMYKA";
  colorDepth: "U8" | "U16" | "F16" | "F32";
  fps?: number;
  safeMarginPx: number;
  storySafeZone?: { top: number; bottom: number; right: number; left: number };
}

export const KRITA_CANVAS_PRESETS: Record<Exclude<KritaPresetName, "custom">, KritaPresetSpec> = {
  ig_post_4x5: { name: "ig_post_4x5", label: "Instagram Feed 4:5", width: 1080, height: 1350, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 54 },
  ig_square_1x1: { name: "ig_square_1x1", label: "Instagram Square 1:1", width: 1080, height: 1080, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 54 },
  ig_story_9x16: {
    name: "ig_story_9x16", label: "Instagram Story / Reels 9:16", width: 1080, height: 1920, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 54,
    storySafeZone: { top: 250, bottom: 380, right: 140, left: 54 },
  },
  hd_16x9: { name: "hd_16x9", label: "Full HD Illustration 16:9", width: 1920, height: 1080, dpi: 144, colorModel: "RGBA", colorDepth: "U8", safeMarginPx: 96 },
  concept_landscape_4k: { name: "concept_landscape_4k", label: "Concept Art 4K 16:9", width: 3840, height: 2160, dpi: 300, colorModel: "RGBA", colorDepth: "U16", safeMarginPx: 128 },
  print_a4_300dpi: { name: "print_a4_300dpi", label: "A4 Print Illustration 300 DPI", width: 2480, height: 3508, dpi: 300, colorModel: "RGBA", colorDepth: "U16", safeMarginPx: 118 },
  anim_1080p_12fps: { name: "anim_1080p_12fps", label: "2D Animation 1080p 12fps", width: 1920, height: 1080, dpi: 72, colorModel: "RGBA", colorDepth: "U8", fps: 12, safeMarginPx: 64 },
};

export const KRITA_PRESET_ALIASES: Record<string, Exclude<KritaPresetName, "custom">> = {
  story: "ig_story_9x16",
  reels: "ig_story_9x16",
  square: "ig_square_1x1",
  ig_post_1x1: "ig_square_1x1",
  a4_print: "print_a4_300dpi",
  animation_12fps: "anim_1080p_12fps",
  concept_4k: "concept_landscape_4k",
};

export interface KritaLayerInfo {
  name: string;
  uuid?: string;
  type: string;
  visible: boolean;
  opacity: number;
  blendMode: string;
  inheritAlpha?: boolean;
  alphaLocked?: boolean;
  locked?: boolean;
  animated?: boolean;
  children?: KritaLayerInfo[];
}

export interface KraDocumentInspectInfo {
  source: "bridge" | "offline-kra";
  width: number;
  height: number;
  dpiX: number;
  dpiY: number;
  colorModel: string;
  colorDepth: string;
  colorProfile: string;
  layerCount: number;
  layers: KritaLayerInfo[];
  fps?: number;
  startFrame?: number;
  endFrame?: number;
  currentFrame?: number;
  hasMergedPreview?: boolean;
  fontFamiliesReferenced?: string[];
}

export type KritaLayerOpKind =
  | "add_paint_layer"
  | "add_vector_layer"
  | "add_group_layer"
  | "add_filter_layer"
  | "add_transparency_mask"
  | "add_filter_mask"
  | "import_file_layer"
  | "duplicate_layer"
  | "delete_layer"
  | "reorder_layer"
  | "set_layer_props"
  | "merge_down"
  | "flatten"
  | "crop_canvas"
  | "resize_canvas";

export type KritaPaintOpKind =
  | "list_brush_presets"
  | "set_brush"
  | "paint_stroke"
  | "paint_shape"
  | "flood_fill"
  | "gradient_fill"
  | "erase_stroke"
  | "clear_layer"
  | "set_selection"
  | "clear_selection"
  | "invert_selection"
  | "grow_selection"
  | "shrink_selection"
  | "feather_selection";

export type KritaFilterColorOpKind =
  | "levels"
  | "curves"
  | "hsv_adjustment"
  | "color_balance"
  | "gaussian_blur"
  | "unsharp_mask"
  | "sharpen"
  | "desaturate"
  | "invert"
  | "convert_color_space"
  | "list_filters"
  | "describe_filter";

export type KritaAnimationOpKind =
  | "configure_timeline"
  | "set_current_frame"
  | "add_blank_frame"
  | "duplicate_frame"
  | "remove_frame"
  | "toggle_onion_skin"
  | "export_frame_sequence";

export type KritaExportFormat = "png" | "jpg" | "jpeg" | "webp" | "tiff" | "psd" | "pdf" | "kra";
export type KritaExportProfile =
  | "social_png_2x"
  | "web_jpg"
  | "print_tiff_300dpi"
  | "layers_png"
  | "animation_frames_png";

export interface KritaBridgeResponse {
  ok: boolean;
  data?: JsonObject;
  error?: string;
  code?: string;
}
