/**
 * Read-only inspection, filter editing and geometry helpers for the static oc-gimp script.
 * Emitted before GIMP_PYTHON_OPS; names defined there are only resolved at call time.
 */
export const GIMP_PYTHON_INSPECT = String.raw `
def _color_profile(img):
    label = _safe(lambda: img.get_effective_color_profile().get_label(), None)
    return None if label is None else str(label)


def _srgb_byte(linear):
    value = max(0.0, min(1.0, float(linear)))
    value = 12.92 * value if value <= 0.0031308 else 1.055 * value ** (1.0 / 2.4) - 0.055
    return int(round(value * 255.0))


def _srgb_bytes(color):
    # GeglColor.get_rgba() returns linear light; alpha is not gamma encoded.
    red, green, blue, alpha = color.get_rgba()
    return [_srgb_byte(red), _srgb_byte(green), _srgb_byte(blue), int(round(max(0.0, min(1.0, float(alpha))) * 255.0))]


def _sample_points(img, samples):
    width, height = int(img.get_width()), int(img.get_height())
    bounds = "canvas is %dx%d (x 0..%d, y 0..%d)" % (width, height, width - 1, height - 1)
    if not isinstance(samples, list) or len(samples) > 16:
        raise ValueError("samples must be an array of at most 16 points; " + bounds)
    points = []
    for index, sample in enumerate(samples):
        x, y = (sample.get("x"), sample.get("y")) if isinstance(sample, dict) else (None, None)
        if type(x) is not int or type(y) is not int or not (0 <= x < width and 0 <= y < height):
            raise ValueError("samples[%d] needs integer x/y inside the canvas; %s" % (index, bounds))
        radius = sample.get("radius", 0)
        if isinstance(radius, bool) or not isinstance(radius, (int, float)) or not 0 <= radius <= 50:
            raise ValueError("samples[%d].radius must be a number from 0 to 50; %s" % (index, bounds))
        reference = sample.get("layer")
        layer = None if reference is None else _find_layer(img, reference)
        points.append((x, y, float(radius), reference, layer))
    pick = getattr(img, "pick_color", None)
    if pick is None:
        return {"samplingError": "SAMPLING_UNAVAILABLE"}
    results = []
    for x, y, radius, reference, layer in points:
        drawables = [layer] if layer is not None else _seq(img.get_layers())
        try:
            found, color = pick(drawables, float(x), float(y), layer is None, radius > 0, radius)
            rgba = _srgb_bytes(color) if found else None
        except Exception as exc:
            return {"samplingError": "SAMPLING_UNAVAILABLE", "samplingDetail": "%s: %s" % (type(exc).__name__, exc)}
        entry = {"x": x, "y": y, "rgba": rgba, "hex": None if rgba is None else "#%02x%02x%02x" % tuple(rgba[:3])}
        if reference is not None:
            entry["layer"] = reference
        results.append(entry)
    return {"samples": results}


def _preview_region(region, canvas_width, canvas_height):
    x, y = float(region.get("x", 0)), float(region.get("y", 0))
    width, height = float(region.get("width", canvas_width)), float(region.get("height", canvas_height))
    left, top = max(0, math.floor(x)), max(0, math.floor(y))
    right, bottom = min(canvas_width, math.ceil(x + width)), min(canvas_height, math.ceil(y + height))
    if right <= left or bottom <= top:
        raise ValueError("Preview region x=%g y=%g width=%g height=%g is completely outside the %dx%d canvas" % (x, y, width, height, canvas_width, canvas_height))
    return {"x": left, "y": top, "width": right - left, "height": bottom - top}


def _polygon_coords(points):
    if not isinstance(points, list) or not 3 <= len(points) <= 1024:
        raise ValueError("select_polygon requires 3 to 1024 points")
    flat = []
    for index, point in enumerate(points):
        for axis in ("x", "y"):
            value = point.get(axis) if isinstance(point, dict) else None
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError("points[%d].%s must be a finite number" % (index, axis))
            flat.append(float(value))
    return flat


def _filter_value(value):
    if isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        return int(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if hasattr(value, "get_rgba"):
        return _safe(lambda: "#%02x%02x%02x%02x" % tuple(_srgb_bytes(value)), None)
    return None


def _filter_detail(flt, index):
    info = dict(_filter_info(flt), index=index, props={})
    opacity = _safe(lambda: float(flt.get_opacity()), None)
    if opacity is not None:
        info["opacity"] = opacity
    cfg = _safe(lambda: flt.get_config(), None)
    for spec in _safe(lambda: list(cfg.list_properties()), []):
        name = str(spec.name)
        if any(token in name.lower() for token in _FILTER_PROP_FORBIDDEN):
            continue
        value = _filter_value(_safe(lambda: cfg.get_property(name), None))
        if value is not None:
            info["props"][name] = value
    return info


def _act_filter_list(job):
    params = job.get("params") or {}
    img = _load_image(job.get("workingXcfPath"))
    try:
        layer = _find_layer(img, params.get("layerId", params.get("layerName", params.get("layer"))))
        return {"target": _lid(layer), "filters": [_filter_detail(flt, index) for index, flt in enumerate(_filters(layer))]}
    finally:
        _safe(lambda: img.delete(), None)


def _select_filter(layer, op):
    stack = _filters(layer)
    index, name = op.get("index"), op.get("filterName")
    if index is not None:
        if type(index) is not int or not 0 <= index < len(stack):
            raise ValueError("Filter index %r is out of range; layer has %d filter(s)" % (index, len(stack)))
        if name is not None and _filter_info(stack[index])["name"] != name:
            raise ValueError("Filter at index %d is not named %s" % (index, name))
        return stack[index], index
    matches = [i for i, flt in enumerate(stack) if _filter_info(flt)["name"] == name]
    if not name or not matches:
        raise ValueError("Filter not found: %r" % (name,))
    if len(matches) > 1:
        raise ValueError("Ambiguous filterName %r matches indexes %s; pass index" % (name, matches))
    return stack[matches[0]], matches[0]


def _edit_filter(layer, op):
    flt, index = _select_filter(layer, op)
    props = _validate_filter_props(op.get("properties", op.get("props", op.get("settings"))))
    opacity, visible = op.get("opacity"), op.get("visible")
    if not props and opacity is None and visible is None:
        raise ValueError("edit_filter requires props, opacity or visible")
    if opacity is not None and (isinstance(opacity, bool) or not isinstance(opacity, (int, float)) or not 0 <= opacity <= 1 or not hasattr(flt, "set_opacity")):
        raise ValueError("Filter opacity must be a supported number from 0 to 1")
    if visible is not None and (not isinstance(visible, bool) or not hasattr(flt, "set_visible")):
        raise ValueError("Filter visible must be a supported boolean")
    cfg = flt.get_config()
    if props:
        operation = _filter_info(flt)["operation"]
        if operation not in _FILTER_ALLOWLIST:
            raise ValueError("Filter operation is not allowlisted: " + operation)
        for key in props:
            if all(_safe(lambda: cfg.find_property(name), None) is None for name in _filter_prop_names(key)):
                raise ValueError("Unsupported property on %s: %s" % (operation, key))
    for key, value in props.items():
        if not _set_filter_prop(cfg, key, value):
            raise RuntimeError("Unable to set filter property: " + key)
    if opacity is not None:
        flt.set_opacity(float(opacity))
    if visible is not None:
        flt.set_visible(visible)
    flt.update()
    return _filter_detail(flt, index)
`;
//# sourceMappingURL=gimp-python-inspect.js.map