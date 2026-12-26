import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, ui: unknown, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved)))
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "field", "tabs", "loader", "image", "video", "dropZone", "dragItem", "frame", "splitPane", "virtualList"]) {
    ui[kind] = node(kind);
  }
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props && node.props.key === key)[0];

function makeEnv(state: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const calls = { fired: 0, open: [] as any[] };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", ...state },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true }; }
  };
  return { host, load, calls };
}

const LONG_NAME = "an-extremely-long-mcp-server-name-that-cannot-fit-a-sidebar";
const LONG_PATH = "projects/2026-12-25-very-long-client-name/exports/social/vertical/final-reel-v3.mp4";
const LONG_OS_PATH = "/home/someone/.config/opencode/very/deeply/nested/configuration/directory/opencode.jsonc";

const teamState = () => ({
  toolHealth: {
    stale: false, configLoaded: 1,
    mcpServers: [
      { name: LONG_NAME, status: "connected" },
      { name: "oc-broken", status: "failed" },
      { name: "oc-idle", status: "disabled" },
      { name: "oc-mystery", status: "unknown" }
    ]
  },
  brandSummary: { brandName: "A Very Long Brand Name Incorporated Worldwide", hasProfile: true, profilePath: LONG_OS_PATH },
  activity: [{ id: "a1", kind: "export", label: "Exported reel", path: LONG_PATH, timestamp: "2026-12-25T09:05:00Z" }],
  configPaths: { global: LONG_OS_PATH, project: LONG_OS_PATH, loaded: [LONG_OS_PATH] },
  recentPreviews: [{ path: LONG_PATH, mode: "studio" }]
});

/** Every truncating value must sit inside its own shrinkable, clipped wrapper. */
function expectClipped(tree: any, key: string, value: string) {
  expect(byKey(tree, key).props).toMatchObject({ text: value, truncate: true });
  const box = byKey(tree, key + "-box");
  expect(box.kind).toBe("box");
  expect(box.props).toMatchObject({ minW: 0, clip: true });
}

describe("OC-Studio narrow sidebar layout", () => {
  it("renders one MCP tile per reported server, 1 column when narrow and 2 when wide", () => {
    const env = makeEnv(teamState());
    const team = env.load("modules/team-module.js");
    const narrow = team.renderTeam({}, env.host, "s1", { width: 340 });
    expect(byKey(narrow, "team-mcp-grid").props).toMatchObject({ cols: 1, gap: 6, w: "full", minW: 0 });
    expect(byKey(team.renderTeam({}, env.host, "s1", { width: 520 }), "team-mcp-grid").props.cols).toBe(2);
    expect(byKey(narrow, "team-mcp-grid").children).toHaveLength(4);
    expect(byKey(narrow, "team-tool-health-mcp").props).toMatchObject({ text: "1 connected", help: LONG_NAME });
    expectClipped(narrow, "team-mcp-name-0", LONG_NAME);
    expect(byKey(narrow, "team-mcp-status-0").props).toMatchObject({ text: "Connected", variant: "success" });
    expect(byKey(narrow, "team-mcp-status-1").props).toMatchObject({ text: "Error", variant: "danger" });
    expect(byKey(narrow, "team-mcp-status-2").props).toMatchObject({ text: "Offline", variant: "subtle" });
    expect(byKey(narrow, "team-mcp-status-3").props).toMatchObject({ text: "Unknown", variant: "subtle" });
    expect(byKey(narrow, "team-mcp-dot-1").props.fill).toBe("status-danger");
    expect(byKey(byKey(narrow, "team-health-card"), "team-mcp-grid")).toBeUndefined();
  });

  it("keeps Brand KPI consistent with Brand Kit profile readiness", () => {
    const env = makeEnv({ brandSummary: { brandName: "Acme", hasKit: true, hasProfile: false, profilePath: "brand/profile.md" } });
    const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width: 340 });
    expect(byKey(tree, "team-kpi-brand-value").props.text).toBe("Missing");
    expect(byKey(tree, "team-brand-profile-status").props.text).toBe("Missing");
  });

  it("shows an empty MCP state when tool health reports no servers", () => {
    const env = makeEnv({ toolHealth: { stale: false, configLoaded: 0, mcpServers: [] } });
    const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width: 320 });
    expect(byKey(tree, "team-mcp-empty")).toBeTruthy();
    expect(byKey(tree, "team-mcp-grid")).toBeUndefined();
  });

  it("renders connecting and needs_auth MCP statuses distinctly instead of Unknown", () => {
    const env = makeEnv({
      toolHealth: {
        stale: false, configLoaded: 1,
        mcpServers: [
          { name: "browse", status: "pending" },
          { name: "makemyclip-editor", status: "starting" },
          { name: "remote-mcp", status: "needs_auth" }
        ]
      }
    });
    const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width: 480 });
    expect(byKey(tree, "team-mcp-status-0").props).toMatchObject({ text: "Connecting", variant: "warning" });
    expect(byKey(tree, "team-mcp-dot-0").props.fill).toBe("status-warning");
    expect(byKey(tree, "team-mcp-status-1").props).toMatchObject({ text: "Connecting", variant: "warning" });
    expect(byKey(tree, "team-mcp-status-2").props).toMatchObject({ text: "Needs auth", variant: "warning" });
    expect(byKey(tree, "team-mcp-dot-2").props.fill).toBe("status-warning");
  });

  for (const width of [320, 360]) {
    it(`keeps long Team values inside the sidebar at ${width}px`, async () => {
      const env = makeEnv({ ...teamState(), teamSections: { environment: true, recent: true } });
      const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width, isCompact: true });
      for (const key of ["team-root", "team-kpi-strip", "team-mcp-card", "team-health-card", "team-activity-col", "team-env-col", "team-recent-col"]) {
        expect(byKey(tree, key).props, key).toMatchObject({ w: "full", minW: 0 });
      }
      expectClipped(tree, "team-brand-profile-path", LONG_OS_PATH);
      for (const key of ["team-config-global-value", "team-config-project-value", "team-config-loaded-path-0"]) expectClipped(tree, key, LONG_OS_PATH);
      expect(findAll(byKey(tree, "team-health-card"), (n) => n.kind === "badge" && String(n.props.text).length > 16)).toEqual([]);

      const row = byKey(tree, "team-activity-list").props.renderRow(0);
      expect(row.props).toMatchObject({ w: "full", minW: 0, clip: true });
      expectClipped(row, "activity-path-0", LONG_PATH);
      expect(byKey(row, "activity-0").props.text).toBe("Open");

      expectClipped(tree, "recent-0-name", "final-reel-v3.mp4");
      expect(byKey(tree, "recent-0").props).toMatchObject({ w: "full", minW: 0, clip: true, role: "button", focusable: true, help: LONG_PATH });
      await byKey(tree, "recent-0").props.onPress();
      expect(env.calls.open).toEqual([{ sessionId: "s1", path: LONG_PATH, mode: "studio" }]);
    });
  }

  it("keeps reference sections collapsed until their header is pressed", () => {
    const env = makeEnv(teamState());
    const team = env.load("modules/team-module.js");
    const render = () => team.renderTeam({}, env.host, "s1", { width: 360 });
    const sections = [["team-roles-col", "team-roles-grid"], ["team-env-col", "team-config-col"], ["team-recent-col", "team-recent-list"]];
    for (const [card, body] of sections) {
      let tree = render();
      expect(byKey(tree, body), body).toBeUndefined();
      expect(byKey(tree, card + "-chevron").props.name).toBe("chevron-right");
      const fired = env.calls.fired;
      byKey(tree, card + "-head").props.onPress();
      expect(env.calls.fired).toBe(fired + 1);
      tree = render();
      expect(byKey(tree, body), body).toBeTruthy();
      expect(byKey(tree, card + "-chevron").props.name).toBe("chevron-down");
      byKey(tree, card + "-head").props.onPress();
      expect(byKey(render(), body), body).toBeUndefined();
    }
  });

  it("opens Agency Roles by default when roles failed to load", () => {
    const env = makeEnv({ roles: [], error: "offline" });
    const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width: 320 });
    expect(byKey(tree, "team-offline-retry")).toBeTruthy();
  });

  it("caps long header and project scope badges and keeps the full value in help", () => {
    const longProject = "2026-12-25-very-long-client-campaign-name";
    const env = makeEnv({ activeProject: longProject, projects: [{ id: longProject }], brandSummary: { brandName: "A Very Long Brand Name Incorporated" } });
    const layout = { width: 320, isCompact: true, sessionId: "s1" };
    const header = env.load("shell/studio-chrome-helpers.js").buildStudioHeader(env.host, env.host.state, layout);
    expect(header.props).toMatchObject({ w: "full", minW: 0, clip: true });
    const brand = byKey(header, "studio-brand-badge").props;
    expect(brand.text.length).toBe(22);
    expect(brand.help).toBe("A Very Long Brand Name Incorporated");
    const scope = env.load("shell/project-scope.js").renderProjectBar(env.host, env.host.state, "s1", "/ws", layout);
    expect(scope.props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(byKey(scope, "studio-project-tabs").props.w).toBe("full");
    expect(byKey(scope, "studio-project-active-badge").props.text.length).toBe(24);
    expect(byKey(scope, "studio-project-active-badge").props.help).toBe(longProject);
  });

  it("lets Assets rows, Preview and Compare shrink at 320px and caps long companion buttons", () => {
    const longCompanion = "sources/" + LONG_NAME + ".svg";
    const env = makeEnv({
      assets: [{ path: LONG_PATH, kind: "video", assetRole: "export", companionPreview: longCompanion }],
      recentPreviews: [{ path: LONG_PATH }],
      compareA: "a/" + LONG_NAME + ".bin",
      compareB: ""
    });
    const layout = { width: 320, isCompact: true };
    const assetsMod = env.load("modules/assets-module.js");
    const assets = assetsMod.renderAssets({}, env.host, "s1", layout);
    expect(byKey(assets, "assets-filter").props.showLabels).toBe(false);
    const rendered = byKey(assets, "assets-vlist").props.renderRow(0);
    const row = findAll(rendered, (n) => Array.isArray(n.children) && n.children.some((child: any) => child?.props?.key === "asset-meta"))[0];
    expect(row.props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(byKey(row, "asset-meta").props).toMatchObject({ minW: 0, shrink: true, clip: true });
    const rowComp = byKey(row, "asset-companion");
    expect(rowComp.props.text.endsWith("…")).toBe(true);
    expect(rowComp.props.text.length).toBeLessThanOrEqual(36);
    expect(rowComp.props.help).toBe(longCompanion);
    env.host.state.assetView = "cards";
    const cardsTree = assetsMod.renderAssets({}, env.host, "s1", layout);
    const cardComp = byKey(cardsTree, "asset-companion");
    expect(cardComp.props.text.endsWith("…")).toBe(true);
    expect(cardComp.props.help).toBe(longCompanion);
    const preview = env.load("modules/preview-module.js").renderPreview({}, env.host, "s1", layout);
    expect(byKey(preview, "preview-content").props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(byKey(preview, "preview-path-row").props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    expect(byKey(preview, "preview-quick-picks").props.cols).toBe(1);
    const compare = env.load("modules/compare-module.js").renderCompare({}, env.host, "s1", layout);
    expect(byKey(compare, "compare-root").props).toMatchObject({ w: "full", minW: 0, clip: true });
  });
});
