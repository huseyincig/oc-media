/** Contract tests against a strict libkis fake modelled on Krita 6.0.1 PyKrita signatures. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createOcKritaServer, type KritaBridgeStatus, type OcKritaBridgeClient, type ToolResult } from "../src/index";
import { findPython3 } from "./python-probe";

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pykrita/oc_krita_bridge");
const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-libkis-")));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const libkisFakes = String.raw`
import math, os, sys, types
sys.path.insert(0, os.environ["OC_KRITA_PLUGIN_DIR"])
SIZE = 16

class Color:
    def __init__(self, value="#000000", g=None, b=None, a=255):
        if isinstance(value, str):
            t = value.lstrip("#"); self.r, self.g, self.b, self.a = int(t[0:2], 16), int(t[2:4], 16), int(t[4:6], 16), 255
        else: self.r, self.g, self.b, self.a = value, g, b, a
    def isValid(self): return True
class Bits:
    def __init__(self, raw): self.raw = raw
    def setsize(self, n): pass
    def asstring(self, n): return bytes(self.raw[:n])
class QImage:
    class Format: Format_ARGB32 = 5; Format_Grayscale8 = 24
    def __init__(self, *args):
        raw = args[0] if len(args) == 4 else None
        self.w, self.h, self.fmt = args[1:] if len(args) == 4 else args
        self.bpp = 1 if self.fmt == 24 else 4
        self.stride = (self.w * self.bpp + 3) // 4 * 4
        self.raw = bytearray(raw) if raw is not None else bytearray(self.stride * self.h)
    def copy(self): return QImage(bytes(self.raw), self.w, self.h, self.fmt)
    def constBits(self): return Bits(self.raw)
    def sizeInBytes(self): return len(self.raw)
    def bytesPerLine(self): return self.stride
    def width(self): return self.w
    def height(self): return self.h
    def fill(self, value): self.raw[:] = bytes(len(self.raw))
class QPoint:
    def __init__(self, x, y):
        if type(x) is not int or type(y) is not int: raise TypeError("QPoint expects ints")
        self.x, self.y = x, y
class QPointF:
    def __init__(self, x, y): self.x, self.y = float(x), float(y)
class QRectF:
    def __init__(self, x, y, w, h): self.x, self.y, self.w, self.h = x, y, w, h
class QPolygonF(list): pass
class QPen:
    def __init__(self, color, width=1): self.color, self.width = color, width
    def setCapStyle(self, value): pass
    def setJoinStyle(self, value): pass
class QBrush:
    def __init__(self, color): self.color = color
def inside(px, py, poly):
    hit = False
    for i in range(len(poly)):
        a, b = poly[i], poly[i - 1]
        if (a.y > py) != (b.y > py) and px < (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x: hit = not hit
    return hit
class QPainter:
    class RenderHint: Antialiasing = 1
    class CompositionMode: CompositionMode_DestinationOut = 6
    def __init__(self, image): self.image = image; self.pen = None
    def setRenderHint(self, *args): pass
    pen_widths = []
    def setPen(self, pen):
        self.pen = pen
        if isinstance(pen, QPen): QPainter.pen_widths.append(pen.width)
    def drawRect(self, r): pass
    def setBrush(self, brush): pass
    def setOpacity(self, value): pass
    def setCompositionMode(self, value): pass
    def end(self): pass
    def _fill(self, test):
        for y in range(self.image.h):
            for x in range(self.image.w):
                if test(x + 0.5, y + 0.5): self.image.raw[y * self.image.stride + x] = 255
    def drawEllipse(self, r):
        self._fill(lambda x, y: ((x - r.x - r.w / 2) / (r.w / 2)) ** 2 + ((y - r.y - r.h / 2) / (r.h / 2)) ** 2 <= 1)
    def drawPolygon(self, poly): self._fill(lambda x, y: inside(x, y, poly))
    def drawPoint(self, p):
        i = int(p.y) * self.image.stride + int(p.x) * 4; c = self.pen.color; self.image.raw[i:i + 4] = bytes([c.b, c.g, c.r, 255])
    def drawLine(self, a, b): self.drawPoint(a); self.drawPoint(b)

class Qt:
    class PenCapStyle: RoundCap = 32
    class PenJoinStyle: RoundJoin = 128
    class PenStyle: NoPen = 0
    class BrushStyle: NoBrush = 0
qtcore = types.ModuleType("PyQt6.QtCore")
qtcore.__dict__.update(Qt=Qt, QPoint=QPoint, QPointF=QPointF, QRectF=QRectF, QByteArray=bytes)
qtgui = types.ModuleType("PyQt6.QtGui")
qtgui.__dict__.update(QImage=QImage, QPainter=QPainter, QColor=Color, QPen=QPen, QBrush=QBrush, QPolygonF=QPolygonF)
pyqt6 = types.ModuleType("PyQt6"); pyqt6.QtCore = qtcore; pyqt6.QtGui = qtgui
sys.modules.update({"PyQt5": None, "PyQt6": pyqt6, "PyQt6.QtCore": qtcore, "PyQt6.QtGui": qtgui})

def square(rx, ry): return [(dx, dy) for dx in range(-rx, rx + 1) for dy in range(-ry, ry + 1)]
CANVAS = [(x, y) for x in range(SIZE) for y in range(SIZE)]
class Selection:
    feathered = []
    def __init__(self): self.px = {}
    def _box(self):
        if not self.px: return (0, 0, 0, 0)
        xs, ys = [p[0] for p in self.px], [p[1] for p in self.px]
        return (min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1)
    def x(self): return self._box()[0]
    def y(self): return self._box()[1]
    def width(self): return self._box()[2]
    def height(self): return self._box()[3]
    def _put(self, values): self.px = {p: v for p, v in values if v}
    def select(self, x, y, w, h, value): self._put(((i, j), value) for i in range(x, x + w) for j in range(y, y + h))
    def clear(self): self.px = {}
    def setPixelData(self, raw, x, y, w, h):
        assert len(raw) == w * h, "selection mask must be tightly packed"
        self._put(((x + i, y + j), raw[j * w + i]) for j in range(h) for i in range(w))
    def pixelData(self, x, y, w, h): return bytes(self.px.get((x + i, y + j), 0) for j in range(h) for i in range(w))
    def duplicate(self): copy = Selection(); copy.px = dict(self.px); return copy
    def invert(self): self._put((p, 255 - self.px.get(p, 0)) for p in CANVAS)
    def add(self, o): self._put((p, max(self.px.get(p, 0), o.px.get(p, 0))) for p in set(self.px) | set(o.px))
    def subtract(self, o): self._put((p, max(0, v - o.px.get(p, 0))) for p, v in list(self.px.items()))
    def intersect(self, o): self._put((p, min(v, o.px.get(p, 0))) for p, v in list(self.px.items()))
    def grow(self, rx, ry): self._put(((x, y), 255) for x, y in CANVAS if any((x + dx, y + dy) in self.px for dx, dy in square(rx, ry)))
    def shrink(self, rx, ry, edge_lock): self._put((p, 255) for p in list(self.px) if all((p[0] + dx, p[1] + dy) in self.px for dx, dy in square(rx, ry)))
    def feather(self, radius): Selection.feathered.append(radius)

class Node:
    def __init__(self, name="Paint"):
        self._name, self._opacity, self.ability, self.fail_paint = name, 255, "PAINT", False
        self.raw = bytearray(SIZE * SIZE * 4); self.lines = []; self.view = None
    def name(self): return self._name
    def type(self): return "paintlayer"
    def childNodes(self): return []
    def opacity(self): return self._opacity
    def setOpacity(self, value):
        if type(value) is not int or not 0 <= value <= 255: raise TypeError("setOpacity expects int 0..255")
        self._opacity = value
    def alphaLocked(self): return False
    # Krita exposes blendingMode/setBlendingMode only; there is no blendMode/setBlendMode.
    def blendingMode(self): return getattr(self, "_blend", "normal")
    def setBlendingMode(self, value): self._blend = value
    def pixelData(self, x, y, w, h): return bytes(self.raw)
    def setPixelData(self, raw, x, y, w, h): self.raw = bytearray(raw); return True
class Node6(Node):
    def paintAbility(self): return self.ability
    def paintLine(self, a, b, pressureOne=1.0, pressureTwo=1.0, strokeStyle="ForegroundColor"):
        assert isinstance(a, QPoint) and isinstance(b, QPoint)
        if self.fail_paint: raise RuntimeError("engine crashed")
        v = self.view
        self.lines.append((v.preset.name(), v.size, v.opacity, v.flow, v.color, v.eraser))
        if v.opacity > 0:
            for p in (a, b): self.raw[(p.y * SIZE + p.x) * 4 + 3] = 255

class Document:
    def __init__(self, node):
        self.node = node; self.w = self.h = SIZE; self.sel = None; self.calls = []
        self.root = types.SimpleNamespace(childNodes=lambda: [node])
    def width(self): return self.w
    def height(self): return self.h
    def colorModel(self): return "RGBA"
    def colorDepth(self): return "U8"
    def rootNode(self): return self.root
    def activeNode(self): return self.node
    def selection(self): return None if self.sel is None else self.sel.duplicate()
    def setSelection(self, sel): self.sel = None if sel is None else sel.duplicate()
    def refreshProjection(self): pass
    def waitForDone(self): self.calls.append("waitForDone")
    def crop(self, x, y, w, h): self.calls.append(("crop", x, y, w, h)); self.w, self.h = w, h
    def resizeImage(self, x, y, w, h): self.calls.append(("resizeImage", x, y, w, h)); self.w, self.h = w, h

class Resource:
    def __init__(self, name, filename): self._n, self._f = name, filename
    def name(self): return self._n
    def filename(self): return self._f
PRESETS = {"b) Basic-5 Size": Resource("b) Basic-5 Size", "b_basic.kpp"), "Ink-2 Fineliner": Resource("Ink-2 Fineliner", "ink2.kpp")}

class ManagedColor:
    def __init__(self, value): self.value = value
    @staticmethod
    def fromQColor(color): return ManagedColor((color.r, color.g, color.b))
class View:
    def __init__(self, doc):
        self.doc = doc; self.preset = PRESETS["b) Basic-5 Size"]; self.size, self.opacity, self.flow = 40.0, 0.7, 0.6
        self.color = ManagedColor((9, 9, 9)); self.eraser = True
    def document(self): return self.doc
    def canvas(self): return object()
    def currentBrushPreset(self): return self.preset
    def setCurrentBrushPreset(self, preset): self.preset = preset; self.size = 5.0
    def brushSize(self): return self.size
    def setBrushSize(self, v): self.size = v
    def paintingOpacity(self): return self.opacity
    def setPaintingOpacity(self, v): self.opacity = v
    def paintingFlow(self): return self.flow
    def setPaintingFlow(self, v): self.flow = v
    def foregroundColor(self): return self.color
    def setForeGroundColor(self, v): self.color = v
    def eraserMode(self): return self.eraser
    def setEraserMode(self, v): self.eraser = v
    def state(self): return (self.preset.name(), self.size, self.opacity, self.flow, self.color.value, self.eraser)
class Window:
    def __init__(self, views): self._views = views; self.active = views[0] if views else None; self.shown = []
    def views(self): return list(self._views)
    def activeView(self): return self.active
    def showView(self, view): self.shown.append(view); self.active = view

class Properties:
    def properties(self): return {"gamma": 1.0, "lightness": "0;1;0;1;0", "color": Color("#000000")}
class InfoObject:
    def __init__(self): self.props = {}
    def setProperty(self, key, value): self.props[key] = value
class Filter:
    configured = []
    def configuration(self): return Properties()
    def setConfiguration(self, config): Filter.configured.append(config.props)
    def apply(self, node, x, y, w, h): return True
class Krita:
    docs, window, filter_names = [], None, ["wave", "gaussian blur", "levels"]
    @classmethod
    def instance(cls): return cls()
    def documents(self): return list(Krita.docs)
    def activeDocument(self): return Krita.docs[-1]
    def activeWindow(self): return Krita.window
    def windows(self): return [Krita.window] if Krita.window else []
    def resources(self, kind): assert kind == "preset"; return dict(PRESETS)
    def filters(self): return list(Krita.filter_names)
    def filter(self, name): return Filter() if name in ("wave", "levels") else None

krita = types.ModuleType("krita")
krita.__dict__.update(Krita=Krita, Selection=Selection, ManagedColor=ManagedColor, InfoObject=InfoObject, Extension=object)
sys.modules["krita"] = krita
os.environ.pop("QT_QPA_PLATFORM", None); os.environ["OC_KRITA_EXPERIMENTAL_NATIVE_STROKE"] = "1"
import ops

def setup(node=None, with_view=True):
    node = node or Node6(); doc = Document(node); Krita.docs[:] = [doc]; ops._ACTIVE.clear()
    view = View(doc) if with_view else None; node.view = view
    Krita.window = Window([view] if view else [])
    return doc, node, view
def paint(**args): return ops.dispatch_op("doc_paint_ops", args)
def layer(**args): return ops.dispatch_op("doc_layer_ops", args)
def filt(**args): return ops.dispatch_op("doc_filter_color", args)
def expect_error(code, fn):
    try: fn()
    except ops.OpError as exc: assert exc.code == code, (exc.code, str(exc)); return str(exc)
    raise AssertionError("expected " + code)
`;

const contractScript = String.raw`
# Opacity: 0..1 public, 0..255 int in libkis; setter failures surface.
doc, node, view = setup()
layer(op="set_layer_props", layer="Paint", opacity=0.5)
assert node._opacity == 128 and ops.dispatch_op("doc_inspect", {})["layers"][0]["opacity"] == 0.502
for public, native in ((0, 0), (1, 255), (7, 255)):
    layer(op="set_layer_props", layer="Paint", opacity=public); assert node._opacity == native
def broken(value): raise TypeError("bad")
node.setOpacity = broken
expect_error("OP_FAILED", lambda: layer(op="set_layer_props", layer="Paint", opacity=0.3))

# Presets: dict resources, lowercase filename, real View setters.
doc, node, view = setup()
listed = paint(op="list_brush_presets")
assert listed["total"] == 2 and listed["presets"][0] == {"name": "b) Basic-5 Size", "fileName": "b_basic.kpp"}, listed
assert paint(op="list_brush_presets", query="ink2")["total"] == 1
paint(op="set_brush", name="Ink-2 Fineliner", size=12, opacity=0.4, flow=0.3)
assert view.state()[:4] == ("Ink-2 Fineliner", 12.0, 0.4, 0.3), view.state()
expect_error("BRUSH_NOT_FOUND", lambda: paint(op="set_brush", name="nope"))

# Selection on a fresh document, masks and combine modes.
doc, node, view = setup()
assert doc.selection() is None
expect_error("NO_SELECTION", lambda: paint(op="invert_selection"))
paint(op="set_selection", bounds={"x": 2, "y": 2, "width": 4, "height": 4})
assert doc.sel._box() == (2, 2, 4, 4)
paint(op="set_selection", ellipse={"x": 0, "y": 0, "width": 9, "height": 9})
assert (0, 0) not in doc.sel.px and doc.sel.px[(4, 4)] == 255 and doc.sel._box() == (0, 0, 9, 9)
paint(op="set_selection", points=[[0, 0], [8, 0], [0, 8]])
assert (1, 1) in doc.sel.px and (7, 7) not in doc.sel.px
def rect(x, y, w, h, mode="replace"): return paint(op="set_selection", bounds=[x, y, w, h], mode=mode)
rect(0, 0, 4, 4); rect(8, 8, 2, 2, "add"); assert len(doc.sel.px) == 20
rect(0, 0, 2, 4, "subtract"); assert len(doc.sel.px) == 12
rect(2, 0, 2, 2, "intersect"); assert len(doc.sel.px) == 4
before = dict(doc.sel.px)
expect_error("EMPTY_SELECTION", lambda: rect(12, 12, 2, 2, "intersect"))
assert doc.sel.px == before
paint(op="invert_selection"); assert len(doc.sel.px) == SIZE * SIZE - 4
rect(4, 4, 4, 4); paint(op="grow_selection", radius=2); assert doc.sel._box() == (2, 2, 8, 8)
paint(op="shrink_selection", radius=2); assert doc.sel._box() == (4, 4, 4, 4)
paint(op="feather_selection", radius=3); assert Selection.feathered == [3]
for radius in (0, 501, 1.5, None):
    expect_error("INVALID_ARGUMENT", lambda: paint(op="feather_selection", radius=radius))
expect_error("INVALID_ARGUMENT", lambda: rect(0, 0, 2, 2, "xor"))
paint(op="clear_selection"); assert doc.selection() is None

# Native strokes: view state is restored, pixels are verified after waitForDone.
doc, node, view = setup(); original = view.state()
result = paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[1.4, 1, 0.5], [6, 6]], color="#ff8000", size=9, opacity=0.8, flow=0.5)
assert result["engine"] == "native" and result["pixelsChanged"] is True and "warnings" not in result, result
assert node.lines == [("Ink-2 Fineliner", 9.0, 0.8, 0.5, node.lines[0][4], False)] and node.lines[0][4].value == (255, 128, 0)
assert view.state() == original and "waitForDone" in doc.calls
result = paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[1, 1]], opacity=0)
assert result["pixelsChanged"] is False and result["warnings"]
node.fail_paint = True
expect_error("OP_FAILED", lambda: paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[1, 1]], size=33))
assert view.state() == original, view.state()

# The target document's view is activated for painting, then the previous one is shown again.
doc, node, view = setup(); other = View(Document(Node6())); Krita.window = Window([other, view])
paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[2, 2]])
assert Krita.window.shown == [view, other]

# Gate: no paintLine (Krita 5.x), wrong paintAbility or no view; raster only on explicit fallback.
for make in (lambda: setup(Node()), lambda: setup(with_view=False)):
    doc, node, view = make()
    expect_error("NATIVE_STROKE_UNAVAILABLE", lambda: paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[1, 1]]))
    assert not any(node.raw)
    result = paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[1, 1]], fallback="raster")
    assert result["engine"] == "raster" and result["preset"] == "Ink-2 Fineliner" and result["fallbackReason"] and any(node.raw)
doc, node, view = setup(); node.ability = "MYPAINT_UNSUPPORTED"
assert "MYPAINT" in expect_error("NATIVE_STROKE_UNAVAILABLE", lambda: paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[1, 1]]))
assert paint(op="paint_stroke", points=[[1, 1]])["engine"] == "raster" and not node.lines

# Canvas ops.
doc, node, view = setup()
layer(op="crop_canvas", x=1, y=2, width=8, height=6); assert (doc.w, doc.h) == (8, 6) and ("crop", 1, 2, 8, 6) in doc.calls
layer(op="resize_canvas", x=-2, y=0, width=20, height=12); assert ("resizeImage", -2, 0, 20, 12) in doc.calls
for bad in ({"width": 16385, "height": 1}, {"width": 9000, "height": 9000}, {"width": 0, "height": 4}):
    expect_error("INVALID_ARGUMENT", lambda: layer(op="crop_canvas", x=0, y=0, **bad))

# Filter discovery.
assert filt(op="list_filters")["filters"] == [{"filter": "wave"}, {"filter": "gaussian blur", "op": "gaussian_blur"}, {"filter": "levels", "op": "levels"}]
described = filt(op="describe_filter", filter="levels")
assert described["filter"] == "levels" and described["properties"]["gamma"] == 1.0 and isinstance(described["properties"]["color"], str)
expect_error("INVALID_ARGUMENT", lambda: filt(op="describe_filter"))
expect_error("FILTER_UNAVAILABLE", lambda: filt(op="describe_filter", filter="sharpen"))
Krita.filter_names = []
assert {item["filter"] for item in filt(op="list_filters")["filters"]} == set(ops.FILTER_IDS.values())
`;

const describeAllowlistScript = String.raw`
setup()
for name in ("wave", "nope"):
    expect_error("UNSUPPORTED_OP", lambda: filt(op="describe_filter", filter=name))
for name in ("levels", "LEVELS"):
    assert filt(op="describe_filter", filter=name)["filter"] == "levels"
`;

const configDenylistScript = String.raw`
setup()
blocked = ("path", "filePath", "profile", "URI", "iconUrl", "outputDir", "inputMap", "workdir", "Folder")
filt(op="levels", nonDestructive=False, gamma=1.2, lightness="0;1", **{key: "/etc/passwd" for key in blocked})
assert Filter.configured == [{"gamma": 1.2, "lightness": "0;1"}], Filter.configured
`;

const penWidthScript = String.raw`
setup()
def pen(shape, **args):
    QPainter.pen_widths.clear()
    paint(op="paint_shape", shape=shape, stroke="#ff0000", points=[[1, 1], [8, 8]], **args)
    return QPainter.pen_widths
for shape in ("rect", "ellipse"):
    assert pen(shape, width=200) == [4.0], (shape, QPainter.pen_widths)
assert pen("rect", strokeWidth=6, width=200) == [6.0]
assert pen("ellipse", lineWidth=2) == [2.0]
assert pen("line", width=3) == [3.0]
assert pen("line") == [4.0]
`;

const blendModeScript = String.raw`
doc, node, view = setup()
result = layer(op="set_layer_props", layer="Paint", blendMode="multiply")
assert node.blendingMode() == "multiply", node.blendingMode()
assert result["layer"]["blendMode"] == "multiply", result
assert ops.dispatch_op("doc_inspect", {})["layers"][0]["blendMode"] == "multiply"
def broken(value): raise RuntimeError("blend boom")
node.setBlendingMode = broken
assert "blend boom" in expect_error("OP_FAILED", lambda: layer(op="set_layer_props", layer="Paint", blendMode="screen"))
`;

const filterLifetimeScript = String.raw`
import weakref
setup()
class Config:
    # Like the SIP wrappers: the configuration is unusable once its Filter wrapper is collected.
    def __init__(self, owner): self.owner = weakref.ref(owner)
    def properties(self): return {"gamma": 1.0} if self.owner() is not None else None
class Wrapper:
    def configuration(self): return Config(self)
Krita.filter = lambda self, name: Wrapper()
assert filt(op="describe_filter", filter="levels")["properties"] == {"gamma": 1.0}
def boom(self): raise RuntimeError("wrapped C/C++ object has been deleted")
for owner, method in ((Config, "properties"), (Wrapper, "configuration")):
    setattr(owner, method, boom)
    message = expect_error("FILTER_UNAVAILABLE", lambda: filt(op="describe_filter", filter="levels"))
    assert "has been deleted" in message and method in message, message
`;

const headlessStrokeScript = String.raw`
def gated(why="offscreen/minimal Qt platform"):
    stroke = {"op": "paint_stroke", "preset": "Ink-2 Fineliner", "points": [[1, 1]]}
    message = expect_error("NATIVE_STROKE_UNAVAILABLE", lambda: paint(**stroke))
    assert why in message and not node.lines and not any(node.raw), message
    result = paint(fallback="raster", **stroke)
    assert result["engine"] == "raster" and why in result["fallbackReason"] and not node.lines and any(node.raw)
for platform in ("offscreen", "minimal", " OffScreen "):
    os.environ["QT_QPA_PLATFORM"] = platform
    doc, node, view = setup(); gated()
os.environ["QT_QPA_PLATFORM"] = "xcb"
doc, node, view = setup()
assert paint(op="paint_stroke", preset="Ink-2 Fineliner", points=[[1, 1]])["engine"] == "native"
doc, node, view = setup(); view.canvas = lambda: None; gated()
for value in ("", "0", "true"):
    os.environ["OC_KRITA_EXPERIMENTAL_NATIVE_STROKE"] = value; doc, node, view = setup(); gated("disabled by default")
os.environ.pop("OC_KRITA_EXPERIMENTAL_NATIVE_STROKE"); doc, node, view = setup(); gated("disabled by default")
`;

describe("libkis contract (python)", () => {
  const python = findPython3();
  it.skipIf(!python).each([
    ["honours Krita 6 signatures for opacity, presets, selections, native strokes, canvas and filters", contractScript],
    ["limits describe_filter to allowlisted filters", describeAllowlistScript],
    ["drops path-like keys from filter configuration", configDenylistScript],
    ["does not use shape width as pen width except for lines", penWidthScript],
    ["persists the blend mode through setBlendingMode and reports setter failures", blendModeScript],
    ["keeps the Filter wrapper alive while reading its properties", filterLifetimeScript],
    ["never calls paintLine by default, under offscreen/minimal Qt or without a canvas", headlessStrokeScript],
  ])("%s", (_name, body) => {
    const result = spawnSync(python!, ["-B", "-"], {
      input: `${libkisFakes}\n${body}\nprint("LIBKIS_CONTRACT_OK")\n`, encoding: "utf8", timeout: 20000,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: makeTempDir(), OC_KRITA_PLUGIN_DIR: pluginDir },
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain("LIBKIS_CONTRACT_OK");
  }, 25000);
});

function harness() {
  const workspaceRoot = makeTempDir(), calls: Array<{ op: string; args: Record<string, any> }> = [];
  writeFileSync(path.join(workspaceRoot, "art.kra"), "kra-bytes");
  const status = { installed: true, enabledInKritaRc: true, running: true } as KritaBridgeStatus;
  const bridgeClient: OcKritaBridgeClient = {
    status: async () => status, install: async () => status, uninstall: async () => status,
    call: async (op, args) => { calls.push({ op, args }); return { ok: true, data: {} }; },
  };
  const { server, runtime } = createOcKritaServer({ workspaceRoot, bridgeClient });
  const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return (response as { result: ToolResult }).result;
  };
  const open = async (): Promise<string> => JSON.parse(((await call("doc_open", { path: "art.kra" })).content[0] as { text: string }).text).docId;
  return { calls, runtime, call, open };
}

describe("libkis contract (MCP layer)", () => {
  it("describes filters without taking a snapshot", async () => {
    const { calls, runtime, call, open } = harness(), docId = await open();
    expect((await call("doc_filter_color", { docId, op: "describe_filter", filter: "wave" })).isError).toBeFalsy();
    expect(calls.at(-1)).toMatchObject({ op: "doc_filter_color", args: { op: "describe_filter", filter: "wave" } });
    expect(runtime.store.listSnapshots(docId)).toHaveLength(0);
  });
  it("accepts a stroke color for paint_shape and keeps stroke points validated for strokes", async () => {
    const { calls, call, open } = harness(), docId = await open();
    const shape = { docId, op: "paint_shape", shape: "rect", x: 1, y: 1, width: 8, height: 8 };
    expect((await call("doc_paint_ops", { ...shape, stroke: "#ff0000" })).isError).toBeFalsy();
    expect(calls.find((item) => item.op === "doc_paint_ops")!.args.stroke).toBe("#ff0000");
    const before = calls.length;
    for (const op of ["paint_stroke", "erase_stroke"]) {
      expect((await call("doc_paint_ops", { docId, op, stroke: "#ff0000" })).isError).toBe(true);
    }
    expect((await call("doc_paint_ops", { ...shape, stroke: [[1, 1]] })).isError).toBe(true);
    expect(calls).toHaveLength(before);
  });
  it("preserves ellipse and mode, and rejects bad selection, stroke and canvas arguments before the bridge", async () => {
    const { calls, call, open } = harness(), docId = await open();
    const ellipse = { x: 1, y: 2, width: 8, height: 6 };
    await call("doc_paint_ops", { docId, op: "set_selection", ellipse, mode: "add" });
    const sent = calls.find((item) => item.op === "doc_paint_ops")!.args;
    expect(sent).toMatchObject({ ellipse, mode: "add" });
    expect(sent.bounds).toBeUndefined();
    const before = calls.length;
    for (const args of [{ op: "set_selection", ellipse, mode: "xor" }, { op: "feather_selection", radius: 501 }, { op: "grow_selection" }, { op: "paint_stroke", points: [[1, 1]], fallback: "nope" }]) {
      expect((await call("doc_paint_ops", { docId, ...args })).isError).toBe(true);
    }
    for (const size of [{ width: 16385, height: 10 }, { width: 9000, height: 9000 }, { width: 10 }]) {
      expect((await call("doc_layer_ops", { docId, op: "resize_canvas", x: 0, y: 0, ...size })).isError).toBe(true);
    }
    expect(calls).toHaveLength(before);
  });
});
