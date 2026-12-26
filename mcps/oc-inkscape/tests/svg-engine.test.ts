import { describe, expect, it } from "vitest";
import { assertSafeAttribute, createElement, findById, formatStyle, getEffectiveStyle, insertChild, parseStyle, parseSvg, pruneUnusedDefs, queryNodes, serializeSvg, setStyleProp } from "../src/svg-xml";
import {
  applyFilterToNode, applyLpeToElement, applyMarkerToNode, buildSpiralPath, buildStarPoints, createClipPath,
  createDocumentSvg, createFilter, createGradient, createLinearGradient, createLine, createMarker, createMask,
  createPattern, createRect, createSpiral, createStar, createText, createTextOnPath, createUse, createUseNode, getCanvasPreset, resolveLineHeight,
} from "../src/svg-builders";
import { applyAlignDistribute, applyEditBatch } from "../src/svg-edit";
import { auditSvgDocument, computeContrastRatio, extractDocumentSummary } from "../src/svg-audit";
import type { BoundingBox, EditOp } from "../src/types";
const box = (x: number, y: number, width: number, height: number): BoundingBox => { const user = { x, y, width, height }; return { user, px: { ...user } }; };
const baseSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><defs/><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"/></svg>`;
describe("svg-xml", () => {
  it("preserves namespace prefixes across parse and serialize", () => {
    const xml = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"><defs><inkscape:path-effect id="pe" effect="roughen" is_visible="true"/></defs><g id="layer-1" inkscape:groupmode="layer" inkscape:label="01-background" sodipodi:insensitive="true"><use id="u" xlink:href="#shape"/></g></svg>`;
    const root = parseSvg(xml), layer = findById(root, "layer-1")!;
    expect(layer.attrs).toMatchObject({ "inkscape:groupmode": "layer", "inkscape:label": "01-background", "sodipodi:insensitive": "true" });
    expect(findById(root, "u")?.attrs["xlink:href"]).toBe("#shape");
    expect(findById(root, "pe")?.name).toBe("inkscape:path-effect");
    const serialized = serializeSvg(root);
    expect(serialized).toContain('inkscape:groupmode="layer"'); expect(serialized).toContain('sodipodi:insensitive="true"');
    expect(serialized).toContain('xlink:href="#shape"'); expect(serialized).toContain('<inkscape:path-effect id="pe" effect="roughen" is_visible="true"/>');
    expect(serializeSvg(parseSvg(serialized))).toBe(serialized);
  });
  it("rejects XXE, scripts, javascript URLs, event handlers and malformed markup", () => {
    expect(() => parseSvg(`<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg/>`)).toThrow(/DOCTYPE and ENTITY/);
    expect(() => parseSvg(`<svg><script>alert(1)</script></svg>`)).toThrow(/script/);
    expect(() => parseSvg(`<svg><a href="javascript:alert(1)"/></svg>`)).toThrow(/javascript:/);
    expect(() => parseSvg(`<svg><rect onclick="steal()"/></svg>`)).toThrow(/event handler/i);
    expect(() => assertSafeAttribute("onload", "evil()")).toThrow(/event handler/i);
    expect(() => createElement("rect", { href: "javascript:alert(1)" })).toThrow(/javascript: URL rejected/);
    expect(() => parseSvg(`<svg><g></svg>`)).toThrow(/Mismatched closing tag/);
    expect(() => parseSvg(`<svg><g>`)).toThrow(/Unclosed XML element/);
    expect(() => parseSvg("   ")).toThrow(/empty/);
    expect(() => parseSvg(`<svg><rect fill="&unknown;"/></svg>`)).toThrow(/Unsupported XML entity/);
  });
  it("resolves style precedence, presentation fallback and style mutation", () => {
    const node = createElement("rect", { fill: "#111111", stroke: "#222222", style: "fill: #ff0000; stroke-width: 4px;" });
    expect(getEffectiveStyle(node, "fill")).toBe("#ff0000"); expect(getEffectiveStyle(node, "FILL")).toBe("#ff0000");
    expect(getEffectiveStyle(node, "stroke")).toBe("#222222"); expect(getEffectiveStyle(node, "stroke-width")).toBe("4px");
    expect(getEffectiveStyle(node, "opacity")).toBeUndefined();
    setStyleProp(node, "fill", "#00ff00"); setStyleProp(node, "stroke-width", null);
    expect(parseStyle(node.attrs.style)).toEqual({ fill: "#00ff00" });
    node.attrs.style = "fill: ; stroke: #333333";
    expect(getEffectiveStyle(node, "fill")).toBe("#111111"); expect(getEffectiveStyle(node, "stroke")).toBe("#333333");
    expect(parseStyle("Fill: red; bad; : x; empty: ;")).toEqual({ fill: "red" });
    expect(formatStyle({ fill: "red", stroke: "", opacity: 0 })).toBe("fill: red; opacity: 0");
  });
  it("queries nodes by id, class, tag and layer selector", () => {
    const root = parseSvg(`<svg viewBox="0 0 100 100"><g id="bg" inkscape:groupmode="layer" inkscape:label="01-background"><rect id="r1" class="card primary"/><rect id="r2" class="card"/></g><g id="art" inkscape:groupmode="layer" inkscape:label="02-artwork"><circle id="c1" class="card primary"/><use id="u1" xlink:href="#r1"/></g></svg>`);
    expect(queryNodes(root, "#r1").map((node) => node.attrs.id)).toEqual(["r1"]);
    expect(queryNodes(root, ".card").map((node) => node.attrs.id)).toEqual(["r1", "r2", "c1"]);
    expect(queryNodes(root, ".card.primary").map((node) => node.attrs.id)).toEqual(["r1", "c1"]);
    expect(queryNodes(root, "rect").map((node) => node.attrs.id)).toEqual(["r1", "r2"]);
    expect(queryNodes(root, "layer").map((node) => node.attrs.id)).toEqual(["bg", "art"]);
    expect(queryNodes(root, "#r1, circle").map((node) => node.attrs.id)).toEqual(["r1", "c1"]);
  });
  it("inserts children before a sibling id and moves existing nodes", () => {
    const parent = createElement("g", { id: "p" }, [createElement("rect", { id: "a" }), createElement("rect", { id: "c" })]);
    const inserted = createElement("rect", { id: "b" });
    insertChild(parent, inserted, "c");
    expect(parent.children.map((node) => node.attrs.id)).toEqual(["a", "b", "c"]); expect(inserted.parent).toBe(parent);
    const other = createElement("g", { id: "other" }); insertChild(other, inserted);
    expect(other.children.map((node) => node.attrs.id)).toEqual(["b"]);
    expect(parent.children.map((node) => node.attrs.id)).toEqual(["a", "c"]); expect(inserted.parent).toBe(other);
    expect(() => insertChild(parent, createElement("rect", { id: "x" }), "missing")).toThrow(/Reference child "missing" not found/);
    expect(parent.children.map((node) => node.attrs.id)).toEqual(["a", "c"]);
  });
  it("prunes unreferenced defs iteratively while keeping chained references", () => {
    const root = parseSvg(`<svg viewBox="0 0 100 100"><defs><linearGradient id="grad-used" xlink:href="#grad-chain"/><linearGradient id="grad-chain"/><filter id="filter-unused"><feGaussianBlur stdDeviation="2"/></filter><linearGradient id="unused-root" xlink:href="#unused-leaf"/><linearGradient id="unused-leaf"/><clipPath id="cycle-dead-a"><use xlink:href="#cycle-dead-b"/></clipPath><clipPath id="cycle-dead-b"><use xlink:href="#cycle-dead-a"/></clipPath><filter id="cycle-live-a" xlink:href="#cycle-live-b"/><filter id="cycle-live-b" xlink:href="#cycle-live-a"/></defs><rect id="r" fill="url(#grad-used)" filter="url(#cycle-live-a)"/></svg>`);
    expect(pruneUnusedDefs(root)).toBe(5);
    expect(findById(root, "grad-chain")).not.toBeNull(); expect(findById(root, "cycle-live-b")).not.toBeNull();
    expect(findById(root, "filter-unused")).toBeNull(); expect(findById(root, "unused-leaf")).toBeNull();
    expect(findById(root, "cycle-dead-a")).toBeNull(); expect(pruneUnusedDefs(root)).toBe(0);
    expect(pruneUnusedDefs(parseSvg(`<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`))).toBe(0);
  });
});
describe("svg-builders", () => {
  it("builds preset documents with four semantic layers and background", () => {
    const presets: Array<[string, number, number]> = [["ig_post_4x5", 1080, 1350], ["ig_story_9x16", 1080, 1920], ["logo_1024", 1024, 1024], ["a4_print", 794, 1123]];
    for (const [preset, width, height] of presets) {
      const xml = createDocumentSvg({ preset, background: "#101820", backgroundOpacity: 0.25, title: "Campaign", description: "Ad" });
      expect(xml.startsWith(`<?xml version="1.0" encoding="UTF-8"?>\n`)).toBe(true);
      const root = parseSvg(xml);
      expect(root.attrs).toMatchObject({ width: String(width), height: String(height), viewBox: `0 0 ${width} ${height}` });
      const layers = queryNodes(root, "layer");
      expect(layers.map((layer) => layer.attrs["inkscape:label"])).toEqual(["01-background", "02-artwork", "03-typography", "04-accents"]);
      expect(layers.every((layer) => layer.attrs["inkscape:groupmode"] === "layer")).toBe(true);
      const background = findById(root, "background-rect")!; expect(background.parent).toBe(layers[0]);
      expect(background.attrs).toMatchObject({ x: "0", y: "0", width: String(width), height: String(height), fill: "#101820", "fill-opacity": "0.25" });
      expect(queryNodes(root, "title")[0].children[0].text).toBe("Campaign"); expect(queryNodes(root, "desc")[0].children[0].text).toBe("Ad");
    }
    expect(getCanvasPreset("facebook_feed_ad")).toMatchObject({ width: 1200, height: 628 });
    expect(getCanvasPreset("youtube_thumb")).toMatchObject({ width: 1280, height: 720 });
    expect(getCanvasPreset("a4_landscape")).toMatchObject({ width: 1123, height: 794 });
    expect(getCanvasPreset("hd_16x9")).toMatchObject({ width: 1920, height: 1080 });
    expect(getCanvasPreset("logo_1024")).toMatchObject({ name: "custom", width: 1024, height: 1024 });
    expect(getCanvasPreset("a4_print").name).toBe("a4_portrait"); expect(() => getCanvasPreset("does_not_exist")).toThrow(/Unknown canvas preset/);
    const bare = parseSvg(createDocumentSvg({ width: 300, height: 200, layers: false }));
    expect(queryNodes(bare, "layer")).toEqual([]); expect(bare.attrs.viewBox).toBe("0 0 300 200");
  });
  it("generates parametric stars and spirals with clamped inputs", () => {
    const star = createStar({ id: "star", cx: 100, cy: 100, outerRadius: 50, innerRadius: 20, pointCount: 4 });
    expect(star.name).toBe("polygon");
    const pairs = star.attrs.points.split(" ").map((pair) => pair.split(",").map(Number));
    expect(pairs).toHaveLength(8); expect(pairs[0]).toEqual([100, 50]);
    pairs.forEach(([x, y], index) => expect(Math.hypot(x - 100, y - 100)).toBeCloseTo(index % 2 === 0 ? 50 : 20, 2));
    expect(buildStarPoints(2, 10).split(" ")).toHaveLength(6);
    const spiral = createSpiral({ id: "spiral", cx: 0, cy: 0, outerRadius: 100, turns: 2, startRadius: 0, steps: 16 });
    expect(spiral.name).toBe("path");
    expect(spiral.attrs.d.split(" ").filter((part) => part === "M" || part === "L")).toEqual(["M", ...Array(16).fill("L")]);
    expect(spiral.attrs.d.startsWith("M 0 0")).toBe(true);
    const parts = spiral.attrs.d.split(" ");
    expect(Number(parts[parts.length - 2])).toBeCloseTo(0, 2); expect(Number(parts[parts.length - 1])).toBeCloseTo(-100, 2);
    expect(buildSpiralPath(0, 0, 10, 0.1, 0, 2).split(" ").filter((part) => part === "M" || part === "L")).toHaveLength(9);
  });
  it("builds multiline text rhythm, textPath and paint-order", () => {
    const heading = createText({ id: "h", x: 100, y: 200, text: "Line one\nLine two\nLine three", fontFamily: "Inter", fontSize: 40, fontWeight: 700, fill: "#ffffff", lineHeight: 1.5 });
    expect(heading.name).toBe("text"); expect(heading.children.map((child) => child.name)).toEqual(["tspan", "tspan", "tspan"]);
    expect(heading.children.map((span) => span.attrs.dy)).toEqual(["0", "60", "60"]);
    expect(heading.children.map((span) => span.attrs.x)).toEqual(["100", "100", "100"]);
    expect(heading.children.every((span) => span.attrs["sodipodi:role"] === "line")).toBe(true);
    expect(heading.children.map((span) => span.children[0].text)).toEqual(["Line one", "Line two", "Line three"]);
    expect(parseStyle(heading.attrs.style)).toMatchObject({ "font-family": "Inter", "font-size": "40", "font-weight": "700", fill: "#ffffff" });
    expect(resolveLineHeight(20)).toBe(24); expect(resolveLineHeight(20, 1.5)).toBe(30); expect(resolveLineHeight(20, 42)).toBe(42);
    expect(createText({ x: 1, y: 2, text: "Single" }).children[0].type).toBe("text");
    expect(createText({ x: 1, y: 2, text: "Line  one\n two" }).attrs["xml:space"]).toBe("preserve");
    const curved = createTextOnPath({ id: "curved", text: "Arc", pathId: "arc", startOffset: 25, fontFamily: "Georgia", fontSize: 32, fill: "#ff0000", side: "right" });
    const textPath = curved.children[0];
    expect(textPath.name).toBe("textPath");
    expect(textPath.attrs).toMatchObject({ href: "#arc", "xlink:href": "#arc", startOffset: "25%", side: "right" });
    expect(textPath.children[0].text).toBe("Arc");
    expect(parseStyle(curved.attrs.style)).toMatchObject({ fill: "#ff0000", "font-family": "Georgia", "font-size": "32" });
    const outlined = createText({ x: 5, y: 6, text: "Outline", fill: "#ffffff", stroke: "#000000", strokeWidth: 4 });
    expect(parseStyle(outlined.attrs.style)["paint-order"]).toBe("stroke fill");
    const explicitOrder = createText({ x: 5, y: 6, text: "Order", fill: "#fff", stroke: "#000", paintOrder: "fill stroke markers" });
    expect(parseStyle(explicitOrder.attrs.style)["paint-order"]).toBe("fill stroke markers");
  });
  it("builds gradients and filter primitives", () => {
    const linear = createLinearGradient({ id: "lg", stops: [{ offset: 0, color: "#000000" }, { offset: 45, color: "#ffffff", opacity: 0.5 }, { offset: 1, color: "#ff0000" }], gradientTransform: "rotate(45)" });
    expect(linear.name).toBe("linearGradient");
    expect(linear.attrs).toMatchObject({ id: "lg", gradientUnits: "objectBoundingBox", x1: "0%", y1: "0%", x2: "100%", y2: "0%", gradientTransform: "rotate(45)" });
    expect(linear.children.map((stop) => stop.attrs.offset)).toEqual(["0", "45%", "1"]);
    expect(parseStyle(linear.children[1].attrs.style)).toEqual({ "stop-color": "#ffffff", "stop-opacity": "0.5" });
    expect(parseStyle(linear.children[0].attrs.style)).toEqual({ "stop-color": "#000000" });
    const radial = createGradient({ type: "radial", id: "rg", stops: [{ offset: 0, color: "#111111" }], cx: "50%", cy: "50%", r: "75%", fx: 0.2, fy: 0.3, units: "userSpaceOnUse" });
    expect(radial.name).toBe("radialGradient");
    expect(radial.attrs).toMatchObject({ id: "rg", cx: "50%", cy: "50%", r: "75%", fx: "0.2", fy: "0.3", gradientUnits: "userSpaceOnUse" });
    const drop = createFilter({ id: "ds", kind: "drop_shadow", params: { blur: 6, dx: 2, dy: 3, color: "#112233", opacity: 0.4 } });
    expect(drop.children.map((child) => child.name)).toEqual(["feGaussianBlur", "feOffset", "feFlood", "feComposite", "feMerge"]);
    expect(drop.children[0].attrs).toMatchObject({ in: "SourceAlpha", stdDeviation: "6", result: "blur" });
    expect(drop.children[1].attrs).toMatchObject({ in: "blur", dx: "2", dy: "3", result: "offset" });
    expect(drop.children[2].attrs).toMatchObject({ "flood-color": "#112233", "flood-opacity": "0.4", result: "color" });
    expect(drop.children[3].attrs).toMatchObject({ in: "color", in2: "offset", operator: "in", result: "shadow" });
    expect(drop.children[4].children.map((node) => node.attrs.in)).toEqual(["shadow", "SourceGraphic"]);
    const inner = createFilter({ id: "is", kind: "inner_shadow" });
    expect(inner.children.map((child) => child.name)).toEqual(["feOffset", "feGaussianBlur", "feComposite", "feFlood", "feComposite", "feMerge"]);
    expect(inner.children[2].attrs).toMatchObject({ operator: "out", result: "inverse" });
    expect(inner.children[3].attrs).toMatchObject({ "flood-color": "#000000", "flood-opacity": "0.4" });
    expect(inner.children[4].attrs).toMatchObject({ operator: "in", result: "shadow" });
    const glow = createFilter({ id: "gl", kind: "glow", params: { blur: 12, color: "#00ffaa", opacity: 0.7 } });
    expect(glow.children.map((child) => child.name)).toEqual(["feGaussianBlur", "feFlood", "feComposite", "feMerge"]);
    expect(glow.children[0].attrs.stdDeviation).toBe("12");
    expect(glow.children[1].attrs).toMatchObject({ "flood-color": "#00ffaa", "flood-opacity": "0.7" });
    expect(glow.children[2].attrs).toMatchObject({ in: "color", in2: "blur", operator: "in", result: "glow" });
    expect(glow.children[3].children.map((node) => node.attrs.in)).toEqual(["glow", "SourceGraphic"]);
    expect(parseStyle(applyFilterToNode(createRect({ id: "t" }), "ds").attrs.style).filter).toBe("url(#ds)");
    expect(createFilter({ id: "cu", kind: "custom", svgFragment: `<feBlend in="SourceGraphic" mode="multiply"/>` }).children[0].name).toBe("feBlend");
    expect(createFilter({ id: "bl", kind: "blur", params: { stdDeviation: 3 } }).children[0].attrs).toMatchObject({ in: "SourceGraphic", stdDeviation: "3" });
    expect(createFilter({ id: "noise", kind: "noise" }).children[0].name).toBe("feTurbulence");
    expect(createFilter({ id: "disp", kind: "displacement" }).children.map((child) => child.name)).toEqual(["feTurbulence", "feDisplacementMap"]);
    expect(createFilter({ id: "morph", kind: "morphology" }).children[0].name).toBe("feMorphology");
    expect(createFilter({ id: "cm", kind: "color_matrix" }).children[0].name).toBe("feColorMatrix");
  });
  it("builds clipPath, mask, pattern, marker and use clones", () => {
    const source = createRect({ id: "src", x: 10, y: 10, width: 50, height: 50, attrs: { fill: "#ffffff" } });
    const clip = createClipPath({ id: "clip", children: [source], style: { opacity: 0.9 } });
    expect(clip.name).toBe("clipPath"); expect(clip.attrs).toMatchObject({ id: "clip", style: "opacity: 0.9" });
    expect(clip.children[0]).not.toBe(source); expect(clip.children[0].parent).toBe(clip);
    expect(clip.children[0].attrs).toMatchObject({ id: "src", x: "10", width: "50", fill: "#ffffff" });
    const mask = createMask({ id: "mask", content: `<rect x="0" y="0" width="100" height="100" fill="#ffffff"/>`, luminance: false });
    expect(mask.name).toBe("mask"); expect(mask.attrs).toMatchObject({ id: "mask", "mask-type": "alpha" });
    expect(mask.children[0].name).toBe("rect"); expect(createMask({ id: "mask2" }).attrs["mask-type"]).toBe("luminance");
    const pattern = createPattern({ id: "dots", width: 20, height: 20, x: 5, y: 6, patternUnits: "objectBoundingBox", content: `<circle cx="10" cy="10" r="4" fill="#000000"/>` });
    expect(pattern.name).toBe("pattern");
    expect(pattern.attrs).toMatchObject({ id: "dots", width: "20", height: "20", x: "5", y: "6", patternUnits: "objectBoundingBox" });
    expect(pattern.children[0].name).toBe("circle");
    const marker = createMarker({ id: "arrow", kind: "arrow", color: "#e11d48", size: 12 });
    expect(marker.name).toBe("marker");
    expect(marker.attrs).toMatchObject({ id: "arrow", markerWidth: "12", markerHeight: "12", refX: "10", refY: "5", orient: "auto", viewBox: "0 0 10 10", markerUnits: "strokeWidth" });
    expect(marker.children[0].attrs).toMatchObject({ fill: "#e11d48", d: "M 0,0 L 10,5 L 0,10 Z" });
    expect(createMarker({ id: "tick", kind: "tick", color: "#00ff00" }).children[0].attrs).toMatchObject({ fill: "none", stroke: "#00ff00" });
    const line = applyMarkerToNode(createLine({ id: "line" }), "arrow", "all");
    expect(parseStyle(line.attrs.style)).toMatchObject({ "marker-start": "url(#arrow)", "marker-mid": "url(#arrow)", "marker-end": "url(#arrow)" });
    const use = createUseNode({ id: "clone-1", sourceId: "src", x: 12, y: 34, transform: { translateX: 5, translateY: 6 }, style: { opacity: 0.5 }, attrs: { class: "copy" } });
    expect(use.name).toBe("use");
    expect(use.attrs).toMatchObject({ id: "clone-1", href: "#src", "xlink:href": "#src", x: "12", y: "34", transform: "translate(5 6)", class: "copy" });
    expect(parseStyle(use.attrs.style)).toMatchObject({ opacity: "0.5" }); expect(createUse).toBe(createUseNode);
  });
  it("attaches LPE DOM nodes, saves original-d and chains multiple LPEs", () => {
    const root = parseSvg(`<svg viewBox="0 0 100 100"><path id="p" d="M0 0 L10 10"/></svg>`);
    const first = applyLpeToElement(root, "p", "roughen", { roughness: 2, iterations: 3 }), path = findById(root, "p")!;
    expect(first.name).toBe("inkscape:path-effect"); expect(first.parent?.name).toBe("defs");
    expect(first.attrs).toMatchObject({ id: "path-effect-1", effect: "roughen", is_visible: "true", lpeversion: "1", roughness: "2", iterations: "3" });
    expect(path.attrs.d).toBe("M0 0 L10 10"); expect(path.attrs["inkscape:original-d"]).toBe("M0 0 L10 10");
    expect(path.attrs["inkscape:path-effect"]).toBe("#path-effect-1");
    const second = applyLpeToElement(root, "p", "power_stroke", { startOffset: 5 });
    expect(second.attrs).toMatchObject({ id: "path-effect-2", effect: "power_stroke", start_offset: "5", end_offset: "0" });
    expect(path.attrs["inkscape:path-effect"]).toBe("#path-effect-1;#path-effect-2");
    expect(path.attrs["inkscape:original-d"]).toBe("M0 0 L10 10");
    expect(() => applyLpeToElement(root, "missing", "roughen")).toThrow(/LPE target "missing" not found/);
  });
});
describe("svg-edit", () => {
  it("keeps the existing leading when update_text rewrites multi-line copy", () => {
    const authored = applyEditBatch(baseSvg, [{ op: "create_text", id: "h", text: "One\nTwo", x: 10, y: 40, fontSize: 40, lineHeight: 1.5 }]).svg;
    const steps = (svg: string, text: string): (string | undefined)[] => findById(parseSvg(applyEditBatch(svg, [{ op: "update_text", targetId: "h", text }]).svg), "h")!.children.map((span) => span.attrs.dy);
    expect(steps(authored, "Uno\nDos\nTres")).toEqual(["0", "60", "60"]);
    const wrap = (inner: string, style = ""): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><text id="h" x="0" y="40" style="font-size: 40px${style}">${inner}</text></svg>`;
    expect(steps(wrap(`<tspan x="0" y="40">a</tspan><tspan x="0" y="100">b</tspan>`), "c\nd")).toEqual(["0", "60"]);
    expect(steps(wrap("a", "; line-height: 150%"), "c\nd")).toEqual(["0", "60"]);
    expect(steps(wrap("a"), "c\nd")).toEqual(["0", "48"]);
  });
  it("applies intra-batch $0/$1 references including URL tokens", () => {
    const result = applyEditBatch(baseSvg, [
      { op: "create_gradient", type: "linear", stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#ffffff" }] },
      { op: "create_shape", shape: "rect", width: 80, height: 40, style: { fill: "url(#$0)" } },
      { op: "update_style", targetId: "$1", style: { stroke: "#123456", "stroke-width": 2 } },
      { op: "update_attrs", targetId: "$0", attrs: { gradientUnits: "userSpaceOnUse" } },
      { op: "create_clone", sourceId: "$1", x: 10, y: 20 },
    ]);
    expect(result.changed).toBe(true); expect(result.created).toEqual(["linear-gradient-1", "rect-1", "clone-1"]);
    expect(result.modified).toEqual(["rect-1", "linear-gradient-1"]);
    expect(result.opResults[0]).toMatchObject({ op: "create_gradient", ok: true, id: "linear-gradient-1", created: ["linear-gradient-1"] });
    expect(result.opResults[2]).toMatchObject({ op: "update_style", ok: true, changed: true, modified: ["rect-1"] });
    const root = parseSvg(result.svg), gradient = findById(root, "linear-gradient-1")!, rect = findById(root, "rect-1")!, clone = findById(root, "clone-1")!;
    expect(gradient.parent?.name).toBe("defs"); expect(gradient.attrs.gradientUnits).toBe("userSpaceOnUse");
    expect(parseStyle(rect.attrs.style)).toMatchObject({ fill: "url(#linear-gradient-1)", stroke: "#123456", "stroke-width": "2" });
    expect(clone.name).toBe("use"); expect(clone.attrs).toMatchObject({ href: "#rect-1", "xlink:href": "#rect-1", x: "10", y: "20" });
  });
  it("enforces the 64-op guard and rolls back atomically on mid-batch errors", () => {
    const base = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect id="r" width="10" height="10"/></svg>`;
    const ops = Array.from({ length: 65 }, () => ({ op: "update_style" as const, targetId: "r", style: { fill: "#ffffff" } }));
    expect(() => applyEditBatch(base, ops)).toThrow(/exceeds maximum of 64 ops/);
    expect(() => applyEditBatch(base, ops.slice(0, 3), { maxOps: 2 })).toThrow(/exceeds maximum of 2 ops/);
    const snapshot = base;
    expect(() => applyEditBatch(base, [
      { op: "create_shape", shape: "rect", id: "ok", width: 10, height: 10 },
      { op: "update_style", targetId: "missing", style: { fill: "#000000" } },
    ])).toThrow(/Edit op 1 \(update_style\) failed: update_style: element "missing" not found/);
    expect(base).toBe(snapshot);
    expect(() => applyEditBatch(base, [
      { op: "create_shape", shape: "rect", id: "temp", width: 10, height: 10 },
      { op: "update_style", targetId: "$4", style: { fill: "#000000" } },
    ])).toThrow(/Unresolved intra-batch reference \$4/);
    const followUp = applyEditBatch(base, [{ op: "create_shape", shape: "rect", id: "ok", width: 10, height: 10 }]);
    expect(followUp.created).toEqual(["ok"]); expect(parseSvg(followUp.svg).attrs.viewBox).toBe("0 0 100 100");
  });
  it("detects canonical no-op batches with SHA-256 hashes", () => {
    const formatted = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">\n  <rect id="r" width="10" height="10" style="fill: #111111"/>\n</svg>`;
    const noop = applyEditBatch(formatted, [
      { op: "update_style", targetId: "r", style: { fill: "#111111" } },
      { op: "update_attrs", targetId: "r", attrs: { width: 10 } },
    ]);
    expect(noop.changed).toBe(false); expect(noop.svg).toBe(formatted);
    expect(noop.beforeHash).toBe(noop.afterHash); expect(noop.beforeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(noop.opResults.every((entry) => !entry.changed)).toBe(true);
    expect(noop.created).toEqual([]); expect(noop.modified).toEqual([]);
    const empty = applyEditBatch(formatted, []);
    expect(empty.changed).toBe(false); expect(empty.svg).toBe(formatted); expect(empty.opResults).toEqual([]);
    const changed = applyEditBatch(formatted, [{ op: "update_style", targetId: "r", style: { fill: "#222222" } }]);
    expect(changed.changed).toBe(true); expect(changed.beforeHash).not.toBe(changed.afterHash); expect(changed.svg).not.toBe(formatted);
  });
  it("replaces colors across attributes and styles with scope, targets and tolerance", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect id="a" fill="#ff0000" stroke="#ff0000" style="fill: red; stroke: #fefefe"/><rect id="b" fill="#0000ff"/></svg>`;
    const result = applyEditBatch(svg, [
      { op: "replace_color", from: "#ff0000", to: "#00aa00", targetIds: ["a"] },
      { op: "replace_color", from: "#fefefe", to: "#ffffff", tolerance: 2, targetIds: ["a"], scope: "stroke" },
      { op: "replace_color", from: "blue", to: "#aa00aa", scope: "fill", targetIds: ["b"] },
    ]);
    expect(result.modified).toEqual(["a", "b"]);
    const root = parseSvg(result.svg), a = findById(root, "a")!;
    expect(a.attrs).toMatchObject({ fill: "#00aa00", stroke: "#00aa00" });
    expect(parseStyle(a.attrs.style)).toEqual({ fill: "#00aa00", stroke: "#ffffff" });
    expect(findById(root, "b")?.attrs.fill).toBe("#aa00aa");
  });
  it("groups and ungroups elements while preserving transforms", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="r1" width="10" height="10"/><circle id="r2" r="5"/><polygon id="r3" points="0,0 10,0 5,10"/><g id="tg" transform="translate(10 20)"><rect id="tr" width="4" height="4"/><circle id="tc" r="2" transform="scale(2)"/></g><g id="tg2" transform="translate(5 6)"><rect id="tr2" width="4" height="4"/></g></g></svg>`;
    const grouped = applyEditBatch(svg, [{ op: "group", targetIds: ["r1", "r3"], id: "grp", label: "Pair" }]);
    const group = findById(parseSvg(grouped.svg), "grp")!;
    expect(group.attrs).toMatchObject({ id: "grp", "inkscape:label": "Pair" });
    expect(group.children.map((child) => child.attrs.id)).toEqual(["r1", "r3"]);
    expect(group.parent?.attrs.id).toBe("layer-02-artwork");
    expect(group.parent?.children.map((child) => child.attrs.id)).toEqual(["grp", "r2", "tg", "tg2"]);
    expect(grouped.created).toEqual(["grp"]); expect(grouped.modified).toEqual(["r1", "r3"]);
    expect(() => applyEditBatch(svg, [{ op: "group", targetIds: [] }])).toThrow(/group requires at least one targetId/);
    expect(() => applyEditBatch(svg, [{ op: "ungroup", targetId: "r1" }])).toThrow(/is not a group/);
    const ungrouped = applyEditBatch(svg, [
      { op: "ungroup", targetId: "tg" },
      { op: "ungroup", targetId: "tg2", preserveTransforms: false },
    ]);
    const root = parseSvg(ungrouped.svg), tr = findById(root, "tr")!, tc = findById(root, "tc")!;
    expect(findById(root, "tg")).toBeNull(); expect(tr.attrs.transform).toBe("translate(10 20)");
    expect(tr.parent?.attrs.id).toBe("layer-02-artwork"); expect(tc.attrs.transform).toBe("translate(10 20) scale(2)");
    expect(findById(root, "tr2")?.attrs.transform).toBeUndefined();
    expect(ungrouped.deleted).toEqual(["tg", "tg2"]); expect(ungrouped.modified).toEqual(["tr", "tc", "tr2"]);
  });
  it("reorders siblings by absolute and relative positions", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="a" width="1" height="1"/><rect id="b" width="1" height="1"/><rect id="c" width="1" height="1"/></g></svg>`;
    const order = (ops: EditOp[]): string[] => findById(parseSvg(applyEditBatch(svg, ops).svg), "layer-02-artwork")!.children.map((child) => child.attrs.id);
    expect(order([{ op: "reorder", targetId: "a", position: "above", referenceId: "b" }])).toEqual(["b", "a", "c"]);
    expect(order([{ op: "reorder", targetId: "c", position: "below", referenceId: "b" }])).toEqual(["a", "c", "b"]);
    expect(order([{ op: "reorder", targetId: "c", position: "index", index: 0 }])).toEqual(["c", "a", "b"]);
    expect(order([{ op: "reorder", targetId: "a", position: "top" }])).toEqual(["b", "c", "a"]);
    expect(order([{ op: "reorder", targetId: "c", position: "bottom" }])).toEqual(["c", "a", "b"]);
    expect(order([{ op: "reorder", targetId: "b", position: "up" }])).toEqual(["b", "a", "c"]);
    expect(order([{ op: "reorder", targetId: "b", position: "down" }])).toEqual(["a", "c", "b"]);
  });
  it("resizes canvas with presets, scaling, backgrounds and fit-to-content", () => {
    const base = createDocumentSvg({ preset: "ig_post_4x5", background: "#101820" });
    const resized = applyEditBatch(base, [{ op: "resize_canvas", preset: "ig_story_9x16", scaleContent: true, background: "#223344" }]);
    const root = parseSvg(resized.svg);
    expect(root.attrs).toMatchObject({ width: "1080", height: "1920", viewBox: "0 0 1080 1920" });
    expect(findById(root, "background-rect")?.attrs).toMatchObject({ x: "0", y: "0", width: "1080", height: "1920", fill: "#223344" });
    const layers = queryNodes(root, "layer");
    expect(layers.find((layer) => layer.attrs.id === "layer-01-background")?.attrs.transform).toBeUndefined();
    expect(layers.find((layer) => layer.attrs.id === "layer-02-artwork")?.attrs.transform).toBe("scale(1, 1.422)");
    const small = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect id="dot" x="10" y="20" width="30" height="40"/></svg>`;
    const inches = parseSvg(applyEditBatch(small, [{ op: "resize_canvas", width: 2, height: 3, unit: "in" }]).svg);
    expect(inches.attrs).toMatchObject({ width: "192", height: "288", viewBox: "0 0 192 288" });
    const fitted = parseSvg(applyEditBatch(small, [{ op: "resize_canvas", fitToContent: true, margin: 5 }]).svg);
    expect(fitted.attrs).toMatchObject({ width: "40", height: "50", viewBox: "5 15 40 50" });
  });
  it("inserts SVG fragments with wrappers, transforms and unique IDs", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><defs/><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="existing" width="5" height="5"/></g></svg>`;
    const multi = applyEditBatch(svg, [{ op: "insert_svg_fragment", svg: `<rect width="10" height="10" fill="#ff0000"/><circle cx="5" cy="5" r="3"/>`, id: "frag", x: 10, y: 20, scale: 2 }]);
    expect(multi.created).toEqual(["frag"]);
    const group = findById(parseSvg(multi.svg), "frag")!;
    expect(group.name).toBe("g"); expect(group.attrs.transform).toBe("translate(10, 20) scale(2)");
    expect(group.children.map((child) => child.name)).toEqual(["rect", "circle"]); expect(group.parent?.attrs.id).toBe("layer-02-artwork");
    const single = applyEditBatch(svg, [{ op: "insert_svg_fragment", svg: `<rect id="existing" width="8" height="8"/>`, x: 3, y: 4 }]);
    expect(single.created).toEqual(["rect-1"]);
    const singleRoot = parseSvg(single.svg), imported = findById(singleRoot, "rect-1")!;
    expect(imported.attrs).toMatchObject({ id: "rect-1", width: "8", height: "8", transform: "translate(3, 4)" });
    expect(imported.parent?.attrs.id).toBe("layer-02-artwork"); expect(findById(singleRoot, "existing")?.attrs.width).toBe("5");
    expect(() => applyEditBatch(svg, [{ op: "insert_svg_fragment", svg: `<script>alert(1)</script>` }])).toThrow(/script/);
  });
  it("aligns elements to canvas and safe zone", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500"><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="a" x="30" y="40" width="100" height="50"/><rect id="b" x="100" y="200" width="200" height="100"/><rect id="c" x="0" y="0" width="50" height="50"/></g></svg>`;
    const left = applyAlignDistribute(svg, { a: box(30, 40, 100, 50) }, { mode: "left" });
    expect(left.changed).toBe(true); expect(left.moves).toEqual([{ id: "a", dx: -30, dy: 0 }]);
    expect(findById(parseSvg(left.svg), "a")?.attrs.transform).toBe("translate(-30, 0)");
    expect(applyAlignDistribute(svg, { b: box(100, 200, 200, 100) }, { mode: "center_x" }).moves).toEqual([{ id: "b", dx: 300, dy: 0 }]);
    expect(applyAlignDistribute(svg, { a: box(30, 40, 100, 50) }, { mode: "right" }).moves).toEqual([{ id: "a", dx: 870, dy: 0 }]);
    const story = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920"><rect id="s1" width="200" height="100"/><rect id="s2" width="200" height="100"/><rect id="s3" width="200" height="100"/></svg>`;
    const safe = { relativeTo: "safe_zone", preset: "ig_story_9x16" } as const;
    expect(applyAlignDistribute(story, { s1: box(120, 300, 200, 100) }, { mode: "left", ...safe }).moves).toEqual([{ id: "s1", dx: -120, dy: 0 }]);
    expect(applyAlignDistribute(story, { s2: box(100, 300, 200, 100) }, { mode: "center_x", ...safe }).moves).toEqual([{ id: "s2", dx: 270, dy: 0 }]);
    expect(applyAlignDistribute(story, { s3: box(0, 300, 200, 100) }, { mode: "right", ...safe }).moves).toEqual([{ id: "s3", dx: 740, dy: 0 }]);
    expect(applyAlignDistribute(svg, { a: box(10, 10, 50, 50) }, { mode: "left", relativeTo: "safe_zone", safeMargin: 50 }).moves).toEqual([{ id: "a", dx: 40, dy: 0 }]);
    const aligned = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500"><rect id="a" x="0" y="0" width="100" height="50" transform="translate(5, 7)"/></svg>`;
    const noop = applyAlignDistribute(aligned, { a: box(0, 0, 100, 50) }, { mode: "left" });
    expect(noop.changed).toBe(false); expect(noop.svg).toBe(aligned); expect(noop.moves).toEqual([]);
    const merged = applyAlignDistribute(aligned, { a: box(10, 0, 100, 50) }, { mode: "left" });
    expect(merged.moves).toEqual([{ id: "a", dx: -10, dy: 0 }]);
    expect(findById(parseSvg(merged.svg), "a")?.attrs.transform).toBe("translate(-5, 7)");
  });
  it("distributes elements horizontally and vertically with gaps", () => {
    const horizontalSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500"><rect id="a" width="100" height="50"/><rect id="b" width="100" height="50"/><rect id="c" width="100" height="50"/></svg>`;
    const horizontal = applyAlignDistribute(horizontalSvg, { a: box(500, 0, 100, 50), b: box(10, 0, 100, 50), c: box(300, 0, 100, 50) }, { mode: "horizontal" });
    expect(horizontal.moves).toEqual([{ id: "b", dx: -10, dy: 0 }, { id: "c", dx: 150, dy: 0 }, { id: "a", dx: 400, dy: 0 }]);
    const verticalSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500"><rect id="a" width="50" height="50"/><rect id="b" width="50" height="50"/><rect id="c" width="50" height="50"/></svg>`;
    const vertical = applyAlignDistribute(verticalSvg, new Map([["c", box(0, 300, 50, 50)], ["a", box(0, 10, 50, 50)], ["b", box(0, 100, 50, 50)]]), { mode: "vertical", gap: 20 });
    expect(vertical.moves).toEqual([{ id: "a", dx: 0, dy: -10 }, { id: "b", dx: 0, dy: -30 }, { id: "c", dx: 0, dy: -160 }]);
    expect(findById(parseSvg(vertical.svg), "c")?.attrs.transform).toBe("translate(0, -160)");
  });
});
describe("svg-audit", () => {
  it("flags missing or invalid viewBox, parse errors and duplicate IDs", () => {
    const missing = auditSvgDocument({ svgXml: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect x="10" y="10" width="50" height="50" fill="#000000"/></svg>` });
    expect(missing.passed).toBe(false); expect(missing.issues.find((issue) => issue.code === "missing_viewbox")).toMatchObject({ code: "missing_viewbox", severity: "error" });
    expect(missing).toMatchObject({ width: 100, height: 100 }); expect(missing.summary.errors).toBeGreaterThanOrEqual(1);
    const invalid = auditSvgDocument({ svgXml: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 100"><rect x="0" y="0" width="10" height="10" fill="#000000"/></svg>` });
    expect(invalid.issues.find((issue) => issue.code === "invalid_viewbox")?.severity).toBe("error");
    const duplicate = auditSvgDocument({ svgXml: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect id="dup" x="10" y="10" width="20" height="20" fill="#000000"/><circle id="dup" cx="60" cy="60" r="10" fill="#000000"/></svg>` });
    expect(duplicate.issues.find((issue) => issue.code === "duplicate_id")).toMatchObject({ code: "duplicate_id", severity: "error", elementId: "dup", details: { count: 2 } });
    expect(duplicate.passed).toBe(false);
    const broken = auditSvgDocument({ svgXml: "<svg><g></svg>", filePath: "broken.svg" });
    expect(broken.issues[0]).toMatchObject({ code: "svg_parse_error", severity: "error" }); expect(broken.filePath).toBe("broken.svg");
  });
  it("flags missing glyphs including uppercase Eszett via injected checker", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><text id="headline" x="40" y="100" style="font-family: 'Berlin Sans', sans-serif; font-size: 32px; fill: #111111">STRAẞE</text></svg>`;
    const calls: Array<{ family: string; text: string }> = [];
    const report = auditSvgDocument({ svgXml: svg, glyphSet: "german", checkGlyphs: (family, text) => {
      calls.push({ family, text }); const missing = [...new Set(text)].filter((char) => char === "ẞ");
      return { text, total: [...text].length, covered: [...text].length - missing.length, missing, missingCodePoints: missing.map((char) => char.codePointAt(0) ?? 0), coverage: missing.length ? 0.9 : 1, complete: missing.length === 0, ok: missing.length === 0, fontPath: "/fonts/berlin-sans.woff2", fontFamily: family };
    } });
    expect(calls).toEqual([{ family: "Berlin Sans", text: "STRAẞE" }]);
    const issue = report.issues.find((entry) => entry.code === "missing_glyphs");
    expect(issue).toMatchObject({ code: "missing_glyphs", severity: "error", elementId: "headline", details: { fontFamily: "Berlin Sans", missing: ["ẞ"], missingCodePoints: [0x1e9e], glyphSet: "german" } });
    expect(issue?.message).toContain("Missing uppercase Eszett (ẞ, U+1E9E)"); expect(report.passed).toBe(false);
    const clean = auditSvgDocument({ svgXml: svg, checkGlyphs: (family, text) => ({ text, total: [...text].length, covered: [...text].length, missing: [], missingCodePoints: [], coverage: 1, complete: true, ok: true, fontPath: "x", fontFamily: family }) });
    expect(clean.issues.some((entry) => entry.code === "missing_glyphs")).toBe(false);
  });
  it("warns on long German compound words on narrow story canvases", () => {
    const compound = "Geschwindigkeitsbegrenzungsverordnung";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920"><text id="compound" x="120" y="420" style="font-size: 24px; fill: #000000">${compound}</text></svg>`;
    const warning = auditSvgDocument({ svgXml: svg, preset: "ig_story_9x16" }).issues.find((issue) => issue.code === "long_compound_word");
    expect(warning).toMatchObject({ code: "long_compound_word", severity: "warning", elementId: "compound", details: { word: compound, length: compound.length, narrow: true, overflow: false } });
    expect(warning?.message).toContain(compound);
    const wide = auditSvgDocument({ svgXml: svg.replace("0 0 1080 1920", "0 0 1920 1080"), preset: "hd_16x9" });
    expect(wide.issues.some((issue) => issue.code === "long_compound_word")).toBe(false);
  });
  it("flags story safe-zone violations for top, bottom and right bands", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920"><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"><rect id="top" x="100" y="100" width="100" height="100" fill="#000000"/><rect id="bottom" x="100" y="1700" width="100" height="100" fill="#000000"/><rect id="right" x="950" y="500" width="80" height="100" fill="#000000"/><rect id="safe" x="100" y="500" width="100" height="100" fill="#000000"/></g></svg>`;
    const report = auditSvgDocument({ svgXml: svg, preset: "ig_story_9x16" });
    expect(report.issues.filter((issue) => issue.code === "safe_zone_violation").map((issue) => issue.elementId)).toEqual(["top", "bottom", "right"]);
    expect(report.issues.find((issue) => issue.code === "safe_zone_violation" && issue.elementId === "right")?.details?.safeZone).toEqual({ x: 0, y: 250, width: 940, height: 1290 });
  });
  it("detects text-on-text bounding-box overlap", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><text id="t1" x="50" y="100" style="font-size: 24px; fill: #000000">Hello World</text><text id="t2" x="55" y="105" style="font-size: 24px; fill: #000000">Overlap</text><text id="t3" x="260" y="320" style="font-size: 24px; fill: #000000">Far</text></svg>`;
    const overlaps = auditSvgDocument({ svgXml: svg }).issues.filter((issue) => issue.code === "text_overlap");
    expect(overlaps).toHaveLength(1); expect(overlaps[0]).toMatchObject({ code: "text_overlap", severity: "warning", details: { pair: ["t1", "t2"] } });
    expect(overlaps[0].message).toContain("overlaps text");
  });
  it("computes WCAG 2.1 contrast ratios and warns on low contrast", () => {
    expect(computeContrastRatio("#000000", "#ffffff")).toBe(21); expect(computeContrastRatio("#ffffff", "#000000")).toBe(21);
    expect(computeContrastRatio("#ffffff", "#ffffff")).toBe(1); expect(computeContrastRatio("not-a-color", "#ffffff")).toBe(1);
    const lowSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect id="bg" x="0" y="0" width="400" height="400" fill="#ffffff"/><text id="low" x="50" y="100" style="font-size: 16px; fill: #dddddd">Low contrast</text></svg>`;
    const low = auditSvgDocument({ svgXml: lowSvg }), issue = low.issues.find((entry) => entry.code === "low_contrast");
    expect(issue).toBeDefined(); expect(issue?.severity).toBe("warning"); expect(issue?.elementId).toBe("low");
    expect(issue?.details).toMatchObject({ foreground: "#dddddd", background: "#ffffff", ratio: 1.36, required: 4.5, fontSize: 16, largeText: false });
    expect(low.passed).toBe(true);
    const high = auditSvgDocument({ svgXml: lowSvg.replace("#dddddd", "#000000") });
    expect(high.issues.some((entry) => entry.code === "low_contrast")).toBe(false);
  });
  it("warns only for visible shapes that resolve to neither fill nor stroke", () => {
    const d = `d="M10 10 L50 10 L50 50"`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><path id="d" fill="none" ${d}/></defs><clipPath><path fill="none" ${d}/></clipPath><mask><path fill="none" ${d}/></mask><pattern><path fill="none" ${d}/></pattern><marker><path fill="none" ${d}/></marker><path id="bare" fill="none" ${d}/><path id="thin" style="fill: none; stroke: #000000; stroke-width: 0" ${d}/><g fill="none"><rect id="inherited-none" x="60" y="60" width="10" height="10"/><g stroke="#000000"><path id="stroked" ${d}/></g></g><path id="default-black" ${d}/><path id="guide" display="none" fill="none" ${d}/><g visibility="hidden"><path id="ghost" fill="none" ${d}/></g><g display="none"><path id="off" fill="none" ${d}/></g></svg>`;
    const issues = auditSvgDocument({ svgXml: svg }).issues.filter((issue) => issue.code === "unpainted_shape");
    expect(issues.map((issue) => issue.elementId)).toEqual(["bare", "thin", "inherited-none"]);
    expect(issues.every((issue) => issue.severity === "warning")).toBe(true);
  });
  it("extracts document summary for layers, palette, fonts, texts and counts", () => {
    const doc = createDocumentSvg({ preset: "ig_story_9x16", background: "#0f172a", title: "Launch", description: "Campaign" });
    const edited = applyEditBatch(doc, [
      { op: "create_shape", shape: "rect", id: "card", x: 100, y: 300, width: 200, height: 100, style: { fill: "#f8fafc", stroke: "rgba(255, 0, 0, 0.5)" } },
      { op: "create_text", id: "headline", text: "First line\nSecond line", x: 100, y: 400, fontFamily: "Inter, sans-serif", fontSize: 42, fill: "#f8fafc" },
      { op: "create_layer", id: "layer-extra", label: "Notes", locked: true, hidden: true },
      { op: "create_shape", shape: "star", id: "star-1", parentId: "layer-02-artwork", cx: 300, cy: 600, outerRadius: 40, style: { fill: "url(#none)" } },
    ]).svg;
    const summary = extractDocumentSummary(edited);
    expect(summary).toMatchObject({ width: 1080, height: 1920, viewBox: "0 0 1080 1920" });
    expect(summary.layers.map((layer) => layer.id)).toEqual(["layer-01-background", "layer-02-artwork", "layer-03-typography", "layer-04-accents", "layer-extra"]);
    expect(summary.layers.find((layer) => layer.id === "layer-01-background")).toMatchObject({ label: "01-background", locked: false, hidden: false, childCount: 1 });
    expect(summary.layers.find((layer) => layer.id === "layer-02-artwork")).toMatchObject({ label: "02-artwork", childCount: 2 });
    expect(summary.layers.find((layer) => layer.id === "layer-extra")).toMatchObject({ label: "Notes", locked: true, hidden: true, childCount: 0 });
    expect(summary.counts).toMatchObject({ g: 5, rect: 2, polygon: 1, text: 1, tspan: 2 }); expect(summary.elementCount).toBe(11);
    expect(summary.counts).toEqual(summary.elementCounts); expect(summary.palette).toEqual(["#0f172a", "#f8fafc", "#ff0000"]);
    expect(summary.paletteColors).toEqual(summary.palette); expect(summary.fonts).toEqual(["Inter", "sans-serif"]);
    expect(summary.fontFamilies).toEqual(summary.fonts); expect(summary.texts).toHaveLength(1);
    expect(summary.texts[0]).toMatchObject({ id: "headline", text: "First line\nSecond line", fontFamily: "Inter", fontSize: 42, fill: "#f8fafc", x: 100, y: 400 });
    expect(summary.textEntries).toEqual(summary.texts);
  });
});
