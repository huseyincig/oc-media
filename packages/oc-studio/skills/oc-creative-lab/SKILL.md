---
name: oc-creative-lab
description: Convene a multi-model creative council for campaign/series ideation on open-ended briefs — blind parallel brainstorming, cliché filtering, anonymized concept critique, Pareto comparison, and beat-by-beat script/storyboard handoff; skipped for already-concrete production requests.
---

# Creative Lab Council Method

Use this method when a brief needs distinct concepts before production: campaign concepts, ad
angles, brand launches, or shareable Shorts/Reels/post series. The council chair orchestrates
independent seats on different configured models, filters clichés and model echoes, and presents a
non-dominated shortlist for user selection. It is a decision method, not a production recipe;
hands off technical execution to existing production skills.

## Mode selection and skip rule

- **Skip Council:** the brief is already concrete and decisive (fixed message, format, assets, and
  deliverables) -> go straight to production. Do not convene seats for execution details.
- **Fast Council (1 round):** 2-3 blind parallel seats, no separate critique round. Use for
  generating 5-10 shareable Shorts/Reels/post series ideas where speed matters more than deep
  falsification. Apply cliché anti-goals and mechanism deduplication, then present a shortlist.
- **Full Council (max 2 rounds):** 3-4 blind parallel seats across different configured models and
  lenses, plus one anonymized critique & falsification round. Use for high-stakes client campaign
  concepts, ad angles, brand launches, or "develop 5 non-ordinary ideas, critique them, storyboard
  the strongest".

State the chosen mode and why before delegating. Use a compact working brief drawn from the
campaign context and approved brand memory; keep campaign drafts inside
`projects/YYYY-MM-DD-slug/`, never in `brand/`.

## Creative Preflight (optional, about 30 seconds)

A quick sanity check before production, including skip-council jobs. It is **not** an approval gate:
fix or note a gap and continue.

- Does it fit the brand kit and brand voice?
- Which local/shared assets, fonts, and icons already exist?
- Is the script and language feasible (glyph coverage, voice, caption length)?
- Can free local or keyless tools deliver it?

## Round 1 — Blind parallel ideation (anti-anchoring & cliché filtering)

The council chair sends **every seat the identical compact brief** plus:

- **Hard Gates (pass/fail):** brief fidelity (objective, audience, mandatory claims, format),
  brand safety and licensing, and realistic producibility with local desktop tools on
  standard / <= 4 GB VRAM hardware (no paid cloud generation or unavailable plugins).
- **Soft Criteria:** originality, 0-2s hook power, audience resonance, visual/motion clarity,
  local production effort.
- **Explicit Cliché Anti-Goals:** name and forbid the **3-5 first obvious category clichés** up
  front (for example generic before/after, glowing AI aura, stock handshake, "revolutionize" copy).
  Any concept that leans on one is invalid, not merely lower-scored.

Rules: **no favourite idea, no peer drafts, no rankings** in Round 1; seats work independently so
one model's biases cannot anchor the table. Assign complementary lenses purely through prompt
text, on **distinct configured models** across seats. Before spawning parallel council seats,
confirm at least 2 distinct models will actually run; when every seat would inherit the same
session model, switch to single-model fast ideation (divergent angles in one pass) rather than
spending tokens on identical-model copies.

| Lens | Perspective |
| --- | --- |
| Disruptor / Lateral Angle | Reframes the category assumption; strategy/audience perspective |
| Audience Tension / Shareability | Finds the friction, taboo, or share trigger; narrative/copy perspective |
| Visual & Motion Craft | Starts from a distinctive frame or motion mechanism; visual/motion perspective |

Each seat returns compact **concept cards (50-250 words per concept)**:

1. Name & Hook Mechanism (why it stops the scroll, in one sentence)
2. Concrete 0-2s Opening Moment (frame-accurate, sound-off legible)
3. Audience Tension (the specific belief, friction, or desire it exploits)
4. Local Production Route (`Inkscape` / `GIMP` / `Krita` / `HyperFrames` / `MakeMyClip` /
   `FFmpeg` / `oc-pixabay`)
5. Strongest Self-Objection (how it could fail or still feel cliché)
6. Unknowns (facts or assets that must be verified)

## Pre-critique hygiene — mechanism deduplication & echo collapse

Before any critique, the council chair:

1. **Deduplicates by underlying creative mechanism, not phrasing.** Two cards built on the same
   trick (e.g., split-screen reveal) count as one mechanism even if worded differently.
2. **Collapses echoes from the same model family into one root** and logs the collapsed count.
   Repeated phrasing from related models is **never** consensus or independent validation. If
   every seat ran on one inherited session model, that collapse is expected — use the
   single-model fast ideation preflight above instead of spawning identical-model copies.
3. **Shuffles and anonymizes** surviving candidates as `Concept A`, `Concept B`, `Concept C`, ...
   Strip seat, model, and lens labels from the critic packet.

Never pass raw transcripts to the critic or the user: pass only the compact brief, anonymized
cards, and a `<= 200`-word running summary.

## Round 2 — Anonymized critique & falsification (Full Council only)

An **independent critic / challenger** (not a Round-1 seat) evaluates the anonymized packet:

- **Hard Gates first:** pass/fail per concept with the exact failing reason; failed concepts are
  eliminated before soft assessment.
- **Soft Bands** only — `supported` | `partial` | `weak` | `unknown` — never fake decimal scores
  such as `8.7/10`. Assess: Originality vs. Anti-Goals, 0-2s Hook Power, Audience Resonance,
  Visual/Motion Clarity, Local Production Effort.
- **Falsification challenge:** take the leading concept and explicitly test it against the
  **strongest simpler alternative**. State what would disprove the lead, and keep the simpler
  option if it delivers comparable impact with less risk or effort.
- Record minority dissent worth preserving rather than averaging it away.

**Stop rules (hard cap 2 rounds):** stop immediately if echo `>= 50%`, novelty is diminishing,
or a clear Pareto frontier has emerged. Do not run a third round to chase consensus.

**Quorum:** synthesis requires usable cards from at least 2 seats. Retry a failed or empty seat
once; if still below 2, report it and offer single-model ideation labelled as such. Never treat
silence as agreement.

## Synthesis, approval gate & production handoff

Write `projects/YYYY-MM-DD-slug/concepts.md` with a **Pareto frontier of 3-5 non-dominated
concepts** (for example: Boldest Original, Highest Shareability, Fastest Clean Local Execution,
Hybrid), preserving:

- Recommendation / Hybrid (and why it is non-dominated)
- Comparison Matrix (Hard Gates + Soft Bands)
- Strongest Rejected & Why
- Preserved Minority Dissent
- Open Questions
- Participating Models/Lenses (including collapsed echo count)

When concepts get visual mockups, name alternatives with matching clean stems (`concept-a.*`,
`concept-b.*`) in the same folder and file type so the Compare tab can offer them as a quick pair.

**Pause for user selection (or blend)** unless the user explicitly asked to proceed straight to
storyboard/production. Once a concept is chosen, expand it into
`projects/YYYY-MM-DD-slug/storyboard.md`: beat-by-beat video timeline, slide-by-slide carousel,
or multi-part series arc with Visual/Motion, Copy/Voiceover, Captions/Safe-Zones, Sound Design,
and Local Tool Route. Then hand off to the existing production skills without duplicating their
technical steps.

Copy-pasteable templates: `references/council-templates.md` (load on demand).
