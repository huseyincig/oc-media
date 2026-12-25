"""Allowlisted Krita 5.x/6.x libkis ops for oc_krita_bridge (no dynamic code; never closes documents)."""
import os, sys

try:
    from .ops_errors import OpError
    from .ops_svg import MAX_SVG_DATA_CHARS, extract_svg_families as _extract_svg_families, sanitize_svg as _sanitize_svg
except Exception:
    from ops_errors import OpError
    from ops_svg import MAX_SVG_DATA_CHARS, extract_svg_families as _extract_svg_families, sanitize_svg as _sanitize_svg

BRIDGE_VERSION = "1.0.0"
_ACTIVE = {"doc": None}
_OWNED_DOCS = []
FILTER_IDS = {"levels": "levels", "curves": "curves", "hsv_adjustment": "hsvadjustment", "color_balance": "colorbalance", "gaussian_blur": "gaussian blur", "unsharp_mask": "unsharp", "sharpen": "sharpen", "desaturate": "desaturate", "invert": "invert", "convert_color_space": "colorspaceconversion"}
MAX_CANVAS_DIMENSION = 16384
MAX_CANVAS_PIXELS = 64000000
MAX_STROKE_POINTS = 4096
MAX_FPS = 120
MAX_FRAME = 10000
SEMANTIC_LAYERS = ("01-background", "02-sketch", "03-flats", "04-shading", "05-lineart", "06-vector-text", "07-effects")
def _qt_enum(owner, enum_name, member):
    holder = getattr(owner, enum_name, None)
    if holder is not None and hasattr(holder, member): return getattr(holder, member)
    if hasattr(owner, member): return getattr(owner, member)
    raise OpError("Qt enum unavailable: %s.%s" % (enum_name, member), "QT_API_UNAVAILABLE")
def _arg(args, *names, **kw):
    for name in names:
        if name in args and args[name] is not None: return args[name]
    return kw.get("default")
def _float_arg(args, names, default):
    try: return float(_arg(args, *names, default=default))
    except (TypeError, ValueError): raise OpError("Expected a numeric value for %s." % names[0], "INVALID_ARGUMENT")
def _int_arg(args, names, default): return int(round(_float_arg(args, names, default)))
def _bool_arg(value, default=False):
    if value is None: return default
    return value.strip().lower() in ("1", "true", "yes", "on") if isinstance(value, str) else bool(value)
def _int_round(value):
    try: return int(round(float(value or 0)))
    except Exception: return 0
def _is_filesystem_root(path_value):
    try:
        text = str(path_value).strip().replace("\\", "/").rstrip("/")
        if not text or (len(text) == 2 and text[0].isalpha() and text[1] == ":"): return True
        return os.path.dirname(path_value) == path_value
    except Exception: return False
def _path_within(path_value, root_value):
    try: return os.path.commonpath([path_value, root_value]) == root_value
    except ValueError: return False
def _configured_allowed_roots():
    raw = os.environ.get("OC_KRITA_ALLOWED_ROOTS", "")
    if not raw.strip(): return []
    roots = []
    for part in raw.replace(",", os.pathsep).split(os.pathsep):
        if part.strip():
            try: roots.append(os.path.normcase(os.path.realpath(part.strip())))
            except Exception: continue
    return roots
def resolve_confined_path(path_value, allowed_root):
    if not isinstance(path_value, str) or not path_value.strip() or "\0" in path_value: raise OpError("A non-empty file path is required.", "INVALID_PATH")
    if not isinstance(allowed_root, str) or not allowed_root.strip() or "\0" in allowed_root: raise OpError("allowedRoot is required for file path operations.", "ALLOWED_ROOT_REQUIRED")
    root = os.path.realpath(allowed_root)
    if _is_filesystem_root(allowed_root) or _is_filesystem_root(root): raise OpError("allowedRoot must not be a filesystem root.", "INVALID_ALLOWED_ROOT")
    configured = _configured_allowed_roots()
    if configured and not any(_path_within(os.path.normcase(root), item) for item in configured):
        raise OpError("allowedRoot is outside OC_KRITA_ALLOWED_ROOTS.", "ALLOWED_ROOT_OUTSIDE_CONFIGURED_ROOTS")
    candidate = path_value if os.path.isabs(path_value) else os.path.join(root, path_value); target = os.path.realpath(candidate)
    if not _path_within(target, root): raise OpError("Path escapes allowedRoot: " + path_value, "PATH_OUTSIDE_ROOT")
    return target
def _krita():
    from krita import Krita
    return Krita.instance()
def _call(obj, name, *args, default=None):
    fn = getattr(obj, name, None) if obj is not None else None
    if fn is None: return default
    try: return fn(*args)
    except Exception: return default
def _refresh(doc): _call(doc, "refreshProjection"); _call(doc, "waitForDone")
def _set_first(target, names, value):
    for name in names:
        fn = getattr(target, name, None) if target is not None else None
        if fn is None: continue
        try: fn(value); return True
        except TypeError:
            try: fn(); return True
            except Exception: continue
        except Exception: continue
    return False
def _norm_doc_path(value):
    try: return os.path.normcase(os.path.realpath(str(value)))
    except Exception: return os.path.normcase(str(value))
def _find_doc(docs, requested):
    requested_text = str(requested); requested_norm = _norm_doc_path(requested_text)
    for doc in docs:
        name = str(_call(doc, "name", default="")); file_name = str(_call(doc, "fileName", default=""))
        if requested_text and requested_text in (name, file_name): return doc
        for candidate in (file_name, name):
            if candidate and _norm_doc_path(candidate) == requested_norm: return doc
    return None
def _active_document(args=None):
    args = args or {}; app = _krita(); requested = _arg(args, "document", "documentName"); docs = list(_call(app, "documents", default=[]) or [])
    owned = [doc for doc in _OWNED_DOCS if doc is not None]
    if requested:
        found = _find_doc(owned, requested) or _find_doc(docs, requested)
        if found is not None: return _remember(found)
        raise OpError("Document not found: " + str(requested), "DOCUMENT_NOT_FOUND")
    doc = _ACTIVE.get("doc") or _call(app, "activeDocument") or (owned[-1] if owned else None) or (docs[0] if docs else None)
    if doc is None: raise OpError("No active Krita document.", "NO_DOCUMENT")
    return _remember(doc)
def _remember(doc, own=False):
    if doc is not None:
        _ACTIVE["doc"] = doc
        if own and not any(existing is doc for existing in _OWNED_DOCS):
            _OWNED_DOCS.append(doc)
    return doc
def _info_object(props=None):
    try:
        from krita import InfoObject
        info = InfoObject()
    except Exception: info = {}
    for key, value in (props or {}).items():
        if value is None: continue
        if isinstance(info, dict): info[key] = value
        else:
            try: info.setProperty(str(key), value)
            except Exception: pass
    return info
def _node_info(node):
    if node is None: return None
    info = {"name": str(_call(node, "name", default="")), "type": str(_call(node, "type", default="unknown")), "visible": bool(_call(node, "visible", default=True)), "opacity": float(_call(node, "opacity", default=1.0)), "blendMode": str(_call(node, "blendMode", default="normal"))}
    for attr in ("uniqueId", "uuid"):
        value = _call(node, attr)
        if value is not None: info["uuid"] = str(value); break
    for key in ("inheritAlpha", "alphaLocked", "locked", "animated"):
        value = _call(node, key)
        if value is not None: info[key] = bool(value)
    children = _call(node, "childNodes", default=[]) or []
    if children: info["children"] = [_node_info(child) for child in children if child is not None]
    return info
def _find_node_optional(doc, name):
    stack = [doc.rootNode()]
    while stack:
        node = stack.pop()
        if node is None: continue
        if str(_call(node, "name", default="")) == str(name): return node
        stack.extend(_call(node, "childNodes", default=[]) or [])
    return None
def _find_node(doc, name):
    found = _find_node_optional(doc, name)
    if found is None: raise OpError("Layer not found: " + str(name), "LAYER_NOT_FOUND")
    return found
def _layer_from_args(args, doc):
    name = _arg(args, "layer", "layerName", "node")
    if name is not None: return _find_node(doc, name)
    node = _call(doc, "activeNode")
    if node is None: raise OpError("No active layer is selected.", "NO_ACTIVE_LAYER")
    return node
def _attach_node(doc, node, parent=None, above=None):
    if node is None: raise OpError("Krita could not create the layer.", "LAYER_CREATE_FAILED")
    container = parent or doc.rootNode(); fn = getattr(container, "addChildNode", None) if container is not None else None
    if fn is None: raise OpError("Layer container cannot accept child nodes.", "LAYER_CREATE_FAILED")
    try: fn(node, above)
    except TypeError: fn(node)
    _call(doc, "setActiveNode", node); _refresh(doc); return node
def _timeline_info(doc):
    fps = _int_round(_call(doc, "playbackSpeed", default=0))
    start = _int_round(_call(doc, "animationStartTime", default=_call(doc, "startFrame", default=0)))
    length = _int_round(_call(doc, "animationLength", default=0))
    end = start + max(1, length) - 1
    current = _int_round(_call(doc, "currentTime", default=_call(doc, "currentFrame", default=0)))
    return {"fps": fps, "startFrame": start, "endFrame": end, "currentFrame": current}
def _vector_svgs(node, out):
    if node is None: return
    shapes_fn = getattr(node, "shapes", None) if str(_call(node, "type", default="")).lower() == "vectorlayer" or getattr(node, "shapes", None) is not None else None
    if callable(shapes_fn):
        try: shapes = shapes_fn() or []
        except Exception: shapes = []
        for shape in shapes:
            to_svg = getattr(shape, "toSvg", None) if shape is not None else None
            if callable(to_svg):
                try: svg = to_svg()
                except Exception: svg = None
                if svg: out.append(str(svg))
    node_svg = getattr(node, "toSvg", None)
    if callable(node_svg):
        try: svg = node_svg()
        except Exception: svg = None
        if svg: out.append(str(svg))
    for child in _call(node, "childNodes", default=[]) or []: _vector_svgs(child, out)
def _font_families_referenced(doc):
    svgs = []; root = _call(doc, "rootNode", default=None)
    if root is not None: _vector_svgs(root, svgs)
    families = []
    for svg in svgs:
        for family in _extract_svg_families(svg):
            if family not in families: families.append(family)
    return families
def _doc_info(doc):
    dpi = float(_call(doc, "resolution", default=72.0)); layers = [_node_info(child) for child in (_call(doc.rootNode(), "childNodes", default=[]) or [])]
    info = {"source": "bridge", "width": int(_call(doc, "width", default=0)), "height": int(_call(doc, "height", default=0)), "dpiX": float(_call(doc, "xRes", default=dpi)), "dpiY": float(_call(doc, "yRes", default=dpi)), "colorModel": str(_call(doc, "colorModel", default="")), "colorDepth": str(_call(doc, "colorDepth", default="")), "colorProfile": str(_call(doc, "colorProfile", default="")), "layers": layers, "layerCount": len(layers)}
    info.update(_timeline_info(doc)); families = _font_families_referenced(doc)
    if families: info["fontFamiliesReferenced"] = families
    return info
def _qt():
    try:
        from PyQt5 import QtCore, QtGui
    except ImportError:
        from PyQt6 import QtCore, QtGui
    return QtCore, QtGui
def _require_rgba_u8(doc):
    model = str(_call(doc, "colorModel", default="")).strip().upper(); depth = str(_call(doc, "colorDepth", default="")).strip().upper()
    if model != "RGBA" or depth != "U8":
        raise OpError("Pixel operations require an RGBA/U8 document (current: %s/%s)." % (model or "unknown", depth or "unknown"), "UNSUPPORTED_COLOR_DEPTH")
def _image_size_bytes(image):
    for name in ("sizeInBytes", "byteCount"):
        fn = getattr(image, name, None)
        if not callable(fn): continue
        try:
            value = int(fn())
            if value >= 0: return value
        except Exception:
            pass
    return 0
def _image_raw(image, core):
    ptr = image.constBits(); size = _image_size_bytes(image)
    if hasattr(ptr, "setsize"):
        try: ptr.setsize(size)
        except Exception: pass
    if hasattr(ptr, "asstring"):
        try: return bytes(ptr.asstring(size))
        except Exception: pass
    try: return bytes(ptr)
    except Exception: return memoryview(ptr)[:size].tobytes()
def _node_pixel_bytes(node, rect):
    try:
        raw = _call(node, "pixelData", rect[0], rect[1], rect[2], rect[3], default=b"")
        return bytes(raw) if raw else b""
    except Exception:
        return b""
def _rect_value(rect, name, default=0):
    value = getattr(rect, name, default) if rect is not None else default
    if callable(value):
        try: value = value()
        except Exception: value = default
    try: return _int_round(value)
    except Exception: return default
def _canvas_image(doc, node):
    _require_rgba_u8(doc); core, gui = _qt(); width, height = int(doc.width()), int(doc.height()); fmt = _qt_enum(gui.QImage, "Format", "Format_ARGB32"); expected = width * height * 4
    raw = _node_pixel_bytes(node, (0, 0, width, height))
    if len(raw) >= expected: return core, gui, gui.QImage(raw[:expected], width, height, fmt).copy()
    bounds = _call(node, "bounds", default=None)
    if bounds is None: raise OpError("Layer pixel buffer is shorter than the canvas and layer bounds are unavailable.", "OP_FAILED")
    if isinstance(bounds, dict): bx, by, bw, bh = int(bounds.get("x", 0)), int(bounds.get("y", 0)), int(bounds.get("width", 0)), int(bounds.get("height", 0))
    elif isinstance(bounds, (list, tuple)) and len(bounds) >= 4: bx, by, bw, bh = int(bounds[0]), int(bounds[1]), int(bounds[2]), int(bounds[3])
    else: bx, by, bw, bh = _rect_value(bounds, "x"), _rect_value(bounds, "y"), _rect_value(bounds, "width"), _rect_value(bounds, "height")
    if bw <= 0 or bh <= 0: raise OpError("Layer pixel buffer is corrupted or has empty bounds.", "OP_FAILED")
    region = b""
    for rect in ((bx, by, bw, bh), (0, 0, bw, bh)):
        candidate = _node_pixel_bytes(node, rect)
        if len(candidate) >= bw * bh * 4: region = candidate[:bw * bh * 4]; break
    if len(region) < bw * bh * 4: raise OpError("Layer pixel buffer is corrupted or shorter than layer bounds.", "OP_FAILED")
    canvas = bytearray(width * height * 4); src_x = max(0, -bx); src_y = max(0, -by); dst_x = max(0, bx); dst_y = max(0, by)
    copy_w = min(bw - src_x, width - dst_x); copy_h = min(bh - src_y, height - dst_y)
    if copy_w > 0 and copy_h > 0:
        for row in range(copy_h):
            src = ((src_y + row) * bw + src_x) * 4; dst = ((dst_y + row) * width + dst_x) * 4
            canvas[dst:dst + copy_w * 4] = region[src:src + copy_w * 4]
    return core, gui, gui.QImage(bytes(canvas), width, height, fmt).copy()
def _commit_image(doc, node, image):
    _require_rgba_u8(doc); core, _gui = _qt(); raw = _image_raw(image, core); setter = getattr(node, "setPixelData", None)
    if not callable(setter): raise OpError("Krita node cannot receive pixel data.", "OP_FAILED")
    try: result = setter(core.QByteArray(raw), 0, 0, image.width(), image.height())
    except Exception as exc: raise OpError("Krita setPixelData failed: %s" % exc, "OP_FAILED") from exc
    if result is False: raise OpError("Krita setPixelData returned false.", "OP_FAILED")
    _refresh(doc)
def _selection_mask(doc, width, height):
    selection = _call(doc, "selection", default=None); sw = _int_round(_call(selection, "width", default=0)) if selection is not None else 0; sh = _int_round(_call(selection, "height", default=0)) if selection is not None else 0
    if selection is None or sw <= 0 or sh <= 0 or width * height <= 0: return None
    sx = _int_round(_call(selection, "x", default=0)); sy = _int_round(_call(selection, "y", default=0)); raw = _call(selection, "pixelData", 0, 0, width, height, default=b"") or _call(selection, "pixelData", sx, sy, sw, sh, default=b"")
    try: raw = bytes(raw)
    except Exception: return None
    if len(raw) >= width * height: return raw[:width * height]
    if len(raw) < sw * sh: return None
    mask = bytearray(width * height); start_x = max(0, sx); count = min(sw, width - start_x)
    if count <= 0: return bytes(width * height)
    for row in range(sh):
        y = sy + row; src_x = max(0, -sx); src_end = min(sw, width - sx)
        if y < 0 or y >= height or src_end <= src_x: continue
        dst = y * width + start_x; mask[dst:dst + (src_end - src_x)] = raw[row * sw + src_x:row * sw + src_end]
    return bytes(mask)
def _apply_pixel_guards(doc, node, width, height, before_raw, after_raw, gui):
    mask = _selection_mask(doc, width, height)
    if mask is not None and mask.count(255) == width * height: mask = None
    alpha_locked = bool(_call(node, "alphaLocked", default=False))
    if mask is None and not alpha_locked: return after_raw
    expected = width * height * 4
    if len(before_raw) < expected or len(after_raw) < expected: return after_raw
    out = bytearray(after_raw)
    if mask is not None:
        for index in range(width * height):
            factor = mask[index]
            if factor == 255: continue
            base = index * 4
            if factor == 0: out[base:base + 4] = before_raw[base:base + 4]; continue
            inv = 255 - factor
            for channel in range(4): out[base + channel] = (before_raw[base + channel] * inv + after_raw[base + channel] * factor + 127) // 255
    if alpha_locked:
        alpha_offset = 3 if sys.byteorder == "little" else 0
        out[alpha_offset:expected:4] = before_raw[alpha_offset:expected:4]
    return bytes(out)
def _image_from_raw(gui, raw, width, height): return gui.QImage(raw, width, height, _qt_enum(gui.QImage, "Format", "Format_ARGB32")).copy()
def _finish_pixel_edit(doc, node, core, gui, image, before_raw):
    after_raw = _image_raw(image, core); width = image.width(); height = image.height()
    final_raw = _apply_pixel_guards(doc, node, width, height, before_raw, after_raw, gui)
    if final_raw != after_raw: image = _image_from_raw(gui, final_raw, width, height)
    _commit_image(doc, node, image)
def _parse_points(args):
    raw = _arg(args, "points", "path", "stroke", default=[]); raw = raw if isinstance(raw, (list, tuple)) else []
    if len(raw) > MAX_STROKE_POINTS: raise OpError("Stroke exceeds the %d point limit." % MAX_STROKE_POINTS, "INVALID_ARGUMENT")
    points = [(float(p.get("x", 0)), float(p.get("y", 0)), float(p.get("pressure", 1.0))) if isinstance(p, dict) else (float(p[0]), float(p[1]), float(p[2]) if len(p) > 2 else 1.0) for p in raw if isinstance(p, dict) or (isinstance(p, (list, tuple)) and len(p) >= 2)]
    if not points: raise OpError("At least one stroke point is required.", "INVALID_ARGUMENT")
    return points
def _paint_stroke(args, erase=False):
    doc = _active_document(args); node = _layer_from_args(args, doc); core, gui, image = _canvas_image(doc, node); before_raw = _image_raw(image, core); points = _parse_points(args); color = str(_arg(args, "color", "hex", default="#000000")); size = max(1.0, _float_arg(args, ("size", "brushSize", "width"), 8.0)); opacity = max(0.0, min(1.0, _float_arg(args, ("opacity", "flow"), 1.0))); painter = gui.QPainter(image)
    if erase: _call(painter, "setCompositionMode", _qt_enum(gui.QPainter, "CompositionMode", "CompositionMode_DestinationOut"))
    _call(painter, "setRenderHint", _qt_enum(gui.QPainter, "RenderHint", "Antialiasing"), True)
    try:
        pen_color = gui.QColor(color)
        if not pen_color.isValid(): pen_color = gui.QColor("#000000")
        for index in range(max(1, len(points) - 1)):
            start = points[index]; end = points[index + 1] if index + 1 < len(points) else points[index]; pen = gui.QPen(pen_color, size * max(0.05, min(1.0, end[2] if end[2] > 0 else 1.0))); _call(pen, "setCapStyle", _qt_enum(core.Qt, "PenCapStyle", "RoundCap")); _call(pen, "setJoinStyle", _qt_enum(core.Qt, "PenJoinStyle", "RoundJoin")); painter.setPen(pen); painter.setOpacity(opacity)
            if start[:2] == end[:2]: painter.drawPoint(core.QPointF(start[0], start[1]))
            else: painter.drawLine(core.QPointF(start[0], start[1]), core.QPointF(end[0], end[1]))
    finally: painter.end()
    _finish_pixel_edit(doc, node, core, gui, image, before_raw); return {"op": "erase_stroke" if erase else "paint_stroke", "layer": str(node.name()), "points": len(points), "color": color, "size": size}
def _paint_shape(args):
    doc = _active_document(args); node = _layer_from_args(args, doc); core, gui, image = _canvas_image(doc, node); before_raw = _image_raw(image, core); shape = str(_arg(args, "shape", "kind", default="rect")).lower(); fill = _arg(args, "fill", "fillColor", "color"); stroke = _arg(args, "stroke", "strokeColor", "borderColor"); width = max(1.0, _float_arg(args, ("strokeWidth", "lineWidth", "width"), 4.0)); painter = gui.QPainter(image)
    try:
        painter.setBrush(gui.QBrush(gui.QColor(str(fill))) if fill else _qt_enum(core.Qt, "BrushStyle", "NoBrush")); painter.setPen(gui.QPen(gui.QColor(str(stroke)), width) if stroke else _qt_enum(core.Qt, "PenStyle", "NoPen")); points = _parse_points(args) if _arg(args, "points") is not None else []
        if shape in ("rect", "rectangle", "ellipse", "circle"):
            if len(points) >= 2: x0, y0 = points[0][0], points[0][1]; x1, y1 = points[1][0], points[1][1]; rect = core.QRectF(min(x0, x1), min(y0, y1), abs(x1 - x0), abs(y1 - y0))
            else: rect = core.QRectF(_float_arg(args, ("x", "left"), 0.0), _float_arg(args, ("y", "top"), 0.0), _float_arg(args, ("width", "w"), 100.0), _float_arg(args, ("height", "h"), 100.0))
            painter.drawEllipse(rect) if shape in ("ellipse", "circle") else painter.drawRect(rect)
        elif shape == "line" and len(points) >= 2: painter.drawLine(core.QPointF(points[0][0], points[0][1]), core.QPointF(points[1][0], points[1][1]))
        elif shape in ("polygon", "polyline", "path") and points: polygon = gui.QPolygonF([core.QPointF(p[0], p[1]) for p in points]); painter.drawPolygon(polygon) if shape == "polygon" else painter.drawPolyline(polygon)
        else: raise OpError("Unsupported shape: " + shape, "INVALID_ARGUMENT")
    finally: painter.end()
    _finish_pixel_edit(doc, node, core, gui, image, before_raw); return {"op": "paint_shape", "shape": shape, "layer": str(node.name())}
def _fill_image(args, gradient=False):
    doc = _active_document(args); node = _layer_from_args(args, doc); core, gui, image = _canvas_image(doc, node); before_raw = _image_raw(image, core); painter = gui.QPainter(image); result = None
    try:
        if gradient:
            start = _arg(args, "from", "start", default={"x": 0, "y": 0}); end = _arg(args, "to", "end", default={"x": image.width(), "y": image.height()}); sx = float(start.get("x", 0)) if isinstance(start, dict) else float(start[0]); sy = float(start.get("y", 0)) if isinstance(start, dict) else float(start[1]); ex = float(end.get("x", image.width())) if isinstance(end, dict) else float(end[0]); ey = float(end.get("y", image.height())) if isinstance(end, dict) else float(end[1]); colors = _arg(args, "colors", "stops")
            first = gui.QColor(str(colors[0])) if isinstance(colors, list) and colors else gui.QColor(str(_arg(args, "startColor", "colorFrom", default="#ffffff"))); second = gui.QColor(str(colors[-1])) if isinstance(colors, list) and colors else gui.QColor(str(_arg(args, "endColor", "colorTo", "color", default="#000000")))
            grad = gui.QRadialGradient(core.QPointF(sx, sy), max(1.0, ((ex - sx) ** 2 + (ey - sy) ** 2) ** 0.5)) if str(_arg(args, "type", "gradientType", default="linear")).lower() == "radial" else gui.QLinearGradient(core.QPointF(sx, sy), core.QPointF(ex, ey)); grad.setColorAt(0.0, first); grad.setColorAt(1.0, second); painter.fillRect(image.rect(), gui.QBrush(grad)); result = {"op": "gradient_fill", "layer": str(node.name())}
        else:
            color = gui.QColor(str(_arg(args, "color", "fill", default="#ffffff"))); bounds = _arg(args, "bounds", "rect")
            if isinstance(bounds, dict): rect = core.QRectF(float(bounds.get("x", 0)), float(bounds.get("y", 0)), float(bounds.get("width", image.width())), float(bounds.get("height", image.height())))
            elif isinstance(bounds, (list, tuple)) and len(bounds) >= 4: rect = core.QRectF(float(bounds[0]), float(bounds[1]), float(bounds[2]), float(bounds[3]))
            else: rect = image.rect()
            painter.fillRect(rect, gui.QBrush(color)); result = {"op": "flood_fill", "layer": str(node.name()), "color": color.name()}
    finally: painter.end()
    _finish_pixel_edit(doc, node, core, gui, image, before_raw); return result
def _clear_layer(args):
    doc = _active_document(args); node = _layer_from_args(args, doc); core, gui, image = _canvas_image(doc, node); before_raw = _image_raw(image, core); image.fill(gui.QColor(0, 0, 0, 0)); _finish_pixel_edit(doc, node, core, gui, image, before_raw); return {"op": "clear_layer", "layer": str(node.name())}
def _set_selection(args):
    doc = _active_document(args); selection = _call(doc, "selection")
    if selection is None: raise OpError("Krita selection API is unavailable.", "SELECTION_UNAVAILABLE")
    bounds = _arg(args, "bounds", "rect"); points = _arg(args, "points", "polygon")
    if isinstance(bounds, dict): selection.select(int(bounds.get("x", 0)), int(bounds.get("y", 0)), int(bounds.get("width", 0)), int(bounds.get("height", 0)), 255)
    elif isinstance(bounds, (list, tuple)) and len(bounds) >= 4: selection.select(int(bounds[0]), int(bounds[1]), int(bounds[2]), int(bounds[3]), 255)
    elif isinstance(points, list) and points: core, gui = _qt(); selection.selectPolygon(gui.QPolygonF([core.QPointF(float(p[0] if isinstance(p, (list, tuple)) else p.get("x", 0)), float(p[1] if isinstance(p, (list, tuple)) else p.get("y", 0))) for p in points]), 255)
    else: raise OpError("set_selection requires bounds or polygon points.", "INVALID_ARGUMENT")
    _refresh(doc); return {"op": "set_selection"}
def _clear_selection(args):
    doc = _active_document(args); selection = _call(doc, "selection")
    if selection is None: raise OpError("Krita selection API is unavailable.", "SELECTION_UNAVAILABLE")
    selection.clear(); _refresh(doc); return {"op": "clear_selection"}
def _create_semantic_layers(doc):
    for name in SEMANTIC_LAYERS:
        if name == "06-vector-text": node = _call(doc, "createVectorLayer", name, default=None) or _call(doc, "createNode", name, "vectorlayer", default=None)
        elif name == "04-shading": node = _call(doc, "createGroupLayer", name, default=None) or _call(doc, "createNode", name, "grouplayer", default=None)
        else: node = _call(doc, "createNode", name, "paintlayer", default=None)
        if node is not None: _attach_node(doc, node)
def _op_doc_create(args, allowed_root=None):
    width = _int_arg(args, ("width",), 1080); height = _int_arg(args, ("height",), 1080); name = str(_arg(args, "name", "title", default="Untitled")); model = str(_arg(args, "colorModel", "color_model", default="RGBA")); depth = str(_arg(args, "colorDepth", "color_depth", default="U8")); profile = str(_arg(args, "colorProfile", "color_profile", "profile", default="")); dpi = _float_arg(args, ("dpi", "resolution"), 72.0)
    if width <= 0 or height <= 0 or width > MAX_CANVAS_DIMENSION or height > MAX_CANVAS_DIMENSION or width * height > MAX_CANVAS_PIXELS: raise OpError("Canvas dimensions must be 1..%d per side and <= %d total pixels." % (MAX_CANVAS_DIMENSION, MAX_CANVAS_PIXELS), "INVALID_ARGUMENT")
    doc = _krita().createDocument(width, height, name, model, depth, profile, float(dpi))
    if doc is None: raise OpError("Krita could not create the document.", "DOCUMENT_CREATE_FAILED")
    _remember(doc, own=True); _refresh(doc)
    if _bool_arg(_arg(args, "semanticLayers", "semantic_layers"), True): _create_semantic_layers(doc)
    fps = _arg(args, "fps", "frameRate", "playbackSpeed")
    if fps is not None:
        fps_value = _int_round(fps)
        if fps_value < 1 or fps_value > MAX_FPS: raise OpError("fps must be between 1 and %d." % MAX_FPS, "INVALID_ARGUMENT")
        if not _set_first(doc, ("setFramesPerSecond", "setPlaybackSpeed"), fps_value): raise OpError("Krita does not support setFramesPerSecond.", "UNSUPPORTED_OP")
    _refresh(doc); return _doc_info(doc)
def _op_doc_open(args, allowed_root=None):
    path = resolve_confined_path(str(_arg(args, "path", "filePath", "file", default="")), allowed_root); doc = _krita().openDocument(path) if os.path.isfile(path) else None
    if not os.path.isfile(path): raise OpError("File not found: " + path, "FILE_NOT_FOUND")
    if doc is None: raise OpError("Krita could not open the document: " + path, "DOCUMENT_OPEN_FAILED")
    _remember(doc, own=True); _refresh(doc); info = _doc_info(doc); info["path"] = path; return info
def _op_doc_inspect(args, allowed_root=None): return _doc_info(_active_document(args))
def _op_doc_save(args, allowed_root=None):
    path = resolve_confined_path(str(_arg(args, "path", "filePath", "outputPath", default="")), allowed_root); doc = _active_document(args); parent = os.path.dirname(path)
    if parent: os.makedirs(parent, exist_ok=True)
    save_as = getattr(doc, "saveAs", None)
    if not callable(save_as): raise OpError("Krita document saveAs API is unavailable.", "SAVE_FAILED")
    _refresh(doc); _call(doc, "setBatchmode", True)
    try:
        try: saved = save_as(path)
        except Exception as exc: raise OpError("Krita saveAs failed: %s" % exc, "SAVE_FAILED") from exc
        if saved is False: raise OpError("Krita could not save the document: " + path, "SAVE_FAILED")
        _call(doc, "waitForDone")
    finally: _call(doc, "setBatchmode", False)
    if not os.path.isfile(path) or os.path.getsize(path) <= 0: raise OpError("Krita did not write a non-empty document: " + path, "SAVE_FAILED")
    return {"path": path, "sizeBytes": os.path.getsize(path)}
def _ensure_selection(doc):
    selection = _call(doc, "selection", default=None); width = int(_call(doc, "width", default=0) or 0); height = int(_call(doc, "height", default=0) or 0)
    if selection is not None and int(_call(selection, "width", default=0) or 0) > 0 and int(_call(selection, "height", default=0) or 0) > 0: return selection
    if width <= 0 or height <= 0: raise OpError("Document dimensions are invalid.", "INVALID_DOCUMENT")
    try:
        from krita import Selection
        fresh = Selection()
    except Exception:
        if selection is None: raise OpError("Krita Selection API is unavailable.", "SELECTION_UNAVAILABLE")
        fresh = selection
    try: fresh.select(0, 0, width, height, 255)
    except Exception as exc: raise OpError("Krita could not create a full-canvas selection: %s" % exc, "SELECTION_FAILED") from exc
    return fresh
def _layer_props(node, args):
    for key, setter in (("visible", "setVisible"), ("inheritAlpha", "setInheritAlpha"), ("alphaLocked", "setAlphaLocked"), ("locked", "setLocked"), ("animated", "setAnimated")):
        value = _arg(args, key)
        if value is not None and hasattr(node, setter): _call(node, setter, _bool_arg(value))
    opacity = _arg(args, "opacity"); blend = _arg(args, "blendMode", "blend_mode"); new_name = _arg(args, "newName")
    if opacity is not None: _call(node, "setOpacity", max(0.0, min(1.0, float(opacity))))
    if blend is not None: _call(node, "setBlendMode", str(blend))
    if new_name is not None: _call(node, "setName", str(new_name))
def _filter_by_id(filter_id):
    filt = _call(_krita(), "filter", str(filter_id), default=None)
    if filt is None: raise OpError("Krita filter unavailable: " + str(filter_id), "FILTER_UNAVAILABLE")
    return filt
def _create_filter_node(doc, kind, name, filter_id, filt=None):
    filt = filt or _filter_by_id(filter_id); selection = _ensure_selection(doc); fn = getattr(doc, "createFilterLayer" if kind == "layer" else "createFilterMask", None)
    if fn is None: node = _call(doc, "createNode", name, "filterlayer" if kind == "layer" else "filtermask", default=None)
    else:
        try: node = fn(name, filt, selection)
        except TypeError:
            try: node = fn(name, filt)
            except Exception as exc: raise OpError("Krita could not create %s: %s" % (kind, exc), "LAYER_CREATE_FAILED") from exc
        except Exception as exc: raise OpError("Krita could not create %s: %s" % (kind, exc), "LAYER_CREATE_FAILED") from exc
    if node is None: raise OpError("Krita could not create %s." % kind, "LAYER_CREATE_FAILED")
    return node
def _op_brush_list(args):
    app = _krita(); resources = list(_call(app, "resources", "preset", default=[]) or []); query = str(_arg(args, "query", "search", default="")).lower(); presets = []
    for resource in resources:
        name = str(_call(resource, "name", default="")); filename = str(_call(resource, "filename", default=""))
        if query and query not in name.lower() and query not in filename.lower(): continue
        presets.append({"name": name, "fileName": filename})
    presets.sort(key=lambda item: item["name"].lower()); limit = max(1, min(1000, _int_arg(args, ("limit",), 200))); return {"presets": presets[:limit], "count": len(presets[:limit]), "total": len(presets)}
def _op_set_brush(args):
    app = _krita(); wanted = str(_arg(args, "name", "preset", "brush", default="")).strip()
    if not wanted: raise OpError("Brush preset name is required.", "INVALID_ARGUMENT")
    selected = next((r for r in (_call(app, "resources", "preset", default=[]) or []) if str(_call(r, "name", default="")) == wanted), None)
    if selected is None: raise OpError("Brush preset not found: " + wanted, "BRUSH_NOT_FOUND")
    view = app.activeWindow().activeView(); view.setCurrentBrushPreset(selected); size = _arg(args, "size", "brushSize"); opacity = _arg(args, "opacity")
    if size is not None: _call(view, "setCurrentBrushSize", max(1.0, float(size)))
    if opacity is not None: _call(view, "setCurrentBrushOpacity", max(0.0, min(1.0, float(opacity))))
    return {"name": wanted, "selected": True}
def _op_doc_paint(args, allowed_root=None):
    op = str(_arg(args, "op", "operation", "action", default="")).strip(); handlers = {"list_brush_presets": _op_brush_list, "set_brush": _op_set_brush, "paint_stroke": lambda a: _paint_stroke(a, False), "erase_stroke": lambda a: _paint_stroke(a, True), "paint_shape": _paint_shape, "flood_fill": lambda a: _fill_image(a, False), "gradient_fill": lambda a: _fill_image(a, True), "clear_layer": _clear_layer, "set_selection": _set_selection, "clear_selection": _clear_selection}; handler = handlers.get(op)
    if handler is None: raise OpError("Unsupported paint operation: " + op, "UNSUPPORTED_OP")
    return handler(args)
def _op_ping(args, allowed_root=None):
    try: version = str(_krita().version())
    except Exception: version = "unknown"
    return {"pong": True, "service": "oc_krita_bridge", "bridgeVersion": BRIDGE_VERSION, "kritaVersion": version, "pid": os.getpid()}
def _extra_module():
    try:
        from . import ops_extra
    except Exception:
        import ops_extra
    return ops_extra
def _op_doc_layer(args, allowed_root=None): return _extra_module()._op_doc_layer(args, allowed_root)
def _op_doc_vector(args, allowed_root=None): return _extra_module()._op_doc_vector(args, allowed_root)
def _op_doc_filter(args, allowed_root=None): return _extra_module()._op_doc_filter(args, allowed_root)
def _op_doc_animation(args, allowed_root=None): return _extra_module()._op_doc_animation(args, allowed_root)
def _op_doc_render_export(args, allowed_root=None): return _extra_module()._op_doc_render_export(args, allowed_root)
OPS = {"ping": _op_ping, "doc_create": _op_doc_create, "doc_open": _op_doc_open, "doc_inspect": _op_doc_inspect, "doc_save": _op_doc_save, "doc_layer_ops": _op_doc_layer, "doc_paint_ops": _op_doc_paint, "doc_vector_text": _op_doc_vector, "doc_filter_color": _op_doc_filter, "doc_animation_ops": _op_doc_animation, "doc_render_export": _op_doc_render_export}
ALLOWED_OPS = tuple(sorted(OPS))
def dispatch_op(op, args, allowed_root=None):
    if not isinstance(op, str) or op not in OPS: raise OpError("Unsupported bridge op: " + str(op), "UNSUPPORTED_OP")
    if args is None: args = {}
    if not isinstance(args, dict): raise OpError("Operation args must be a JSON object.", "INVALID_ARGUMENT")
    return OPS[op](args, allowed_root)
