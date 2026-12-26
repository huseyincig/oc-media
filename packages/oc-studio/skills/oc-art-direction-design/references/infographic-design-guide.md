# Infographic Design Guide

Attribution: concepts adapted from
[`aosoficial/agent-infographic-skill`](https://github.com/aosoficial/agent-infographic-skill) and
[`antvis/Infographic`](https://github.com/antvis/Infographic) (MIT).

## 1. Evidence pack and takeaway

Before layout, write the **5-second takeaway** in one sentence, then list each number, quote, and
claim with its source and status:

| Status | Meaning | Use |
| --- | --- | --- |
| `verified` | Traced to a real source you checked | May be shown as fact, with the source |
| `inference` | Reasoned from verified items | Label as an estimate or interpretation |
| `unknown` | No source | Leave out or ask |

Never invent figures or quotes to fill a layout.

## 2. Layout families by topology

**Selection test:** say "The content is mainly ___" in one sentence, and pick the family whose shape
matches that relationship.

| Family | Use when |
| --- | --- |
| Convergence | Several inputs lead to one outcome |
| Concentric | A core is surrounded by widening scopes |
| Layers | Items stack and each depends on the one below |
| Overlap | Sets share something that matters |
| Binary comparison | Two options differ on the same criteria |
| Annotated chart | Magnitude or trend is the point; annotate what to notice |
| Real screenshot | The product or evidence itself is the clearest proof |

## 3. Anti-slop craft guidance

Practical editorial craft to raise visual quality. It is not a score or an approval gate; weigh each
point against the brief.

| Principle | Craft question |
| --- | --- |
| Five-second takeaway | Is the main point obvious first? |
| Visual job | Does each element explain, prove, or orient? |
| Evidence integrity | Are sources, units, dates, and scales honest? |
| Topology fit | Does the shape match the relationship? |
| Editorial hierarchy | Is there a clear first, second, and third read? |
| Human specificity | Are there concrete names, cases, and details from this subject? |
| Mobile legibility | Does essential text read on a phone? |
| Batch originality | Do pieces in a set differ in more than words and color? |

**Red-team questions:**

1. With a competitor's logo swapped in, would anything stop making sense?
2. Can a first-time viewer state the point after five seconds?
3. Which element could be removed with no loss?
4. Can every number and quote be traced to a source?
5. Was the layout chosen for the content's relationship, or for decoration?
6. Next to the rest of the batch, is this the same template with the words swapped?

**240px batch thumbnail check:** view the set together at 240 px wide. Each piece should show a
distinct focal point and a readable main message.

## 4. `oc_infographic` or `oc-inkscape`

| Need | Use |
| --- | --- |
| Ready-made data, process, comparison, or hierarchy graphic (about 200 templates) | `oc_infographic` |
| Infographic as a scene inside a HyperFrames video (timed composition holding a static frame; any GSAP motion is authored separately) | `oc_infographic` |
| Custom brand poster, logo, or print PDF | `oc-inkscape` |
| Any SVG the user wants to open and edit in Inkscape | `oc-inkscape` |

AntV Infographic renders its text as HTML in `<foreignObject>` inside SVG. Its output is a
HyperFrames-ready HTML composition, rendered with HyperFrames or the Desktop Browser. **Do not open or
edit it in Inkscape.** For an editable version, rebuild it in `oc-inkscape` with pure SVG `<text>`.

`@antv/infographic` is loaded strictly from the managed `oc-studio` npm prefix (installed via
`oc_doctor_apply` with the optional target `antv-infographic`); untrusted client workspace
`node_modules` copies are ignored.

### Offline workflow

Rendering runs 100% offline with local `oc_icons` Lucide SVGs and local fonts; nothing is requested
from `weavefox.cn` or any other service.

1. `oc_infographic` with `action: "templates"` to choose a template.
2. Install every referenced icon with `oc_icons` (`action: "install"`) and needed fonts with
   `oc_fonts`.
3. `oc_infographic` with `action: "render"` and the DSL (`mode: "static"` for stills,
   `mode: "hyperframes"` for a timed HyperFrames composition holding a static frame — any GSAP
   motion timeline is authored separately in HyperFrames Studio). Pass a unique `compositionId`
   (defaults to `"main"`) whenever the infographic is mounted inside another HyperFrames video
   composition so timelines never collide.
   For portable `@font-face` embedding in standalone HTML (beyond OS system fonts), first copy the
   chosen font files installed by `oc_fonts` into `<workspace>/assets/fonts/`.
4. `hyperframes snapshot` for a 2x PNG, or mount the composition in a HyperFrames video. Confirm
   flags with `--help`.
5. Look at the rendered result for clipped text, missing icons, and contrast.

## 5. AntV DSL quick rules

First line `infographic <template>`; indent by two spaces.

```text
infographic list-row-simple-horizontal-arrow
data
  title Release in three steps
  lists
    - label Draft
      desc Write one clear brief
      icon lucide/pencil
    - label Review
      desc Check facts and contrast
      icon lucide/search-check
    - label Publish
      desc Export and verify
      icon lucide/send
theme
  palette
    - "#1F4E79"
    - "#2E8B8B"
    - "#D9822B"
```

The example is illustrative; confirm the template name with `action: "templates"`.

| Template family | Primary `data` field |
| --- | --- |
| `list-*` | `lists` |
| `sequence-*` | `sequences` |
| `compare-*` | `compares` |
| `hierarchy-*` | `root` (`hierarchy-structure` uses `items`) |
| `chart-*` | `values` |

- `icon` takes `lucide/<name>` or a local keyword.
- Never use `ref:search:`, `ref:url:`, or `ref:remote:` (or an equivalent object source); they request
  remote resources.
- Set `theme` `palette` from `brand/brand-kit.json`.
