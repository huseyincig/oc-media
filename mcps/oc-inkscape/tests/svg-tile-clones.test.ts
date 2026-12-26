import { describe, expect, it } from "vitest";
import { applyEditBatch } from "../src/svg-edit";
import { findById, parseSvg, serializeSvg, type SvgNode } from "../src/svg-xml";
import type { EditOp } from "../src/types";

const doc = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">${body}</svg>`;
const visible = doc(`<g id="art"><rect id="src" x="0" y="0" width="10" height="20"/></g>`);
const hidden = doc(`<defs><rect id="src" x="0" y="0" width="10" height="20"/></defs><g id="art"/>`);
const grid = (extra: object = {}): EditOp => ({ op: "create_tile_clones", sourceId: "src", id: "tiles", parentId: "art", layout: "grid", rows: 3, cols: 4, stepX: 30, stepY: 40, ...extra }) as EditOp;
const radial = (extra: object = {}): EditOp => ({ op: "create_tile_clones", sourceId: "src", id: "tiles", parentId: "art", layout: "radial", count: 8, centerX: 200, centerY: 200, ...extra }) as EditOp;
const tiles = (svg: string, op: EditOp): SvgNode => findById(parseSvg(applyEditBatch(svg, [op]).svg), "tiles")!;
const transforms = (group: SvgNode): (string | undefined)[] => group.children.map((child) => child.attrs.transform);

describe("create_tile_clones", () => {
  it("builds a 3x4 grid with 12 positions, counting a visible source as tile 0", () => {
    const group = tiles(visible, grid());
    expect(group.name).toBe("g");
    expect(group.children).toHaveLength(11);
    expect(group.children.every((child) => child.name === "use" && child.attrs.href === "#src" && !("xlink:href" in child.attrs))).toBe(true);
    const expected = [0, 1, 2].flatMap((row) => [0, 1, 2, 3].map((col) => `translate(${col * 30} ${row * 40})`));
    expect(transforms(group)).toEqual(expected.slice(1));
  });

  it("emits every tile when the source lives in <defs> or a hidden guide group", () => {
    expect(tiles(hidden, grid()).children).toHaveLength(12);
    const guide = doc(`<g display="none"><rect id="src" width="10" height="20"/></g><g id="art"/>`);
    expect(tiles(guide, grid()).children).toHaveLength(12);
  });

  it("shifts rows cumulatively and rotates/scales about the source bbox centre", () => {
    const group = tiles(hidden, grid({ rows: 2, cols: 2, rowShift: 5, rotationStep: 10, scaleStep: 0.5 }));
    expect(transforms(group)[0]).toBeUndefined();
    expect(transforms(group)[2]).toBe("translate(5 40) rotate(20 5 10) translate(5 10) scale(2) translate(-5 -10)");
  });

  it("places radial copies 45 degrees apart around the requested centre", () => {
    const expected = Array.from({ length: 8 }, (_, i) => (i === 0 ? undefined : `rotate(${i * 45} 200 200)`));
    expect(transforms(tiles(hidden, radial()))).toEqual(expected);
    expect(transforms(tiles(visible, radial()))).toEqual(expected.slice(1));
  });

  it("includes both arc ends for a partial sweep", () => {
    expect(transforms(tiles(hidden, radial({ count: 3, startAngle: 10, sweep: 90 })))).toEqual(["rotate(10 200 200)", "rotate(55 200 200)", "rotate(100 200 200)"]);
    expect(() => applyEditBatch(visible, [radial({ startAngle: 10 })])).toThrow(/startAngle/);
    expect(() => applyEditBatch(hidden, [radial({ sweep: 0 })])).toThrow(/sweep/);
  });

  it("allows 400 clones and rejects 401 atomically", () => {
    expect(tiles(hidden, grid({ rows: 20, cols: 20 })).children).toHaveLength(400);
    expect(tiles(visible, radial({ count: 401 })).children).toHaveLength(400);
    const root = parseSvg(hidden), before = serializeSvg(root);
    expect(() => applyEditBatch(hidden, [{ op: "create_shape", shape: "rect", id: "first" }, radial({ count: 401 })])).toThrow(/Edit op 1 \(create_tile_clones\) failed: .*400/);
    expect(() => applyEditBatch(hidden, [grid({ rows: 1_000_000, cols: 1_000_000 })])).toThrow(/400/);
    expect(serializeSvg(parseSvg(hidden))).toBe(before);
  });

  it("rejects recursive parents, direct or through <use>", () => {
    const nested = doc(`<g id="src"><rect width="10" height="10"/><g id="inner"/></g>`);
    expect(() => applyEditBatch(nested, [grid({ parentId: "src" })])).toThrow(/recursive/);
    expect(() => applyEditBatch(nested, [grid({ parentId: "inner" })])).toThrow(/recursive/);
    const indirect = doc(`<g id="other"/><defs><use id="src" href="#other"/></defs>`);
    expect(() => applyEditBatch(indirect, [grid({ parentId: "other" })])).toThrow(/recursive/);
  });

  it("rejects non-finite steps and non-positive scale", () => {
    expect(() => applyEditBatch(hidden, [grid({ stepX: Number.NaN })])).toThrow(/stepX/);
    expect(() => applyEditBatch(hidden, [grid({ rotationStep: Number.POSITIVE_INFINITY })])).toThrow(/rotationStep/);
    expect(() => applyEditBatch(hidden, [grid({ scaleStep: -0.1 })])).toThrow(/scale/);
    expect(() => applyEditBatch(hidden, [grid({ rows: 0 })])).toThrow(/rows/);
  });

  it("needs measurable bounds only for grid rotation or scaling", () => {
    const empty = doc(`<defs><g id="src"/></defs><g id="art"/>`);
    expect(() => applyEditBatch(empty, [grid({ rotationStep: 5 })])).toThrow(/no measurable bounds/);
    expect(tiles(empty, grid()).children).toHaveLength(12);
  });

  it("keeps clones aligned with a visible source when the parent has a different transform", () => {
    const moved = doc(`<g transform="translate(100 50)"><rect id="src" width="10" height="10"/></g><g id="art" transform="translate(10 0)"/>`);
    expect(tiles(moved, grid()).attrs.transform).toBe("matrix(1 0 0 1 90 50)");
  });

  it("measures a diamond <use> DAG in linear time", () => {
    const levels = Array.from({ length: 22 }, (_, i) => `<g id="l${i + 1}"><use href="#l${i}"/><use href="#l${i}"/></g>`).join("");
    const dag = doc(`<defs><rect id="l0" width="10" height="20"/>${levels}</defs><g id="art"/>`);
    const started = performance.now();
    const group = tiles(dag, grid({ sourceId: "l22", rows: 1, cols: 2, rotationStep: 90 }));
    expect(performance.now() - started).toBeLessThan(100);
    expect(group.children[1].attrs.transform).toBe("translate(30 0) rotate(90 5 10)");
  });

  it("stops at the traversal budget instead of walking an oversized source", () => {
    const huge = doc(`<defs><g id="src">${"<rect width=\"1\" height=\"1\"/>".repeat(20_001)}</g></defs><g id="art"/>`);
    expect(() => applyEditBatch(huge, [grid()])).toThrow(/too complex/);
  });

  it("does not default into the hidden group that holds the source", () => {
    for (const hide of [`display="none"`, `visibility="hidden"`, `style="display: none"`]) {
      const guide = doc(`<g id="guide" ${hide}><rect id="src" width="10" height="20"/></g><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"/>`);
      const group = tiles(guide, grid({ parentId: undefined }));
      expect(group.parent?.attrs.id).toBe("layer-02-artwork");
      expect(group.children).toHaveLength(12);
    }
  });

  it("rejects an explicit parentId that would not render", () => {
    const parents = [`<g id="p" display="none"/>`, `<g id="p" visibility="hidden"/>`, `<g style="display:none"><g id="p"/></g>`, `<defs><g id="p"/></defs>`, `<clipPath id="p"/>`, `<mask id="p"/>`];
    for (const parent of parents) {
      expect(() => applyEditBatch(doc(`<rect id="src" width="10" height="20"/>${parent}`), [grid({ parentId: "p" })]), parent).toThrow(/hidden or unrendered/);
    }
  });

  it("defaults to a rendered parent and resolves batch references", () => {
    const result = applyEditBatch(doc(`<defs><rect id="src" width="10" height="10"/></defs><g id="layer-02-artwork" inkscape:groupmode="layer" inkscape:label="02-artwork"/>`), [
      { op: "create_tile_clones", sourceId: "src", layout: "radial", count: 2, centerX: 0, centerY: 0 },
      { op: "update_style", targetId: "$0", style: { fill: "#ff0000" } },
    ]);
    expect(findById(parseSvg(result.svg), result.created[0])?.parent?.attrs.id).toBe("layer-02-artwork");
  });
});
