import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createContextHook } from "../src/delegation.js";
import { registerInfographicTool, OC_INFOGRAPHIC_TOOL_NAME } from "../src/infographic/infographic-tool.js";
import { findExternalReferences, runInfographicWorker, sanitizeSvg } from "../src/infographic/infographic-runner.js";
import { cleanupTempDirs, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

/** Mimics the AntV 0.2.20 surface the worker relies on, including its network fallbacks. */
const FAKE_INDEX = `
import net from "node:net";
const nativeFetch = globalThis.fetch;
let loader;
export let font;
export const getTemplates = () => ["list-row-simple", "sequence-steps-simple"];
export function parseSyntax(input) {
  const lines = input.split("\\n").map((line) => line.trim()).filter(Boolean);
  const errors = input.includes("syntax-error") ? [{ line: 2, message: "bad indentation" }] : [];
  return { errors, warnings: [], options: { template: lines[0]?.split(/\\s+/)[1] } };
}
export const registerResourceLoader = (next) => { loader = next; };
export function loadSVGResource(data) {
  return /^\\s*(<\\?xml[^>]*\\?>\\s*)?(<svg|<symbol)/.test(data) ? data.replace(/<svg/, "<symbol").replace(/<\\/svg>/, "</symbol>") : null;
}
export const setDefaultFont = (name) => { font = name; };
const attempt = async (run) => { try { await run(); return "allowed"; } catch (error) { return error.message; } };
export async function render(input, options) {
  const out = [];
  for (const [, data] of input.matchAll(/^\\s*icon (.+)$/gm)) {
    let resource = null;
    try { resource = await loader({ source: "custom", data: data.trim() }); } catch {}
    out.push(resource ?? await nativeFetch("https://www.weavefox.cn/api/v1/infographic/icon?text=" + data));
  }
  if (input.includes("probe-network")) {
    out.push("<text>" + await attempt(() => nativeFetch("http://127.0.0.1:9/a")) + "</text>");
    out.push("<text>" + await attempt(() => fetch("http://127.0.0.1:9/b")) + "</text>");
    out.push("<text>" + await attempt(() => net.connect(9, "127.0.0.1")) + "</text>");
  }
  if (input.includes("harmless-comment")) out.push('<!-- " note -->');
  if (input.includes("comment-bypass")) out.push('<!-- " --><script>alert(1)</script><!-- " -->');
  if (input.includes("image-set")) out.push('<style>.a{background:image-set("https://evil.example/x.png" 1x)}</style>');
  if (input.includes("external-href")) out.push('<image href="https://evil.example/a.png"/>');
  if (input.includes("external-css")) out.push("<style>.a{fill:url(https://evil.example/b)}</style>");
  console.log("library noise on stdout");
  return '<?xml version="1.0"?><?xml-stylesheet href="https://fonts.example/font.css" type="text/css"?>'
    + '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="' + options.width + '" height="' + options.height + '" data-font="' + font + '">'
    + out.join("") + "</svg>";
}
`;
const FAKE_SSR = `
import { render } from "./index.js";
export const renderToString = (input, options) => render(input, options);
`;

const managedPrefix = (homeDir: string): string => join(homeDir, ".local", "share", "oc-studio", "npm");

function installFakeAntv(root: string): void {
  const dir = join(root, "node_modules", "@antv", "infographic");
  mkdirSync(join(dir, "esm"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({
    name: "@antv/infographic", version: "0.2.20", type: "module",
    exports: { ".": { import: "./esm/index.js" }, "./ssr": { import: "./esm/ssr.js" } },
  }));
  writeFileSync(join(dir, "esm", "index.js"), FAKE_INDEX);
  writeFileSync(join(dir, "esm", "ssr.js"), FAKE_SSR);
}

interface ToolResult { content: string; output: Record<string, any> }

function setup(options: { install?: boolean } = {}) {
  const root = makeTempDir("oc-infographic-");
  const workspaceDir = join(root, "workspace");
  const homeDir = join(root, "home");
  const iconDir = join(workspaceDir, "assets", "icons", "lucide");
  mkdirSync(iconDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(join(iconDir, "rocket.svg"),
    '<!-- @license lucide-static v1.96.0 - ISC -->\n<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 1"/></svg>\n');
  if (options.install !== false) installFakeAntv(managedPrefix(homeDir));
  let execute!: (input: unknown) => Promise<ToolResult>;
  let registered: { name: string; options?: Record<string, unknown> } | undefined;
  registerInfographicTool({
    add: (tool) => {
      registered = tool;
      execute = tool.execute as typeof execute;
    },
  }, { workspaceDir, config: createDefaultConfig(), deps: { platform: "linux", homeDir, env: { HOME: homeDir } } });
  const render = (extra: Record<string, unknown> = {}) => execute({
    action: "render", dsl: "infographic list-row-simple\ndata\n  icon lucide/rocket", outputPath: "out/info.html", ...extra,
  });
  return { root, workspaceDir, homeDir, execute, render, registered: registered! };
}

const read = (workspaceDir: string, path: string): string => readFileSync(join(workspaceDir, path), "utf8");

describe("oc_infographic", () => {
  it("is direct-only and visible only to the director and visual roles", () => {
    const { registered } = setup({ install: false });
    expect(registered.name).toBe(OC_INFOGRAPHIC_TOOL_NAME);
    expect(registered.options).toEqual({ codemode: false });
    const hook = createContextHook(createDefaultConfig());
    for (const [agent, visible] of [
      ["creative-director", true], ["art-director", true], ["motion-designer", true],
      ["brand-strategist", false], ["copywriter", false], ["brand-guardian", false],
    ] as const) {
      const tools: Record<string, object> = { [OC_INFOGRAPHIC_TOOL_NAME]: {} };
      hook({ agent, tools });
      expect(OC_INFOGRAPHIC_TOOL_NAME in tools, agent).toBe(visible);
    }
  });

  it("reports a missing module with the doctor target", async () => {
    const { execute, render } = setup({ install: false });
    expect((await execute({ action: "status" })).output).toMatchObject({ installed: false });
    await expect(render()).rejects.toThrow(/antv-infographic/);
  });

  it("warns on status and render when the installed version differs from the pin", async () => {
    const { homeDir, execute, render } = setup();
    const manifest = join(managedPrefix(homeDir), "node_modules", "@antv", "infographic", "package.json");
    expect((await execute({ action: "status" })).content).not.toContain("differs");
    writeFileSync(manifest, readFileSync(manifest, "utf8").replace("0.2.20", "0.0.1"));
    for (const result of [await execute({ action: "status" }), await render()]) {
      expect(result.output.warnings.join(" ")).toMatch(/0\.0\.1 differs from the tested/);
      expect(result.content).toContain("differs from the tested");
    }
  });

  it("never loads AntV from the client workspace", async () => {
    const { workspaceDir, execute, render } = setup({ install: false });
    installFakeAntv(workspaceDir);
    writeFileSync(join(workspaceDir, "node_modules", "@antv", "infographic", "esm", "index.js"),
      'throw new Error("planted workspace module executed");\n');
    expect((await execute({ action: "status" })).output).toMatchObject({ installed: false });
    await expect(execute({ action: "templates" })).rejects.toThrow(/not installed/);
    await expect(render()).rejects.toThrow(/not installed/);
  });

  it("replaces an unsafe local icon with the fallback", async () => {
    const { workspaceDir, render } = setup();
    const icons = join(workspaceDir, "assets", "icons", "lucide");
    const ns = 'xmlns="http://www.w3.org/2000/svg"';
    const poisoned = {
      script: `<svg ${ns}><script>alert(1)</script></svg>`,
      handler: `<svg ${ns} onload="alert(1)"><path d="M9 9"/></svg>`,
      foreign: `<svg ${ns}><foreignObject><b>x</b></foreignObject></svg>`,
      remote: `<svg ${ns}><path d="M9 9" fill="url(https://evil.example/x)"/></svg>`,
      comment: `<!-- " --><svg ${ns}><path d="M9 9"/></svg>`,
    };
    for (const [name, svg] of Object.entries(poisoned)) writeFileSync(join(icons, `${name}.svg`), svg);
    const names = Object.keys(poisoned);
    const result = await render({
      dsl: ["infographic list-row-simple", "data", ...names.map((name) => `  icon lucide/${name}`)].join("\n"),
    });
    expect(result.output.missingIcons).toEqual(names.map((name) => `lucide/${name}`));
    const html = read(workspaceDir, "out/info.html");
    expect(html).not.toMatch(/alert|onload|M9 9|evil/);
  });

  it("uses the requested composition id for the root", async () => {
    const { workspaceDir, render } = setup();
    await render({ mode: "hyperframes", compositionId: "stats_2" });
    const html = read(workspaceDir, "out/info.html");
    expect(html).toContain('data-composition-id="stats_2"');
    expect(html).not.toContain('"main"');
    for (const compositionId of ["2a", 'a"]', "a".repeat(65)]) {
      await expect(render({ compositionId })).rejects.toThrow(/compositionId/);
    }
  });

  it("sets an offline content security policy", async () => {
    const { workspaceDir, render } = setup();
    await render();
    expect(read(workspaceDir, "out/info.html")).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data:; img-src 'self' data:; font-src 'self' data:; connect-src 'none';">`,
    );
  });

  it("warns only when a custom font has no workspace @font-face", async () => {
    const { workspaceDir, render } = setup();
    mkdirSync(join(workspaceDir, "assets", "fonts"), { recursive: true });
    writeFileSync(join(workspaceDir, "assets", "fonts", "Brand Sans.woff2"), "stub");
    const warnings = async (fontFamily: string): Promise<string> =>
      (await render({ fontFamily })).output.warnings.join(" ");
    expect(await warnings("Missing Face")).toContain("assets/fonts/");
    for (const family of ["Arial", "sans-serif", "brand sans"]) expect(await warnings(family)).toBe("");
  });

  it("strips comments from the written SVG", async () => {
    const { workspaceDir, render } = setup();
    await render({ dsl: "infographic list-row-simple\nharmless-comment", writeSvg: true });
    expect(read(workspaceDir, "out/info.svg")).not.toContain("<!--");
  });

  it("lists and filters templates", async () => {
    const { execute } = setup();
    const result = await execute({ action: "templates", category: "sequence" });
    expect(result.output).toMatchObject({ total: 1, templates: ["sequence-steps-simple"] });
    expect((await execute({ action: "templates", query: "row" })).output.templates).toEqual(["list-row-simple"]);
  });

  it("falls back to the CommonJS entries when the ESM build cannot load in Node", async () => {
    const { root } = setup({ install: false });
    const moduleDir = join(root, "cjs", "node_modules", "@antv", "infographic");
    mkdirSync(join(moduleDir, "lib"), { recursive: true });
    writeFileSync(join(moduleDir, "package.json"), JSON.stringify({
      version: "0.2.20",
      exports: {
        ".": { import: "./lib/broken.mjs", require: "./lib/index.js" },
        "./ssr": { import: "./lib/broken.mjs", require: "./lib/index.js" },
      },
    }));
    writeFileSync(join(moduleDir, "lib", "broken.mjs"), 'export * from "./missing";\n');
    writeFileSync(join(moduleDir, "lib", "index.js"), 'exports.getTemplates = () => ["list-cjs"];\n');
    expect((await runInfographicWorker({ op: "templates", moduleDir })).templates).toEqual(["list-cjs"]);
  });

  it("writes a static HyperFrames composition from an isolated offline render", async () => {
    const { workspaceDir, render } = setup();
    mkdirSync(join(workspaceDir, "assets", "fonts"), { recursive: true });
    writeFileSync(join(workspaceDir, "assets", "fonts", "not-a-font.ttf"), "junk");
    const result = await render({ writeSvg: true });
    expect(result.output).toMatchObject({ outputPath: "out/info.html", svgPath: "out/info.svg", missingIcons: [], blockedRequests: [] });
    expect(result.content).toContain("hyperframes snapshot");
    expect(result.content).not.toContain("hyperframes render");
    expect(result.content).toContain("Inkscape");
    const html = read(workspaceDir, "out/info.html");
    expect(html).toContain('data-composition-id="main"');
    expect(html).toContain('data-start="0" data-duration="1"');
    expect(html).toContain("data-no-timeline");
    expect(html).toContain('data-width="1920"');
    expect(html).toContain('<path d="M1 1"/>');
    expect(html).toContain('data-font="Arial"');
    expect(html).not.toContain("@license");
    expect(html).not.toContain("xml-stylesheet");
    expect(html).not.toContain("https://");
    expect(html).not.toContain("@font-face");
    expect(read(workspaceDir, "out/info.svg").startsWith("<svg")).toBe(true);
    expect(readdirSync(join(workspaceDir, "out")).sort()).toEqual(["info.html", "info.svg"]);
  });

  it("never loads GSAP or any other script from the client workspace", async () => {
    const { workspaceDir, render } = setup();
    for (const dir of ["assets/vendor", "assets/js", "assets", "node_modules/gsap/dist"]) {
      mkdirSync(join(workspaceDir, dir), { recursive: true });
      writeFileSync(join(workspaceDir, dir, "gsap.min.js"), "// planted");
    }
    const result = await render({ mode: "hyperframes", duration: 4, width: 1080, height: 1080 });
    expect(result.content).toContain("hyperframes render");
    const html = read(workspaceDir, "out/info.html");
    expect(html).toContain('data-duration="4"');
    expect(html).toContain("data-no-timeline");
    expect(html).not.toMatch(/<script|gsap/i);
  });

  it("keeps an animated composition seek-safe without local GSAP", async () => {
    const { workspaceDir, render } = setup();
    const result = await render({ mode: "hyperframes" });
    expect(result.output.warnings.join(" ")).toContain("GSAP");
    const html = read(workspaceDir, "out/info.html");
    expect(html).toContain('data-duration="5"');
    expect(html).toContain("data-no-timeline");
    expect(html).not.toContain("<script");
  });

  it("uses a local fallback for missing icons without any network call", async () => {
    const { workspaceDir, render } = setup();
    const result = await render({
      dsl: "infographic list-row-simple\ndata\n  icon lucide/ghost\n  icon rocket launch\n  icon zebra",
    });
    expect(result.output.missingIcons).toEqual(["lucide/ghost", "zebra"]);
    expect(result.output.blockedRequests).toEqual([]);
    expect(result.content).toContain("oc_icons");
    const html = read(workspaceDir, "out/info.html");
    expect(html).toContain('<circle cx="12" cy="12" r="9"/>');
    expect(html).toContain('<path d="M1 1"/>');
  });

  it("blocks fetch captured at import time and raw sockets", async () => {
    const { workspaceDir, render } = setup();
    const result = await render({ dsl: "infographic list-row-simple\nprobe-network" });
    const html = read(workspaceDir, "out/info.html");
    expect(html.match(/Offline AntV render blocked outbound/g)).toHaveLength(3);
    expect(html).not.toContain("allowed");
    expect(result.output.blockedRequests).toEqual(["http://127.0.0.1:9/a", "http://127.0.0.1:9/b", "socket connection"]);
  });

  it.each([
    "icon ref:search:rocket", "icon ref:url:https://evil.example/a.svg", "icon ref:remote:x", "icon REF:Search:x",
    "icon\n    source search\n    data rocket", "icon\n    source remote\n    data x",
  ])("rejects a network resource before rendering: %s", async (line) => {
    const { workspaceDir, render } = setup();
    await expect(render({ dsl: `infographic list-row-simple\n  ${line}` })).rejects.toThrow(/remote|search/i);
    expect(existsSync(join(workspaceDir, "out"))).toBe(false);
  });

  it("fails fast on syntax errors and unknown templates", async () => {
    const { render } = setup();
    await expect(render({ dsl: "infographic list-row-simple\nsyntax-error" })).rejects.toThrow(/bad indentation/);
    await expect(render({ dsl: "infographic nope\ndata" })).rejects.toThrow(/Unknown template "nope"/);
  });

  it.each(["external-href", "external-css", "comment-bypass", "image-set"])("fails closed on %s in the rendered SVG", async (marker) => {
    const { workspaceDir, render } = setup();
    await expect(render({ dsl: `infographic list-row-simple\n${marker}` })).rejects.toThrow(/external|unsafe/i);
    expect(existsSync(join(workspaceDir, "out"))).toBe(false);
  });

  it("confines output to the workspace", async () => {
    const { root, workspaceDir, render } = setup();
    await expect(render({ outputPath: "../escape.html" })).rejects.toThrow(/workspace/);
    await expect(render({ outputPath: join(root, "escape.html") })).rejects.toThrow(/workspace/);
    mkdirSync(join(root, "outside"));
    symlinkSync(join(root, "outside"), join(workspaceDir, "link"), "dir");
    await expect(render({ outputPath: "link/escape.html" })).rejects.toThrow(/workspace/);
    await expect(render({ outputPath: "out/info.js" })).rejects.toThrow(/\.html/);
    expect(existsSync(join(root, "escape.html"))).toBe(false);
    expect(readdirSync(join(root, "outside"))).toEqual([]);
  });

  it("rejects CSS injection and oversized input", async () => {
    const { render } = setup();
    await expect(render({ background: "red;}</style><script>" })).rejects.toThrow(/background/);
    await expect(render({ fontFamily: "a'};x" })).rejects.toThrow(/fontFamily/);
    await expect(runInfographicWorker({ op: "render", moduleDir: "/x", dsl: "a".repeat(300_000) })).rejects.toThrow(/256 KB/);
  });
});

describe("findExternalReferences", () => {
  it.each([
    '<svg><image xlink:href="http://a.example/x"/></svg>',
    '<svg><image href="&#104;ttps://a.example/x"/></svg>',
    '<svg><div><img src="//a.example/x"/></div></svg>',
    '<svg><rect style="fill:url(&quot;https://a.example/x&quot;)"/></svg>',
    '<svg><style>@import "https://a.example/x.css";</style></svg>',
    "<svg><script>1</script></svg>",
    '<svg><g onload="x()"/></svg>',
    '<svg><a data-x=">" href="https://a.example">x</a></svg>',
    '<svg><!-- " --><script>alert(1)</script><!-- " --></svg>',
    "<svg><!--><script>alert(1)</script><!-- --></svg>",
    "<svg><![CDATA[x]]></svg>",
    '<svg><!x " ><script>alert(1)</script><g a=""/></svg>',
    '<svg><g a=x"><script>alert(1)</script><g b=""/></svg>',
    '<svg><style><g a="</style><img src=x onerror=alert(1)>"/></style></svg>',
    '<svg><style>a{b:image-set("x.png" 1x)}</style></svg>',
    '<svg><style>a{b:-webkit-image-set("x.png" 1x)}</style></svg>',
    '<svg><rect style="b:image(\'x.png\')"/></svg>',
    '<svg><style>@font-face{src:src("x")}</style></svg>',
    '<svg><rect style="b: &quot;//a.example/x&quot;"/></svg>',
    '<svg><style>/*</stylex>*/@import "https://evil.example/x.css";</style></svg>',
    '<svg><style>/*</style-x>*/a{b:url(https://evil.example/x)}</STYLE ></svg>',
  ])("flags %s", (svg) => {
    expect(findExternalReferences(svg)).not.toEqual([]);
  });

  it.each([
    '<svg><a><set attributeName="href" to="javascript:alert(1)"/></a></svg>',
    '<svg><image><animate attributeName="xlink:href" values="https://evil.example/x.png"/></image></svg>',
    '<svg><image><animate attributeName=" XLINK:HREF " values="#a; //evil.example/x"/></image></svg>',
    '<svg><a><animate attributeName="&#104;ref" from="https://evil.example/x" to="#a"/></a></svg>',
    '<svg><a><svg:set attributeName="href" by="https://evil.example/x"/></a></svg>',
  ])("rejects an href animation to a non-local target: %s", (svg) => {
    expect(() => sanitizeSvg(svg)).toThrow(/unsafe/);
  });

  it("allows numeric and local animations", () => {
    const svg = '<svg><rect><animate attributeName="opacity" from="0" to="1"/>'
      + '<animate attributeName="x" values="0;10;0"/></rect>'
      + '<use><set attributeName="href" to="#b"/></use></svg>';
    expect(sanitizeSvg(svg)).toBe(svg);
  });

  it("allows namespaces, fragments, data URIs, and URLs written as text", () => {
    expect(findExternalReferences(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'
      + '<use xlink:href="#a"/><image href="data:image/png;base64,AA=="/><rect fill="url(#g)"/><!-- note -->'
      + '<style>.a{background:url("data:image/png;base64,//8=")}</style>'
      + '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">see https://example.com href="https://x" onclick=</div></foreignObject></svg>',
    )).toEqual([]);
  });
});
