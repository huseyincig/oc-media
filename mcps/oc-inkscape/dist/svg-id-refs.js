function localName(name) { return name.includes(":") ? name.split(":").pop() ?? name : name; }
export function allocateId(prefix, used) {
    let base = prefix.trim().replace(/[^A-Za-z0-9_.:-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!base)
        base = "el";
    if (!/^[A-Za-z_]/.test(base))
        base = `id-${base}`;
    let n = 1, id = `${base}-${n}`;
    while (used.has(id)) {
        n += 1;
        id = `${base}-${n}`;
    }
    used.add(id);
    return id;
}
export function replaceUrlIds(value, map) {
    return value.replace(/url\(\s*(["']?)#([^)'"\s]+)\1\s*\)/gi, (match, quote, id) => { const mapped = map.get(id); return mapped ? `url(${quote}#${mapped}${quote})` : match; });
}
export function rewriteFragmentRefs(imported, idMap) {
    const visit = (node) => {
        if (node.type === "element") {
            for (const [key, value] of Object.entries(node.attrs)) {
                const lower = key.toLowerCase();
                let next = replaceUrlIds(value, idMap);
                if ((lower === "href" || lower === "xlink:href") && next.trim().startsWith("#")) {
                    const mapped = idMap.get(next.trim().slice(1));
                    if (mapped)
                        next = `#${mapped}`;
                }
                else if (lower === "inkscape:path-effect" || lower === "path-effect")
                    next = next.replace(/#([A-Za-z_][\w:.-]*)/g, (match, id) => { const mapped = idMap.get(id); return mapped ? `#${mapped}` : match; });
                if (next !== value)
                    node.attrs[key] = next;
            }
            if (localName(node.name).toLowerCase() === "style")
                for (const child of node.children)
                    if (child.type === "text")
                        child.text = replaceUrlIds(child.text, idMap);
        }
        for (const child of node.children)
            visit(child);
    };
    imported.forEach(visit);
}
//# sourceMappingURL=svg-id-refs.js.map