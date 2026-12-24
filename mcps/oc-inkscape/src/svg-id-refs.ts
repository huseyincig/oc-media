/** ID allocation and fragment-reference rewriting helpers for batch SVG edits. */
import type { SvgNode } from "./svg-xml.js";

function localName(name: string): string { return name.includes(":") ? name.split(":").pop() ?? name : name; }
export function allocateId(prefix: string, used: Set<string>): string {
  let base = prefix.trim().replace(/[^A-Za-z0-9_.:-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!base) base = "el";
  if (!/^[A-Za-z_]/.test(base)) base = `id-${base}`;
  let n = 1, id = `${base}-${n}`;
  while (used.has(id)) { n += 1; id = `${base}-${n}`; }
  used.add(id); return id;
}
export function replaceUrlIds(value: string, map: Map<string, string>): string {
  return value.replace(/url\(\s*(["']?)#([^)'"\s]+)\1\s*\)/gi, (match, quote: string, id: string) => { const mapped = map.get(id); return mapped ? `url(${quote}#${mapped}${quote})` : match; });
}
export function rewriteFragmentRefs(imported: SvgNode[], idMap: Map<string, string>): void {
  const visit = (node: SvgNode): void => {
    if (node.type === "element") {
      for (const [key, value] of Object.entries(node.attrs)) {
        const lower = key.toLowerCase(); let next = replaceUrlIds(value, idMap);
        if ((lower === "href" || lower === "xlink:href") && next.trim().startsWith("#")) { const mapped = idMap.get(next.trim().slice(1)); if (mapped) next = `#${mapped}`; }
        else if (lower === "inkscape:path-effect" || lower === "path-effect") next = next.replace(/#([A-Za-z_][\w:.-]*)/g, (match, id: string) => { const mapped = idMap.get(id); return mapped ? `#${mapped}` : match; });
        if (next !== value) node.attrs[key] = next;
      }
      if (localName(node.name).toLowerCase() === "style") for (const child of node.children) if (child.type === "text") child.text = replaceUrlIds(child.text, idMap);
    }
    for (const child of node.children) visit(child);
  };
  imported.forEach(visit);
}
