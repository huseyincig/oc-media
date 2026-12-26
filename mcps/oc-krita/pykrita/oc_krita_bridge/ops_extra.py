"""Extended allowlisted Krita 5.x libkis ops split from ops.py to stay within module limits."""
import math, os, time, unicodedata

try:
    from . import ops as core
except Exception:
    import ops as core


def _filter_id(args):
    raw = str(core._arg(args, "filter", "filterId", "filter_id", "filterName", "filter_name", default="levels")).strip().lower()
    return core.FILTER_IDS.get(raw, raw)


def _canvas_op(doc, op, args):
    rect = {}
    for key in ("x", "y", "width", "height"):
        try: value = float(args[key])
        except (KeyError, TypeError, ValueError): value = None
        if value is None or not value.is_integer() or abs(value) > core.MAX_CANVAS_DIMENSION:
            raise core.OpError("%s requires integer x, y, width and height within %d." % (op, core.MAX_CANVAS_DIMENSION), "INVALID_ARGUMENT")
        rect[key] = int(value)
    width, height = rect["width"], rect["height"]
    if width <= 0 or height <= 0 or width * height > core.MAX_CANVAS_PIXELS:
        raise core.OpError("Canvas dimensions must be 1..%d per side and <= %d total pixels." % (core.MAX_CANVAS_DIMENSION, core.MAX_CANVAS_PIXELS), "INVALID_ARGUMENT")
    fn = getattr(doc, "crop" if op == "crop_canvas" else "resizeImage", None)
    if not callable(fn): raise core.OpError("Krita does not support %s." % op, "UNSUPPORTED_OP")
    try: fn(rect["x"], rect["y"], width, height)
    except Exception as exc: raise core.OpError("Krita %s failed: %s" % (op, exc), "OP_FAILED") from exc
    core._call(doc, "waitForDone"); core._refresh(doc)
    actual = (int(doc.width()), int(doc.height()))
    if actual != (width, height): raise core.OpError("Krita %s left the canvas at %dx%d." % ((op,) + actual), "OP_FAILED")
    return {"op": op, "x": rect["x"], "y": rect["y"], "width": width, "height": height}


def _op_doc_layer(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", "action", default="")).strip()
    pre_source = core.resolve_confined_path(str(core._arg(args, "path", "filePath", "file", default="")), allowed_root) if op == "import_file_layer" else None
    doc = core._active_document(args)
    if op in ("crop_canvas", "resize_canvas"): return _canvas_op(doc, op, args)
    raw_name = core._arg(args, "name", "layerName", "newName")
    name = str(raw_name) if raw_name else "Layer"
    parent_name = core._arg(args, "parent", "parentName", "group")
    parent = core._find_node(doc, str(parent_name)) if parent_name else None
    if op == "add_paint_layer":
        node = core._call(doc, "createNode", name, "paintlayer", default=None)
    elif op == "add_vector_layer":
        node = core._call(doc, "createVectorLayer", name, default=None) or core._call(doc, "createNode", name, "vectorlayer", default=None)
    elif op == "add_group_layer":
        node = core._call(doc, "createGroupLayer", name, default=None) or core._call(doc, "createNode", name, "grouplayer", default=None)
    elif op == "add_filter_layer":
        node = core._create_filter_node(doc, "layer", name, _filter_id(args))
        core._attach_node(doc, node, parent); core._layer_props(node, args)
        return {"op": op, "layer": core._node_info(node), "filter": _filter_id(args)}
    elif op == "add_filter_mask":
        node = core._create_filter_node(doc, "mask", name, _filter_id(args))
        target_name = core._arg(args, "layer", "layerName"); target = core._find_node(doc, str(target_name)) if target_name else parent
        if target is None: target = core._call(doc, "activeNode", default=None)
        core._attach_node(doc, node, target); core._layer_props(node, args)
        return {"op": op, "layer": core._node_info(node), "filter": _filter_id(args)}
    elif op == "add_transparency_mask":
        fn = getattr(doc, "createTransparencyMask", None); selection = core._call(doc, "selection", default=None)
        if fn is not None:
            try: node = fn(name, selection)
            except TypeError:
                try: node = fn(name)
                except Exception as exc: raise core.OpError("Krita could not create transparency mask: %s" % exc, "LAYER_CREATE_FAILED") from exc
        else: node = core._call(doc, "createNode", name, "transparencymask", default=None)
        if node is None: raise core.OpError("Krita could not create transparency mask.", "LAYER_CREATE_FAILED")
        target_name = core._arg(args, "layer", "layerName"); target = core._find_node(doc, str(target_name)) if target_name else parent
        if target is None: target = core._call(doc, "activeNode", default=None)
        core._attach_node(doc, node, target); core._layer_props(node, args)
        return {"op": op, "layer": core._node_info(node)}
    elif op == "import_file_layer":
        source = pre_source
        if not os.path.isfile(source): raise core.OpError("Import file not found: " + source, "FILE_NOT_FOUND")
        node = core._call(doc, "createNode", name if raw_name else os.path.basename(source), "paintlayer", default=None)
        if node is None: raise core.OpError("Krita could not create the layer.", "LAYER_CREATE_FAILED")
        core._attach_node(doc, node, parent); _core, gui = core._qt(); image = gui.QImage(source)
        if image.isNull(): raise core.OpError("Could not load image: " + source, "IMAGE_LOAD_FAILED")
        try: image = image.convertToFormat(core._qt_enum(gui.QImage, "Format", "Format_ARGB32"))
        except Exception as exc: raise core.OpError("Could not convert imported image: %s" % exc, "IMAGE_LOAD_FAILED") from exc
        core._commit_image(doc, node, image); core._layer_props(node, args)
        return {"op": op, "layer": core._node_info(node), "source": source}
    elif op == "duplicate_layer":
        source = core._layer_from_args(args, doc)
        duplicate = getattr(source, "duplicate", None)
        if not callable(duplicate): raise core.OpError("Krita node cannot be duplicated.", "LAYER_DUPLICATE_FAILED")
        try: node = duplicate()
        except Exception as exc: raise core.OpError("Krita could not duplicate the layer: %s" % exc, "LAYER_DUPLICATE_FAILED") from exc
        if node is None: raise core.OpError("Krita could not duplicate the layer.", "LAYER_DUPLICATE_FAILED")
        if core._arg(args, "newName"): core._call(node, "setName", str(core._arg(args, "newName")))
        parent_node = core._call(source, "parentNode", default=None)
        if parent_node is None: raise core.OpError("Source layer has no parent container.", "LAYER_ATTACH_FAILED")
        try:
            try: parent_node.addChildNode(node, source)
            except TypeError: parent_node.addChildNode(node)
        except Exception as exc: raise core.OpError("Krita could not attach duplicated layer: %s" % exc, "LAYER_ATTACH_FAILED") from exc
        if core._call(node, "parentNode", default=None) is None:
            raise core.OpError("Duplicated layer was not attached to the document.", "LAYER_ATTACH_FAILED")
        core._call(doc, "setActiveNode", node); core._refresh(doc)
        return {"op": op, "layer": core._node_info(node)}
    elif op == "delete_layer":
        node = core._layer_from_args(args, doc); parent_node = node.parentNode() if hasattr(node, "parentNode") else None
        if parent_node is None: raise core.OpError("Refusing to delete the root layer.", "INVALID_OPERATION")
        parent_node.removeChildNode(node); core._refresh(doc); return {"op": op, "removed": str(node.name())}
    elif op == "reorder_layer":
        node = core._layer_from_args(args, doc); target_name = core._arg(args, "target", "targetLayer", "relativeTo")
        current_parent = core._call(node, "parentNode", default=None) or core._call(doc, "rootNode", default=None)
        if target_name:
            target = core._find_node(doc, str(target_name))
            if target is node: raise core.OpError("Cannot reorder a layer relative to itself.", "INVALID_ARGUMENT")
            parent_node = core._call(target, "parentNode", default=None) or core._call(doc, "rootNode", default=None)
            core._call(current_parent, "removeChildNode", node); core._call(parent_node, "addChildNode", node, target)
        else:
            parent_node = current_parent; siblings = list(core._call(parent_node, "childNodes", default=[]) or [])
            if node in siblings:
                index = siblings.index(node); core._call(parent_node, "removeChildNode", node)
                siblings = list(core._call(parent_node, "childNodes", default=[]) or [])
                direction = str(core._arg(args, "direction", default="up")).lower()
                insert_at = max(0, index - 1) if direction in ("up", "above") else min(len(siblings), index + 1)
                neighbor = siblings[insert_at] if insert_at < len(siblings) else None
                core._call(parent_node, "addChildNode", node, neighbor)
        core._refresh(doc); return {"op": op, "layer": core._node_info(node)}
    elif op == "set_layer_props":
        node = core._layer_from_args(args, doc); core._layer_props(node, args); core._refresh(doc); return {"op": op, "layer": core._node_info(node)}
    elif op == "merge_down":
        node = core._layer_from_args(args, doc); result = node.mergeDown(); core._refresh(doc); return {"op": op, "merged": bool(result) if result is not None else True}
    elif op == "flatten":
        result = doc.flatten(); core._refresh(doc); return {"op": op, "flattened": bool(result) if result is not None else True, "layers": core._doc_info(doc)["layers"]}
    else: raise core.OpError("Unsupported layer operation: " + op, "UNSUPPORTED_OP")
    if node is None: raise core.OpError("Krita could not create the layer.", "LAYER_CREATE_FAILED")
    core._attach_node(doc, node, parent); core._layer_props(node, args); core._call(doc, "setActiveNode", node)
    return {"op": op, "layer": core._node_info(node)}


def _op_doc_vector(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", default="addShapesFromSvg")).strip()
    if op != "addShapesFromSvg": raise core.OpError("Unsupported vector operation: " + op, "UNSUPPORTED_OP")
    svg = core._arg(args, "svg", "markup", "shapes")
    if not isinstance(svg, str) or not svg.strip(): raise core.OpError("svg must be a non-empty string.", "INVALID_ARGUMENT")
    sanitized = core._sanitize_svg(svg)
    if not sanitized.strip(): raise core.OpError("SVG markup is empty after sanitization.", "INVALID_ARGUMENT")
    normalized = unicodedata.normalize("NFC", sanitized); doc = core._active_document(args)
    layer_name = core._arg(args, "layer", "layerName", "node")
    if layer_name:
        layer = core._find_node(doc, str(layer_name))
    else:
        layer = core._find_node_optional(doc, "06-vector-text")
        if layer is None:
            layer = core._call(doc, "createVectorLayer", "06-vector-text", default=None) or core._call(doc, "createNode", "06-vector-text", "vectorlayer", default=None)
            if layer is None: raise core.OpError("Krita could not create a vector layer.", "LAYER_CREATE_FAILED")
            core._attach_node(doc, layer)
    add_shapes = getattr(layer, "addShapesFromSvg", None)
    if add_shapes is None: raise core.OpError("Selected layer does not support addShapesFromSvg.", "NOT_VECTOR_LAYER")
    shapes = add_shapes(normalized); core._refresh(doc)
    return {"op": "addShapesFromSvg", "layer": str(layer.name()), "normalized": True, "svgLength": len(normalized), "shapeCount": len(shapes) if hasattr(shapes, "__len__") else None}


FORBIDDEN_CONFIG_TOKENS = ("path", "file", "uri", "url", "output", "input", "dir", "folder")


def _filter_config(args):
    skip = {"op", "operation", "action", "document", "documentName", "layer", "layerName", "node", "nonDestructive", "non_destructive", "name", "filter", "filterId", "filter_id", "mode"}
    return {k: v for k, v in args.items() if k not in skip and v is not None and isinstance(v, (str, int, float, bool, list, dict))
            and not any(token in str(k).lower() for token in FORBIDDEN_CONFIG_TOKENS)}


def _json_safe(value):
    if value is None or isinstance(value, (bool, int, str)): return value
    if isinstance(value, float): return value if math.isfinite(value) else str(value)
    if isinstance(value, dict): return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)): return [_json_safe(item) for item in value]
    return str(value)


def _list_filters():
    aliases = {value: key for key, value in core.FILTER_IDS.items()}
    try: names = [str(name) for name in (core._call(core._krita(), "filters", default=None) or [])]
    except ImportError: names = []
    names = names or list(core.FILTER_IDS.values())
    return {"filters": [{"filter": name, "op": aliases[name]} if name in aliases else {"filter": name} for name in names]}


def _describe_filter(args):
    if not str(core._arg(args, "filter", "filterId", "filter_id", "filterName", "filter_name", default="")).strip():
        raise core.OpError("describe_filter requires a filter name.", "INVALID_ARGUMENT")
    filter_id = _filter_id(args)
    if filter_id not in core.FILTER_IDS.values(): raise core.OpError("Unsupported filter operation: " + filter_id, "UNSUPPORTED_OP")
    # SIP frees the InfoObject with its Filter wrapper, so `filt` must outlive the properties() call.
    filt = core._filter_by_id(filter_id); step = "configuration()"
    try:
        config = filt.configuration(); step = "properties()"
        properties = None if config is None else config.properties()
    except Exception as exc:
        raise core.OpError("Filter %s %s failed: %s: %s" % (filter_id, step, type(exc).__name__, exc), "FILTER_UNAVAILABLE") from exc
    if not isinstance(properties, dict):
        reason = "configuration() returned None" if config is None else "properties() returned " + type(properties).__name__
        raise core.OpError("Filter configuration is unavailable: %s (%s)." % (filter_id, reason), "FILTER_UNAVAILABLE")
    return {"filter": filter_id, "properties": _json_safe(properties)}


def _op_doc_filter(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", "action", default="")).strip()
    if op == "list_filters": return _list_filters()
    if op == "describe_filter": return _describe_filter(args)
    if op not in core.FILTER_IDS: raise core.OpError("Unsupported filter operation: " + op, "UNSUPPORTED_OP")
    doc = core._active_document(args)
    if op == "convert_color_space":
        model = str(core._arg(args, "colorModel", "color_model", "model", default="RGBA")); depth = str(core._arg(args, "colorDepth", "color_depth", "depth", default="U8")); profile = str(core._arg(args, "colorProfile", "color_profile", "profile", default="sRGB-elle-V2-srgbtrc.icc"))
        if hasattr(doc, "setColorSpace"): doc.setColorSpace(model, depth, profile)
        elif hasattr(doc, "convertColorSpace"): doc.convertColorSpace(core._info_object({"colorModel": model, "colorDepth": depth, "colorProfile": profile}))
        else: raise core.OpError("Krita color space conversion API is unavailable.", "FILTER_UNAVAILABLE")
        core._refresh(doc); return {"op": op, "colorModel": model, "colorDepth": depth, "colorProfile": profile}
    filter_id = core.FILTER_IDS[op]; filt = core._filter_by_id(filter_id); raw_config = _filter_config(args); config = core._info_object(raw_config) if raw_config else None
    if config is not None:
        setter = getattr(filt, "setConfiguration", None)
        if setter is not None:
            try: setter(config)
            except Exception as exc: raise core.OpError("Krita filter configuration failed: %s" % exc, "FILTER_CONFIG_FAILED") from exc
    non_destructive = core._bool_arg(core._arg(args, "nonDestructive", "non_destructive"), True)
    if non_destructive:
        name = str(core._arg(args, "name", default=op + " filter")); layer_name = core._arg(args, "layer", "layerName", "node")
        if layer_name:
            target = core._find_node(doc, str(layer_name)); node = core._create_filter_node(doc, "mask", name, filter_id, filt)
            core._attach_node(doc, node, target); result = {"op": op, "filter": filter_id, "layer": str(target.name()), "nonDestructive": True, "node": core._node_info(node)}
        else:
            node = core._create_filter_node(doc, "layer", name, filter_id, filt)
            core._attach_node(doc, node, None); result = {"op": op, "filter": filter_id, "layer": "", "nonDestructive": True, "node": core._node_info(node)}
        core._refresh(doc); return result
    node = core._layer_from_args(args, doc); width = int(core._call(doc, "width", default=0) or 0); height = int(core._call(doc, "height", default=0) or 0)
    try: applied = filt.apply(node, 0, 0, width, height)
    except TypeError:
        try: applied = filt.apply(node, 0, 0, config)
        except Exception as exc: raise core.OpError("Krita filter apply failed: %s" % exc, "FILTER_APPLY_FAILED") from exc
    except Exception as exc: raise core.OpError("Krita filter apply failed: %s" % exc, "FILTER_APPLY_FAILED") from exc
    if applied is False: raise core.OpError("Krita filter apply returned false.", "OP_FAILED")
    core._refresh(doc); return {"op": op, "filter": filter_id, "layer": str(node.name()), "nonDestructive": False}


def _validate_frame_value(value, label):
    if not isinstance(value, int) or value < 0 or value > core.MAX_FRAME:
        raise core.OpError("%s must be an integer between 0 and %d." % (label, core.MAX_FRAME), "INVALID_ARGUMENT")


def _set_frame(doc, frame):
    _validate_frame_value(int(frame), "frame")
    for name in ("setCurrentTime", "setCurrentFrame"):
        if hasattr(doc, name):
            getattr(doc, name)(int(frame)); core._refresh(doc); return True
    return False


def _check_cancelled(args, label, count):
    is_set = getattr(core._arg(args, "_oc_cancel_event"), "is_set", None)
    if callable(is_set) and is_set():
        raise core.OpError("%s was cancelled after %d file(s)." % (label, count), "BRIDGE_CANCELLED")


def _export_frame_sequence(doc, args, allowed_root):
    target = core.resolve_confined_path(str(core._arg(args, "outputDir", "directory", "outputPath", "path", default="")), allowed_root)
    if os.path.splitext(target)[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"):
        directory, pattern = os.path.dirname(target), os.path.basename(target)
    else:
        directory, pattern = target, str(core._arg(args, "pattern", "fileName", default="frame-%04d.png"))
    os.makedirs(directory, exist_ok=True); timeline = core._timeline_info(doc)
    start = core._int_arg(args, ("startFrame", "firstFrame", "start"), timeline["startFrame"])
    end = core._int_arg(args, ("endFrame", "lastFrame", "end"), timeline["endFrame"])
    _validate_frame_value(start, "startFrame"); _validate_frame_value(end, "endFrame")
    if end < start: raise core.OpError("endFrame must be greater than or equal to startFrame.", "INVALID_ARGUMENT")
    if end - start + 1 > core.MAX_FRAME: raise core.OpError("Frame sequence exceeds the %d frame limit." % core.MAX_FRAME, "INVALID_ARGUMENT")
    info = core._info_object({"alpha": True, "saveSRGBProfile": True}); written = []
    deadline_raw = core._arg(args, "_oc_deadline_monotonic")
    try: deadline = float(deadline_raw) if deadline_raw is not None else None
    except (TypeError, ValueError): deadline = None
    def _check_deadline():
        _check_cancelled(args, "Frame sequence export", len(written))
        if deadline is not None and time.monotonic() >= deadline:
            raise core.OpError("Frame sequence export timed out at its deadline after %d frame(s)." % len(written), "BRIDGE_TIMEOUT")
    core._call(doc, "setBatchmode", True)
    try:
        for frame in range(start, end + 1):
            _check_deadline()
            _set_frame(doc, frame)
            _check_deadline()
            filename = pattern.replace("{frame:04d}", "%04d" % frame).replace("{frame}", str(frame))
            if "%" in filename:
                try: filename = filename % frame
                except Exception: pass
            output = core.resolve_confined_path(os.path.join(directory, filename), allowed_root)
            result = doc.exportImage(output, info); core._call(doc, "waitForDone")
            if result is False: raise core.OpError("Frame export failed: " + output, "EXPORT_FAILED")
            written.append({"frame": frame, "path": output, "sizeBytes": os.path.getsize(output) if os.path.isfile(output) else 0})
    finally:
        core._call(doc, "setBatchmode", False)
    return {"directory": directory, "pattern": pattern, "startFrame": start, "endFrame": end, "frames": written, "count": len(written)}


def _op_doc_animation(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", "action", default="")).strip(); doc = core._active_document(args)
    if op == "configure_timeline":
        fps = core._arg(args, "fps", "playbackSpeed"); start_arg = core._arg(args, "startFrame", "startTime", "firstFrame")
        end_arg = core._arg(args, "endFrame", "lastFrame"); length_arg = core._arg(args, "animationLength", "frameCount", "length")
        start = core._int_arg(args, ("startFrame", "startTime", "firstFrame"), 0) if start_arg is not None else None
        if start is not None: _validate_frame_value(start, "startFrame")
        if end_arg is not None: end = core._int_arg(args, ("endFrame", "lastFrame"), 0); _validate_frame_value(end, "endFrame")
        else: end = None
        if length_arg is not None:
            length = core._int_arg(args, ("animationLength", "frameCount", "length"), 1)
            if length < 1 or length > core.MAX_FRAME: raise core.OpError("animationLength must be between 1 and %d." % core.MAX_FRAME, "INVALID_ARGUMENT")
        else: length = None
        if end is not None:
            effective_start = start if start is not None else core._timeline_info(doc)["startFrame"]
            if end < effective_start: raise core.OpError("endFrame must be greater than or equal to startFrame.", "INVALID_ARGUMENT")
            length = end - effective_start + 1
        elif length is not None:
            end = (start if start is not None else core._timeline_info(doc)["startFrame"]) + max(1, length) - 1
        if fps is not None:
            fps_value = core._int_round(fps)
            if fps_value < 1 or fps_value > core.MAX_FPS: raise core.OpError("fps must be between 1 and %d." % core.MAX_FPS, "INVALID_ARGUMENT")
            if not core._set_first(doc, ("setPlaybackSpeed", "setFramesPerSecond"), fps_value):
                raise core.OpError("Krita does not support setting playback speed.", "UNSUPPORTED_OP")
        if start is not None:
            if not core._set_first(doc, ("setAnimationStartTime", "setStartFrame", "setStartTime"), start):
                raise core.OpError("Krita does not support setting animation start time.", "UNSUPPORTED_OP")
        if length is not None:
            if not core._set_first(doc, ("setAnimationLength", "setFrameCount"), length):
                raise core.OpError("Krita does not support setting animation length.", "UNSUPPORTED_OP")
        core._refresh(doc); info = core._timeline_info(doc); info["op"] = op; return info
    if op == "set_current_frame":
        frame = core._int_arg(args, ("frame", "currentFrame", "time"), 0); _validate_frame_value(frame, "frame")
        if not _set_frame(doc, frame): raise core.OpError("Krita does not support setCurrentTime/setCurrentFrame.", "UNSUPPORTED_OP")
        info = core._timeline_info(doc); info.update({"op": op, "frame": frame, "applied": True}); return info
    if op in ("add_blank_frame", "duplicate_frame", "remove_frame"):
        frame = core._int_arg(args, ("frame", "currentFrame", "time"), core._timeline_info(doc)["currentFrame"]); _validate_frame_value(frame, "frame")
        _set_frame(doc, frame)
        candidates = {"add_blank_frame": ("addBlankFrame", "addFrame", "createFrame"), "duplicate_frame": ("duplicateFrame", "duplicateCurrentFrame", "copyFrame"), "remove_frame": ("removeFrame", "deleteFrame")}[op]
        node = core._layer_from_args(args, doc) if core._arg(args, "layer", "layerName") else None
        if not (core._set_first(doc, candidates, frame) or core._set_first(node, candidates, frame)):
            raise core.OpError("Krita does not support animation operation: " + op, "UNSUPPORTED_OP")
        core._refresh(doc); info = core._timeline_info(doc); info.update({"op": op, "frame": frame, "applied": True}); return info
    if op == "toggle_onion_skin":
        try: view = core._krita().activeWindow().activeView()
        except Exception: view = None
        enabled = core._bool_arg(core._arg(args, "enabled", "on"), True)
        if not (core._set_first(view, ("setOnionSkinEnabled", "setOnionSkinsEnabled"), enabled) or core._set_first(doc, ("setOnionSkinEnabled", "setOnionSkinsEnabled"), enabled)):
            raise core.OpError("Krita does not support onion skin toggling.", "UNSUPPORTED_OP")
        return {"op": op, "enabled": enabled, "applied": True}
    if op == "export_frame_sequence": return _export_frame_sequence(doc, args, allowed_root)
    raise core.OpError("Unsupported animation operation: " + op, "UNSUPPORTED_OP")


def _parse_region(args):
    raw = core._arg(args, "region")
    if raw is None: return None
    try:
        if isinstance(raw, dict): region = (float(raw.get("x", 0)), float(raw.get("y", 0)), float(raw.get("width", 0)), float(raw.get("height", 0)))
        elif isinstance(raw, (list, tuple)) and len(raw) >= 4: region = (float(raw[0]), float(raw[1]), float(raw[2]), float(raw[3]))
        else: raise ValueError("shape")
    except (TypeError, ValueError) as exc: raise core.OpError("region must be an object with numeric x, y, width, height.", "INVALID_ARGUMENT") from exc
    if region[2] <= 0 or region[3] <= 0: raise core.OpError("region width and height must be positive.", "INVALID_ARGUMENT")
    return region


def _parse_max_dimension(args):
    raw = core._arg(args, "maxDimension", "max_dimension")
    if raw is None: return None
    try: value = int(round(float(raw)))
    except (TypeError, ValueError) as exc: raise core.OpError("maxDimension must be a positive number.", "INVALID_ARGUMENT") from exc
    if value < 1: raise core.OpError("maxDimension must be a positive number.", "INVALID_ARGUMENT")
    return min(core.MAX_CANVAS_DIMENSION, value)


def _transform_exported_image(output, region, max_dimension):
    if region is None and max_dimension is None: return
    _core, gui = core._qt(); image = gui.QImage(output)
    if image.isNull(): return
    if region is not None:
        x = max(0, min(image.width() - 1, int(round(region[0])))); y = max(0, min(image.height() - 1, int(round(region[1]))))
        w = max(1, min(image.width() - x, int(round(region[2])))); h = max(1, min(image.height() - y, int(round(region[3]))))
        image = image.copy(_core.QRect(x, y, w, h))
    if max_dimension is not None and max(image.width(), image.height()) > max_dimension:
        try:
            image = image.scaled(max_dimension, max_dimension, core._qt_enum(_core.Qt, "AspectRatioMode", "KeepAspectRatio"), core._qt_enum(_core.Qt, "TransformationMode", "SmoothTransformation"))
        except Exception:
            image = image.scaled(max_dimension, max_dimension, core._qt_enum(_core.Qt, "AspectRatioMode", "KeepAspectRatio"))
    if not image.save(output): raise core.OpError("Krita could not save transformed preview: " + output, "EXPORT_FAILED")


def _export_layers_png(doc, args, allowed_root):
    raw = core._arg(args, "outputDir", "directory", "outputPath", "path", "output")
    if not isinstance(raw, str) or not raw.strip(): raise core.OpError("outputDir is required for layers_png export.", "INVALID_PATH")
    target = core.resolve_confined_path(raw, allowed_root); pattern = str(core._arg(args, "pattern", "fileName", default="{layer}.png"))
    if os.path.splitext(target)[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"):
        directory = os.path.dirname(target)
        if core._arg(args, "pattern", "fileName") is None: pattern = os.path.basename(target)
    else: directory = target
    os.makedirs(directory, exist_ok=True)
    root = core._call(doc, "rootNode", default=None); layers = [layer for layer in (core._call(root, "childNodes", default=[]) or []) if layer is not None]
    visible_layers = [layer for layer in layers if bool(core._call(layer, "visible", default=True))]
    saved = [(layer, bool(core._call(layer, "visible", default=True))) for layer in layers]
    quality = core._arg(args, "quality", "compression"); props = {"alpha": True, "saveSRGBProfile": True}
    if quality is not None: props["quality"] = quality
    info = core._info_object(props); written = []
    core._call(doc, "setBatchmode", True)
    try:
        for layer in visible_layers:
            _check_cancelled(args, "Layer export", len(written))
            for other in layers: core._call(other, "setVisible", other is layer)
            layer_name = str(core._call(layer, "name", default="layer")); safe_name = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in layer_name) or "layer"
            filename = pattern.replace("{layer}", safe_name).replace("{name}", safe_name)
            output = core.resolve_confined_path(os.path.join(directory, filename), allowed_root)
            result = doc.exportImage(output, info); core._call(doc, "waitForDone")
            if result is False: raise core.OpError("Layer export failed: " + output, "EXPORT_FAILED")
            relative = os.path.relpath(output, os.path.realpath(allowed_root)).replace(os.sep, "/")
            written.append({"layer": layer_name, "outputPath": output, "path": output, "relativePath": relative, "sizeBytes": os.path.getsize(output) if os.path.isfile(output) else 0})
    finally:
        for layer, visible in saved: core._call(layer, "setVisible", visible)
        core._call(doc, "setBatchmode", False)
    return {"directory": directory, "pattern": pattern, "outputs": written, "files": [item["outputPath"] for item in written], "layers": [item["layer"] for item in written], "count": len(written)}


def _op_doc_render_export(args, allowed_root=None):
    raw_output = core._arg(args, "outputPath", "path", "output", "filePath"); mode = str(core._arg(args, "mode", default="export")).lower()
    if mode not in ("preview", "export"): raise core.OpError("mode must be 'preview' or 'export'.", "INVALID_ARGUMENT")
    doc = core._active_document(args); profile = str(core._arg(args, "profile", default="")).strip().lower()
    if profile == "layers_png" or core._bool_arg(core._arg(args, "layers"), False):
        result = _export_layers_png(doc, args, allowed_root); result.update({"mode": mode, "format": "png", "profile": "layers_png"}); return result
    if not isinstance(raw_output, str) or not raw_output.strip(): raise core.OpError("outputPath is required.", "INVALID_PATH")
    output = core.resolve_confined_path(raw_output, allowed_root); fmt = str(core._arg(args, "format", "type", default="")).lower().lstrip(".")
    fmt = fmt or os.path.splitext(output)[1].lower().lstrip(".") or "png"
    if mode == "preview": fmt = "png"
    region = _parse_region(args); max_dimension = _parse_max_dimension(args); parent = os.path.dirname(output)
    if parent: os.makedirs(parent, exist_ok=True)
    core._call(doc, "setBatchmode", True)
    try:
        if fmt == "kra":
            prev_name = core._call(doc, "fileName", default="")
            try: result = doc.saveAs(output) if hasattr(doc, "saveAs") else True
            finally:
                # saveAs retargets the open document; a later manual Save must not hit the staged file.
                if prev_name and hasattr(doc, "setFileName"): core._call(doc, "setFileName", prev_name)
        else:
            config = {"alpha": core._bool_arg(core._arg(args, "alpha", "transparency"), True), "saveSRGBProfile": True}; quality = core._arg(args, "quality", "compression")
            if quality is not None: config["quality"] = quality
            result = doc.exportImage(output, core._info_object(config)); core._call(doc, "waitForDone")
        if result is False: raise core.OpError("Krita export returned false.", "EXPORT_FAILED")
        if (mode == "preview" or fmt == "png") and (region is not None or max_dimension is not None):
            _transform_exported_image(output, region, max_dimension)
    finally:
        core._call(doc, "setBatchmode", False)
    result = {"mode": mode, "format": fmt, "outputPath": output, "sizeBytes": os.path.getsize(output) if os.path.isfile(output) else 0}
    if region is not None: result["region"] = list(region)
    if max_dimension is not None: result["maxDimension"] = max_dimension
    return result
