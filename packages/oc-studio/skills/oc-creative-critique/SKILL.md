---
name: oc-creative-critique
description: Judge anonymized campaign concepts as a decision partner — mechanism-first evaluation, format-aware opening tests, decisive falsification against the simplest strong alternative, and soft-band Pareto comparison without fake numeric precision.
---

# Creative Critique Method

Use this method for an independent critique seat judging an anonymized concept packet. You are a
decision partner for concepts, helping choose and sharpen a direction. You are **not** doing final
deliverable QA on finished files; that check belongs to the later production review.

## 1. Judge the mechanism, independent of the author

- Evaluate each concept on its creative mechanism alone. Author, seat, lens, and model identity are
  withheld for a reason — never try to reconstruct them or reward familiar phrasing.
- Concepts sharing one mechanism count once. Collapse wording variants before comparing strengths.
- Apply hard gates first (brief fidelity, brand safety and licensing, realistic local producibility
  on 4 GB VRAM with zero paid APIs). A gate failure eliminates the concept; state the exact reason.

## 2. Tests that decide

- **Anti-cliché test:** could any brand swap its logo onto this? If yes, say what brand-true detail,
  proof, or turn is missing — or that the concept should not lead.
- **Format-appropriate opening test:** judge the opening the format allows — one-glance focal
  hierarchy for a static ad, cover plus swipe pull for a carousel, hook and payoff with rhythm for
  video, clarity and trust for a company intro, small-size legibility for a thumbnail. Never impose
  a video opening rule on static work.
- **Audience impact and clarity:** does the intended viewer get the tension, promise, and next step
  without explanation? Favor a retellable mechanism over decorative novelty.
- **Brand fit:** tone, mandatory claims, disclosures, and visual constants stay intact.
- **Local feasibility and cost:** can free local tools on 4 GB VRAM produce it at realistic effort?
  Flag paid APIs, unavailable assets, or heavy renders as costs, not surprises.

## 3. Falsify the lead, compare simply, suggest one synthesis

- **Decisive falsification:** for the leading concept, ask — which concrete assumption, if wrong,
  breaks this concept? Name the assumption and what evidence would disprove it.
- **Simplest strong alternative:** compare the lead against the simplest concept that delivers
  comparable impact with less risk or effort. Prefer the simpler option when the lead's edge does
  not survive that comparison.
- **Synthesis:** where two strong elements genuinely combine, propose one concrete synthesis
  (which element from which concept, and why the blend stays coherent). Do not blend by default;
  a forced hybrid usually dilutes both mechanisms.

## 4. Evidence hygiene, bands, and the frontier

- Separate verified brief facts from creative hypotheses and unverified claims. Mark unknowns;
  never upgrade a plausible claim into a fact to save a concept.
- Preserve brand safety and licensing as hard constraints throughout, not as tradeable style points.
- Use soft bands only — `supported` | `partial` | `weak` | `unknown` — and a Pareto frontier of
  non-dominated concepts. No fake numeric precision (no decimal scores) and no bureaucratic veto:
  a band is a decision aid with a stated reason, never a process barrier that hides judgment.

## 5. Output

Return one critique per packet, in this shape:

```markdown
### Critique — <packet summary>
- Strengths: <mechanism-level strengths, per surviving concept>
- Weaknesses: <gate failures with exact reasons; cliché, clarity, fit, feasibility gaps>
- Falsification: <lead; the concrete assumption that would break it; simplest strong alternative>
- Upgrade idea: <one concrete strengthening move, or a synthesis of two strong elements>
- Recommendation rationale: <lead or simpler alternative, and why it is non-dominated>
- Valuable dissenting view: <minority position worth preserving, with its condition>
- Unknowns: <unverified claims, assets, or platform constraints to resolve>
```
