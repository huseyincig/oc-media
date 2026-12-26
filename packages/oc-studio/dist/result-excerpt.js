const MAX_EXCERPT_CHARS = 2_000;
/** Control, format (including bidi) and line separator characters, except `\n` and `\t`. */
export const UNSAFE_CHARS = /(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const PRIVATE_TAG = /<(\/?)(think|thinking|reasoning|analysis)(?=[\s/>])[^<>]*>/gi;
/** A private tag that is left over after stripping, typically one without a closing `>`. */
const DANGLING_TAG = /<\/?(?:think|thinking|reasoning|analysis)(?=[\s/>]|$)/i;
/** Removes private reasoning blocks. Anything that cannot be delimited is dropped, not shown. */
function stripPrivateBlocks(text) {
    const open = [];
    let kept = "";
    let from = 0;
    for (const match of text.matchAll(PRIVATE_TAG)) {
        const [tag, slash, rawName] = match;
        const name = rawName.toLowerCase();
        if (open.length === 0)
            kept += text.slice(from, match.index);
        from = match.index + tag.length;
        if (!slash) {
            if (!tag.endsWith("/>"))
                open.push(name);
            continue;
        }
        // A closer with no opener means everything before it was reasoning.
        if (open.length === 0)
            kept = "";
        else if (open.at(-1) === name)
            open.pop();
        // Crossing tags cannot be delimited, so nothing after them is public.
        else
            return kept;
    }
    return open.length === 0 ? kept + text.slice(from) : kept;
}
function cutAtDanglingTag(text) {
    const at = text.search(DANGLING_TAG);
    return at < 0 ? text : text.slice(0, at);
}
function unwrapTaskResult(text) {
    const opening = /<task_result\b[^<>]*>/i.exec(text);
    if (!opening)
        return text;
    const start = opening.index + opening[0].length;
    const end = text.toLowerCase().lastIndexOf("</task_result>");
    if (end >= start)
        return text.slice(start, end);
    return text.slice(0, opening.index).trim() === "" ? text.slice(start) : text;
}
/** Public, bounded excerpt of a worker's reply; undefined when nothing is left. */
export function resultExcerptOf(text) {
    if (typeof text !== "string")
        return undefined;
    // Invisible characters are removed first so they cannot disguise a private tag.
    const visible = cutAtDanglingTag(stripPrivateBlocks(text.replace(UNSAFE_CHARS, "")));
    const clean = unwrapTaskResult(visible).trim();
    const excerpt = clean.slice(0, MAX_EXCERPT_CHARS).replace(/[\uD800-\uDBFF]$/, "").trim();
    return excerpt.length > 0 ? excerpt : undefined;
}
//# sourceMappingURL=result-excerpt.js.map