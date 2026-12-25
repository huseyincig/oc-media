import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ASSET_DIRS,
  DEFAULT_CONFIG,
  LUCIDE_STATIC_VERSION,
  MAX_ICON_CATALOG_BYTES,
  MAX_ICON_SVG_BYTES,
  OC_ICONS_TOOL_NAME,
  assertAllowedIconUrl,
  clearIconCatalogCache,
  createContextHook,
  installIcons,
  listLocalIcons,
  listWorkspaceAssets,
  lucideIconUrl,
  registerIconsTool,
  sanitizeLucideSvg,
  searchIconCatalog,
} from "../src/index.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-icons-test-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  clearIconCatalogCache();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const LICENSE = "<!-- @license lucide-static v1.96.0 - ISC -->";
const svg = (body = '<path d="M1 1h2" />', attrs = ""): string =>
  `${LICENSE}\n<svg\n  class="lucide lucide-house"\n  xmlns="http://www.w3.org/2000/svg"\n  width="24"\n  height="24"\n  viewBox="0 0 24 24"\n  fill="none"\n  stroke="currentColor"\n  stroke-width="2"\n  stroke-linecap="round"\n  stroke-linejoin="round"${attrs}\n>\n  ${body}\n</svg>\n`;

function mockFetch(respond: (url: string) => Response) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return respond(String(input));
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("Lucide SVG sanitizer", () => {
  it("keeps a real Lucide document with its license and is idempotent", () => {
    const clean = sanitizeLucideSvg(svg('<circle cx="1" cy="1" r=".5" fill="currentColor" />'));
    expect(clean.startsWith(`${LICENSE}\n<svg`)).toBe(true);
    expect(sanitizeLucideSvg(clean)).toBe(clean);
  });

  it.each([
    ["XML declaration", `<?xml version="1.0"?>${svg()}`],
    ["DOCTYPE", `<!DOCTYPE svg>${svg()}`],
    ["script", svg("<script>alert(1)</script>")],
    ["foreignObject", svg("<foreignObject></foreignObject>")],
    ["iframe", svg("<iframe></iframe>")],
    ["object", svg("<object></object>")],
    ["embed", svg("<embed />")],
    ["style", svg("<style>a{}</style>")],
    ["event handler", svg(undefined, ' onload="alert(1)"')],
    ["slash-separated handler", svg('<path/onload="x" d="M0 0" />')],
    ["javascript href", svg('<path href="javascript:alert(1)" />')],
    ["external xlink", svg('<path xlink:href="https://evil.example/x" />')],
    ["relative href", svg('<path href="other.svg" />')],
    ["data value", svg('<path fill="data:image/png;base64,AA" />')],
    ["external url()", svg('<path fill="url(https://evil.example/x)" />')],
    ["local url()", svg('<path fill="url(#a)" />')],
    ["entity obfuscation", svg('<path fill="u&#114;l(x)" />')],
    ["foreign namespace", svg(undefined, ' xmlns:x="http://evil.example"')],
    ["text content", svg("hello")],
    ["second root", `${svg()}<svg></svg>`],
    ["nested svg", svg("<svg></svg>")],
    ["non-svg root", "<html></html>"],
    ["oversize", svg(`<path d="${"1".repeat(MAX_ICON_SVG_BYTES)}" />`)],
  ])("rejects %s", (_label, input) => {
    expect(() => sanitizeLucideSvg(input)).toThrow(/Refusing unsafe SVG/);
  });
});

describe("icon URL and name security", () => {
  it("pins HTTPS, host, port, and package version", () => {
    expect(LUCIDE_STATIC_VERSION).toBe("1.96.0");
    expect(lucideIconUrl("house")).toBe("https://cdn.jsdelivr.net/npm/lucide-static@1.96.0/icons/house.svg");
    for (const url of [
      "http://cdn.jsdelivr.net/npm/lucide-static@1.96.0/icons/a.svg",
      "https://evil.example/npm/lucide-static@1.96.0/icons/a.svg",
      "https://u:p@cdn.jsdelivr.net/npm/lucide-static@1.96.0/icons/a.svg",
      "https://cdn.jsdelivr.net:444/npm/lucide-static@1.96.0/icons/a.svg",
      "https://cdn.jsdelivr.net/npm/lucide-static@latest/icons/a.svg",
    ]) {
      expect(() => assertAllowedIconUrl(url)).toThrow();
    }
  });

  it("rejects traversal names before any fetch or write", async () => {
    const workspaceDir = makeTempDir();
    const { calls, fetchImpl } = mockFetch(() => new Response(svg()));
    for (const name of ["../x", "a/b", "A", "a.svg", ""]) {
      await expect(installIcons(["house", name], { workspaceDir, fetchImpl })).rejects.toThrow(/Invalid Lucide icon name/);
    }
    expect(calls).toEqual([]);
    expect(existsSync(join(workspaceDir, "assets"))).toBe(false);
  });

  it("refuses off-host redirects, redirect loops, and oversized bodies", async () => {
    const workspaceDir = makeTempDir();
    const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
    const offHost = mockFetch(() => redirect("https://evil.example/a.svg"));
    await expect(installIcons(["a"], { workspaceDir, fetchImpl: offHost.fetchImpl })).rejects.toThrow(/not allowed/);
    const loop = mockFetch((url) => redirect(url));
    await expect(installIcons(["a"], { workspaceDir, fetchImpl: loop.fetchImpl })).rejects.toThrow(/redirect limit/);
    expect(loop.calls).toHaveLength(6);
    const big = mockFetch(() => new Response("x".repeat(MAX_ICON_SVG_BYTES + 1)));
    await expect(installIcons(["a"], { workspaceDir, fetchImpl: big.fetchImpl })).rejects.toThrow(/byte limit/);
    const bigCatalog = mockFetch(() => new Response("x".repeat(MAX_ICON_CATALOG_BYTES + 1)));
    await expect(searchIconCatalog({ query: "a", fetchImpl: bigCatalog.fetchImpl })).rejects.toThrow(/byte limit/);
  });
});

describe("icon search and install", () => {
  it("searches tags once per cache window, caps results, and lets custom fetchImpl bypass cache", async () => {
    const tags: Record<string, string[]> = { house: ["home", "building"], "house-plus": [], "bad name": ["home"] };
    for (let i = 0; i < 30; i += 1) tags[`z-${i}`] = ["home"];
    const { calls, fetchImpl } = mockFetch(() => Response.json(tags));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
      const found = await searchIconCatalog({ query: "home", limit: 99 });
      expect(found.totalMatches).toBe(31);
      expect(found.icons).toHaveLength(25);
      expect((await searchIconCatalog({ query: "house" })).icons.map((icon) => icon.name)).toEqual(["house", "house-plus"]);
      expect(calls).toEqual(["https://cdn.jsdelivr.net/npm/lucide-static@1.96.0/tags.json"]);

      // Custom fetchImpl bypasses the warm module cache and does not pollute it.
      const custom = mockFetch(() => Response.json({ rocket: ["launch"] }));
      expect((await searchIconCatalog({ query: "rocket", fetchImpl: custom.fetchImpl })).icons.map((icon) => icon.name)).toEqual(["rocket"]);
      expect(custom.calls).toEqual(["https://cdn.jsdelivr.net/npm/lucide-static@1.96.0/tags.json"]);
      expect((await searchIconCatalog({ query: "house" })).icons.map((icon) => icon.name)).toEqual(["house", "house-plus"]);
      expect(calls).toHaveLength(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("installs atomically, mirrors, and reuses the shared cache", async () => {
    const workspaceDir = makeTempDir();
    const sharedLibraryDir = makeTempDir();
    const { calls, fetchImpl } = mockFetch(() => new Response(svg()));
    const first = await installIcons(["house", "house"], { workspaceDir, sharedLibraryDir, fetchImpl });
    expect(first.icons).toMatchObject([{ name: "house", status: "installed", origin: "download" }]);
    expect(readdirSync(join(workspaceDir, "assets", "icons", "lucide"))).toEqual(["house.svg"]);
    expect(existsSync(join(sharedLibraryDir, "icons", "lucide", "house.svg"))).toBe(true);
    const other = makeTempDir();
    const second = await installIcons(["house"], { workspaceDir: other, sharedLibraryDir, fetchImpl });
    expect(second.icons[0]).toMatchObject({ status: "installed", origin: "shared" });
    expect(calls).toHaveLength(1);
    expect(listLocalIcons({ workspaceDir, sharedLibraryDir }).map((icon) => icon.source)).toEqual(["workspace", "shared"]);
  });

  it("never overwrites different bytes without force", async () => {
    const workspaceDir = makeTempDir();
    const sharedLibraryDir = makeTempDir();
    const dir = join(workspaceDir, "assets", "icons", "lucide");
    mkdirSync(dir, { recursive: true });
    const recoloured = svg().replace('stroke="currentColor"', 'stroke="#f00"');
    writeFileSync(join(dir, "house.svg"), recoloured);
    writeFileSync(join(dir, "star.svg"), "<svg><script/></svg>");
    const { calls, fetchImpl } = mockFetch(() => new Response(svg()));
    const kept = await installIcons(["house", "star"], { workspaceDir, sharedLibraryDir, fetchImpl });
    expect(kept.icons.map((icon) => icon.status)).toEqual(["already_installed", "kept_existing"]);
    expect(readFileSync(join(dir, "house.svg"), "utf8")).toBe(recoloured);
    expect(readdirSync(join(sharedLibraryDir, "icons", "lucide"))).toEqual([]);
    expect(calls).toEqual([]);
    const forced = await installIcons(["house"], { workspaceDir, sharedLibraryDir, fetchImpl, force: true });
    expect(forced.icons[0]?.status).toBe("installed");
    expect(readFileSync(join(dir, "house.svg"), "utf8")).toContain('stroke="currentColor"');
  });

  it("writes nothing when any download in the batch fails", async () => {
    const workspaceDir = makeTempDir();
    const { fetchImpl } = mockFetch((url) =>
      url.endsWith("house.svg") ? new Response(svg()) : new Response(null, { status: 404 }));
    await expect(installIcons(["house", "nope"], { workspaceDir, fetchImpl })).rejects.toThrow(/"nope"/);
    expect(readdirSync(join(workspaceDir, "assets", "icons", "lucide"))).toEqual([]);
    await expect(installIcons(Array.from({ length: 9 }, (_, i) => `i${i}`), { workspaceDir, fetchImpl })).rejects.toThrow(/between 1 and 8/);
  });

  it("does not write through symlinks", async () => {
    const workspaceDir = makeTempDir();
    const outside = makeTempDir();
    symlinkSync(outside, join(workspaceDir, "assets"), "junction");
    const { fetchImpl } = mockFetch(() => new Response(svg()));
    await expect(installIcons(["house"], { workspaceDir, fetchImpl })).rejects.toThrow(/real workspace directory/);
    expect(existsSync(join(outside, "icons", "lucide", "house.svg"))).toBe(false);
  });

  it("never mirrors a pre-existing workspace icon into the shared library", async () => {
    const workspaceDir = makeTempDir();
    const sharedLibraryDir = makeTempDir();
    const dir = join(workspaceDir, "assets", "icons", "lucide");
    mkdirSync(dir, { recursive: true });
    // Passes the sanitizer and looks like a pristine original, but the path data is custom.
    const custom = sanitizeLucideSvg(svg('<path d="M9 9h9" />'));
    writeFileSync(join(dir, "house.svg"), custom);
    const { calls, fetchImpl } = mockFetch(() => new Response(svg()));
    const result = await installIcons(["house"], { workspaceDir, sharedLibraryDir, fetchImpl });
    expect(result.icons[0]).toMatchObject({ status: "already_installed", origin: "workspace" });
    expect(result.icons[0]?.sharedPath).toBeUndefined();
    expect(readdirSync(join(sharedLibraryDir, "icons", "lucide"))).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("does not overwrite a file created while the download was running", async () => {
    const workspaceDir = makeTempDir();
    const sharedLibraryDir = makeTempDir();
    const target = join(workspaceDir, "assets", "icons", "lucide", "house.svg");
    const { fetchImpl } = mockFetch(() => {
      writeFileSync(target, "concurrent");
      return new Response(svg());
    });
    const result = await installIcons(["house"], { workspaceDir, sharedLibraryDir, fetchImpl });
    expect(result.icons[0]?.status).toBe("kept_existing");
    expect(readFileSync(target, "utf8")).toBe("concurrent");
    expect(readdirSync(join(workspaceDir, "assets", "icons", "lucide"))).toEqual(["house.svg"]);
    expect(readFileSync(join(sharedLibraryDir, "icons", "lucide", "house.svg"), "utf8")).toBe(sanitizeLucideSvg(svg()));
  });

  it.each([
    "https://cdn.jsdelivr.net/npm/evil-package@1.0.0/icons/house.svg",
    "https://cdn.jsdelivr.net/npm/lucide-static@1.95.0/icons/house.svg",
    "/npm/lucide-static@1.96.0/../evil@1.0.0/house.svg",
  ])("refuses a redirect to %s without requesting it", async (location) => {
    const { calls, fetchImpl } = mockFetch(() => new Response(null, { status: 302, headers: { location } }));
    await expect(installIcons(["house"], { workspaceDir: makeTempDir(), fetchImpl }))
      .rejects.toThrow(/outside the pinned/);
    expect(calls).toHaveLength(1);
  });

  it("registers the oc_icons tool and limits its visibility", async () => {
    const workspaceDir = makeTempDir();
    const { fetchImpl } = mockFetch(() => new Response(svg()));
    let tool: any;
    registerIconsTool({ add: (definition) => { tool = definition; } }, { workspaceDir, config: DEFAULT_CONFIG, fetchImpl });
    expect(tool.name).toBe(OC_ICONS_TOOL_NAME);
    expect(tool.output).toBeDefined();
    expect(tool.options).toEqual({ codemode: false });
    const installed = await tool.execute({ action: "install", names: ["house"] });
    expect(installed.output.icons[0].relativePath).toBe("assets/icons/lucide/house.svg");
    expect((await tool.execute({ action: "list" })).output.count).toBe(1);
    await expect(tool.execute({ action: "remove" })).rejects.toThrow(/requires action/);

    const hook = createContextHook(DEFAULT_CONFIG);
    for (const [agent, visible] of [["creative-director", true], ["art-director", true], ["motion-designer", true], ["copywriter", false]] as const) {
      const tools: Record<string, object> = { [OC_ICONS_TOOL_NAME]: {} };
      hook({ agent, tools } as never);
      expect(OC_ICONS_TOOL_NAME in tools).toBe(visible);
    }
  });
});

describe("workspace asset visibility", () => {
  it("lists icons and capture folders without changing the default asset dirs", () => {
    const workspaceDir = makeTempDir();
    const files = ["assets/icons/lucide/a.svg", "capture/b.png", "research/capture/c.png", "projects/p1/capture/d.png", "research/e.png"];
    for (const file of files) {
      mkdirSync(join(workspaceDir, file, ".."), { recursive: true });
      writeFileSync(join(workspaceDir, file), "x");
    }
    expect(DEFAULT_ASSET_DIRS).toHaveLength(6);
    expect(listWorkspaceAssets(workspaceDir, DEFAULT_ASSET_DIRS).map((asset) => asset.path).sort())
      .toEqual(files.slice(0, 4).sort());
    expect(listWorkspaceAssets(workspaceDir, ["assets"])).toHaveLength(1);
  });
});
