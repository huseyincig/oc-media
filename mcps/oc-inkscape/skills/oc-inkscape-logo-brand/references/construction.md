# Logo construction reference

Load on demand when rebuilding a mark from a reference image or debugging its geometry.

Attribution: a clean-room adaptation of ideas from
[`davidpastorvicente/image-to-svg-skill`](https://github.com/davidpastorvicente/image-to-svg-skill)
(commit `5832eaac5b0f3e7ae5dbb377041c4d4d6d34dae1`, MIT License), rewritten for the `oc-inkscape`
tools. Tracing or redrawing a mark does not grant rights to it; rebuild only
artwork the client owns or has licensed.

## Measure, don't eyeball

1. Read the reference's pixel size and use a matching `viewBox`, so reference pixels map 1:1 to user
   units.
2. Record real coordinates before drawing: outer bounds, symmetry axis, circle centres and radii,
   stroke widths, gap widths and repeated angles. Zoom into the image region to read them.
3. Express the measurements as primitives (`circle`, `rect`, `polygon`); use free paths only where no
   primitive fits.
4. Compare with `doc_render_preview` region zooms, and read bounds with
   `doc_inspect { docId, includeGeometry: true }`. Correct the numbers, not the look by trial and
   error.

## Mirror one half

For a bilaterally symmetric mark, draw one half up to the measured axis `x = a`, then link the other
half so both cannot drift apart:

```text
doc_edit_batch ops: [{ op: "create_clone", sourceId: "half-left", id: "half-right",
  transform: { matrix: [-1, 0, 0, 1, <2a>, 0] } }]
```

`doc_lpe { lpe: "mirror_symmetry" }` is the in-path alternative for `<path>` targets. Check for
intentional asymmetry (lettering, highlights) before mirroring.

## Repeated geometry

Define a repeated element once and place it with `create_tile_clones`:

```text
{ op: "create_tile_clones", sourceId: "petal", layout: "radial", count: 8, centerX: 512, centerY: 512 }
{ op: "create_tile_clones", sourceId: "dot", layout: "grid", rows: 3, cols: 4, stepX: 48, stepY: 48 }
```

A visible source stays in place as tile 0. Put the source in `<defs>` to generate every tile (and to
use a radial `startAngle`). The limit is 400 clones per operation. Clones follow edits to the source.

## Holes, winding and seams

- A hole needs both contours in **one** path (`doc_path_ops { op: "combine" }` or `difference`). A
  white shape on top is not a hole and fails on any other background.
- With `fill-rule: nonzero` the inner contour must run opposite to the outer one; `evenodd` ignores
  direction. Set the rule explicitly and test the mark on a contrasting backdrop.
- Abutting same-colour shapes can show hairline anti-aliasing seams. `union` them; where they must
  stay separate (different colours), overlap the lower shape slightly under the upper one.
- Inspect joins with a region zoom at a high scale and again at 32px.

## Filter preview caution

**Unverified locally:** Inkscape 1.4 has been reported to preview `feDropShadow` incorrectly. If you
author that primitive by hand, check the exported file in the target renderer as well. The
`create_filter` kind `drop_shadow` builds the shadow from separate blur, offset, flood, composite
and merge primitives instead. Logo masters should read correctly with no filter at all.
