/** Built-in agency roles, matching `prompts/<id>.md` and `skills/<skill>/SKILL.md`. */
export const DEFAULT_ROLES = {
    "creative-director": {
        name: "Creative Director",
        mode: "primary",
        description: "Primary coordinator of the AI creative agency: frames the brief, sets direction, delegates to specialists, and synthesizes the final package.",
        defaultEffort: "balanced",
        promptFile: "prompts/creative-director.md",
        defaultSkills: ["oc-creative-direction", "oc-creative-lab"],
    },
    "brand-strategist": {
        name: "Brand Strategist",
        mode: "subagent",
        description: "Researches audiences, competitors, and positioning, then turns findings into a clear brand strategy brief.",
        defaultEffort: "balanced",
        promptFile: "prompts/brand-strategist.md",
        defaultSkills: ["oc-brand-strategy-research", "oc-social-growth-research", "oc-scene-analysis"],
    },
    copywriter: {
        name: "Copywriter",
        mode: "subagent",
        description: "Writes advertising copy and message copy matched to the approved creative direction, audience, and channel.",
        defaultEffort: "balanced",
        promptFile: "prompts/copywriter.md",
        defaultSkills: ["oc-advertising-copywriting", "oc-social-growth-research"],
    },
    "art-director": {
        name: "Art Director",
        mode: "subagent",
        description: "Defines the visual system across formats: layout, typography, color, imagery, and platform sizing.",
        defaultEffort: "balanced",
        promptFile: "prompts/art-director.md",
        defaultSkills: ["oc-art-direction-design", "oc-local-image-prep"],
    },
    "motion-designer": {
        name: "Motion Designer",
        mode: "subagent",
        description: "Plans and produces motion and video deliverables, including storyboards, timing, captions, and export settings.",
        defaultEffort: "balanced",
        promptFile: "prompts/motion-designer.md",
        defaultSkills: [
            "oc-motion-video-production",
            "oc-scene-analysis",
            "oc-ffmpeg-production",
            "oc-voiceover-captions",
            "oc-social-growth-research",
        ],
    },
    "brand-guardian": {
        name: "Brand Guardian",
        mode: "subagent",
        description: "Quality-assurance reviewer who checks consistency, claims, accessibility, and platform compliance before delivery.",
        defaultEffort: "balanced",
        promptFile: "prompts/brand-guardian.md",
        defaultSkills: ["oc-brand-guardian-qa", "oc-ffmpeg-production", "oc-voiceover-captions"],
    },
};
/** Alias for {@link DEFAULT_ROLES}. */
export const BUILT_IN_ROLES = DEFAULT_ROLES;
//# sourceMappingURL=default-roles.js.map