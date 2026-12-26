export const creativeLabDecisionSchema = {
    type: "object",
    properties: {
        projectId: { type: "string" },
        path: { type: "string", maxLength: 1024 },
        title: { type: "string", maxLength: 160 },
        updatedAt: { type: "string" },
        excerpt: { type: "string", maxLength: 4000 },
        hasRecommendation: { type: "boolean" },
        truncated: { type: "boolean" },
        mediaPaths: { type: "array", maxItems: 6, items: { type: "string" } },
    },
    required: ["path", "updatedAt", "excerpt", "hasRecommendation"],
    additionalProperties: false,
};
//# sourceMappingURL=rpc-creative-lab.js.map