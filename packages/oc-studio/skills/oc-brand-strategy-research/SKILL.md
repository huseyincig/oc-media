---
name: oc-brand-strategy-research
description: Audit a client brand, study the competitive landscape and audience behavior, separate evidence from interpretation, and distill findings into a compact, actionable creative brief.
---

# Brand Strategy and Research Method

Use this method to turn scattered observations about a client, its category, and its audience into a
brief that guides concepts and production. The output is a decision tool, not a report for its own
sake.

## 1. Define the research question

Before collecting material, write down what the campaign needs to know:

- What is being offered, to whom, and in what buying context?
- What does the audience currently believe, fear, or compare against?
- What must the work prove for the audience to act?
- Which channels and formats will carry the message?

A focused question prevents an unfocused audit.

## 2. Audit the client's own surfaces

Start from approved permanent brand memory in `brand/profile.md` (company/channel profile,
products/services, website, social handles, target audience), then inspect the client's website,
product descriptions, identity elements, and existing communications:

- **Positioning:** stated audience, category framing, and differentiating claims.
- **Voice:** vocabulary, sentence rhythm, level of formality, and recurring phrases.
- **Visual identity:** palette, type character, imagery style, and recognizable marks.
- **Proof:** testimonials, numbers, certifications, guarantees, and concrete specifics.
- **Gaps:** claims that are repeated without evidence, or assets missing for the requested formats.

Record direct observations separately from inferences about intent.

**Web tool boundary:**

- Desktop Browser (`tools.browser.*`): interactive website research, navigation, and live UI
  screenshots.
- `hyperframes capture <url> --skip-vision` (or `--local-file` for local HTML): pull production
  assets, sections, fonts, tokens, and Lottie from a site. URL mode rejects `localhost` and private
  IPs; without `--skip-vision`, API keys in `.env` can be billed.
- Neither is a system-wide desktop screen recorder.

For official brand marks use `media-use resolve --type logo` (`theSVG` first, with avatar/favicon
fallbacks). Generic interface icon sourcing is handled during visual and motion design.

## 3. Map the competitive landscape

Study a small, relevant set of competitors rather than the entire category. For each, note:

- The promise they lead with and the audience they appear to target.
- Recurring visual and verbal codes, including conventions that make everyone look alike.
- Format habits, posting rhythm, and how they present offers or calls to action.
- Visible whitespace: needs poorly served, claims nobody substantiates, or tones unused.

Use publicly available sources and whatever research tooling the session provides. Keep source
notes compact so a claim can be checked later. Respect privacy and platform terms; avoid gathering
personal data about individuals.

For social and short-form discovery, pair the OpenCode Desktop Browser (`tools.browser.*`) for live
sites, ads, and grids with `yt-dlp` for public channel metadata and auto-captions; store campaign
competitor and reference notes in `projects/YYYY-MM-DD-slug/research/`. Only approved permanent
brand facts may update workspace-local `brand/profile.md`, `brand/brand-kit.json`, and
`brand/brand-voice.md` as described in `oc-social-growth-research`; never place campaign-specific
research, briefs, or drafts in `brand/`.

When a user-configured shared media library (`sharedLibraryDir`, for example
`~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) supplies a campaign
reference asset, **copy it into** `projects/YYYY-MM-DD-slug/assets/` with attribution preserved;
never link or hotlink outside the workspace and do not duplicate `oc-pixabay`'s central stock
library (`~/.oc-pixabay/library/`).

## 4. Build audience insight

Describe the audience in terms of behavior and motivation, not just demographics:

- Trigger: what makes them look for a solution now?
- Barrier: what stops them from choosing or acting?
- Decision criteria: what evidence persuades them?
- Context: where and how do they encounter the message, and how much attention do they give it?

Distill these into two to four insights that directly suggest a creative angle. An insight is useful
when it points to something a campaign can say or show differently.

## 5. Write the creative brief

Keep the brief short enough to be read before starting work, and save it at
`projects/YYYY-MM-DD-slug/brief.md` (or a top-level `brief.md` in legacy/simple workspaces).
Include:

1. **Objective and action:** what should change, and what the viewer should do.
2. **Audience and insight:** the primary audience and the chosen insight.
3. **Positioning and proof:** the differentiation and the evidence that supports it.
4. **Message hierarchy:** primary message, supporting points, and call to action.
5. **Tone and identity notes:** voice attributes and visual constants to preserve.
6. **Constraints:** mandatory claims, required disclosures, deadlines, formats, and ratios.
7. **References:** specific examples worth studying and what to take from each.
8. **Brand memory inputs and artifacts:** cite the workspace-local `brand/profile.md`,
   `brand/brand-kit.json` (palette, typography, logo rules, disclosures, separate `still_9x16` and
   `video_captions_9x16` safe zones), and `brand/brand-voice.md` (register, proof points,
   vocabulary, banned clichés, approved sample lines) as explicit inputs to the brief. Write only
   newly verified, approved permanent brand constants back to those exact paths so downstream skills
   share one canonical handoff chain; campaign-specific findings stay in
   `projects/YYYY-MM-DD-slug/research/`.

## 6. Check evidence hygiene

- Label each conclusion as observed fact, interpretation, or recommendation.
- Do not present a competitor pattern as proof of audience preference without supporting evidence.
- Flag any claim that requires client confirmation before it enters published copy.
- Cite or describe sources compactly enough that they can be revisited.

## Quality checklist

- Brief is self-contained, lives in `projects/YYYY-MM-DD-slug/brief.md` with research notes in
  `projects/YYYY-MM-DD-slug/research/`, and cites `brand/profile.md`, `brand/brand-kit.json`, and
  `brand/brand-voice.md` as its permanent brand memory inputs.
- Competitive notes highlight differentiation opportunities, not just a list of names.
- Insights connect to specific creative implications.
- Facts, interpretations, and recommendations are clearly separated.
