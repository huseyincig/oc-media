# OC-Studio Extension Contract

**Audience:** developers adding a local MCP server under `mcps/` or building an independent OpenCode V2 Desktop GUI plugin that extends OC-Studio. **Status:** as-built, source-checked against `@opencode/plugin@2.6.7` (GUI contract `1.23`, `node_modules/@opencode/plugin/gui-experimental/opencode.d.ts`), `packages/oc-studio/gui-experimental/plugin.toml`, `packages/oc-studio/gui-experimental/shell/`, `packages/oc-studio/gui-experimental/modules/`, `packages/oc-studio/src/client-workspace.ts`, `packages/oc-studio/src/config.ts`, `packages/oc-studio/src/rpc.ts`, `packages/oc-studio/src/server-handlers.ts`, and `packages/oc-studio/src/workspace-assets.ts`. Real Desktop host verification is **NOT_RUN** for the contract examples below.

For the additive Active Project Scope & 3-Layer Workspace fields (`projects`, `sharedLibraryDir`, `brandSummary.hasProfile`/`profilePath`, `listAssets` `project`), see the [project scope addendum](packages/oc-studio/docs/studio-extension-contract.md).

Studio has two extension paths, neither requiring changes to OC-Studio core:

| Path | Mechanism | Core changes |
| --- | --- | --- |
| New MCP server in `mcps/<new-mcp>` | Write into standard workspace directories; Studio discovers files automatically | None |
| Independent GUI plugin repo | Consume `Contracts.Use("oc-studio.studio.v1")` (fallback `"oc-studio.studio"`) | None |

## 1. Zero-Code Integration for New MCP Servers (`mcps/<new-mcp>`)

Create a self-contained module following `mcps/README.md` (`package.json`, `README.md`, `src/`, optional `skills/`) and register it in `mcp.servers`. Role prompts and skills stay tool-agnostic; no Studio code or asset allowlist needs editing.

### Standard workspace directories

`DEFAULT_ASSET_DIRS` in `packages/oc-studio/src/config.ts` is `["assets", "outputs", "exports", "deliverables", "brand", "projects"]`. `listWorkspaceAssets(workspaceDir, assetDirs, kind?, limit?, project?)` recursively scans them:

- Missing directories, paths escaping the workspace root, symlinked entries, and `SKIP_DIRS` (`node_modules`, `.git`, `.hg`, `.svn`, `dist`, `build`, `.cache`, `.opencode`, `coverage`, `__pycache__`, `.venv`, `target`) are skipped silently.
- Optional `global.sharedLibraryDir` is **never** added to `assetDirs` or MCP write boundaries; it stays outside workspace scanning and is exposed by `getState` only as read-only metadata (used assets are copied into the active project's `assets/`). The session workspace must be the client/brand root containing `brand/` and `projects/`, not a `projects/<id>/` subfolder.
- Scan caps: depth 12, 5,000 candidate files, result limit clamped to `0..100` (`MAX_ASSET_LIST_LIMIT = 100`, default 100); sorted newest `modifiedAt` first, then path ascending.
- Each `WorkspaceAsset` carries `path` (workspace-relative, forward slashes), `absolutePath`, `kind`, `sizeBytes`, `modifiedAt`, `directory`, plus `assetRole` and `companionPreview` when paired.

### Recognized extensions and roles

`ASSET_EXTENSIONS` maps only the **final** extension (lowercased, without dot) to a kind:

| Kind | Extensions |
| --- | --- |
| `image` | `png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`, `avif`, `bmp`, `ico`, `tif`, `tiff`, `heic`, `heif`, `xcf`, `kra` |
| `video` | `mp4`, `webm`, `mov`, `mkv`, `avi`, `m4v`, `mpg`, `mpeg` |
| `audio` | `mp3`, `wav`, `ogg`, `m4a`, `flac`, `aac`, `opus` |
| `web` | `html`, `htm` |
| `document` | `pdf`, `txt`, **`md`**, `doc`, `docx`, `xls`, `xlsx`, `ppt`, `pptx`, `csv`, `rtf`, `odt`, `epub`, **`srt`**, **`ass`**, **`vtt`**, **`json`** |

Subtitles (`.srt`, `.ass`, `.vtt`), Markdown (`.md`), and JSON (`.json`) are therefore `document` assets with no extra registration. Any file whose path starts with `brand/` (case-insensitive) gets `assetRole: "brand"` in `listAssets`. `getState().brandSummary` from `packages/oc-studio/src/server-handlers.ts` reports presence of `brand/brand-kit.json` (`hasKit`, optional `kitPath`) and `brand/brand-voice.md` (`hasVoice`, optional `voicePath`), plus optional `hasProfile` and `profilePath` for `brand/profile.md` (and optional `brandName`, `colors`). The `project: "__brand__"` filter matches top-level `brand/` and `assets/` only; `sharedLibraryDir` is not scanned.

### Automatic Master ↔ Export pairing

`enrichAssets()` pairs source masters with companion previews using stem and directory:

- **Masters:** any recognized file under `projects/<id>/sources/` gets `assetRole: "master"` (including edit timelines such as `.psd`, `.ai`, `.aep`, `.prproj`, `.fcpxml`, `.xml`, `.json`); outside a project's `sources/`, `.svg`, `.xcf`, and `.kra` → `assetRole: "master"` (unless inside `projects/<id>/exports/` or `projects/<id>/deliverables/`).
- **Export candidates:** `.png` > `.webp` > `.pdf` > `.jpg` (in that priority order; `.jpeg` is an `image` but not a pairing target). Note `.pdf` is `document` kind yet a valid export companion.
- **Same stem**, located in the master's directory, its parent's `exports/` or `deliverables/`, or root `exports/` / `deliverables/`. For masters under `projects/<id>/`, `projects/<id>/exports/` and `projects/<id>/deliverables/` are also searched.
- **Same-project isolation:** a master inside `projects/<id>/` never pairs with an export from a different `projects/<id>/`; root exports/deliverables remain eligible, and candidates from the same project rank ahead of root-level candidates.
- Candidates are ranked by extension priority, then newest `modifiedAt`, then path ascending; the winner is claimed by at most one master and gets `assetRole: "export"`. Both files receive `companionPreview` pointing at the other, and each asset carries optional `project` for `projects/<id>/...` paths.

Pairing runs over the discovered listing; callers filtering by `kind` only get guaranteed complete pairing on the unfiltered (`kind = all`) listing.

### Server RPC surface

`OcStudioRpc` (`id: "oc-studio"`) defines four methods and two events:

- `getState({sessionID})` returns effort, director, config paths, roles, worker/activity state, `brandSummary`, and `toolHealth`, plus optional `projects` (discovered `projects/<id>/` summaries) and `sharedLibraryDir` (resolved `global.sharedLibraryDir`, read-only metadata).
- `setEffort({sessionID, mode})`.
- `listAssets({sessionID?, kind?, limit?, project?})` (`kind` in `image|video|audio|web|document|other`, `limit` 0–100, optional `project`: omit/`"all"` for all assets, `"__brand__"` for top-level `brand/` + `assets/`, or a single project id; returned assets may include `project`).
- `requestPreview({sessionID, path, mode, compareWith?})` (`mode` in `preview|compare|browser|studio`).
- Events `state.updated` and `preview.requested`; the GUI refreshes on `rpc.oc-studio.*`. An `oc_studio_preview` MCP tool and `Workspace.FileChanged`-driven asset refresh connect produced files to Studio.

## 2. Cross-Plugin GUI Extension Contract (`oc-studio.studio.v1`)

OC-Studio's window half publishes its registry via `ctx.GetService("Contracts").Provide(id, api)`, trying `"oc-studio.studio.v1"` first and falling back to `"oc-studio.studio"` if the host rejects the id (for example, a host that only accepts `<plugin>.<name>`). `Provide` is window-scoped and legal only under the provider's own plugin id; the provider wraps each attempt in `try/catch` and calls `Contribution.Withdraw()` on host dispose.

### Discovery and reactive attachment

From an independent OpenCode V2.6.7 Rune plugin (`contract = "1.23"`):

```js
var contracts = ctx.GetService("Contracts");
var v1 = contracts.Use("oc-studio.studio.v1");
var fallback = contracts.Use("oc-studio.studio");
function activeStudio() { return v1.Get() || fallback.Get(); } // null until active
```

`Live<T>` exposes `Get(): T | null`, `State(): LiveState` (`"pending" | "active" | "inactive" | "failed"`), `Generation(): number`, and `Changed: Signal<[LiveState]>` that fires on every state change or new value. Call `sync(activeStudio())` once at setup and again from `v1.Changed.Connect(...)` and `fallback.Changed.Connect(...)`, and include both generations in `view.Memo` versions so renders redraw. Keep the plugin fully functional when `activeStudio()` is `null`.

### Exact API reference (`version: 1`)

Every `register*` method takes a definition object with a **required non-empty `id`** and returns `{ dispose(), Withdraw() }` (both are the same idempotent function). Re-registering the same `id` replaces the entry in place, making hot reload idempotent. Entries are sorted by numeric `priority` (or legacy `order`), default `100`, then registration sequence. Non-function values on optional function keys throw `TypeError`; function-valued properties are stripped when definitions are copied.

| Method | Required callback (canonical key) | Optional keys |
| --- | --- | --- |
| `registerTab(def)` | `render` — called `(view, ctx, sessionId)` when ≥3 args, else `(view, ctx)` | `when(ctx)`, `badge(ctx)`, `label(ctx)` / `title(ctx)`, `titleKey`, `labelKey`, `icon`, `disabled`, `onSelect(ctx)` |
| `registerPreviewer(def)` | one of `render`, `renderPreview`, `preview` → normalized to `render` | `matches(target, ctx)` or `when(target, ctx)` |
| `registerAssetAction(def)` | one of `run`, `perform`, `onSelect` → normalized to `run` | `matches(target, ctx)` or `when(target, ctx)` |
| `registerInspector(def)` | `render` or `renderInspector` → normalized to `render` | `matches(target, ctx)` or `when(target, ctx)` |
| `registerStatusProvider(def)` | `provide` or `get` → normalized to `provide`, called `(ctx)`; returns `string`, object (`text` or `label`, optional `id` and `variant`), array of those, or `null`/`false` | `when(ctx)` |

For non-tab slots, `matches`/`when` and the handler receive `(target, ctx)`; status providers receive `(ctx)` only. `matchesTarget` uses `matches` if present, otherwise `when`, and defaults to `true`. `statusStrip()` drops `null`/`undefined`/`false` and objects with empty `text`/`label`, strips function-valued properties, and derives `id` as `<providerId>` or `<providerId>-<index>`. Only `tabsSorted` and `statusStrip` are currently consumed by the Studio panel; the other slots are exposed through the registry for future UI surfaces.

| Method | Signature and behavior |
| --- | --- |
| `getSnapshot()` | Sync deep clone (`clonePlain`) of host Studio state; arrays/plain objects copied, function properties stripped. |
| `openAsset(asset, options)` | `Promise`. `asset` is a path string or `{path \| file \| relativePath}`. `options` is `{sessionId?, mode?, directory?, serverId?, compareWith?, background?}` or a mode string; `mode` defaults to `"studio"`. Missing path resolves `{ok: false, normalizedPath: "", error: "path is required"}`; delegates to host `requestOpen`, returning `{ok, normalizedPath, ...}` (on failure `{ok: false, normalizedPath: path}`). |
| `openInspect(target)` | Sync; opens the inspect surface for `target` via `host.openInspect` (sets `state.inspectOpen`, `state.inspectTarget`, and `state.inspectTabs[key]`), returns `null` on failure. See §3 for `instance-tabs.js`. |
| `closeInspect()` | Sync; closes the inspect surface. |
| `refresh(options)` | `Promise`. `options` is a `sessionId` string or `{sessionId?, directory?, serverId?}`; omitted fields default from host state. |

The full public contract also exposes `requestOpen(request)`, `readTextPreview(path)`, and `openSubagentSession(id)`. Note `refresh`, `openAsset`, `requestOpen`, and `readTextPreview` resolve to safe fallback values rather than rejecting when the host method is unavailable.

### Curated `ctx` security boundary

`createPublicContract` builds a curated context (`createCuratedContext(host, false)`) and injects it into external callbacks; it never passes the raw host. `ctx` exposes `version: 1`, `getSnapshot()`, a `state` getter (fresh clone on every read), `t(key, args)`, `logError(message, error)`, `refresh`, `openAsset`, `openInspect`, `closeInspect`, `requestOpen`, `readTextPreview`, and `openSubagentSession`. Internal-only fields (`host`, `editors`, `changed`, `fire`, `svc`) are added only for internal callers (`internal = true`), never on the public contract. Mutating `ctx.state` or a `getSnapshot()` result cannot alter host state. Registry query/render paths (`when`, `matches`, `render`, `provide`, `badge`, `label`, `title`, `onSelect`) and their change notifications wrap external calls in `try/catch`, log via `logError` or `Console.Error`, and fail closed (skip entry / `null`) so a faulty companion plugin cannot break Studio or other extensions.

### Mandatory lifecycle cleanup

On `live.Changed` and before every re-registration, withdraw the previous handle (`handle.dispose()` or `handle.Withdraw()`), then register with a stable `id`. In `ctx.Disposing.Connect(...)`, withdraw handles, disconnect signal connections, and withdraw any `ctx.AddPanel` / `ctx.AddSlot` contributions. Registration is idempotent by `id`; cleanup prevents orphan entries on hot reload.

### Standalone companion plugin example

Works alone via its own panel; enhances Studio when `oc-studio.studio.v1` (or the fallback) is active. Zero-build CommonJS, `contract = "1.23"`.

```toml
# plugin.toml — minimal capabilities; no core OC-Studio changes required
id = "oc-subtitle-inspect"
name = "Subtitle Inspector"
version = "0.1.0"
contract = "1.23"
entry = "init.js"
os = ["windows", "macos", "linux"]
capabilities = []
```

```js
// init.js
"use strict";
var plugin = require("@opencode/plugin");
var ui = require("@opencode/ui");

module.exports = plugin.defineWindow(function (ctx) {
  var contracts = ctx.GetService("Contracts");
  var v1 = contracts.Use("oc-studio.studio.v1");
  var fallback = contracts.Use("oc-studio.studio");
  var handle = null;

  function activeStudio() { return v1.Get() || fallback.Get(); }
  function subtitles(studio) {
    if (!studio) return [];
    var snap = studio.getSnapshot();
    return (Array.isArray(snap.assets) ? snap.assets : []).filter(function (a) {
      return /\.(srt|ass|vtt)$/i.test(String(a.path || ""));
    });
  }

  function sync(studio) {
    if (handle) { try { handle.Withdraw(); } catch (e) {} handle = null; }
    if (!studio) return;
    handle = studio.registerStatusProvider({
      id: "oc-subtitle-inspect.count",
      priority: 90,
      provide: function (s) {
        var n = subtitles(s).length;
        return n ? { text: n + " subtitle" + (n === 1 ? "" : "s"), variant: "accent" } : null;
      }
    });
  }

  // Standalone surface: always available, even without OC-Studio installed.
  var panel = ctx.AddPanel({
    id: "subtitle-inspect",
    title: "Subtitle inspector",
    render: function (view) {
      return view.Memo("subtitle-inspect", v1.Generation() + "|" + fallback.Generation(), function () {
        var studio = activeStudio();
        var rows = subtitles(studio).map(function (a, i) {
          return ui.text(String(a.path), { key: "sub-" + i, size: 12 });
        });
        return ui.col({ key: "sub-root", gap: 6, pad: 12 }, [
          ui.text(studio ? "Workspace subtitles" : "Standalone: install OC-Studio for integration", { key: "sub-title", size: 14, weight: "semibold" })
        ].concat(rows));
      });
    }
  });

  var c1 = v1.Changed.Connect(function () { sync(activeStudio()); });
  var c2 = fallback.Changed.Connect(function () { sync(activeStudio()); });
  sync(activeStudio());
  ctx.Disposing.Connect(function () {
    c1.Disconnect();
    c2.Disconnect();
    if (handle) { try { handle.Withdraw(); } catch (e) {} handle = null; }
    panel.Withdraw();
  });
});
```

## 3. Internal Module Convention & Repo Guardrails

- **Two module directories (as-built):** `packages/oc-studio/gui-experimental/shell/` owns core wiring and state (`studio-registry.js` with the five ordered slots and contract facade, `studio-host.js`, `studio-panel.js`, `media-cache.js`, `media-actions.js`, `rpc-helpers.js`, `studio-state.js`, `studio-task.js`, `studio-refresh.js`, `rpc-errors.js`). `packages/oc-studio/gui-experimental/modules/` owns feature modules (`assets-module.js`, `preview-module.js`, `previewers-media.js`, `previewers-docs.js`, `compare-module.js`, `team-module.js`, `instance-tabs.js`). Top-level `assets-tab.js`, `preview-tab.js`, `compare-tab.js`, `team-tab.js` are compatibility shims re-exporting `../modules/<name>-module.js`; the other top-level files shim `./shell/<name>.js`. Keep new modules small CommonJS files with narrow responsibilities.
- **Inspect and instance tabs:** `init.js` registers both the main Studio panel (`buildStudioPanelSpec`) and the optional native instance panel (`buildInspectPanelSpec`, id `"inspect"`, `PanelSpec.list`) and connects `host.openInspect` to `modules/instance-tabs.js` `openInspectInstance(host, target)`. Calling `openInspect({ kind: "asset", path, label })`, `{ kind: "worker", workerId, label }`, or `{ kind: "tab", tabId, label }` records plain metadata under `state.inspectTabs[key]` (`asset:<path>`, `worker:<id>`, `tab:<extId>`) and opens a dedicated side-panel tab via `Layout.OpenPanel("inspect", { instance, sessionId })` (gracefully falling back to host state when `Layout.OpenPanel` is unavailable); `onClose` prunes that entry and releases its video handle.
- **Contract and build:** `gui-experimental/plugin.toml` declares `contract = "1.23"`, `entry = "init.js"`, `os = ["windows", "macos", "linux"]`, `capabilities = ["server-rpc", "embeds", "clipboard-read"]`. GUI code is zero-build CommonJS using `require("@opencode/plugin")` and `require("@opencode/ui")`. External plugins must declare only the minimum capabilities they actually use; missing optional services or contracts must fail clearly without breaking navigation.
- **OS-aware controls (as-built):** `modules/previewers-media.js` `renderAudioPreview` gates rich audio controls on `App.Platform !== "linux"` **and** a non-null `Audio.Position()` snapshot (pause/resume, `mm:ss` clock, `ui.slider` seek via `event.numberValue`, `Audio.Seek` / `Audio.SetRate` speed control); without both, only the icon and play/stop buttons render. `ui.openInButton` is feature-detected (`typeof ui.openInButton === "function"`) in `modules/assets-module.js` and `modules/preview-module.js` alongside explicit local-app buttons, because it renders nothing for non-local paths.
- **File-size convention:** source modules stay ≤ 500 lines — `packages/oc-studio/src/**/*.ts`, `packages/oc-studio/gui-experimental/**/*.js`, `mcps/*/src/**/*.ts`, and `scripts/*.mjs`, per `AGENTS.md`. Documentation is kept concise and split by concern (there is no separate 300-line README cap; the root and package READMEs legitimately run longer than this guide). Split by concern rather than growing a single file.

## Verification and limits

- **Source-checked:** all paths, constants, signatures, callback arities, fallback order, and lifecycle semantics above against the files listed in the header.
- **NOT_RUN:** real Desktop smoke tests for `Provide("oc-studio.studio.v1")` id acceptance, `Live.Changed` attach/detach across hot reload, OS-gated audio controls (`Audio.Position` on Linux vs macOS/Windows), `ui.openInButton` on remote workspaces, and `Layout.OpenPanel("inspect", ...)` wiring. The companion example is source-valid against contract `1.23` declarations but has not been executed in Desktop.
- **Not documented here:** no additional contract ids, undocumented `ctx` fields, or new RPC methods are introduced by this guide; see `mcps/README.md` for MCP module registration and tool permissions.
