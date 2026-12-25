---
name: oc-creative-direction
description: Structure a creative brief, choose a single central message, calibrate effort, sequence independent and dependent work, and synthesize contributions into one coherent campaign package.
---

# Creative Direction Method

Use this method whenever a request needs a creative direction before production starts, or when
separate contributions must be brought into one coherent whole. It describes a repeatable working
method, not a fixed title or tool chain.

## Workspace layout

Organize work in three layers when a workspace serves multiple clients or campaigns:

- **Layer 1 — Optional Shared Media Library (`sharedLibraryDir`):** a user-configured read-only pool
  (for example `~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`).
  Copy any used asset into the active campaign's `projects/YYYY-MM-DD-slug/assets/` with attribution
  preserved; never link or hotlink outside the workspace. Do not create a duplicate stock archive
  there: `oc-pixabay` already manages central deduplicated stock downloads
  (`~/.oc-pixabay/library/`) and exports selected assets into the active project.
- **Layer 2 — Active Session Workspace Root (one workspace per client/channel):** Layer 2 is the
  open session workspace itself, not a nested `clients/<client>/` or `personal/<channel>/` folder.
  Permanent approved brand memory lives directly at workspace root in `brand/profile.md`
  (company/channel profile, products, website, handles, audience), `brand/brand-kit.json` (palette,
  typography, logo rules, visual constraints, disclosures), and `brand/brand-voice.md` (tone,
  register, slogans, do/don't copy rules). Client-scoped reusable assets live directly at workspace
  root in `assets/` (`logos/`, `products/`, `images/`, `videos/`, `templates/`).
  **Intake check:** before reading `brand/`, confirm the active workspace matches the target client
  (workspace identity plus the `client` field in `brand/profile.md`; ask when ambiguous).
  **Strict memory boundary:** only approved permanent brand facts enter `brand/`; campaign briefs,
  competitor research, drafts, and one-off creative decisions stay inside
  `projects/YYYY-MM-DD-slug/`. Initialize the workspace with `/oc-init-client` (non-destructive
  starter scaffold) or simply describe the client/project in natural language and create the needed
  folders automatically.
- **Layer 3 — Per-Campaign Project Folder (`projects/YYYY-MM-DD-slug/`):** a date-prefixed ASCII-safe
  slug prevents same-month collisions, sorts chronologically, and stays OS-safe across
  Linux/macOS/Windows; actual copy stays UTF-8 in the target language (DE/TR/EN). Create subfolders
  **incrementally** — only what the job needs: `brief.md` (objective, deliverables, constraints),
  `research/`, `assets/` (campaign media, cutouts, copied shared/stock assets), `sources/` (editable
  masters: `.kra`, `.xcf`, `.svg`, HyperFrames projects, video edit timelines), `exports/` (drafts,
  WIP renders, alternatives), `deliverables/` (approved final files).

Legacy or simple workspaces may keep top-level `assets/`, `exports/`, and `deliverables/`; do not
migrate them. Pass exact paths inside the active project in handoffs and previews.

## 1. Frame the objective

Write a one-paragraph working statement before proposing ideas:

- **Audience:** who the work is for, and what they already believe or need.
- **Objective:** the observable outcome the campaign wants (awareness, consideration, conversion,
  retention), plus the action the viewer should take.
- **Constraint set:** mandatory copy or disclosures, deadlines, channels, formats, approved assets,
  and anything that must be avoided.
- **Success signal:** how the team will recognize a strong result before publishing.

Ask only clarifying questions whose answers would change the concept or the deliverable. Record
assumptions explicitly when the client cannot answer immediately.

## 2. Establish one central message

Good creative work is reducible to one sentence. Define:

1. The single promise or insight the audience should remember.
2. The proof that makes the promise credible.
3. The emotional register (for example, confident, warm, urgent, playful).
4. The hierarchy: primary message, supporting points, and the call to action.

If two ideas compete, choose one as the lead and keep the other as a documented alternate rather
than blending them into an unfocused message.

## 3. Calibrate effort to the stakes

Match depth of work to the decision at hand:

- **Low:** fast exploration, a single format, or a quick check of an existing draft. One pass, one
  clear recommendation, minimal variants.
- **Balanced:** standard campaign deliverables with a defined concept, a first production pass, and
  one revision cycle against the brief.
- **Deep:** brand-defining work, multi-format campaigns, unfamiliar markets, or contested direction.
  Include research, two or three distinct angles, and an explicit review loop.

State the chosen level and why; revisit it only if new information changes the risk.

## 4. Sequence the work

Use this method either in solo/direct execution (one contributor handles brief, production, and
review) or in multi-agent coordination through `oc_delegate`; the brief, dependency map, and
synthesis gates are identical in both modes.

Map dependencies before starting:

- **Sequential** when a later step depends on earlier findings (for example, research before concept,
  concept before production, production before final review).
- **Parallel** when independent formats, channels, or alternate directions can advance together
  from the same brief.

For every handoff, pass a self-contained package: objective, audience, key message, tone, exact
format and dimensions, supplied assets, references, and the deliverable expected back. Avoid
handing off vague instructions that require the recipient to reconstruct the brief.

## 5. Synthesize rather than concatenate

When contributions return, evaluate them against the same brief:

- Does each piece carry the same central message and proof?
- Do tone, palette, type treatment, and calls to action agree across formats?
- Are there contradictions between written claims and what the visuals or motion show?
- Is anything essential lost when cropped or viewed at feed size?

Give revision notes that name the asset, the specific issue, and the desired outcome. Keep a short
decision log of the chosen direction and discarded alternatives so later rounds do not relitigate
settled choices.

## 6. Present the result

Show the finished set in the form that makes evaluation easy: visual or live previews where
available, clear labels for each format and ratio, and a brief summary of the decisions taken and
any points still needing client confirmation. Distinguish verified facts from creative assumptions.

## Quality checklist

- One central message, stated in a single sentence.
- Effort level matched to the stakes and stated openly.
- Dependencies mapped; handoffs self-contained.
- Consistent voice, visual system, and CTA across all deliverables.
- Open assumptions and verification needs listed before delivery.
