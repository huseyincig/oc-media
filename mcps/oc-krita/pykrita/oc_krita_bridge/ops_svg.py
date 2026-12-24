"""SVG font-family extraction and sanitization helpers for oc_krita_bridge."""
import html, re

try:
    from .ops_errors import OpError
except Exception:
    from ops_errors import OpError

MAX_SVG_DATA_CHARS = 2 * 1024 * 1024
_FONT_FAMILY_RE = re.compile(r"font-family\s*[:=]\s*(?:\"([^\"]*)\"|'([^']*)'|([^;\"'<>]+))", re.IGNORECASE)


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
    text = html.unescape(str(value or "")).strip()
    if text.startswith("#"):
        return len(text) > 1
    if len(text) > MAX_SVG_DATA_CHARS:
        return False
    lower = text.lower()
    if not lower.startswith("data:image/"):
        return False
    return not lower.startswith("data:image/svg+xml")


_SVG_ATTR_RE = re.compile(r'''(\s+)([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))''')


def _strip_unsafe_refs(svg):
    def repl(match):
        name = match.group(2).lower()
        if name == "href" or name.endswith(":href") or name == "src":
            value = match.group(3) if match.group(3) is not None else match.group(4) if match.group(4) is not None else match.group(5)
            if not _is_allowed_svg_ref(value or ""):
                return ""
        return match.group(0)
    return _SVG_ATTR_RE.sub(repl, svg)


def sanitize_svg(svg):
    if not isinstance(svg, str):
        raise OpError("SVG markup must be a string.", "INVALID_ARGUMENT")
    out = re.sub(r"<!\s*(?:DOCTYPE|ENTITY)\b(?:[^\[\]>]|\[[\s\S]*?\])*>", "", svg, flags=re.IGNORECASE)
    for tag in ("script", "foreignObject", "iframe", "object", "embed"):
        paired = re.compile(r"<\s*%s\b[^>]*>[\s\S]*?<\s*/\s*%s\s*>" % (tag, tag), re.IGNORECASE)
        for _ in range(8):
            nxt = paired.sub("", out)
            if nxt == out:
                break
            out = nxt
        out = re.sub(r"<\s*/?\s*%s\b[^>]*>" % tag, "", out, flags=re.IGNORECASE)
    out = re.sub(r"\s+on[a-zA-Z0-9_:-]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", "", out, flags=re.IGNORECASE)
    out = re.sub(r"(?:j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t|v\s*b\s*s\s*c\s*r\s*i\s*p\s*t|f\s*i\s*l\s*e)\s*:", "", out, flags=re.IGNORECASE)
    out = _strip_unsafe_refs(out)
    return re.sub(
        r"(<\s*style\b[^>]*>)([\s\S]*?)(<\s*/\s*style\s*>)",
        lambda m: m.group(1) + re.sub(r"url\s*\([^)]*\)", "none", m.group(2), flags=re.IGNORECASE) + m.group(3),
        out, flags=re.IGNORECASE,
    )
