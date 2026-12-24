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

    def get_id(self):
        return self.id

    def update(self, x, y, width, height):
        _log("mask_update", x=int(x), y=int(y), width=int(width), height=int(height))


class Config:
    def find_property(self, name):
        return name

    def set_property(self, name, value):
        setattr(self, str(name).replace("-", "_"), value)
        _log("config_set", name=str(name))


class Filter:
    def __init__(self, name, operation):
        self.name = name
        self.operation = operation
        self.visible = True
        self.config = Config()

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

    @staticmethod
    def new(drawable, operation, name):
        _log("filter_new", operation=operation, name=name)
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
