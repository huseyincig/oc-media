"""Shared logging, enum and drawable primitives for the fake GIMP repository."""
import json
import os
import types

_LOG_PATH = os.environ.get("FAKE_GIMP_LOG")


def _log(kind, **payload):
    if not _LOG_PATH:
        return
    try:
        with open(_LOG_PATH, "a", encoding="utf-8") as handle:
            handle.write(json.dumps({"kind": kind, **payload}, default=str) + "\n")
    except Exception:
        pass


class _Enum:
    def __init__(self, name, nick=None):
        self._name = name
        self.value_nick = nick or name.split(".")[-1].lower().replace("_", "-")
        self.value_name = name.upper().replace(".", "_")

    def __repr__(self):
        return self._name

    __str__ = __repr__


def _enum(prefix, names):
    return types.SimpleNamespace(**{name: _Enum("%s.%s" % (prefix, name), name.lower().replace("_", "-")) for name in names})


def _env_int(name, default):
    try:
        return int(os.environ.get(name, default))
    except Exception:
        return default


def _env_offsets():
    raw = os.environ.get("FAKE_LAYER_OFFSETS", "0,0")
    parts = raw.split(",")
    try:
        return (int(parts[0]), int(parts[1]))
    except Exception:
        return (0, 0)


RUN_MODE = _enum("Gimp.RunMode", ["NONINTERACTIVE", "INTERACTIVE"])
FILL_TYPE = _enum("Gimp.FillType", ["FOREGROUND", "BACKGROUND", "TRANSPARENT", "WHITE", "BLACK"])
CHANNEL_OPS = _enum("Gimp.ChannelOps", ["REPLACE", "ADD", "SUBTRACT", "INTERSECT"])
IMAGE_TYPE = _enum("Gimp.ImageType", ["RGBA_IMAGE", "RGB_IMAGE", "GRAY_IMAGE"])
IMAGE_BASE_TYPE = _enum("Gimp.ImageBaseType", ["RGB", "GRAY", "INDEXED"])
LAYER_MODE = _enum("Gimp.LayerMode", ["NORMAL", "MULTIPLY", "SCREEN", "OVERLAY", "SOFTLIGHT", "LCH_LIGHTNESS", "LUMINANCE"])
MERGE_TYPE = _enum("Gimp.MergeType", ["EXPAND_AS_NECESSARY", "CLIP_TO_IMAGE"])
ADD_MASK_TYPE = _enum("Gimp.AddMaskType", ["WHITE", "BLACK", "ALPHA_TRANSFER", "COPY", "SELECTION"])
MASK_APPLY_MODE = _enum("Gimp.MaskApplyMode", ["DISCARD", "APPLY"])
GRADIENT_TYPE = _enum("Gimp.GradientType", ["LINEAR", "RADIAL"])
ROTATION_TYPE = _enum("Gimp.RotationType", ["DEGREES90", "DEGREES180", "DEGREES270"])
TEXT_JUSTIFICATION = _enum("Gimp.TextJustification", ["LEFT", "RIGHT", "CENTER", "FILL"])
HISTOGRAM_CHANNEL = _enum("Gimp.HistogramChannel", ["VALUE"])
DESATURATE_MODE = _enum("Gimp.DesaturateMode", ["LUMINANCE"])
TRANSFER_MODE = _enum("Gimp.TransferMode", ["SHADOWS", "MIDTONES", "HIGHLIGHTS"])
HUE_RANGE = _enum("Gimp.HueRange", ["ALL"])
INTERPOLATION_TYPE = _enum("Gimp.InterpolationType", ["CUBIC", "NONE"])
PDB_STATUS_TYPE = _enum("Gimp.PDBStatusType", ["SUCCESS", "EXECUTION_ERROR"])
REPEAT_MODE = _enum("Gimp.RepeatMode", ["NONE"])
ABYSS_POLICY = _enum("Gegl.AbyssPolicy", ["NONE"])


class Color:
    def __init__(self, value):
        self.hex = str(value)

    def __repr__(self):
        return "Color(%s)" % self.hex


class Rectangle:
    def __init__(self, x, y, width, height):
        self.x = x
        self.y = y
        self.width = width
        self.height = height


def rectangle_new(x, y, width, height):
    _log("rectangle_new", x=int(x), y=int(y), width=int(width), height=int(height))
    return Rectangle(x, y, width, height)


class Buffer:
    def __init__(self, role):
        self.role = role

    def get(self, rect, *args):
        _log("buffer_get", role=self.role, x=rect.x, y=rect.y, width=rect.width, height=rect.height, args=[str(a) for a in args])
        count = int(rect.width) * int(rect.height) * 4
        data = bytearray(count)
        for index in range(0, count, 4):
            data[index] = 180
            data[index + 1] = 120
            data[index + 2] = 60
            data[index + 3] = 255
        return bytes(data)

    def set(self, rect, *args):
        _log("buffer_set", role=self.role, x=rect.x, y=rect.y, width=rect.width, height=rect.height, args=[str(a) for a in args])

    def flush(self):
        _log("buffer_flush", role=self.role)


class Mask:
    _counter = 0

    def __init__(self, layer):
        Mask._counter += 1
        self.id = Mask._counter
        self.layer = layer

    def get_buffer(self):
        return Buffer("mask")

    def append_filter(self, flt):
        _log("filter_append", target="mask", name=flt.name)

    def merge_filter(self, flt):
        _log("filter_merge", target="mask", name=flt.name)

    def get_id(self):
        return self.id

    def update(self, x, y, width, height):
        _log("mask_update", x=int(x), y=int(y), width=int(width), height=int(height))


class Config:
    def __init__(self, defaults=None, ranges=None):
        self._ranges = ranges or {}
        self._known = None if defaults is None else set(defaults)
        self._values = dict(defaults or {})

    def find_property(self, name):
        return name if self._known is None or name in self._known else None

    def list_properties(self):
        return [types.SimpleNamespace(name=name) for name in self._values]

    def get_property(self, name):
        return self._values[name]

    def set_property(self, name, value):
        low, high = self._ranges.get(str(name), (None, None))
        if low is not None and not low <= value <= high:
            # GObject only warns on out-of-range values and keeps the old one.
            _log("config_rejected", name=str(name), value=value)
            return
        self._values[str(name)] = value
        setattr(self, str(name).replace("-", "_"), value)
        _log("config_set", name=str(name), value=value)


_SIGNED, _UNIT = (-1.0, 1.0), (0.0, 1.0)
_FILTER_DEFAULTS = {
    "gimp:brightness-contrast": {"brightness": 0.0, "contrast": 0.0},
    "gegl:unsharp-mask": {"std-dev": 3.0, "scale": 0.5, "threshold": 0.0},
    "gegl:levels": {"in-low": 0.0, "in-high": 1.0, "out-low": 0.0, "out-high": 1.0},
    "gimp:levels": {"low-input": 0.0, "high-input": 1.0, "gamma": 1.0, "low-output": 0.0, "high-output": 1.0,
                    "clamp-input": False, "clamp-output": False, "channel": 0},
    "gimp:hue-saturation": {"range": 0, "hue": 0.0, "saturation": 0.0, "lightness": 0.0, "overlap": 0.0},
    "gimp:color-balance": {"range": 1, "cyan-red": 0.0, "magenta-green": 0.0, "yellow-blue": 0.0,
                           "preserve-luminosity": True},
}
_FILTER_RANGES = {
    "gimp:brightness-contrast": {"brightness": _SIGNED, "contrast": _SIGNED},
    "gimp:levels": {"low-input": _UNIT, "high-input": _UNIT, "gamma": (0.1, 10.0), "low-output": _UNIT, "high-output": _UNIT},
    "gimp:hue-saturation": {"hue": _SIGNED, "saturation": _SIGNED, "lightness": _SIGNED, "overlap": _UNIT},
    "gimp:color-balance": {"cyan-red": _SIGNED, "magenta-green": _SIGNED, "yellow-blue": _SIGNED},
}


class PickedColor:
    def get_rgba(self):
        # GeglColor.get_rgba() is linear light; 0.2158605 is sRGB 128.
        return (0.21586050011389926, 1.0, 0.0, 1.0)


class ColorProfile:
    def get_label(self):
        return "GIMP built-in sRGB"


class Filter:
    _created = 0

    def __init__(self, name, operation):
        self.name = name
        self.operation = operation
        self.visible = True
        self.opacity = 1.0
        self.owner = None
        self.config = Config(_FILTER_DEFAULTS.get(operation), _FILTER_RANGES.get(operation))

    def set_visible(self, value):
        self.visible = bool(value)
        _log("filter_set_visible", name=self.name, value=self.visible)

    def get_opacity(self):
        return self.opacity

    def set_opacity(self, value):
        self.opacity = float(value)
        _log("filter_set_opacity", name=self.name, value=self.opacity)

    def get_name(self):
        return self.name

    def get_operation_name(self):
        return self.operation

    def get_visible(self):
        return self.visible

    def get_config(self):
        return self.config

    def update(self):
        _log("filter_update", name=self.name)

    def delete(self):
        _log("filter_delete", name=self.name)
        if self.owner is not None and self in self.owner.filters:
            self.owner.filters.remove(self)

    @staticmethod
    def new(drawable, operation, name):
        _log("filter_new", operation=operation, name=name)
        Filter._created += 1
        fail_after = _env_int("FAKE_FILTER_FAIL_AFTER", -1)
        if operation == os.environ.get("FAKE_FILTER_FAIL") or (fail_after >= 0 and Filter._created > fail_after):
            raise RuntimeError("fake filter unavailable: " + operation)
        return Filter(name, operation)


class Font:
    def __init__(self, name):
        self.name = str(name)

    def get_name(self):
        return self.name

    def __repr__(self):
        return "Font(%s)" % self.name


class FontNamespace:
    @staticmethod
    def get_by_name(name):
        _log("font_get_by_name", name=str(name))
        missing = [part.strip() for part in os.environ.get("FAKE_MISSING_FONTS", "").split(",") if part.strip()]
        if str(name) in missing or str(name).startswith("Missing"):
            return None
        return Font(str(name))
