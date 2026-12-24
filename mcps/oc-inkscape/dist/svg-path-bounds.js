class PathScanner {
    text;
    index = 0;
    constructor(text) {
        this.text = text;
    }
    skipSeparators() {
        while (this.index < this.text.length && /[\s,]/.test(this.text[this.index]))
            this.index += 1;
    }
    peek() {
        this.skipSeparators();
        return this.text[this.index];
    }
    next() {
        this.skipSeparators();
        const ch = this.text[this.index] ?? "";
        this.index += 1;
        return ch;
    }
    readNumber() {
        this.skipSeparators();
        const match = /^[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/.exec(this.text.slice(this.index));
        if (!match)
            return null;
        this.index += match[0].length;
        const value = Number(match[0]);
        return Number.isFinite(value) ? value : null;
    }
    readFlag() {
        this.skipSeparators();
        const ch = this.text[this.index];
        if (ch !== "0" && ch !== "1")
            return null;
        this.index += 1;
        return ch === "1" ? 1 : 0;
    }
}
function createBounds() {
    return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}
function addPoint(bounds, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y))
        return;
    if (x < bounds.minX)
        bounds.minX = x;
    if (y < bounds.minY)
        bounds.minY = y;
    if (x > bounds.maxX)
        bounds.maxX = x;
    if (y > bounds.maxY)
        bounds.maxY = y;
}
function cleanCoordinate(value) { return Math.round(value * 1e9) / 1e9; }
function boundsBox(bounds) {
    if (!Number.isFinite(bounds.minX) || !Number.isFinite(bounds.minY))
        return null;
    const x = cleanCoordinate(bounds.minX), y = cleanCoordinate(bounds.minY);
    return { x, y, width: Math.max(0, cleanCoordinate(bounds.maxX - bounds.minX)), height: Math.max(0, cleanCoordinate(bounds.maxY - bounds.minY)) };
}
function cubicPoint(p0, p1, p2, p3, t) {
    const u = 1 - t;
    return {
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
}
function quadraticPoint(p0, p1, p2, t) {
    const u = 1 - t;
    return {
        x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
        y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
    };
}
function derivativeRoots(a, b, c) {
    if (Math.abs(a) < 1e-12) {
        if (Math.abs(b) < 1e-12)
            return [];
        const t = -c / b;
        return t > 0 && t < 1 ? [t] : [];
    }
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0)
        return [];
    const root = Math.sqrt(discriminant);
    return [(-b + root) / (2 * a), (-b - root) / (2 * a)].filter((t) => t > 0 && t < 1);
}
function addCubic(bounds, p0, p1, p2, p3) {
    addPoint(bounds, p0.x, p0.y);
    addPoint(bounds, p3.x, p3.y);
    const roots = new Set([
        ...derivativeRoots(p3.x - 3 * p2.x + 3 * p1.x - p0.x, 2 * (p2.x - 2 * p1.x + p0.x), p1.x - p0.x),
        ...derivativeRoots(p3.y - 3 * p2.y + 3 * p1.y - p0.y, 2 * (p2.y - 2 * p1.y + p0.y), p1.y - p0.y),
    ]);
    for (const t of roots) {
        const pt = cubicPoint(p0, p1, p2, p3, t);
        addPoint(bounds, pt.x, pt.y);
    }
}
function addQuadratic(bounds, p0, p1, p2) {
    addPoint(bounds, p0.x, p0.y);
    addPoint(bounds, p2.x, p2.y);
    const roots = new Set([
        ...derivativeRoots(0, 2 * (p0.x - 2 * p1.x + p2.x), 2 * (p1.x - p0.x)),
        ...derivativeRoots(0, 2 * (p0.y - 2 * p1.y + p2.y), 2 * (p1.y - p0.y)),
    ]);
    for (const t of roots) {
        const pt = quadraticPoint(p0, p1, p2, t);
        addPoint(bounds, pt.x, pt.y);
    }
}
function addArc(bounds, p0, rxIn, ryIn, rotationDeg, largeArc, sweep, p1) {
    if (rxIn === 0 || ryIn === 0 || (p0.x === p1.x && p0.y === p1.y)) {
        addPoint(bounds, p1.x, p1.y);
        return;
    }
    let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
    const phi = (rotationDeg * Math.PI) / 180, cosPhi = Math.cos(phi), sinPhi = Math.sin(phi);
    const dx = (p0.x - p1.x) / 2, dy = (p0.y - p1.y) / 2;
    const x1p = cosPhi * dx + sinPhi * dy, y1p = -sinPhi * dx + cosPhi * dy;
    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
        const scale = Math.sqrt(lambda);
        rx *= scale;
        ry *= scale;
    }
    const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    const coefficient = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator));
    const cxp = coefficient * ((rx * y1p) / ry), cyp = coefficient * (-(ry * x1p) / rx);
    const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) / 2, cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) / 2;
    const ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry, vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry;
    const angle = (ax, ay, bx, by) => {
        const dot = ax * bx + ay * by, magnitude = Math.hypot(ax, ay) * Math.hypot(bx, by);
        const cosine = magnitude === 0 ? 1 : Math.max(-1, Math.min(1, dot / magnitude));
        return (ax * by - ay * bx < 0 ? -1 : 1) * Math.acos(cosine);
    };
    const theta1 = angle(1, 0, ux, uy), deltaRaw = angle(ux, uy, vx, vy);
    let delta = deltaRaw;
    if (sweep === 0 && delta > 0)
        delta -= Math.PI * 2;
    if (sweep === 1 && delta < 0)
        delta += Math.PI * 2;
    const pointAt = (theta) => ({
        x: cx + rx * cosPhi * Math.cos(theta) - ry * sinPhi * Math.sin(theta),
        y: cy + rx * sinPhi * Math.cos(theta) + ry * cosPhi * Math.sin(theta),
    });
    addPoint(bounds, p0.x, p0.y);
    addPoint(bounds, p1.x, p1.y);
    const inSweep = (theta) => {
        const twoPi = Math.PI * 2;
        let diff = (theta - theta1) % twoPi;
        if (diff < 0)
            diff += twoPi;
        return delta >= 0 ? diff <= delta + 1e-9 : diff - twoPi >= delta - 1e-9;
    };
    const xBase = Math.atan2(-ry * sinPhi, rx * cosPhi), yBase = Math.atan2(ry * cosPhi, rx * sinPhi);
    for (const base of [xBase, yBase]) {
        for (let k = -2; k <= 2; k += 1) {
            const theta = base + k * Math.PI;
            if (inSweep(theta)) {
                const pt = pointAt(theta);
                addPoint(bounds, pt.x, pt.y);
            }
        }
    }
}
/** Compute an analytical bounding box for SVG path data (`d`) across all commands. */
export function computePathBounds(d) {
    if (typeof d !== "string" || d.trim() === "")
        return null;
    const scanner = new PathScanner(d), bounds = createBounds();
    let current = { x: 0, y: 0 }, subpathStart = { x: 0, y: 0 };
    let lastCubicControl = null, lastQuadControl = null;
    let previousCommand = "", command = "";
    const movedTo = (x, y) => {
        current = { x, y };
        subpathStart = { x, y };
        addPoint(bounds, x, y);
    };
    const lineTo = (x, y) => { current = { x, y }; addPoint(bounds, x, y); };
    const relativePoint = (x, y) => (command === command.toLowerCase() ? { x: current.x + x, y: current.y + y } : { x, y });
    while (true) {
        const ch = scanner.peek();
        if (ch === undefined)
            break;
        if (/[A-Za-z]/.test(ch)) {
            command = scanner.next();
            if (command === "Z" || command === "z") {
                addPoint(bounds, subpathStart.x, subpathStart.y);
                current = { ...subpathStart };
                lastCubicControl = null;
                lastQuadControl = null;
                previousCommand = command;
                command = "";
                continue;
            }
            if (!/[MmLlHhVvCcSsQqTtAa]/.test(command))
                break;
        }
        else if (!command)
            break;
        const relative = command === command.toLowerCase(), code = command.toUpperCase();
        const n = () => scanner.readNumber();
        if (code === "M") {
            const x = n(), y = n();
            if (x === null || y === null)
                break;
            const target = relative ? { x: current.x + x, y: current.y + y } : { x, y };
            movedTo(target.x, target.y);
            lastCubicControl = null;
            lastQuadControl = null;
            previousCommand = command;
            command = relative ? "l" : "L";
        }
        else if (code === "L") {
            const x = n(), y = n();
            if (x === null || y === null)
                break;
            const target = relativePoint(x, y);
            lineTo(target.x, target.y);
            lastCubicControl = null;
            lastQuadControl = null;
            previousCommand = command;
        }
        else if (code === "H") {
            const x = n();
            if (x === null)
                break;
            lineTo(relative ? current.x + x : x, current.y);
            lastCubicControl = null;
            lastQuadControl = null;
            previousCommand = command;
        }
        else if (code === "V") {
            const y = n();
            if (y === null)
                break;
            lineTo(current.x, relative ? current.y + y : y);
            lastCubicControl = null;
            lastQuadControl = null;
            previousCommand = command;
        }
        else if (code === "C") {
            const vals = [n(), n(), n(), n(), n(), n()];
            if (vals.some((value) => value === null))
                break;
            const [x1, y1, x2, y2, x, y] = vals.map((value) => value);
            const p1 = relativePoint(x1, y1), p2 = relativePoint(x2, y2), end = relativePoint(x, y);
            addCubic(bounds, current, p1, p2, end);
            current = end;
            lastCubicControl = p2;
            lastQuadControl = null;
            previousCommand = command;
        }
        else if (code === "S") {
            const vals = [n(), n(), n(), n()];
            if (vals.some((value) => value === null))
                break;
            const [x2, y2, x, y] = vals.map((value) => value);
            const reflected = /[CcSs]/.test(previousCommand) && lastCubicControl
                ? { x: 2 * current.x - lastCubicControl.x, y: 2 * current.y - lastCubicControl.y }
                : { ...current };
            const p2 = relativePoint(x2, y2), end = relativePoint(x, y);
            addCubic(bounds, current, reflected, p2, end);
            current = end;
            lastCubicControl = p2;
            lastQuadControl = null;
            previousCommand = command;
        }
        else if (code === "Q") {
            const vals = [n(), n(), n(), n()];
            if (vals.some((value) => value === null))
                break;
            const [x1, y1, x, y] = vals.map((value) => value);
            const p1 = relativePoint(x1, y1), end = relativePoint(x, y);
            addQuadratic(bounds, current, p1, end);
            current = end;
            lastQuadControl = p1;
            lastCubicControl = null;
            previousCommand = command;
        }
        else if (code === "T") {
            const x = n(), y = n();
            if (x === null || y === null)
                break;
            const reflected = /[QqTt]/.test(previousCommand) && lastQuadControl
                ? { x: 2 * current.x - lastQuadControl.x, y: 2 * current.y - lastQuadControl.y }
                : { ...current };
            const end = relativePoint(x, y);
            addQuadratic(bounds, current, reflected, end);
            current = end;
            lastQuadControl = reflected;
            lastCubicControl = null;
            previousCommand = command;
        }
        else if (code === "A") {
            const rx = n(), ry = n(), rotation = n(), large = scanner.readFlag(), sweep = scanner.readFlag(), x = n(), y = n();
            if (rx === null || ry === null || rotation === null || large === null || sweep === null || x === null || y === null)
                break;
            const end = relativePoint(x, y);
            addArc(bounds, current, rx, ry, rotation, large, sweep, end);
            current = end;
            lastCubicControl = null;
            lastQuadControl = null;
            previousCommand = command;
        }
        else
            break;
    }
    return boundsBox(bounds);
}
/** Compute the bounding box of a polyline/polygon `points` value or point array. */
export function computePointsBounds(points) {
    if (!points)
        return null;
    const list = typeof points === "string"
        ? (points.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []).map(Number).reduce((out, value, index, source) => {
            if (index % 2 === 0 && index + 1 < source.length)
                out.push({ x: value, y: source[index + 1] });
            return out;
        }, [])
        : points;
    if (list.length === 0)
        return null;
    const bounds = createBounds();
    for (const point of list)
        addPoint(bounds, point.x, point.y);
    return boundsBox(bounds);
}
//# sourceMappingURL=svg-path-bounds.js.map