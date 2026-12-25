# Carousel Design Recipes

Attribution: concepts adapted from [`moihars/carousel-skill`](https://github.com/moihars/carousel-skill)
and [`mayorXBT/carousel-claude-skill`](https://github.com/mayorXBT/carousel-claude-skill) (MIT).
Production here uses native local tools only; there is no separate carousel runner. Treat text length
as a legibility judgment on the rendered slide, not a character cap.

## 1. Single-argument angle briefing

One carousel makes one argument. When the angle is open, brief 2-3 options:

| Angle pattern | Opens with |
| --- | --- |
| Counterintuitive stat | A verified number that contradicts an assumption |
| Customer proof | A real result or quote from a real customer |
| Practical checklist | A task the audience can act on today |
| Deadline / compliance | A real date or obligation and what it requires |

For each angle give the **literal slide-1 hook**, **why it earns attention**, and its **explicit
weakness** (for example: needs a source, narrow audience, ages fast). Recommend one. If the request
already fixes the angle, proceed without a separate briefing.

## 2. Slide archetypes

| # | Archetype | Content |
| --- | --- | --- |
| 1 | `cover/hook` | The hook and a reason to swipe |
| 2 | `statement/body` | One claim with short support |
| 3 | `points` | ✓ / ✗ pairs (drawn or Lucide icons) |
| 4 | `stat/number` | One hero number per slide, with its context and source |
| 5 | `ranked` | At most 8 rows, one callout |
| 6 | `comparison` | A vs. B on the same criteria |
| 7 | `process` | Ordered steps with connectors |
| 8 | `list` | 3-5 action items |
| 9 | `checklist` | Saveable checks |
| 10 | `case/quote` | A real quote with attribution |
| 11 | `image` | Real screenshot or photo with a caption |
| 12 | `cta` | One next step; name the brand in the body so someone landing on this slide has full context |

Use only the archetypes the argument needs.

## 3. Swipe rhythm and visual variety

- Alternate card themes: `ink`, `light`, `tint`, `accent`. Do not repeat the same card skeleton
  back-to-back.
- Background treatments: `none`, `blobs`, `grid`, `lines`, `paper`, `noise`, `bignumber`
  (watermark), `glow`. Keep them behind the text and quiet enough to preserve contrast.
- Compose the style on three axes, **font × color × purpose** (for example editorial serif × warm
  neutral × customer proof), and hold it across the set.
- Keep margins, page marker, and brand position stable while layouts vary.

## 4. Format presets

| Preset | Ratio | Size (px) |
| --- | --- | --- |
| Instagram / Meta feed | 4:5 | `1080×1350` |
| LinkedIn document | 4:5 | `1080×1350` |
| Square feed | 1:1 | `1080×1080` |
| Story | 9:16 | `1080×1920` |
| TikTok photo | 9:16 | `1080×1920` |
| Widescreen / deck | 16:9 | `1920×1080` |

On 9:16, keep content clear of platform UI bands. Confirm each platform's current upload rules.

## 5. Production

Read palette, typography, logo rules, and disclosures from `brand/brand-kit.json` first. Then pick
one path for the set:

- **Editable vector slides:** `oc-inkscape` MCP, with `.svg` masters in the project's `sources/`.
- **Data or screenshot slides:** HyperFrames HTML, with `oc_infographic` for data graphics where the
  tool is available (see `infographic-design-guide.md`), exported with `hyperframes snapshot` at 2x
  PNG (confirm flags with `--help`).

Name exports in swipe order (`01-cover.png`, `02-stat.png`, ...), then view them in sequence and at
thumbnail size.
