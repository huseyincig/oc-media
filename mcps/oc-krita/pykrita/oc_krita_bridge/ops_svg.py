"""SVG font-family extraction and sanitization helpers for oc_krita_bridge."""
import html, re
import xml.etree.ElementTree as ET

try:
    from .ops_errors import OpError
except Exception:
    from ops_errors import OpError

MAX_SVG_DATA_CHARS = 2 * 1024 * 1024
MAX_SVG_DEPTH = 512
_FONT_FAMILY_RE = re.compile(r"font-family\s*[:=]\s*(?:\"([^\"]*)\"|'([^']*)'|([^;\"'<>]+))", re.IGNORECASE)

_SVG_NS = "http://www.w3.org/2000/svg"
_XML_NS = "http://www.w3.org/XML/1998/namespace"
ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
ET.register_namespace("krita", "http://krita.org/namespaces/svg/krita")
ET.register_namespace("sodipodi", "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd")

_ALLOWED_ELEMENTS = frozenset("""
svg g defs symbol use switch a title desc metadata style path rect circle ellipse line polyline polygon image
text tspan textPath tref linearGradient radialGradient meshgradient meshrow meshpatch stop pattern marker
clipPath mask filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting
feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage
feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence
""".split())
_URL_ATTRS = frozenset(("href", "src", "data", "action"))
_PRESENTATION_ATTRS = frozenset(("fill", "stroke", "filter", "clip-path", "mask", "marker", "marker-start", "marker-mid", "marker-end", "cursor"))
_SCHEME_RE = re.compile(r"(?:javascript|vbscript|file):", re.IGNORECASE)
_SCHEME_TEXT_RE = re.compile(r"(?:j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t|v\s*b\s*s\s*c\s*r\s*i\s*p\s*t|f\s*i\s*l\s*e)\s*:", re.IGNORECASE)
_CSS_URL_RE = re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)""", re.IGNORECASE)
# CSS image functions accept bare string URLs, bypassing the url(...) checks (vendor prefixes included).
_CSS_IMAGE_FUNCTION_RE = re.compile(r"(?:image-set|image|cross-fade|element)\(", re.IGNORECASE)
_CSS_VALUE_ATTRS = _PRESENTATION_ATTRS | frozenset(("mask-image", "from", "to", "by", "values"))


def extract_svg_families(svg):
    families = []
    for match in _FONT_FAMILY_RE.finditer(str(svg or "")):
        raw = next((group for group in match.groups() if group is not None), "")
        for part in html.unescape(raw).split(","):
            family = part.strip().strip("\"'").strip()
            if family and family not in families:
                families.append(family)
    return families


def _is_allowed_svg_ref(value):
    text = str(value or "").strip()
    if text.startswith("#"):
        return len(text) > 1
    if len(text) > MAX_SVG_DATA_CHARS:
        return False
    lower = text.lower()
    if not lower.startswith("data:image/"):
        return False
    return not lower.startswith("data:image/svg+xml")


def _split_name(name):
    if name.startswith("{"):
        namespace, local = name[1:].split("}", 1)
        return namespace, local
    return "", name


def _sanitize_css(css):
    css = _SCHEME_TEXT_RE.sub("", css)
    if "\\" in css:
        return ""
    css = re.sub(r"@import\b[^;}]*(?:;|$)", "", css, flags=re.IGNORECASE)
    css = _CSS_URL_RE.sub("none", css)
    if _CSS_IMAGE_FUNCTION_RE.search(css):
        return ""
    return "" if re.search(r"url\s*\(|@import", css, re.IGNORECASE) else css


def _has_unsafe_css_url(value):
    def repl(match):
        target = next((group for group in match.groups() if group is not None), "")
        return "" if _is_allowed_svg_ref(target) else "url("
    return re.search(r"url\s*\(", _CSS_URL_RE.sub(repl, value), re.IGNORECASE) is not None


def _sanitize_attributes(element):
    for name, value in list(element.attrib.items()):
        namespace, local = _split_name(name)
        local = local.lower()
        compact = re.sub(r"[\x00-\x20\x7f]+", "", value)
        if local.startswith("on") or (namespace == _XML_NS and local == "base") or _SCHEME_RE.search(compact):
            del element.attrib[name]
        elif local in _URL_ATTRS:
            if not _is_allowed_svg_ref(value):
                del element.attrib[name]
        elif local == "style":
            element.set(name, _sanitize_css(value))
        elif ((local in _PRESENTATION_ATTRS and "\\" in value)
              or (local in _CSS_VALUE_ATTRS and _CSS_IMAGE_FUNCTION_RE.search(value))
              or _has_unsafe_css_url(value)):
            del element.attrib[name]


def _is_allowed_element(element):
    namespace, local = _split_name(element.tag)
    return namespace in ("", _SVG_NS) and local in _ALLOWED_ELEMENTS


def _sanitize_element(element, depth=0):
    if depth > MAX_SVG_DEPTH:
        raise OpError("SVG nesting is too deep.", "INVALID_ARGUMENT")
    element.tag = _split_name(element.tag)[1]
    _sanitize_attributes(element)
    if element.tag == "style":
        element.text = _sanitize_css("".join(element.itertext()))
        del element[:]
        return
    previous = None
    for child in list(element):
        if _is_allowed_element(child):
            _sanitize_element(child, depth + 1)
            previous = child
            continue
        # Text following a removed element still belongs to the parent.
        if child.tail:
            if previous is None:
                element.text = (element.text or "") + child.tail
            else:
                previous.tail = (previous.tail or "") + child.tail
        element.remove(child)


def sanitize_svg(svg):
    """Parse the SVG, apply the element/attribute policy and serialize the resulting tree."""
    if not isinstance(svg, str):
        raise OpError("SVG markup must be a string.", "INVALID_ARGUMENT")
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)", svg, re.IGNORECASE):
        raise OpError("DOCTYPE and ENTITY declarations are not allowed.", "INVALID_ARGUMENT")
    try:
        root = ET.fromstring(svg.strip())
    except (ET.ParseError, ValueError) as exc:
        raise OpError("SVG markup is not well-formed XML: %s" % exc, "INVALID_ARGUMENT")
    if not _is_allowed_element(root):
        return ""
    namespaced = _split_name(root.tag)[0] == _SVG_NS
    _sanitize_element(root)
    if namespaced:
        root.set("xmlns", _SVG_NS)
    return ET.tostring(root, encoding="unicode")
