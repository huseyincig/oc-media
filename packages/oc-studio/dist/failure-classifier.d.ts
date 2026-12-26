/** Classifies host/provider error payloads without ever echoing their contents. */
export type FailureClass = "payment" | "account-disabled" | "quota" | "auth" | "model-deprecated" | "cancelled" | "rate-limit" | "transient" | "task";
export interface ClassifiedFailure {
    failureClass: FailureClass;
    /** Only the user can fix it, so retrying is pointless. */
    userActionable: boolean;
    /** Fixed wording per class; safe to show and store. */
    summary: string;
}
export declare function classifyFailure(error: unknown): ClassifiedFailure;
export declare function formatFailureGuidance(classified: ClassifiedFailure, options?: {
    hasFallback?: boolean;
}): string;
//# sourceMappingURL=failure-classifier.d.ts.map