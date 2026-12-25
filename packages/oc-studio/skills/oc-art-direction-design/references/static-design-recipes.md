# Static Design Recipes

Starting points for display ads, social posts, posters, banners, mockups, and thumbnails. Adapt them
to the brief and brand; they are recipes, not rules to satisfy.

Attribution: concepts adapted from [`ArnavPuri/designskills`](https://github.com/ArnavPuri/designskills)
(MIT). Local-first here: fonts come from `oc_fonts` as local files (no font CDN links), icons from
`oc_icons` Lucide SVGs (no emoji as icons), imagery from client, stock, or hand-built sources (no
paid image-generation APIs). Static output carries no hover states or infinite animations.

## 1. Dimensions matrix

Platform specs change; confirm the current placement spec and file-weight limit before final export.

| Family | Placement | Size (px) |
| --- | --- | --- |
| IAB display | Medium rectangle / Large rectangle | `300×250` / `336×280` |
| IAB display | Leaderboard / Billboard | `728×90` / `970×250` |
| IAB display | Mobile banner / Large mobile banner | `320×50` / `320×100` |
| IAB display | Wide skyscraper / Half page | `160×600` / `300×600` |
| Meta | 4:5 feed / 1:1 / 3:4 | `1080×1350` / `1080×1080` / `1080×1440` |
| Meta | 9:16 Stories and Reels | `1080×1920` |
| Google PMax | Landscape / Square / Portrait | `1200×628` / `1200×1200` / `960×1200` |
| LinkedIn | Link image / Square / Portrait | `1200×627` / `1200×1200` / `1080×1350` |
| X | Landscape / Square / Header | `1200×675` / `1080×1080` / `1500×500` |
| Pinterest | Standard pin | `1000×1500` |
| YouTube | Thumbnail | `1280×720` |
| Web | Open Graph | `1200×630` |

Small display sizes (`320×50`, `728×90`) hold one short line, the mark, and one action. Recompose for
each size instead of scaling a master down.

## 2. Poster composition archetypes

| Archetype | Structure | Fits |
| --- | --- | --- |
| Z-pattern | Mark top-left -> offer top-right -> diagonal visual -> CTA bottom-right | Promotions, events |
| Focal centered | One hero object or word, wide quiet margins, support text below | Launches, single message |
| Layered editorial | Oversized headline partly behind a cutout subject, small metadata blocks | Culture, fashion, stories |
| Split / diagonal | Two fields divided by `clip-path: polygon(0 0, 62% 0, 46% 100%, 0 100%)` | Contrast, before/after |
| Two-column grid | Visual column plus text column on a shared baseline | Information-dense pieces |

**Type scale, four tiers** at 1080 px width (multiply by `width / 1080` for other canvases):

| Tier | Size | Use |
| --- | --- | --- |
| Display | 128-180 px | Hero word or number |
| Headline | 96-112 px | Main message |
| Body | 32-40 px | Support and proof |
| Caption | 24-28 px | Dates, legal, attribution |

Recheck the smallest tier on a phone; a proportional scale can fall below legibility on small canvases.

**Depth layers**, back to front; use only what the message needs:

- **Mesh:** two or three soft `radial-gradient` fields in brand colors.
- **Scrim:** `linear-gradient(to top, rgba(0,0,0,.72), rgba(0,0,0,0) 60%)` behind text on photos.
- **Grain:** SVG `feTurbulence` (`type="fractalNoise"`, `baseFrequency="0.8"`) at 4-10% opacity.
- **Halftone:** a repeated `radial-gradient` dot pattern or SVG `<pattern>` at low opacity.

**Print:** add 3 mm bleed on every side, keep essential content at least 3 mm inside the trim, supply
300 DPI raster content, and confirm color profile and marks with the printer.

## 3. Banner archetypes

| Archetype | Recipe |
| --- | --- |
| Hero `1440×600`: split | Copy in one half, visual in the other |
| Hero: scrim | Full photo with a directional scrim under left-aligned copy |
| Hero: asymmetric | About 62/38 split; the visual may break the dividing edge |
| Hero: full-bleed | One image or field, one short centered headline |
| Promo: discount | The percentage or price is the largest element; terms stay readable |
| Promo: launch | Product hero, short name, one benefit, date or CTA |
| Promo: countdown | Large figures with `font-variant-numeric: tabular-nums`; use a real deadline only |
| Email `600px` | Table layout, live text, system font fallbacks, `alt` text, solid-color fallback behind images, padded-cell button; no `clip-path` or SVG filters |
| Web strip | One line plus one action, aligned to the page container |
| Sidebar `300×600` | Vertical stack: mark, visual, headline, proof, CTA |

## 4. Device mockup frames

Frame real screenshots from the Desktop Browser or `hyperframes capture`; never redraw the client's
UI. Capture at the screen's aspect ratio so `object-fit: cover; object-position: top` crops little.
The frames are generic, with no manufacturer marks. Sizes are CSS px; scale the whole frame uniformly.

| Frame | Spec |
| --- | --- |
| Phone | Screen `390×844`; 12 px bezel (outer `414×868`); radius outer 56 / screen 44; pill `120×34`, 11 px below screen top |
| Laptop | Screen `1280×800`; lid padding 16 px sides and top, 24 px bottom (outer `1312×840`); radius `20 20 0 0`; base `1520×24` with radius `0 0 16 16`; center notch `200×8` |
| Browser window | Width `1280`; bar 48 px; radius 12; 12 px dots at x = 16, 36, 56; address pill 28 px high; screenshot below |

```css
.stage { perspective: 1600px; }
.tilt  { transform: rotateY(-14deg) rotateX(4deg); transform-style: preserve-3d; }
.tilt  { box-shadow: 40px 48px 80px rgba(0, 0, 0, .28); }

.fan > * { position: absolute; transform-origin: 50% 100%; }
.fan > :nth-child(1) { transform: translateX(-240px) rotate(-8deg); }
.fan > :nth-child(2) { transform: translateY(-32px); z-index: 1; }
.fan > :nth-child(3) { transform: translateX(240px) rotate(8deg); }
```

Keep tilt modest enough that on-screen text stays readable.

## 5. YouTube thumbnail craft

- **3-second rule:** subject and promise read almost instantly.
- **3 elements at most:** for example face or object, headline, and one accent.
- **Headline:** bold and at least 60 px on a `1280×720` canvas; a few words that add to the title.
- Keep the bottom-right corner clear for the duration badge.
- **Downscale check:** export a `168×94` copy and view it at 100%. If the subject or headline is lost,
  enlarge, simplify, or raise contrast.

## 6. Ratios and contrast

- **60-30-10:** dominant, supporting, accent. At most three colors plus neutrals.
- **Hierarchy:** headline at least 3× body size.
- **1.618:** a useful ratio for splits, margins, and steps between type sizes.
- **WCAG contrast:** at least `4.5:1` for body text, `3:1` for large text and UI elements. Measure
  against the lightest or darkest part of the image actually behind the text.
- **Line shape:** `text-wrap: balance` on headlines; check for orphans in the rendered output.
