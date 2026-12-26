/**
 * Unit conversion and status checks for tone/color grading in the static oc-gimp script.
 * Emitted before GIMP_PYTHON_OPS; names defined there are only resolved at call time.
 */
export const GIMP_PYTHON_GRADE = String.raw `
def _require(result, label="GIMP drawable operation"):
    # libgimp reports failure by returning False rather than raising.
    if result is False:
        raise RuntimeError(label + " returned False")
    return result


def _clamp(value, low, high):
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Grade values must be finite numbers")
    return max(low, min(high, number))


def _unit_tone(value):
    number = float(value)
    return max(-1.0, min(1.0, number / 100.0 if abs(number) > 1.0 else number))


def _signed(value, full_scale):
    return _clamp(float(value) / full_scale, -1.0, 1.0)


def _levels_values(op):
    # Points accept 0..1 or 0..255 and are returned in 0..1.
    def point(key, default):
        value = float(_safe(lambda: float(op.get(key, default)), default))
        return _clamp(value / 255.0 if abs(value) > 1.0 else value, 0.0, 1.0)

    gamma = _clamp(_safe(lambda: float(op.get("gamma", 1.0)), 1.0), 0.1, 10.0)
    return point("lowInput", 0.0), point("highInput", 1.0), gamma, point("lowOutput", 0.0), point("highOutput", 1.0)


def _levels_spec(op):
    # gegl:levels has no gamma, so a gamma curve needs gimp:levels.
    low_in, high_in, gamma, low_out, high_out = _levels_values(op)
    if gamma == 1.0:
        return "gegl:levels", {"in-low": low_in, "in-high": high_in, "out-low": low_out, "out-high": high_out}
    return "gimp:levels", {"low-input": low_in, "high-input": high_in, "gamma": gamma, "low-output": low_out, "high-output": high_out}


def _add_levels_filter(drawable, name, spec, merge=False):
    # Trusted path: keys come only from _levels_spec, so gimp:levels may use the
    # *-input/*-output names that user-supplied filter props are forbidden to set.
    operation, props = spec
    return _attach_filter(drawable, operation, name or operation, props, merge)


def _prop_applied(cfg, prop, value):
    # GObject ignores out-of-range values with only a warning, so read numbers back.
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return True
    actual = _safe(lambda: cfg.get_property(prop), None)
    return not isinstance(actual, (int, float)) or abs(float(actual) - float(value)) <= 1e-4
`;
//# sourceMappingURL=gimp-python-grade.js.map