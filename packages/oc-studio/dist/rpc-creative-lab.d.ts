/** Latest Creative Lab synthesis read from the project's `concepts.md`. */
export interface CreativeLabDecision {
    projectId?: string;
    path: string;
    title?: string;
    updatedAt: string;
    excerpt: string;
    hasRecommendation: boolean;
    /** True when the document or the excerpt source was cut. */
    truncated?: boolean;
    mediaPaths?: string[];
}
export declare const creativeLabDecisionSchema: {
    readonly type: "object";
    readonly properties: {
        readonly projectId: {
            readonly type: "string";
        };
        readonly path: {
            readonly type: "string";
            readonly maxLength: 1024;
        };
        readonly title: {
            readonly type: "string";
            readonly maxLength: 160;
        };
        readonly updatedAt: {
            readonly type: "string";
        };
        readonly excerpt: {
            readonly type: "string";
            readonly maxLength: 4000;
        };
        readonly hasRecommendation: {
            readonly type: "boolean";
        };
        readonly truncated: {
            readonly type: "boolean";
        };
        readonly mediaPaths: {
            readonly type: "array";
            readonly maxItems: 6;
            readonly items: {
                readonly type: "string";
            };
        };
    };
    readonly required: readonly ["path", "updatedAt", "excerpt", "hasRecommendation"];
    readonly additionalProperties: false;
};
//# sourceMappingURL=rpc-creative-lab.d.ts.map