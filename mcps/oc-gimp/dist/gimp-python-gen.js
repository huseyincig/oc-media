import { GIMP_PYTHON_GRADE } from "./gimp-python-grade.js";
import { GIMP_PYTHON_INSPECT } from "./gimp-python-inspect.js";
import { GIMP_PYTHON_OPS } from "./gimp-python-ops.js";
/** Static core harness for GIMP 3.x Python-Fu batch execution (no user data is interpolated). */
export const GIMP_PYTHON_CORE = String.raw `import json
import math
import os
import sys
import traceback

import gi
gi.require_version("Gimp", "3.0")
gi.require_version("Gegl", "0.4")
from gi.repository import Gimp, Gegl, Gio, GLib

Gegl.init(None)

STATE = {"current": None, "steps": []}
MAX_DIM = 16384
MAX_PIXELS = 64000000


def _check_dims(width, height, label="dimensions"):
    width, height = int(width), int(height)
    if width < 1 or height < 1:
        raise ValueError("%s must be positive: %dx%d" % (label, width, height))
    if width > MAX_DIM or height > MAX_DIM or width * height > MAX_PIXELS:
        raise ValueError("%s exceed limits (%dx%d, %d pixels): %dx%d" % (label, MAX_DIM, MAX_DIM, MAX_PIXELS, width, height))
    return width, height



_NAMED_COLORS = {"white": "#ffffff", "black": "#000000", "red": "#ff0000", "green": "#00ff00", "blue": "#0000ff", "yellow": "#ffff00", "gray": "#808080", "grey": "#808080", "orange": "#ffa500", "transparent": "#000000"}


def _tail(value, count):
    if value is None:
        return [0] * count
    seq = list(value) if isinstance(value, (tuple, list)) else [value]
    if len(seq) >= count:
        return seq[-count:]
    return [0] * (count - len(seq)) + seq


def _enum_nick(value, default="unknown"):
    if value is None:
        return default
    for attr in ("value_nick", "value_name"):
        try:
            found = getattr(value, attr)
            if found:
                return str(found)
        except Exception:
            pass
    text = str(value)
    return (text.rsplit(".", 1)[-1] if "." in text else text) or default


def _hex_color(value, default="#ffffff"):
    if value is None:
        return default
    text = str(value).strip().lower()
    text = _NAMED_COLORS.get(text, text)
    if text.startswith("#"):
        text = text[1:]
    if len(text) == 3:
        text = "".join(ch * 2 for ch in text)
    elif len(text) == 8:
        text = text[:6]
    if len(text) != 6:
        return default
    try:
        int(text, 16)
    except Exception:
        return default
    return "#" + text


def _gegl_color(value, default="#ffffff"):
    return Gegl.Color.new(_hex_color(value, default))


def _fill(drawable, fill_type="fg", color=None):
    mode = str(fill_type or "fg").strip().lower()
    if mode == "transparent":
        ft = Gimp.FillType.TRANSPARENT
    elif mode == "background":
        if color:
            Gimp.context_set_background(_gegl_color(color))
        ft = Gimp.FillType.BACKGROUND
    else:
        target = color if color else (mode if mode.startswith("#") else "#ffffff")
        Gimp.context_set_foreground(_gegl_color(target))
        ft = Gimp.FillType.FOREGROUND
    fn = getattr(drawable, "edit_fill", None) or getattr(drawable, "fill", None)
    if fn is None:
        raise RuntimeError("Drawable fill API is unavailable")
    return _require(fn(ft), "Drawable fill")


def _clear_drawable(drawable):
    fn = getattr(drawable, "edit_clear", None) or getattr(drawable, "clear", None)
    if fn is None:
        raise RuntimeError("Drawable clear API is unavailable")
    return _require(fn(), "Drawable clear")


def _ensure_parent(file_path):
    parent = os.path.dirname(str(file_path))
    if parent:
        os.makedirs(parent, exist_ok=True)


def _file_size(file_path):
    try:
        return int(os.path.getsize(file_path))
    except Exception:
        return 0


def _load_image(file_path):
    if not file_path:
        raise ValueError("Image path is required")
    image = Gimp.file_load(Gimp.RunMode.NONINTERACTIVE, Gio.File.new_for_path(str(file_path)))
    if image is None:
        raise RuntimeError("GIMP could not load image: " + str(file_path))
    return image


def _save_xcf(image, file_path):
    if not file_path:
        raise ValueError("XCF output path is required")
    _ensure_parent(file_path)
    result = Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(str(file_path)))
    if result is False or not os.path.isfile(str(file_path)):
        raise RuntimeError("GIMP could not save XCF: " + str(file_path))
    return str(file_path)


def _cfg_set(config, key, value):
    for name in (key, str(key).replace("_", "-"), str(key).replace("-", "_")):
        try:
            if config.find_property(name) is None:
                continue
        except Exception:
            continue
        try:
            config.set_property(name, value)
            return True
        except Exception:
            if isinstance(value, str) and value.strip().startswith("#"):
                try:
                    config.set_property(name, _gegl_color(value))
                    return True
                except Exception:
                    pass
    return False


def _pdb_success(result):
    if isinstance(result, bool):
        return result
    try:
        value = result.index(0)
        if isinstance(value, bool):
            return value
        if value == Gimp.PDBStatusType.SUCCESS:
            return True
        try:
            return int(value) == int(Gimp.PDBStatusType.SUCCESS)
        except Exception:
            pass
        for attr in ("get_int", "get_enum"):
            try:
                return int(getattr(value, attr)()) == int(Gimp.PDBStatusType.SUCCESS)
            except Exception:
                pass
        return "SUCCESS" in str(value).upper()
    except Exception:
        return False


def _quality_value(value, default=0.9):
    try:
        q = float(value)
    except Exception:
        return default
    if q > 1.0:
        q = q / 100.0
    return max(0.0, min(1.0, q))


def _export_image(image, file_path, fmt, options=None):
    fmt = str(fmt or "png").strip().lower().lstrip(".")
    if fmt == "jpeg":
        fmt = "jpg"
    _ensure_parent(file_path)
    if fmt == "xcf":
        return _save_xcf(image, file_path)
    procedures = {"png": "file-png-export", "jpg": "file-jpeg-export", "webp": "file-webp-export", "tiff": "file-tiff-export", "pdf": "file-pdf-export"}
    proc_name = procedures.get(fmt)
    if proc_name is None:
        raise ValueError("Unsupported export format: " + fmt)
    opts = options or {}
    dup = image.duplicate()
    if dup is None:
        raise RuntimeError("Unable to duplicate image for export: " + fmt)
    try:
        _check_dims(int(dup.get_width()), int(dup.get_height()), "Export image")
        flatten_requested = fmt in ("jpg", "pdf") or bool(opts.get("flatten", False))
        if flatten_requested:
            _safe(lambda: Gimp.context_set_background(_gegl_color("#ffffff")), None)
            flat = _safe(lambda: dup.flatten(), None)
            drawable = flat if flat is not None else _safe(lambda: dup.get_active_layer(), None)
        else:
            layers = _seq(_safe(lambda: dup.get_layers(), None))
            merged = _safe(lambda: dup.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE), None) if len(layers) > 1 else None
            drawable = merged if merged is not None else _safe(lambda: dup.get_active_layer(), None)
        if drawable is None:
            layers = _seq(_safe(lambda: dup.get_layers(), None))
            if layers:
                drawable = layers[0]
        if drawable is None:
            raise RuntimeError("Export requires a drawable layer: " + fmt)
        pdb = Gimp.get_pdb()
        proc = pdb.lookup_procedure(proc_name) if pdb is not None else None
        if proc is None:
            raise RuntimeError("PDB procedure unavailable: " + proc_name)
        cfg = proc.create_config()
        _cfg_set(cfg, "run-mode", Gimp.RunMode.NONINTERACTIVE)
        _cfg_set(cfg, "image", dup)
        _cfg_set(cfg, "drawable", drawable)
        _cfg_set(cfg, "file", Gio.File.new_for_path(str(file_path)))
        _cfg_set(cfg, "export-type", fmt)
        _cfg_set(cfg, "auto-orient", bool(opts.get("autoOrient", True)))
        if fmt == "png":
            _cfg_set(cfg, "compression", int(max(0, min(9, int(opts.get("compression") if opts.get("compression") is not None else 6)))))
            _cfg_set(cfg, "interlaced", bool(opts.get("interlaced", False)))
            _cfg_set(cfg, "phys", True)
            _cfg_set(cfg, "save-color-profile", True)
        elif fmt == "jpg":
            _cfg_set(cfg, "quality", _quality_value(opts.get("quality"), 0.9))
            _cfg_set(cfg, "optimize", bool(opts.get("optimize", True)))
            _cfg_set(cfg, "progressive", bool(opts.get("progressive", True)))
        elif fmt == "webp":
            _cfg_set(cfg, "quality", _quality_value(opts.get("quality"), 0.82))
            _cfg_set(cfg, "lossless", bool(opts.get("lossless", False)))
            _cfg_set(cfg, "alpha-quality", int(opts.get("alphaQuality", 90)))
        elif fmt == "tiff" and opts.get("compression") is not None:
            _cfg_set(cfg, "compression", opts.get("compression"))
        if not _pdb_success(proc.run(cfg)):
            raise RuntimeError("PDB export procedure failed: " + proc_name)
        if not os.path.isfile(str(file_path)) or os.path.getsize(str(file_path)) <= 0:
            raise RuntimeError("PDB export produced no file: " + str(file_path))
        return str(file_path)
    except Exception as exc:
        raise RuntimeError("Export %s failed: %s: %s" % (fmt, type(exc).__name__, exc))
    finally:
        _safe(lambda: dup.delete(), None)


def _read_job():
    job_file = os.environ.get("OC_GIMP_JOB_FILE", "")
    if not job_file:
        raise ValueError("OC_GIMP_JOB_FILE is not set")
    with open(job_file, "r", encoding="utf-8") as handle:
        return json.load(handle)


def _write_result(result):
    payload = json.dumps(result, ensure_ascii=False, default=str)
    result_file = os.environ.get("OC_GIMP_RESULT_FILE", "")
    if not result_file:
        sys.stderr.write(payload + "\n")
        return
    _ensure_parent(result_file)
    with open(result_file, "w", encoding="utf-8") as handle:
        handle.write(payload)
`;
const GIMP_PYTHON_MAIN = String.raw `

def _main():
    payload = {"ok": False, "data": None, "error": None, "failedStep": None, "steps": [], "traceback": None}
    try:
        job = _read_job()
        action = str(job.get("action") or "")
        handler = _ACTIONS.get(action)
        if handler is None:
            raise ValueError("Unsupported GIMP action: " + action)
        STATE["current"] = action
        data = handler(job)
        STATE["current"] = None
        payload["ok"] = True
        payload["data"] = data if isinstance(data, dict) else {"value": data}
    except Exception as exc:
        payload["ok"] = False
        payload["error"] = "%s: %s" % (type(exc).__name__, exc)
        payload["failedStep"] = STATE.get("current")
        payload["traceback"] = traceback.format_exc()
    payload["steps"] = STATE.get("steps", [])
    try:
        _write_result(payload)
    except Exception as write_error:
        sys.stderr.write("OC_GIMP_RESULT_WRITE_ERROR: %s\n" % write_error)
    return payload


_main()
`;
/** Build the complete static GIMP 3.x Python-Fu script. */
export function buildGimpPythonScript() {
    return `${GIMP_PYTHON_CORE}\n${GIMP_PYTHON_INSPECT}\n${GIMP_PYTHON_GRADE}\n${GIMP_PYTHON_OPS}\n${GIMP_PYTHON_MAIN}`;
}
//# sourceMappingURL=gimp-python-gen.js.map