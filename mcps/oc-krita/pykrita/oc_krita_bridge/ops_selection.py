"""Selection masks and selection ops split from ops.py (global document selection only)."""
import math

try:
    from . import ops as core
except Exception:
    import ops as core

SELECTION_MODES = ("replace", "add", "subtract", "intersect")
MAX_SELECTION_RADIUS = 500


def _new_selection():
    try:
        from krita import Selection
        return Selection()
    except Exception as exc:
        raise core.OpError("Krita Selection API is unavailable.", "SELECTION_UNAVAILABLE") from exc


def _has_area(selection):
    return selection is not None and core._int_round(core._call(selection, "width", default=0)) > 0 and core._int_round(core._call(selection, "height", default=0)) > 0


def _selection_mask(doc, width, height):
    selection = core._call(doc, "selection", default=None)
    if not _has_area(selection) or width * height <= 0: return None
    sw, sh, sx, sy = (core._int_round(core._call(selection, name, default=0)) for name in ("width", "height", "x", "y"))
    raw = core._call(selection, "pixelData", 0, 0, width, height, default=b"") or core._call(selection, "pixelData", sx, sy, sw, sh, default=b"")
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


def _ensure_selection(doc):
    selection = core._call(doc, "selection", default=None); width = int(core._call(doc, "width", default=0) or 0); height = int(core._call(doc, "height", default=0) or 0)
    if _has_area(selection): return selection
    if width <= 0 or height <= 0: raise core.OpError("Document dimensions are invalid.", "INVALID_DOCUMENT")
    try: fresh = _new_selection()
    except core.OpError:
        if selection is None: raise
        fresh = selection
    try: fresh.select(0, 0, width, height, 255)
    except Exception as exc: raise core.OpError("Krita could not create a full-canvas selection: %s" % exc, "SELECTION_FAILED") from exc
    return fresh


def _rect_tuple(value):
    try:
        if isinstance(value, dict): rect = (value.get("x", 0), value.get("y", 0), value.get("width", 0), value.get("height", 0))
        elif isinstance(value, (list, tuple)) and len(value) >= 4: rect = value[:4]
        else: raise ValueError("shape")
        x, y, w, h = (int(round(float(item))) for item in rect)
    except (TypeError, ValueError, OverflowError) as exc:
        raise core.OpError("Selection bounds require numeric x, y, width, height.", "INVALID_ARGUMENT") from exc
    if w <= 0 or h <= 0: raise core.OpError("Selection width and height must be positive.", "INVALID_ARGUMENT")
    return x, y, w, h


def _polygon_points(raw):
    try:
        points = [(float(p.get("x", 0)), float(p.get("y", 0))) if isinstance(p, dict) else (float(p[0]), float(p[1])) for p in raw]
    except (TypeError, ValueError, IndexError, KeyError) as exc:
        raise core.OpError("Polygon points must be [x, y] or { x, y }.", "INVALID_ARGUMENT") from exc
    if len(points) < 3 or len(points) > core.MAX_STROKE_POINTS or not all(math.isfinite(v) for point in points for v in point):
        raise core.OpError("A polygon selection requires 3..%d finite points." % core.MAX_STROKE_POINTS, "INVALID_ARGUMENT")
    return points


def _rasterize(doc, selection, box, draw):
    """Paint an antialiased 8-bit mask for the on-canvas part of `box` and load it into `selection`."""
    qt, gui = core._qt(); canvas_w, canvas_h = int(doc.width()), int(doc.height())
    x0 = max(0, int(math.floor(box[0]))); y0 = max(0, int(math.floor(box[1])))
    x1 = min(canvas_w, int(math.ceil(box[2]))); y1 = min(canvas_h, int(math.ceil(box[3])))
    if x1 <= x0 or y1 <= y0: raise core.OpError("Selection shape lies outside the canvas.", "INVALID_ARGUMENT")
    width, height = x1 - x0, y1 - y0
    image = gui.QImage(width, height, core._qt_enum(gui.QImage, "Format", "Format_Grayscale8")); image.fill(0)
    painter = gui.QPainter(image)
    try:
        painter.setRenderHint(core._qt_enum(gui.QPainter, "RenderHint", "Antialiasing"), True)
        painter.setPen(core._qt_enum(qt.Qt, "PenStyle", "NoPen")); painter.setBrush(gui.QBrush(gui.QColor(255, 255, 255)))
        draw(painter, qt, gui, x0, y0)
    finally: painter.end()
    raw = core._image_raw(image, qt); stride = int(core._call(image, "bytesPerLine", default=width) or width)
    # QImage pads Grayscale8 scanlines to 4 bytes; libkis expects a tightly packed mask.
    if stride != width: raw = b"".join(raw[row * stride:row * stride + width] for row in range(height))
    if len(raw) < width * height: raise core.OpError("Could not rasterize the selection mask.", "SELECTION_FAILED")
    selection.setPixelData(qt.QByteArray(raw[:width * height]), x0, y0, width, height)


def _shape_selection(doc, args):
    bounds = core._arg(args, "bounds", "rect"); ellipse = core._arg(args, "ellipse"); points = core._arg(args, "points", "polygon")
    if ellipse is None and str(core._arg(args, "shape", default="")).lower() in ("ellipse", "circle"): ellipse = bounds
    if ellipse is not None:
        x, y, w, h = _rect_tuple(ellipse); selection = _new_selection()
        _rasterize(doc, selection, (x, y, x + w, y + h), lambda painter, qt, gui, ox, oy: painter.drawEllipse(qt.QRectF(x - ox, y - oy, w, h)))
        return selection, "ellipse"
    if bounds is not None:
        rect = _rect_tuple(bounds); selection = _new_selection(); selection.select(rect[0], rect[1], rect[2], rect[3], 255)
        return selection, "rect"
    if isinstance(points, list) and points:
        polygon = _polygon_points(points); xs, ys = [p[0] for p in polygon], [p[1] for p in polygon]; selection = _new_selection()
        _rasterize(doc, selection, (min(xs), min(ys), max(xs), max(ys)), lambda painter, qt, gui, ox, oy: painter.drawPolygon(gui.QPolygonF([qt.QPointF(px - ox, py - oy) for px, py in polygon])))
        return selection, "polygon"
    raise core.OpError("set_selection requires bounds, ellipse or polygon points.", "INVALID_ARGUMENT")


def _editable_selection(doc):
    selection = core._call(doc, "selection", default=None)
    if not _has_area(selection): raise core.OpError("There is no active selection; call set_selection first.", "NO_SELECTION")
    # Work on a copy so a rejected result leaves the live selection untouched.
    return core._call(selection, "duplicate", default=None) or selection


def _apply_selection(doc, selection, op):
    # An empty selection would silently unmask every later paint op.
    if not _has_area(selection): raise core.OpError("%s would leave an empty selection; use clear_selection to deselect." % op, "EMPTY_SELECTION")
    setter = getattr(doc, "setSelection", None)
    if not callable(setter): raise core.OpError("Krita setSelection API is unavailable.", "SELECTION_UNAVAILABLE")
    setter(selection); core._refresh(doc)
    return {"op": op, "bounds": {name: core._int_round(core._call(selection, name, default=0)) for name in ("x", "y", "width", "height")}}


def _set_selection(args):
    doc = core._active_document(args); mode = str(core._arg(args, "mode", default="replace")).lower()
    if mode not in SELECTION_MODES: raise core.OpError("Selection mode must be one of: %s." % ", ".join(SELECTION_MODES), "INVALID_ARGUMENT")
    selection, shape = _shape_selection(doc, args)
    if mode != "replace" and (mode != "add" or _has_area(core._call(doc, "selection", default=None))):
        combined = _editable_selection(doc); getattr(combined, mode)(selection); selection = combined
    result = _apply_selection(doc, selection, "set_selection"); result.update({"mode": mode, "shape": shape})
    return result


def _clear_selection(args):
    doc = core._active_document(args); selection = core._call(doc, "selection", default=None)
    if selection is not None:
        selection.clear()
        # selection() may hand out a copy, so the deselect has to be written back.
        setter = getattr(doc, "setSelection", None)
        if callable(setter):
            try: setter(None)
            except TypeError: setter(selection)
        core._refresh(doc)
    return {"op": "clear_selection"}


def _radius(args, *names):
    raw = core._arg(args, *names, "radius")
    try: value = float(raw)
    except (TypeError, ValueError): value = 0.0
    if not (math.isfinite(value) and value.is_integer() and 1 <= value <= MAX_SELECTION_RADIUS):
        raise core.OpError("radius must be an integer between 1 and %d." % MAX_SELECTION_RADIUS, "INVALID_ARGUMENT")
    return int(value)


def _modify_selection(args, op):
    if op == "invert_selection": method, params = "invert", ()
    elif op == "feather_selection": method, params = "feather", (_radius(args),)
    else:
        method, params = ("grow" if op == "grow_selection" else "shrink"), (_radius(args, "xRadius"), _radius(args, "yRadius"))
        if method == "shrink": params += (core._bool_arg(core._arg(args, "edgeLock"), False),)
    doc = core._active_document(args); selection = _editable_selection(doc); fn = getattr(selection, method, None)
    if not callable(fn): raise core.OpError("Krita does not support %s." % op, "UNSUPPORTED_OP")
    fn(*params)
    return _apply_selection(doc, selection, op)
