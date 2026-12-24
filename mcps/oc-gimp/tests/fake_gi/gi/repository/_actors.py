"""Fake layer, text, image, PDB and selection actors for behavioral tests."""
import os

from ._base import (
    Buffer, Config, Filter, Font, IMAGE_BASE_TYPE, LAYER_MODE, Mask, _env_int,
    _env_offsets, _log,
)


class Layer:
    _counter = 0

    def __init__(self, img, name, width, height, offsets=(0, 0), with_filter=True):
        Layer._counter += 1
        self.id = Layer._counter
        self.img = img
        self.name = str(name)
        self.width = int(width)
        self.height = int(height)
        self.offsets = offsets
        self.visible = True
        self.opacity = 100.0
        self.mode = LAYER_MODE.NORMAL
        self.alpha = True
        self.mask = None
        self.filters = [Filter("Test Filter", "gegl:unsharp-mask")] if with_filter else []
        self.text = ""
        self.font = Font("Brand Sans")
        self.font_size = 48.0
        self.language = ""

    @staticmethod
    def new(img, name, width, height, image_type=None, opacity=100.0, mode=None):
        _log("layer_new", name=str(name), width=int(width), height=int(height))
        return Layer(img, name, width, height, with_filter=False)

    def get_id(self):
        return self.id

    def get_width(self):
        return self.width

    def get_height(self):
        return self.height

    def get_offsets(self):
        return self.offsets

    def set_offsets(self, x, y):
        self.offsets = (int(x), int(y))
        _log("layer_set_offsets", target=self.name, x=int(x), y=int(y))

    def get_visible(self):
        return self.visible

    def set_visible(self, value):
        self.visible = bool(value)

    def get_opacity(self):
        return self.opacity

    def set_opacity(self, value):
        self.opacity = float(value)

    def get_mode(self):
        return self.mode

    def set_mode(self, value):
        self.mode = value

    def has_alpha(self):
        return self.alpha

    def get_name(self):
        return self.name

    def set_name(self, value):
        self.name = str(value)

    def is_text(self):
        return False

    def is_group(self):
        return False

    def get_children(self):
        return []

    def get_mask(self):
        return self.mask

    def create_mask(self, mask_type):
        _log("mask_create", target=self.name, mask_type=str(mask_type))
        return Mask(self)

    def add_mask(self, mask):
        self.mask = mask
        _log("mask_add", target=self.name)

    def remove_mask(self, mode):
        self.mask = None
        _log("mask_remove", target=self.name, mode=str(mode))

    def get_filters(self):
        return list(self.filters)

    def append_filter(self, flt):
        self.filters.append(flt)
        _log("filter_append", target=self.name, name=getattr(flt, "name", "unknown"))

    def merge_filter(self, flt):
        _log("filter_merge", target=self.name, name=getattr(flt, "name", "unknown"))

    def merge_filters(self):
        _log("filters_merge", target=self.name)

    def get_buffer(self):
        return Buffer("layer:%s" % self.name)

    def copy(self):
        return Layer(self.img, self.name, self.width, self.height, self.offsets)

    def edit_fill(self, fill_type):
        _log("edit_fill", target=self.name, fill_type=str(fill_type))

    def edit_clear(self):
        _log("edit_clear", target=self.name)

    def edit_gradient_fill(self, *args):
        _log("edit_gradient_fill", target=self.name, count=len(args), args=list(args))

    def transform_rotate(self, angle, auto_center, center_x, center_y):
        if os.environ.get("FAKE_ROTATE_FALLBACK") == "1":
            _log("transform_rotate_fail", target=self.name)
            raise RuntimeError("transform_rotate unavailable")
        _log("transform_rotate", target=self.name, angle=float(angle), auto_center=bool(auto_center), center_x=float(center_x), center_y=float(center_y))

    def transform_rotate_simple(self, rotate_type, auto_center, center_x, center_y):
        _log("transform_rotate_simple", target=self.name, rotate_type=str(rotate_type), auto_center=bool(auto_center))

    def rotate(self, angle, auto_center):
        _log("layer_rotate", target=self.name, angle=float(angle), auto_center=bool(auto_center))

    def auto_white_balance(self, *args):
        _log("auto_white_balance", target=self.name)
        return True

    def levels_stretch(self, *args):
        _log("levels_stretch", target=self.name)
        return True

    def color_balance(self, *args):
        _log("drawable_color_balance", target=self.name, args=[str(a) for a in args])


class TextLayer(Layer):
    def __init__(self, img, text, font, size, unit):
        super().__init__(img, "Text", 120, 40, with_filter=False)
        self.text = str(text)
        self.font = font
        self.font_size = float(size)
        _log("text_layer_new", text=self.text, font=getattr(font, "name", str(font)), size=float(size))

    @staticmethod
    def new(img, text, font, size, unit):
        return TextLayer(img, text, font, size, unit)

    def is_text(self):
        return True

    def set_text(self, value):
        self.text = str(value)
        _log("text_set_text", target=self.name, text=self.text)

    def get_text(self):
        return self.text

    def set_font(self, font):
        self.font = font
        _log("text_set_font", target=self.name, font=getattr(font, "name", str(font)))

    def get_font(self):
        return self.font

    def set_font_size(self, size, unit=None):
        self.font_size = float(size)
        _log("text_set_font_size", target=self.name, size=float(size))

    def get_font_size(self):
        return self.font_size

    def set_color(self, color):
        _log("text_set_color", target=self.name)

    def set_language(self, language):
        self.language = str(language)
        _log("text_set_language", target=self.name, language=self.language)

    def get_language(self):
        return self.language

    def set_line_spacing(self, value):
        _log("text_set_line_spacing", target=self.name, value=float(value))

    def set_justification(self, value):
        _log("text_set_justification", target=self.name, justification=str(value))

    def set_letter_spacing(self, value):
        _log("text_set_letter_spacing", target=self.name, value=float(value))


class GroupLayer(Layer):
    def is_group(self):
        return True


class Image:
    def __init__(self, width, height, with_base=True):
        self.width = int(width)
        self.height = int(height)
        self.layers = []
        self.resolution = (72.0, 72.0)
        self.base_type = IMAGE_BASE_TYPE.RGB
        self.precision = "u8"
        if with_base:
            offset_x, offset_y = _env_offsets()
            layer_w = _env_int("FAKE_LAYER_W", self.width)
            layer_h = _env_int("FAKE_LAYER_H", self.height)
            self.layers.append(Layer(self, "base", layer_w, layer_h, (offset_x, offset_y)))
            if os.environ.get("FAKE_EXTRA_LAYER") == "1":
                self.layers.append(Layer(self, "overlay", layer_w, layer_h, (offset_x, offset_y), with_filter=False))

    @staticmethod
    def new(width, height, base_type=None):
        return Image(width, height, with_base=False)

    def get_width(self):
        return self.width

    def get_height(self):
        return self.height

    def get_layers(self):
        return list(self.layers)

    def get_active_layer(self):
        return self.layers[0] if self.layers else None

    def get_resolution(self):
        return self.resolution

    def set_resolution(self, x, y):
        self.resolution = (float(x), float(y))

    def get_base_type(self):
        return self.base_type

    def get_precision(self):
        return self.precision

    def insert_layer(self, layer, parent, position):
        self.layers.insert(max(0, min(int(position), len(self.layers))), layer)
        _log("image_insert_layer", name=getattr(layer, "name", "unknown"), position=int(position))

    def remove_layer(self, layer):
        if layer in self.layers:
            self.layers.remove(layer)
            _log("image_remove_layer", name=getattr(layer, "name", "unknown"))

    def crop(self, width, height, x, y):
        _log("image_crop", width=int(width), height=int(height), x=int(x), y=int(y))
        self.width, self.height = int(width), int(height)

    def scale(self, width, height):
        _log("image_scale", width=int(width), height=int(height))
        self.width, self.height = int(width), int(height)

    def flatten(self):
        _log("image_flatten")
        return self.layers[0] if self.layers else None

    def merge_visible_layers(self, merge_type):
        _log("image_merge_visible_layers", merge_type=str(merge_type))
        return self.layers[0] if self.layers else None

    def duplicate(self):
        clone = Image(self.width, self.height, with_base=False)
        clone.layers = [layer.copy() for layer in self.layers]
        for layer in clone.layers:
            layer.img = clone
        return clone

    def delete(self):
        _log("image_delete")

    def select_rectangle(self, operation, x, y, width, height):
        _log("select_rectangle", x=int(x), y=int(y), width=int(width), height=int(height))

    def select_ellipse(self, operation, x, y, width, height):
        _log("select_ellipse", x=int(x), y=int(y), width=int(width), height=int(height))

    def select_all(self):
        _log("select_all")

    def select_color(self, *args):
        _log("select_color", count=len(args), args=[str(a) for a in args])

    def select_contiguous_color(self, *args):
        _log("select_contiguous_color", count=len(args), args=[str(a) for a in args])


class File:
    def __init__(self, path):
        self.path = str(path)


class PdbProcedure:
    def __init__(self, name):
        self.name = name

    def create_config(self):
        return Config()

    def run(self, config):
        _log("pdb_run", procedure=self.name)
        target = getattr(config, "file", None)
        path = getattr(target, "path", None) if target is not None else None
        if path:
            with open(path, "wb") as handle:
                handle.write(b"FAKE-PNG-DATA")
        return True


class Pdb:
    def lookup_procedure(self, name):
        return PdbProcedure(name)


class Selection:
    @staticmethod
    def is_empty(img):
        return True

    @staticmethod
    def all(img):
        _log("selection_all")

    @staticmethod
    def none(img):
        _log("selection_none")

    @staticmethod
    def invert(img):
        _log("selection_invert")
