# Creative Lab Council — Templates

Copy-pasteable templates for `oc-creative-lab`. Keep all seats blind in Round 1; anonymize before
Round 2. Never name a concrete role or model family inside anonymized cards.

## 1. Round-1 Blind Seat Concept Card

```markdown
Compact brief: <one paragraph: objective, audience, channels, mandatory claims, format>
Hard Gates (pass/fail): brief fidelity | brand safety & licensing | local <= 4 GB VRAM producibility
Soft Criteria: originality | 0-2s hook | audience resonance | visual/motion clarity | local effort
Cliché Anti-Goals (forbidden): <3-5 first obvious category clichés, named explicitly>
Lens: <Disruptor / Lateral Angle | Audience Tension / Shareability | Visual & Motion Craft>

### Concept <1..N> (50-250 words)
- Name & Hook Mechanism: <title; one sentence on why it stops the scroll>
- Concrete 0-2s Opening Moment: <frame-accurate, sound-off legible>
- Audience Tension: <specific belief, friction, or desire>
- Local Production Route: <Inkscape / GIMP / Krita / HyperFrames / MakeMyClip / FFmpeg / oc-pixabay>
- Strongest Self-Objection: <how it fails or still feels cliché>
- Unknowns: <facts or assets to verify>
```

Return only the cards. No ranking, no favourite, no reference to other seats.

## 2. Round-2 Anonymized Critique & Falsification Check

```markdown
Running summary (<= 200 words): <mechanisms, collapsed echoes, open risks>
Submitters, models, lenses, and raw transcripts are withheld.

### Hard Gates (eliminate on any FAIL; state exact reason)
| Concept | Brief fidelity | Brand safety / licensing | Local <= 4 GB VRAM producibility | Gate |
| --- | --- | --- | --- | --- |
| Concept A | pass/fail | pass/fail | pass/fail | pass / FAIL (<exact reason>) |

### Soft-Band Matrix (supported | partial | weak | unknown; no decimals)
| Concept | Originality vs Anti-Goals | 0-2s Hook Power | Audience Resonance | Visual/Motion Clarity | Local Production Effort |
| --- | --- | --- | --- | --- | --- |
| Concept A | <band> | <band> | <band> | <band> | <band> |

### Falsification Check
- Leading concept: <Concept X> — <mechanism in one sentence>
- Strongest simpler alternative: <Concept Y> — <mechanism in one sentence>
- What would disprove the lead: <concrete condition or evidence>
- Verdict: <keep lead / switch to simpler alternative> — <reason>
- Minority dissent worth preserving: <note>
```

## 3. `projects/YYYY-MM-DD-slug/concepts.md`

```markdown
# Concept Frontier — <campaign slug>

Brief: <compact brief link or summary> | Council mode: <Fast / Full> | Rounds used: <1 / 2>

## Pareto Frontier (3-5 non-dominated concepts)
| Label | Concept | Distinct mechanism | Why non-dominated | Hard Gates | Soft bands |
| --- | --- | --- | --- | --- | --- |
| Boldest Original | <Concept A> | <mechanism> | <edge> | pass | <bands> |
| Highest Shareability | <Concept B> | <mechanism> | <edge> | pass | <bands> |
| Fastest Clean Local Execution | <Concept C> | <mechanism> | <edge> | pass | <bands> |
| Hybrid | <blend of A + C> | <mechanism> | <edge> | pass | <bands> |

## Recommendation / Hybrid
<Chosen direction and why; note any user selection or blend.>

## Strongest Rejected & Why
<Best discarded concept, its mechanism, and the exact gate, anti-goal, or falsification reason.>

## Preserved Minority Dissent
<Minority view kept on record, with the condition under which it becomes the lead.>

## Open Questions
- <Fact, asset, claim, or platform constraint to verify before production.>

## Participating Models/Lenses
| Seat lens | Model / model family | Cards returned | Root concepts kept |
| --- | --- | --- | --- |
| Disruptor / Lateral Angle | <model> | <n> | <n> |
| Audience Tension / Shareability | <model> | <n> | <n> |
| Visual & Motion Craft | <model> | <n> | <n> |
| Independent critic / challenger | <model> | Round 2 | — |

Echo collapse: <n> same-family echoes collapsed into <m> roots (<pct>% echo).
```

## 4. `projects/YYYY-MM-DD-slug/storyboard.md`

```markdown
# Storyboard — <chosen concept>

Source: `concepts.md` -> <Concept label> | Format: <Short-form video / Carousel / Series>

## Beat-by-beat short-form video
| Beat | Time | Visual/Motion | Copy/Voiceover | Captions/Safe-Zones | Sound Design | Local Tool Route |
| --- | --- | --- | --- | --- | --- | --- |
| 0-2s hook | 0.0-2.0s | <frame-accurate opening> | <distinct spoken + <=6-word on-screen hook> | <9:16 safe zone> | <music hit / SFX> | <tool> |
| Development | 2.0-6.0s | <visual reset> | <one idea per beat> | <2-4 words/beat> | <ducked bed> | <tool> |
| Proof | 6.0-10.0s | <concrete detail> | <claim + evidence> | <UTF-8, readable at phone size> | <beat-locked SFX> | <tool> |
| Close / CTA | 10.0-12.0s | <held CTA frame> | <call to action> | <clear of UI bands> | <resolve> | <tool> |

## Carousel / Series variant (if selected)
| Slide / Part | Visual/Motion | Copy | Captions/Safe-Zones | Local Tool Route |
| --- | --- | --- | --- | --- |
| 1 / Part 1 | <opening frame> | <hook> | <title safe area> | <tool> |
| 2..N | <progression> | <one idea per slide/part> | <margins, ratio> | <tool> |

## Local Tool Handoff
- Sources: `projects/YYYY-MM-DD-slug/sources/` | Drafts: `exports/` | Finals: `deliverables/`
- Tool chain: <Inkscape / GIMP / Krita / HyperFrames / MakeMyClip / FFmpeg / oc-pixabay>
- Downstream skills: <existing production skills; do not duplicate their technical steps>
- Pre-delivery checks: brand memory `brand/`, mandatory disclosures, ratio & safe zones, quality review
```
