"""Minimal fake GIMP/Gegl/Gio/GLib repository that records calls for behavioral tests."""
import types

from ._base import (
    ABYSS_POLICY, ADD_MASK_TYPE, CHANNEL_OPS, Color, DESATURATE_MODE, FILL_TYPE,
    Filter, Font, FontNamespace, GRADIENT_TYPE, HISTOGRAM_CHANNEL, HUE_RANGE,
    IMAGE_BASE_TYPE, IMAGE_TYPE, INTERPOLATION_TYPE, LAYER_MODE, MASK_APPLY_MODE, MERGE_TYPE,
    PDB_STATUS_TYPE, REPEAT_MODE, ROTATION_TYPE, RUN_MODE, TEXT_JUSTIFICATION,
    TRANSFER_MODE, _env_int, _log, rectangle_new,
)
from ._actors import File, GroupLayer, Image, Layer, Pdb, Selection, TextLayer


class Gimp:
    RunMode = RUN_MODE
    FillType = FILL_TYPE
    ChannelOps = CHANNEL_OPS
    ImageType = IMAGE_TYPE
    ImageBaseType = IMAGE_BASE_TYPE
    LayerMode = LAYER_MODE
    MergeType = MERGE_TYPE
    AddMaskType = ADD_MASK_TYPE
    MaskApplyMode = MASK_APPLY_MODE
    GradientType = GRADIENT_TYPE
    RotationType = ROTATION_TYPE
    TextJustification = TEXT_JUSTIFICATION
    HistogramChannel = HISTOGRAM_CHANNEL
    DesaturateMode = DESATURATE_MODE
    TransferMode = TRANSFER_MODE
    HueRange = HUE_RANGE
    InterpolationType = INTERPOLATION_TYPE
    PDBStatusType = PDB_STATUS_TYPE
    RepeatMode = REPEAT_MODE
    Font = FontNamespace
    Layer = Layer
    TextLayer = TextLayer
    GroupLayer = GroupLayer
    Image = Image
    DrawableFilter = Filter
    Selection = Selection
    Unit = types.SimpleNamespace(pixel=lambda: object())

    @staticmethod
    def context_set_foreground(color):
        _log("context_set_foreground", color=getattr(color, "hex", str(color)))

    @staticmethod
    def context_set_background(color):
        _log("context_set_background", color=getattr(color, "hex", str(color)))

    @staticmethod
    def context_set_gradient_fg_bg_rgb():
        _log("context_set_gradient_fg_bg_rgb")

    @staticmethod
    def context_set_sample_threshold(value):
        _log("context_set_sample_threshold", value=float(value))

    @staticmethod
    def context_set_sample_merged(value):
        _log("context_set_sample_merged", value=bool(value))

    @staticmethod
    def context_set_sample_transparent(value):
        _log("context_set_sample_transparent", value=bool(value))

    @staticmethod
    def context_set_antialias(value):
        _log("context_set_antialias", value=bool(value))

    @staticmethod
    def context_set_diagonal_neighbors(value):
        _log("context_set_diagonal_neighbors", value=bool(value))

    @staticmethod
    def context_set_interpolation(value):
        _log("context_set_interpolation", value=str(value))

    @staticmethod
    def fonts_get_list(pattern):
        return [Font("Brand Sans")]

    @staticmethod
    def file_load(mode, file_obj):
        _log("file_load", path=getattr(file_obj, "path", ""))
        return Image(_env_int("FAKE_CANVAS_W", 1080), _env_int("FAKE_CANVAS_H", 1920))

    @staticmethod
    def file_save(mode, image, file_obj):
        path = getattr(file_obj, "path", "")
        with open(path, "wb") as handle:
            handle.write(b"FAKE-XCF")
        _log("file_save", path=path)
        return True

    @staticmethod
    def file_load_layer(mode, image, file_obj):
        return Layer(image, "imported", 100, 100, with_filter=False)

    @staticmethod
    def get_pdb():
        return Pdb()


class Gegl:
    Color = types.SimpleNamespace(new=lambda value: Color(value))
    Rectangle = types.SimpleNamespace(new=rectangle_new)
    AbyssPolicy = ABYSS_POLICY

    @staticmethod
    def init(args):
        return None


class Gio:
    File = types.SimpleNamespace(new_for_path=lambda path: File(path))


class GLib:
    pass
