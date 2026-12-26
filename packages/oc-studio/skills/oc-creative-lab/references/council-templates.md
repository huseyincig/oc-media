# Creative Lab Council — Templates

Copy-pasteable templates for `oc-creative-lab`. Keep ideation seats blind; anonymize before
critique. Chair tracking labels never enter an anonymized packet.

## 1. Independent seat call + Round-1 blind Idea Cards

```text
oc_delegate {
  agent: "creative-lab-seat",
  seatModel: "<provider/model>",
  seatRound: "ideation",
  seatLens: "<Lateral/surprising | Audience/shareability | Visual storytelling |
             Story/emotion | Proof/persuasion>",
  seatLabel: "<chair tracking label, stripped before critique>",
  description: "<short seat assignment>",
  prompt: "<identical shared brief for every seat>"
}
```

Shared brief sent with every ideation call:

```markdown
Compact brief: <one paragraph: objective, audience, channels, mandatory claims, format>
Hard Gates (pass/fail): brief fidelity | brand safety & licensing | local <= 4 GB VRAM producibility
Soft Criteria: originality | format-appropriate opening | audience resonance |
  visual/verbal clarity | local effort
Cliché Anti-Goals (forbidden): <3-5 first obvious category clichés, named explicitly>
Lens (temporary emphasis): <assigned lens>
Do not read concepts.md, peer drafts, or rankings. Return only your cards.
```

```markdown
### Idea Card <n> (50-250 words)
- Name & one-sentence mechanism: <title; the retellable trick in one sentence>
- Audience insight & promise: <tension or decision moment; what the viewer gains>
- Format-appropriate opening: <static glance / cover + swipe pull / video hook + payoff /
  intro clarity / thumbnail legibility, as applicable>
- Visual & verbal flow: <how image, motion, copy, and sound carry the mechanism>
- Local production route & assets: <free local route on 4 GB VRAM; existing or needed assets>
- Why it stands out: <brand-true detail; why a logo swap would weaken it>
- Strongest self-objection & unknowns: <how it could fail; facts or assets to verify>
```

Return only the cards. No ranking, no favourite, no reference to other seats.

## 2. Anonymized critique packet (fresh critique seat)

```text
oc_delegate {
  agent: "creative-lab-seat",
  seatModel: "<provider/model; prefer distinct from ideation seats>",
  seatRound: "critique",
  seatLens: "<assigned lens, if any>",
  seatLabel: "<chair tracking label, stripped from the packet>",
  description: "<short critique assignment>",
  prompt: "<anonymized packet below>"
}
```

```markdown
Running summary (<= 200 words): <mechanisms, collapsed echoes, open risks>
Submitters, models, lenses, and raw transcripts are withheld.

### Hard Gates (eliminate on any FAIL; state exact reason)
| Concept | Brief fidelity | Brand safety / licensing | Local <= 4 GB VRAM producibility | Gate |
| --- | --- | --- | --- | --- |
| Concept A | pass/fail | pass/fail | pass/fail | pass / FAIL (<exact reason>) |

### Soft-Band Matrix (supported | partial | weak | unknown; no decimals)
| Concept | Originality vs Anti-Goals | Format-Appropriate Opening | Audience Resonance | Visual/Verbal Clarity | Local Production Effort |
| --- | --- | --- | --- | --- | --- |
| Concept A | <band> | <band> | <band> | <band> | <band> |

### Falsification, synthesis & output
- Leading concept: <Concept X> — <mechanism in one sentence>
- Concrete assumption that would break it: <what, if wrong, disproves the lead>
- Simplest strong alternative: <Concept Y> — <mechanism in one sentence>
- Strengths: <per surviving concept>
- Weaknesses: <exact gate failures; cliché, clarity, fit, feasibility gaps>
- Upgrade idea / synthesis: <concrete strengthening move or blend of two strong elements>
- Recommendation rationale: <lead or simpler alternative, and why non-dominated>
- Valuable dissenting view: <minority position worth preserving, with its condition>
- Unknowns: <unverified claims, assets, or platform constraints>
```

## 3. `projects/YYYY-MM-DD-slug/concepts.md`

```markdown
# Concept Frontier — <campaign slug>

Brief: <compact brief link or summary> | Council mode: <Fast / Full> | Rounds used: <1 / 2>
Distinct bare models: <n> (<2 = labelled single-model divergent path, not a multi-model council)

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

## Participating Seats (chair record; stripped from critique packets)
| Seat label | Lens | seatModel (bare) | Cards returned | Root concepts kept |
| --- | --- | --- | --- | --- |
| <label> | <lens> | <provider/model> | <n> | <n> |
| <critique label> | <lens or none> | <provider/model> | Round 2 critique | — |

Echo collapse: <n> same-family echoes collapsed into <m> roots (<pct>% echo).
```

## 4. `projects/YYYY-MM-DD-slug/storyboard.md`

```markdown
# Storyboard — <chosen concept>

Source: `concepts.md` -> <Concept label> | Format: <static / carousel / short-form video / intro / series>

## Beat-by-beat short-form video (when video is the chosen format)
| Beat | Time | Range | Visual/Motion | Copy/Voiceover | Captions/Safe-Zones | Sound Design | Local Tool Route | Source master | Derivative |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Opening beat (format-appropriate) | <format timing> | <start-end s> | <hook frame> | <spoken hook + short on-screen hook> | <9:16 safe zone> | <music hit / SFX> | <tool> | <`sources/` path> | <export path> |
| Development | <timing> | <start-end s> | <visual reset> | <one idea per beat> | <short captions/beat> | <ducked bed> | <tool> | <master> | <export> |
| Proof | <timing> | <start-end s> | <concrete detail> | <claim + evidence> | <UTF-8, readable at phone size> | <beat-locked SFX> | <tool> | <master> | <export> |
| Close / CTA | <timing> | <start-end s> | <held CTA frame> | <call to action> | <clear of UI bands> | <resolve> | <tool> | <master> | <export> |

## Static / carousel / intro variant (when selected)
| Slide / frame | Range | Visual/Motion | Copy | Captions/Safe-Zones | Local Tool Route | Source master | Derivative |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Opening (glance / cover / intro clarity) | <slide or frame range> | <focal hierarchy or cover frame> | <promise the viewer gets at once> | <title safe area> | <tool> | <`sources/` path> | <export path> |
| 2..N | <slide or frame range> | <progression, one idea per slide> | <supporting point or payoff> | <margins, ratio> | <tool> | <master> | <export> |

For a thumbnail deliverable, specify the single focal subject and fewest words that stay
legible at small size instead of a timed opening.

## Local Tool Handoff
- Sources: `projects/YYYY-MM-DD-slug/sources/` | Drafts: `exports/` | Finals: `deliverables/`
- Tool chain: <Inkscape / GIMP / Krita / HyperFrames / MakeMyClip / FFmpeg / oc-pixabay>
- Downstream workflow: <existing production workflow; do not duplicate its technical steps>
- Pre-delivery checks: brand memory `brand/`, mandatory disclosures, ratio & safe zones, quality review
```
