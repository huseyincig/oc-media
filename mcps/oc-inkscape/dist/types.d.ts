/**
 * Shared TypeScript contracts for the zero-dependency `oc-inkscape` MCP server.
 * All types are pure structural contracts and require no runtime dependencies.
 */
/** Opaque JSON object used for MCP tool arguments and JSON schemas. */
export type JsonObject = Record<string, unknown>;
/** JSON-RPC request identifier. */
export type JsonRpcId = string | number | null;
export interface TextContent {
    type: "text";
    text: string;
}
export interface ImageContent {
    type: "image";
    data: string;
    mimeType: string;
}
export type ToolContent = TextContent | ImageContent;
export interface ToolResult {
    content: ToolContent[];
    isError?: boolean;
}
export interface ToolContext {
    /** Request id, or null for notifications. */
    requestId: JsonRpcId;
    /** Aborted when the client sends `notifications/cancelled`. */
    signal?: AbortSignal;
}
export interface ToolDefinition {
    name: string;
    description: string;
    inputSchema: JsonObject;
    handler: (args: JsonObject, context: ToolContext) => ToolResult | Promise<ToolResult>;
}
/** Axis-aligned rectangle in either CSS px or viewBox user units. */
export interface BoxRect {
    x: number;
    y: number;
    width: number;
    height: number;
}
/** A bounding box reported in both CSS px and viewBox user coordinates. */
export interface BoundingBox {
    px: BoxRect;
    user: BoxRect;
}
export type InkscapeSource = "env" | "path" | "registry" | "standard" | "flatpak";
export interface InkscapeBinary {
    /** Console/CLI executable (`inkscape.com` on Windows when present). */
    cliPath: string;
    /** Desktop GUI executable (`inkscape.exe` on Windows). */
    guiPath: string;
    platform: NodeJS.Platform;
    source: InkscapeSource;
}
export interface InkscapeInfo extends InkscapeBinary {
    version: string;
    versionParts: number[];
    actions: string[];
    actionListSupported: boolean;
    rawVersion?: string;
}
export type ExportFormat = "png" | "pdf" | "svg" | "plain-svg" | "eps" | "dxf";
export interface ExportProfile {
    id: string;
    label: string;
    format: ExportFormat;
    width?: number;
    height?: number;
    dpi?: number;
    background?: string;
    backgroundOpacity?: number;
    transparent?: boolean;
    textToPath?: boolean;
    description?: string;
}
export type PathOpKind = "object_to_path" | "union" | "difference" | "intersection" | "division" | "exclusion" | "combine" | "break_apart" | "simplify" | "inset" | "outset" | "stroke_to_path" | "text_to_path" | "fit_page_to_content" | "trace_bitmap";
export type LpeKind = "fillet_chamfer" | "mirror_symmetry" | "bend" | "envelope" | "roughen" | "power_stroke" | "offset" | "simplify" | "spiro" | "sketch" | "tiling" | "attach_path" | "fill_between_strokes" | "clone_original" | "rotate_copies" | "pattern_along_path" | "ruler" | "measure_segments";
export type NamedGlyphSet = "german" | "turkish" | "latin_ext";
/** Inclusive Unicode code point range present in a font `cmap`. */
export interface CmapRange {
    start: number;
    end: number;
}
export type FontFormat = "truetype" | "opentype" | "collection";
export interface FontFaceRecord {
    index: number;
    family: string | null;
    subfamily: string | null;
    fullName: string | null;
    postScriptName: string | null;
    glyphCount: number;
    ranges: CmapRange[];
}
export interface FontFileRecord {
    path: string;
    filePath: string;
    fileName: string;
    format: FontFormat;
    family: string | null;
    subfamily: string | null;
    fullName: string | null;
    postScriptName: string | null;
    glyphCount: number;
    ranges: CmapRange[];
    faces: FontFaceRecord[];
    sizeBytes: number;
    error?: string;
}
export interface GlyphCheckResult {
    text: string;
    total: number;
    covered: number;
    missing: string[];
    missingCodePoints: number[];
    coverage: number;
    complete: boolean;
    ok: boolean;
    fontPath: string;
    fontFamily: string | null;
}
export interface PngInspection {
    width: number;
    height: number;
    bitDepth: number;
    colorType: number;
    allBlank: boolean;
    nearWhiteRatio: number;
    sizeBytes: number;
}
export type CanvasPresetName = "ig_story_9x16" | "ig_post_4x5" | "ig_square_1x1" | "facebook_feed_ad" | "youtube_thumb" | "a4_portrait" | "a4_landscape" | "hd_16x9" | "custom";
export interface CanvasPreset {
    name: CanvasPresetName;
    label: string;
    width: number;
    height: number;
    ratio: string;
    dpi: number;
    safeMarginPx?: number;
    description?: string;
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
    savedPath: string | null;
    createdAt: string;
    updatedAt: string;
    snapshotCount: number;
    snapshots: SnapshotRecord[];
}
export type AuditSeverity = "info" | "warning" | "error";
export interface AuditIssue {
    code: string;
    severity: AuditSeverity;
    message: string;
    elementId?: string;
    details?: JsonObject;
}
export interface AuditReport {
    passed: boolean;
    score?: number;
    filePath?: string;
    width?: number;
    height?: number;
    issues: AuditIssue[];
    summary: {
        errors: number;
        warnings: number;
        info: number;
    };
}
export type StyleMap = Record<string, string | number>;
/** Attribute map; `null` removes an attribute when supported. */
export type AttrMap = Record<string, string | number | boolean | null>;
export interface Point {
    x: number;
    y: number;
}
export interface TransformSpec {
    translateX?: number;
    translateY?: number;
    scaleX?: number;
    scaleY?: number;
    rotate?: number;
    rotateCenter?: Point;
    skewX?: number;
    skewY?: number;
    matrix?: [number, number, number, number, number, number];
}
export interface GradientStop {
    offset: number;
    color: string;
    opacity?: number;
}
export type ShapeKind = "rect" | "circle" | "ellipse" | "line" | "polyline" | "polygon" | "path" | "star" | "spiral";
export type ReorderPosition = "top" | "bottom" | "up" | "down" | "above" | "below" | "index";
export interface CreateLayerOp {
    op: "create_layer";
    id?: string;
    label: string;
    parentId?: string;
    position?: "top" | "bottom" | "above" | "below";
    referenceId?: string;
    locked?: boolean;
    hidden?: boolean;
    style?: StyleMap;
}
export interface CreateShapeOp {
    op: "create_shape";
    shape: ShapeKind;
    id?: string;
    parentId?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    cx?: number;
    cy?: number;
    r?: number;
    rx?: number;
    ry?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
    points?: string | Point[];
    pointCount?: number;
    innerRadius?: number;
    outerRadius?: number;
    d?: string;
    style?: StyleMap;
    attrs?: AttrMap;
    transform?: TransformSpec;
}
export interface CreateTextOp {
    op: "create_text";
    id?: string;
    parentId?: string;
    text: string;
    x: number;
    y: number;
    fontFamily?: string;
    fontSize?: number;
    fontWeight?: string | number;
    fontStyle?: string;
    fill?: string;
    textAnchor?: "start" | "middle" | "end";
    letterSpacing?: string | number;
    lineHeight?: number;
    style?: StyleMap;
    attrs?: AttrMap;
    transform?: TransformSpec;
}
export interface CreateTextOnPathOp {
    op: "create_text_on_path";
    id?: string;
    parentId?: string;
    text: string;
    pathId: string;
    startOffset?: string | number;
    fontFamily?: string;
    fontSize?: number;
    fill?: string;
    side?: "left" | "right";
    style?: StyleMap;
    attrs?: AttrMap;
}
export interface CreateGradientOp {
    op: "create_gradient";
    id?: string;
    targetId?: string;
    type: "linear" | "radial";
    stops: GradientStop[];
    x1?: number | string;
    y1?: number | string;
    x2?: number | string;
    y2?: number | string;
    cx?: number | string;
    cy?: number | string;
    r?: number | string;
    fx?: number | string;
    fy?: number | string;
    units?: "userSpaceOnUse" | "objectBoundingBox";
    applyTo?: "fill" | "stroke";
    gradientTransform?: string;
}
export interface CreateFilterOp {
    op: "create_filter";
    id?: string;
    targetId?: string;
    kind: "blur" | "drop_shadow" | "inner_shadow" | "glow" | "noise" | "displacement" | "morphology" | "color_matrix" | "custom";
    params?: Record<string, number | string | boolean>;
    svgFragment?: string;
    applyTo?: "fill" | "stroke" | "both";
}
export interface CreateClipPathOp {
    op: "create_clip_path";
    id?: string;
    targetId: string;
    clipPathId?: string;
    clipSourceIds?: string[];
    pathData?: string;
    style?: StyleMap;
    attrs?: AttrMap;
}
export interface CreateMaskOp {
    op: "create_mask";
    id?: string;
    targetId: string;
    maskId?: string;
    maskSourceIds?: string[];
    maskContent?: string;
    luminance?: boolean;
}
export interface CreatePatternOp {
    op: "create_pattern";
    patternId?: string;
    id?: string;
    targetId?: string;
    sourceIds?: string[];
    width: number;
    height: number;
    x?: number;
    y?: number;
    patternUnits?: "userSpaceOnUse" | "objectBoundingBox";
    content?: string;
    href?: string;
    attrs?: AttrMap;
}
export interface CreateMarkerOp {
    op: "create_marker";
    markerId?: string;
    id?: string;
    targetId?: string;
    kind: "arrow" | "circle" | "square" | "diamond" | "tick" | "custom";
    color?: string;
    size?: number;
    orient?: string;
    position?: "start" | "mid" | "end" | "all";
    svgFragment?: string;
}
export interface CreateCloneOp {
    op: "create_clone";
    sourceId: string;
    id?: string;
    parentId?: string;
    x?: number;
    y?: number;
    transform?: TransformSpec;
    style?: StyleMap;
    attrs?: AttrMap;
}
/** One `<g>` of linked `<use>` tiles; a visible source counts as tile 0. */
export type CreateTileClonesOp = {
    op: "create_tile_clones";
    sourceId: string;
    id?: string;
    parentId?: string;
} & ({
    layout: "grid";
    rows: number;
    cols: number;
    stepX: number;
    stepY: number;
    /** Cumulative x offset per row. */
    rowShift?: number;
    /** Degrees added per tile, in row-major order. */
    rotationStep?: number;
    /** Scale added per tile, in row-major order (tile scale = 1 + index * scaleStep). */
    scaleStep?: number;
} | {
    layout: "radial";
    count: number;
    centerX: number;
    centerY: number;
    startAngle?: number;
    sweep?: number;
});
export interface UpdateStyleOp {
    op: "update_style";
    targetId: string;
    style: StyleMap;
    merge?: boolean;
    remove?: string[];
}
export interface UpdateAttrsOp {
    op: "update_attrs";
    targetId: string;
    attrs: AttrMap;
    remove?: string[];
}
export interface UpdateTextOp {
    op: "update_text";
    targetId: string;
    text: string;
}
export interface TransformOp {
    op: "transform";
    targetId: string;
    transform: TransformSpec;
    mode?: "apply" | "set" | "append";
}
export interface ReorderOp {
    op: "reorder";
    targetId: string;
    position: ReorderPosition;
    referenceId?: string;
    index?: number;
}
export interface GroupOp {
    op: "group";
    targetIds: string[];
    id?: string;
    label?: string;
    parentId?: string;
}
export interface UngroupOp {
    op: "ungroup";
    targetId: string;
    preserveTransforms?: boolean;
}
export interface DuplicateOp {
    op: "duplicate";
    targetId: string;
    id?: string;
    parentId?: string;
    offsetX?: number;
    offsetY?: number;
}
export interface DeleteOp {
    op: "delete";
    targetId: string;
}
export interface ReplaceColorOp {
    op: "replace_color";
    from: string;
    to: string;
    targetIds?: string[];
    scope?: "all" | "fill" | "stroke" | "style" | "attrs";
    tolerance?: number;
}
export interface ResizeCanvasOp {
    op: "resize_canvas";
    preset?: CanvasPresetName;
    width?: number;
    height?: number;
    unit?: "px" | "mm" | "in";
    anchor?: "top-left" | "center" | "top-center" | "bottom-right";
    scaleContent?: boolean;
    background?: string;
    margin?: number;
    fitToContent?: boolean;
}
export interface InsertSvgFragmentOp {
    op: "insert_svg_fragment";
    svg: string;
    id?: string;
    parentId?: string;
    wrapperGroup?: boolean;
    x?: number;
    y?: number;
    scale?: number;
    sanitize?: boolean;
}
/** Discriminated union of all atomic operations accepted by `doc_edit_batch`. */
export type EditOp = CreateLayerOp | CreateShapeOp | CreateTextOp | CreateTextOnPathOp | CreateGradientOp | CreateFilterOp | CreateClipPathOp | CreateMaskOp | CreatePatternOp | CreateMarkerOp | CreateCloneOp | CreateTileClonesOp | UpdateStyleOp | UpdateAttrsOp | UpdateTextOp | TransformOp | ReorderOp | GroupOp | UngroupOp | DuplicateOp | DeleteOp | ReplaceColorOp | ResizeCanvasOp | InsertSvgFragmentOp;
/** Literal operation names accepted by `doc_edit_batch`. */
export type EditOpKind = EditOp["op"];
//# sourceMappingURL=types.d.ts.map