/** Core shared types and constants for the zero-dependency `oc-gimp` MCP server. */

export const MAX_DIM = 16384;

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

export interface GimpVersionParts { major: number; minor: number; patch: number; raw: string; }
export interface GimpBinary {
  cliPath: string;
  guiPath: string;
  version: string;
  versionParts: GimpVersionParts;
  platform: NodeJS.Platform;
  source: "env" | "path" | "windows-default" | "registry" | "macos-app" | "flatpak" | "custom";
  supported: boolean;
  pythonFuAvailable?: boolean;
  rawVersion: string;
  /** Probed Flatpak run prefix (for example ["run", "--command=gimp-console-3.2", "org.gimp.GIMP"]). */
  flatpakPrefix?: string[];
}
export type GimpInfo = GimpBinary;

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

export type CanvasPresetName =
  | "ig_post_4x5"
  | "ig_square_1x1"
  | "ig_story_9x16"
  | "facebook_feed_ad"
  | "youtube_thumb"
  | "a4_print_300dpi"
  | "hd_16x9"
  | "custom";

export interface CanvasPresetSpec {
  name: Exclude<CanvasPresetName, "custom">;
  label: string;
  width: number;
  height: number;
  dpi: number;
  safeMarginPx: number;
  storySafeZone?: { top: number; bottom: number; right: number; left: number };
}

export const GIMP_CANVAS_PRESETS: Record<Exclude<CanvasPresetName, "custom">, CanvasPresetSpec> = {
  ig_post_4x5: { name: "ig_post_4x5", label: "Instagram Feed 4:5", width: 1080, height: 1350, dpi: 144, safeMarginPx: 54 },
  ig_square_1x1: { name: "ig_square_1x1", label: "Instagram Square 1:1", width: 1080, height: 1080, dpi: 144, safeMarginPx: 54 },
  ig_story_9x16: {
    name: "ig_story_9x16", label: "Instagram Story / Reels 9:16", width: 1080, height: 1920, dpi: 144, safeMarginPx: 54,
    storySafeZone: { top: 250, bottom: 380, right: 140, left: 54 },
  },
  facebook_feed_ad: { name: "facebook_feed_ad", label: "Facebook Feed Ad", width: 1200, height: 628, dpi: 144, safeMarginPx: 60 },
  youtube_thumb: { name: "youtube_thumb", label: "YouTube Thumbnail 16:9", width: 1280, height: 720, dpi: 144, safeMarginPx: 64 },
  a4_print_300dpi: { name: "a4_print_300dpi", label: "A4 Print 300 DPI", width: 2480, height: 3508, dpi: 300, safeMarginPx: 118 },
  hd_16x9: { name: "hd_16x9", label: "Full HD 16:9", width: 1920, height: 1080, dpi: 144, safeMarginPx: 96 },
};

export const PRESET_ALIASES: Record<string, Exclude<CanvasPresetName, "custom">> = {
  fb_ad: "facebook_feed_ad",
  a4_portrait: "a4_print_300dpi",
  a4_print: "a4_print_300dpi",
  story: "ig_story_9x16",
  reels: "ig_story_9x16",
  square: "ig_square_1x1",
  ig_post_1x1: "ig_square_1x1",
};

export type GimpEditOpKind =
  | "add_layer"
  | "import_layer"
  | "duplicate_layer"
  | "delete_layer"
  | "reorder_layer"
  | "set_layer_props"
  | "merge_down"
  | "flatten"
  | "crop"
  | "resize_canvas"
  | "scale_image"
  | "scale_layer"
  | "rotate_layer"
  | "flip_layer"
  | "trim_to_content"
  | "add_text_layer"
  | "edit_text_layer"
  | "fill_layer"
  | "gradient_fill";

export type GimpMaskOpKind =
  | "add_mask"
  | "apply_mask"
  | "remove_mask"
  | "invert_mask"
  | "feather_mask"
  | "levels_mask"
  | "knockout_color"
  | "luminosity_lights"
  | "luminosity_midtones"
  | "luminosity_darks";

export type GimpSelectionOpKind =
  | "select_rect"
  | "select_ellipse"
  | "select_by_color"
  | "select_contiguous"
  | "select_polygon"
  | "select_all"
  | "select_none"
  | "invert"
  | "grow"
  | "shrink"
  | "feather"
  | "sharpen"
  | "clear_selection"
  | "fill_selection"
  | "mask_from_selection";

export type GimpColorGradeOpKind =
  | "levels"
  | "curves"
  | "exposure"
  | "brightness_contrast"
  | "hue_saturation"
  | "color_balance"
  | "color_temperature"
  | "desaturate"
  | "auto_white_balance"
  | "stretch_contrast"
  | "invert";

export type GimpFilterOpKind =
  | "add_filter"
  | "list_filters"
  | "edit_filter"
  | "remove_filter"
  | "merge_filters"
  | "smart_sharpen";

export type GimpExportFormat = "png" | "jpg" | "jpeg" | "webp" | "tiff" | "pdf" | "xcf";
export type GimpExportProfile =
  | "social_png_2x"
  | "social_jpg_web"
  | "social_webp"
  | "print_tiff_300dpi"
  | "print_pdf_300dpi"
  | "layers_png";

export interface GimpLayerInfo {
  name: string;
  id: number;
  visible: boolean;
  opacity: number;
  blendMode: string;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  hasAlpha: boolean;
  hasMask: boolean;
  isText: boolean;
  isGroup: boolean;
  text?: string;
  font?: string;
  fontSize?: number;
  language?: string;
  filters: Array<{ name: string; operation: string; visible: boolean }>;
}

export interface GimpDocumentInspectInfo {
  width: number;
  height: number;
  dpiX: number;
  dpiY: number;
  baseType: string;
  precision: string;
  layerCount: number;
  layers: GimpLayerInfo[];
  hasSelection: boolean;
  selectionBounds?: { x: number; y: number; width: number; height: number } | null;
  /** Only reported by doc_inspect. */
  colorProfile?: string | null;
  samples?: GimpColorSample[];
  samplingError?: "SAMPLING_UNAVAILABLE";
}

/** sRGB 0..255 values; null when the point does not hit the sampled layer. */
export interface GimpColorSample {
  x: number;
  y: number;
  rgba: [number, number, number, number] | null;
  hex: string | null;
  layer?: string | number;
}

export interface GimpJobResult {
  ok: boolean;
  data?: JsonObject;
  error?: string;
  stdout: string;
  stderr: string;
}

export interface GimpBatchJob {
  action:
    | "create"
    | "open"
    | "inspect"
    | "edit_batch"
    | "mask_ops"
    | "selection_ops"
    | "color_grade"
    | "filter_ops"
    | "filter_list"
    | "render_preview"
    | "export";
  workingXcfPath: string;
  outputPath?: string;
  sourcePath?: string;
  params: JsonObject;
}
