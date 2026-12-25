/** String-aware JSONC parsing and comment-preserving object/array span editing. */
/** Removes string-aware comments and trailing commas from JSONC text. */
export function stripJsonc(text) {
    let withoutComments = "";
    let inString = false;
    for (let index = 0; index < text.length; index += 1) {
        const ch = text[index] ?? "";
        if (inString) {
            withoutComments += ch;
            if (ch === "\\") {
                if (index + 1 < text.length)
                    withoutComments += text[index + 1];
                index += 1;
            }
            else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
            withoutComments += ch;
            continue;
        }
        if (ch === "/" && text[index + 1] === "/") {
            index += 2;
            while (index < text.length && text[index] !== "\n" && text[index] !== "\r")
                index += 1;
            index -= 1;
            continue;
        }
        if (ch === "/" && text[index + 1] === "*") {
            index += 2;
            while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
                if (text[index] === "\n")
                    withoutComments += "\n";
                index += 1;
            }
            index += 1;
            continue;
        }
        withoutComments += ch;
    }
    let cleaned = "";
    inString = false;
    for (let index = 0; index < withoutComments.length; index += 1) {
        const ch = withoutComments[index] ?? "";
        if (inString) {
            cleaned += ch;
            if (ch === "\\") {
                if (index + 1 < withoutComments.length)
                    cleaned += withoutComments[index + 1];
                index += 1;
            }
            else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
            cleaned += ch;
            continue;
        }
        if (ch === ",") {
            let lookahead = index + 1;
            while (lookahead < withoutComments.length && /\s/.test(withoutComments[lookahead] ?? "")) {
                lookahead += 1;
            }
            const next = withoutComments[lookahead];
            if (next === "}" || next === "]")
                continue;
        }
        cleaned += ch;
    }
    return cleaned;
}
/** Parses JSON or JSONC (comments and trailing commas) into a value. */
export function parseJsonc(text) {
    return JSON.parse(stripJsonc(text.replace(/^\uFEFF/, "")));
}
export function skipJsonTrivia(text, start) {
    let index = start;
    while (index < text.length) {
        const ch = text[index] ?? "";
        if (/\s/.test(ch)) {
            index += 1;
            continue;
        }
        if (ch === "/" && text[index + 1] === "/") {
            index += 2;
            while (index < text.length && text[index] !== "\n" && text[index] !== "\r")
                index += 1;
            continue;
        }
        if (ch === "/" && text[index + 1] === "*") {
            index += 2;
            while (index < text.length && !(text[index] === "*" && text[index + 1] === "/"))
                index += 1;
            index += 2;
            continue;
        }
        break;
    }
    return index;
}
function scanStringEnd(text, start) {
    if (text[start] !== '"')
        throw new Error(`Expected string at offset ${start}`);
    for (let index = start + 1; index < text.length; index += 1) {
        const ch = text[index];
        if (ch === "\\") {
            index += 1;
            continue;
        }
        if (ch === '"')
            return index + 1;
    }
    throw new Error("Unterminated JSON string.");
}
function scanValueEnd(text, start) {
    const first = skipJsonTrivia(text, start);
    const ch = text[first];
    if (ch === '"')
        return scanStringEnd(text, first);
    if (ch === "{" || ch === "[") {
        const stack = [];
        for (let index = first; index < text.length; index += 1) {
            const current = text[index] ?? "";
            if (current === '"') {
                index = scanStringEnd(text, index) - 1;
                continue;
            }
            if (current === "/" && text[index + 1] === "/") {
                index += 2;
                while (index < text.length && text[index] !== "\n" && text[index] !== "\r")
                    index += 1;
                index -= 1;
                continue;
            }
            if (current === "/" && text[index + 1] === "*") {
                index += 2;
                while (index < text.length && !(text[index] === "*" && text[index + 1] === "/"))
                    index += 1;
                index += 1;
                continue;
            }
            if (current === "{" || current === "[")
                stack.push(current === "{" ? "}" : "]");
            else if (current === "}" || current === "]") {
                if (stack.pop() !== current)
                    throw new Error(`Mismatched "${current}" at offset ${index}`);
                if (stack.length === 0)
                    return index + 1;
            }
        }
        throw new Error(`Unterminated composite value at offset ${first}`);
    }
    let end = first;
    while (end < text.length) {
        const current = text[end] ?? "";
        if (/[\s,}\]]/.test(current))
            break;
        if (current === "/" && (text[end + 1] === "/" || text[end + 1] === "*"))
            break;
        end += 1;
    }
    if (end === first)
        throw new Error(`Expected JSON value at offset ${first}`);
    return end;
}
/** Scans one JSON object starting at `openIndex` and records property spans. */
export function scanJsonObject(text, openIndex) {
    if (text[openIndex] !== "{")
        throw new Error(`Expected object at offset ${openIndex}`);
    const props = [];
    let index = skipJsonTrivia(text, openIndex + 1);
    while (index < text.length) {
        if (text[index] === "}")
            return { openIndex, closeIndex: index, props };
        if (text[index] !== '"')
            throw new Error(`Expected property name at offset ${index}`);
        const keyStart = index;
        const keyEnd = scanStringEnd(text, keyStart);
        const key = JSON.parse(text.slice(keyStart, keyEnd));
        index = skipJsonTrivia(text, keyEnd);
        if (text[index] !== ":")
            throw new Error(`Expected ":" after property "${key}"`);
        const valueStart = skipJsonTrivia(text, index + 1);
        const valueEnd = scanValueEnd(text, valueStart);
        index = skipJsonTrivia(text, valueEnd);
        let commaIndex;
        if (text[index] === ",") {
            commaIndex = index;
            index = skipJsonTrivia(text, index + 1);
        }
        else if (text[index] !== "}") {
            throw new Error(`Expected "," or "}" after property "${key}"`);
        }
        props.push({
            key,
            keyStart,
            keyEnd,
            valueStart,
            valueEnd,
            ...(commaIndex !== undefined ? { commaIndex } : {}),
        });
    }
    throw new Error("Unterminated JSON object.");
}
export function findJsonProperty(scan, key) {
    return scan.props.find((prop) => prop.key === key);
}
export function lineIndentAt(text, index) {
    let lineStart = index;
    while (lineStart > 0 && text[lineStart - 1] !== "\n" && text[lineStart - 1] !== "\r")
        lineStart -= 1;
    const prefix = text.slice(lineStart, index);
    return /^[ \t]*$/.test(prefix) ? prefix : "";
}
export function detectEol(text) {
    let crlf = 0;
    let lf = 0;
    for (let index = 0; index < text.length; index += 1) {
        if (text[index] === "\r" && text[index + 1] === "\n") {
            crlf += 1;
            index += 1;
        }
        else if (text[index] === "\n") {
            lf += 1;
        }
    }
    return crlf > lf ? "\r\n" : "\n";
}
export function formatJsonLiteral(value, indent, eol = "\n") {
    return JSON.stringify(value, null, 2)
        .split("\n")
        .map((line, index) => (index === 0 ? line : `${indent}${line}`))
        .join(eol);
}
/** Inserts a property before the object's closing brace without disturbing other spans. */
export function insertJsonProperty(text, scan, key, value) {
    if (findJsonProperty(scan, key))
        return text;
    const eol = detectEol(text);
    const parentIndent = lineIndentAt(text, scan.openIndex);
    const childIndent = `${parentIndent}  `;
    const insertion = `${childIndent}${JSON.stringify(key)}: ${formatJsonLiteral(value, childIndent, eol)}`;
    if (scan.props.length === 0) {
        return `${text.slice(0, scan.closeIndex)}${eol}${insertion}${eol}${parentIndent}${text.slice(scan.closeIndex)}`;
    }
    const last = scan.props[scan.props.length - 1];
    if (last.commaIndex === undefined) {
        const withComma = `${text.slice(0, last.valueEnd)},${text.slice(last.valueEnd)}`;
        const shiftedClose = scan.closeIndex + 1;
        return `${withComma.slice(0, shiftedClose)}${eol}${insertion}${eol}${parentIndent}${withComma.slice(shiftedClose)}`;
    }
    return `${text.slice(0, scan.closeIndex)}${eol}${insertion}${eol}${parentIndent}${text.slice(scan.closeIndex)}`;
}
/** Replaces an existing property's value span, or inserts the key when missing. */
export function setJsonPropertyValue(text, scan, key, value) {
    const prop = findJsonProperty(scan, key);
    if (!prop)
        return insertJsonProperty(text, scan, key, value);
    const eol = detectEol(text);
    const indent = lineIndentAt(text, prop.keyStart);
    const rendered = formatJsonLiteral(value, indent, eol);
    return `${text.slice(0, prop.valueStart)}${rendered}${text.slice(prop.valueEnd)}`;
}
/** Deletes a property span, fixing the neighboring comma so the result stays valid. */
export function deleteJsonProperty(text, scan, prop) {
    const index = scan.props.indexOf(prop);
    if (index < 0)
        return text;
    if (prop.commaIndex !== undefined) {
        let end = prop.commaIndex + 1;
        while (end < text.length && (text[end] === " " || text[end] === "\t"))
            end += 1;
        if (text[end] === "\r" && text[end + 1] === "\n")
            end += 2;
        else if (text[end] === "\n")
            end += 1;
        return text.slice(0, prop.keyStart) + text.slice(end);
    }
    const previous = index > 0 ? scan.props[index - 1] : undefined;
    if (previous?.commaIndex !== undefined) {
        return text.slice(0, previous.commaIndex) + text.slice(prop.valueEnd);
    }
    return text.slice(0, prop.keyStart) + text.slice(prop.valueEnd);
}
function lastSignificantIndex(text, start, end) {
    let last = -1;
    for (let index = start; index < end; index += 1) {
        const ch = text[index] ?? "";
        if (ch === '"') {
            index = scanStringEnd(text, index) - 1;
            last = index;
            continue;
        }
        if (ch === "/" && text[index + 1] === "/") {
            index += 2;
            while (index < end && text[index] !== "\n" && text[index] !== "\r")
                index += 1;
            index -= 1;
            continue;
        }
        if (ch === "/" && text[index + 1] === "*") {
            index += 2;
            while (index < end && !(text[index] === "*" && text[index + 1] === "/"))
                index += 1;
            index += 1;
            continue;
        }
        if (!/\s/.test(ch))
            last = index;
    }
    return last;
}
/**
 * Rewrites string items of an array in place: `undefined` keeps an item, a string
 * replaces it, and `null` removes it. Other items and comments are preserved.
 */
export function mapJsonArrayStrings(text, prop, map) {
    const open = skipJsonTrivia(text, prop.valueStart);
    if (text[open] !== "[")
        return text;
    const items = [];
    let index = skipJsonTrivia(text, open + 1);
    while (index < prop.valueEnd - 1) {
        const end = scanValueEnd(text, index);
        const next = skipJsonTrivia(text, end);
        const comma = text[next] === "," ? next : undefined;
        items.push({ start: index, end, ...(comma !== undefined ? { comma } : {}) });
        index = comma !== undefined ? skipJsonTrivia(text, comma + 1) : next;
    }
    const edits = items.map((item) => text[item.start] === '"' ? map(JSON.parse(text.slice(item.start, item.end))) : undefined);
    let result = text;
    // Back to front so earlier offsets stay valid.
    for (let position = items.length - 1; position >= 0; position -= 1) {
        const item = items[position];
        const edit = edits[position];
        if (edit === undefined)
            continue;
        if (edit !== null) {
            result = result.slice(0, item.start) + JSON.stringify(edit) + result.slice(item.end);
            continue;
        }
        if (item.comma !== undefined) {
            result = result.slice(0, item.start) + result.slice(skipJsonTrivia(result, item.comma + 1));
            continue;
        }
        result = result.slice(0, item.start) + result.slice(item.end);
        const previous = items[position - 1]?.comma;
        if (previous !== undefined)
            result = result.slice(0, previous) + result.slice(previous + 1);
    }
    return result;
}
/** Appends items before an existing array's closing bracket, preserving prior entries/comments. */
export function appendJsonArrayItems(text, prop, items, warnings) {
    if (items.length === 0)
        return text;
    const open = skipJsonTrivia(text, prop.valueStart);
    if (text[open] !== "[") {
        warnings.push(`Skipping "${prop.key}": existing value is not an array.`);
        return text;
    }
    const close = prop.valueEnd - 1;
    const eol = detectEol(text);
    const propIndent = lineIndentAt(text, prop.keyStart);
    const itemIndent = `${propIndent}  `;
    const rendered = items.map((item) => formatJsonLiteral(item, itemIndent, eol)).join(`,${eol}`);
    const last = lastSignificantIndex(text, open + 1, close);
    const hasOnlyTrivia = last < open + 1 && skipJsonTrivia(text, open + 1) >= close;
    if (hasOnlyTrivia) {
        const inside = text.slice(open + 1, close);
        if (inside.trim().length === 0) {
            return `${text.slice(0, open + 1)}${eol}${itemIndent}${rendered}${eol}${propIndent}${text.slice(close)}`;
        }
        return `${text.slice(0, close)}${eol}${itemIndent}${rendered}${eol}${propIndent}${text.slice(close)}`;
    }
    const comma = last >= 0 && text[last] !== "," ? "," : "";
    return `${text.slice(0, close)}${comma}${eol}${itemIndent}${rendered}${eol}${propIndent}${text.slice(close)}`;
}
//# sourceMappingURL=doctor-jsonc.js.map