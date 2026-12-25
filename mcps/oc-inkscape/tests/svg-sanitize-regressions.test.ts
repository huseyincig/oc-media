import { describe, expect, it } from "vitest";
import { createElement, createTextNode, parseSvg, pruneUnusedDefs, serializeSvg, setStyleProp } from "../src/svg-xml";

const XLINK = 'xmlns:x="http://www.w3.org/1999/xlink"';
const styled = (css: string, tag = "style"): string => `<svg><${tag}>${css}</${tag}></svg>`;

describe("svg sanitizer bypass regressions", () => {
  it.each(["href", "src", "data", "action"])("applies the URL policy to aliased *:%s", (attr) => {
    expect(() => parseSvg(`<svg ${XLINK}><image x:${attr}="/home/u/private.png"/></svg>`)).toThrow(/Unsafe URL/);
  });
  it("keeps aliased fragment references", () => {
    expect(() => parseSvg(`<svg ${XLINK}><use x:href="#a"/></svg>`)).not.toThrow();
  });
  it.each([
    ["split comment", "u<!---->rl(/home/u/p.png)", /url/],
    ["split CDATA", "u<![CDATA[rl(/home/u/p.png)]]>", /url/],
    ["split processing instruction", "u<?x?>rl(/home/u/p.png)", /url/],
    ["hex escape", "u\\72l(/home/u/p.png)", /escape/],
    ["split import", "@imp<!---->ort '/home/u/p.css';", /@import/],
    ["child element", "u<g/>rl(/home/u/p.png)", /child element/],
  ])("rejects <style> bypass: %s", (_name, css, error) => {
    for (const tag of ["style", "svg:style"]) expect(() => parseSvg(styled(`a{fill:${css}}`, tag))).toThrow(error);
  });
  it("collapses safe stylesheet segments into one text node", () => {
    expect(serializeSvg(parseSvg(styled("a{<!--c-->fill:<![CDATA[red]]>}")))).toBe(styled("a{fill:red}"));
  });
  it.each(["url(#grad1)", "url('#grad1')", 'url("#grad1")'])("keeps local reference %s in <style> and its def", (ref) => {
    const root = parseSvg(`<svg><defs><linearGradient id="grad1"/></defs><style>.a{fill: ${ref}}</style></svg>`);
    expect(pruneUnusedDefs(root)).toBe(0);
    expect(serializeSvg(root)).toContain(`.a{fill: ${ref}}`);
  });
  it.each([
    "url(http://example.com/a.svg#g)",
    "url('https://example.com/a.svg#g')",
    "url(file:///etc/passwd)",
    "url(data:image/png;base64,AAAA)",
    "url(../p.svg#g)",
    "url(p.svg)",
    "url(#1bad)",
    "url('#a\")",
    "url(#a b)",
    "url(#grad1",
    "url(#grad1) url(/home/u/p.png)",
    'url("url(#a)")',
  ])("rejects non-local reference %s in <style>", (ref) => {
    expect(() => parseSvg(styled(`.a{fill: ${ref}}`))).toThrow(/url|URL/);
  });
  it("rechecks <style> content on serialization", () => {
    const style = createElement("style", {}, [createTextNode("u"), createTextNode("rl(/home/u/p.png)")]);
    expect(() => serializeSvg(createElement("svg", {}, [style]))).toThrow(/url/);
  });
  it("rejects CSS escapes in style and presentation attributes", () => {
    expect(() => parseSvg(`<svg><rect style="fill:u\\72l(/home/u/p.png)"/></svg>`)).toThrow(/escape/);
    expect(() => parseSvg(`<svg><rect fill="u\\72l(/home/u/p.png)"/></svg>`)).toThrow(/escape/);
    expect(() => setStyleProp(createElement("rect"), "fill", "u\\72l(x)")).toThrow(/escape/);
  });
  it("rejects sodipodi:absref local file paths on images", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"><image sodipodi:absref="/home/u/private.png" width="9" height="9"/></svg>`;
    expect(() => parseSvg(svg)).toThrow(/absref|URL/);
  });
});
