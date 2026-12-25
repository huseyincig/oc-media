# Shotcraft Motion Recipes (HTML/CSS/GSAP)

Camera-move cards that fill gaps in the HyperFrames registry. Load only when a shot calls for one.

> Technique adapted from Vincentwei1021/video-shotcraft (Apache-2.0); reimplemented in HTML/CSS/GSAP, modified.

Keep that line in the composition source or delivery notes whenever a recipe is used. Values are
starting points that have not been render-tested here; verify each shot with `hyperframes check` and
a frame review.

## Shared rules

- One paused GSAP timeline per composition, registered last.
- Motion depends only on timeline time: no `requestAnimationFrame`, `setTimeout`, or `setInterval`.
- Pure HTML/CSS/GSAP: never Remotion or React, and never port the upstream TSX demos; write from the
  card.
- Measure layout once, before building tweens. Seed any randomness.
- Use the project's own brand and content; never copy source-film branding.

## Check the registry first

Run `hyperframes catalog` before hand-building. Reuse these existing blocks instead of a recipe:
`exploded-stack` (exploded view), `light-leak`, `beat-freeze-cut` (freeze/annotate, also
`freeze-frame-dressing`), `camera-dolly-zoom`, `iris-reveal`, and the registry's whip pan. The
overlap check covered registry names and selected descriptions, not all block source.

## R1 — Surface fly-over (4-5 s)

- Steep perspective plane (`rotateX`/`rotateY`) travelling along a path; blur the far side.
- Words start at `translateZ` 120-180 px and drop with `power2.in`, staggered but overlapping, in
  travel order.
- A blurred shadow clone shrinks to zero as height reaches zero.
- Source card: `references/shots/camera/graze-face-tour.md`.

## R2 — Fixed-camera side glide (4 s)

- Constant `perspective: 1100px`, origin `30% 58%`, `rotateY(-60deg) rotateZ(-2deg)`.
- Tween only the wide page's local `x` from 60 to -4100 with
  `CustomEase(.3,.12,.72,.9)` (register GSAP `CustomEase`).
- Three ghost copies lag 0.05 / 0.11 / 0.16 s; opacity follows speed.
- For a full UI page; `perspective-marquee` covers marquee-style content.
- Source card: `references/shots/camera/steep-tilt-glide.md`.

## R3 — Tilt reveal

- `transformOrigin: "50% 100%"`.
- `rotateX` 86 -> 83 (0-0.67 s), -> -2.2 (to 2 s), -> 0 (to 2.33 s).
- On the same progress: `perspective` 700 -> 1500 and `scale` 2.5 -> 0.84. Background parallaxes
  down. Then push `scale` 1 -> 1.018.
- Source card: `references/shots/camera/overhead-camera-moves.md`.

## R4 — Tabletop drop

- Cards lie at `rotateX(62deg)`.
- Pan `x` only, 760 -> -360 (0-1.67 s); hold 0.27 s on the pick.
- Then over about 0.93 s run together: `rotateX` -> 0, `scale` 1 -> 2, `x` -> 0.
- Transform order: `translateX rotateX scale`.
- Source card: `references/shots/camera/overhead-camera-moves.md`.

## R5 — Drone dive

- One progress value drives `rotateX` 72 -> 0, `scale` 0.42 -> 1.35, and translate, with the origin
  on the hero card.
- 0.8 s establish with a -2.5% lift; 0.83 s `power2.in` covering 82%; 0.67 s `power4.out` for the
  remaining 18%; hold 1.2 s.
- Rasterize at final size so the close framing stays sharp.
- Source card: `references/shots/camera/space-camera-moves.md`.

## R6 — Crash zoom

- Hold at least 1 s, pull back 3-4% over 0.23 s, then `scale` 1 -> 2.6 in 0.2 s with `power3.in`.
- Finish one of two ways: settle to 2.45 in 0.17 s, or shake `14px * exp(-t/0.06)` for 0.2 s
  (`t` = time since impact, computed from the timeline).
- Extends `yt-camera-move` and `camera-shake`. Use at most twice per film.
- Source card: `references/shots/camera/crash-zoom-punch.md`.

## R7 — Bullet-time orbit

- Two clocks: content time decelerates over 0.27 s, freezes for 1.73 s, then resumes; camera time
  keeps running. Derive both from timeline time.
- `transform-style: preserve-3d`, `perspective: 1800px`; `rotateY` 0 -> -52 (0.87 s), drift 0.4 s,
  return 0.73 s.
- Sparks sit at different `translateZ` depths.
- No registry freeze-orbit equivalent was found.
- Source card: `references/shots/camera/tension-camera-moves.md`.

## R8 — Pull-back isolation

- `scale` 2.2 -> 0.62 over 3.67 s with `power2.out`, origin on the hero.
- From 1 s, siblings switch off nearest first, one every 0.27 s. Each takes 0.53 s to reach
  `opacity: 0`, `brightness(0.3)`, `blur(5px)`, `scale: 0.97`. The background darkens.
- Extends `pull-back-reveal`.
- Source card: `references/shots/camera/tension-camera-moves.md`.

## R9 — Letterform zoom

- An SVG mask cuts a giant word out of a cover, with the next page behind.
- Scale the cover by `30^u`; `u` runs 0 -> 1 over 1.73 s with `CustomEase(.6,0,.85,.5)`. Origin at
  the measured centre of one glyph stroke (measure after fonts load).
- Fade the cover between scale 14 and 26. The next page scales 1 -> 1.08.
- Source card: `references/shots/transition/transition-travel.md`.

## R10 — Semantic circle iris

- Avatar, ring, and `clip-path` share one `cx`/`cy`.
- SVG ring `r` 36 -> 300 and `stroke-width` 72 -> 44 over 0.93 s with `expo.out`. The `clip-path`
  circle tracks the ring edge, then grows `+2400px` in 1 s.
- Old scene `scale` 1.03 -> 1.22 with `brightness(0.45)`.
- Fuses `iris-reveal` and `match-cut`.
- Source card: `references/shots/transition/circle-match-iris.md`.

## R11 — Line carry

- `3840px` world. One SVG path runs progress bar -> straight run -> right angle -> next card frame.
- Camera `x` 0 -> -1920 in 1.87 s. Drawn length = `1144 + camera offset`, so the pen stays at
  `x ≈ 1480`.
- Card content appears after the frame closes. Use once per film.
- Source card: `references/shots/transition/line-carry-transition.md`.

## R12 — Occluder cut

- A `3280px` soft-edged foreground crosses in 0.47 s with `CustomEase(.3,0,.7,1)`.
- `tl.set` swaps scenes at full cover; the old scene drifts to `-28px`, the new one settles from
  `+28px`.
- Variant: two diagonal `clip-path` halves slam shut with `power2.in`, plus a 0.1 s flash and
  shake.
- Source card: `references/shots/transition/transition-hidden-cut.md`.

## R13 — Mosaic reframe

- 12 tiles with three coordinate tables: grid, feature, cascade.
- Tween `x`/`y`, `width`/`height`, and `rotation` separately with `CustomEase(.75,0,.15,1)`: 0.87 s,
  then 1 s. Size lags 0.07 s and rotation 0.13 s; a toggle pill leads by 0.13 s.
- Images use `object-fit: cover`.
- Source card: `references/shots/transition/mosaic-reframe.md`.

## R14 — Threes-to-ones

- Until 1.6 s, pose from `q = Math.floor(t * 10) / 10`: about 69 px steps with alternating squash
  and ±5°.
- Then two impact frames and a full-rate dash with `power3.out`, a 40 px overshoot, and a landing
  squash.
- Extends `stop-motion-cadence`, which is stepped only.
- Source card: `references/shots/rhythm/sakuga-timing-shift.md`.

## R15 — Card flock

- Three cards follow one Catmull-Rom path from edge-on into a stair (1.47 s), keep rotating about
  10°/s, then collapse to the centre in 0.33 s with `power1.in`.
- One `feTurbulence` ring (fixed `seed`) expands and a huge word lands `scale` 1.22 -> 1 in 0.47 s.
  No blur.
- Source card: `references/shots/transition/card-flock-tumble.md`.

Source paths are relative to the upstream `Vincentwei1021/video-shotcraft` repository.
