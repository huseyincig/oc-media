# OC-Media Studio Extension Contract — Project Scope Addendum

This addendum documents the additive Active Project Scope & 3-Layer Workspace fields in the OC-Media Studio extension contract. It extends the repository contract at `docs/studio-extension-contract.md` (GUI contract `1.23`, `@opencode/plugin@2.6.7`) without removing or changing earlier RPC/state behavior.

## Additive `getState` output

`OcMediaRpc` (`id: "oc-media"`) `getState({ sessionID })` may additionally return:

| Field | Type | Meaning |
| --- | --- | --- |
| `projects` | `Array<{ id: string; path: string; hasBrief?: boolean; assetCount?: number; modifiedAt?: string }>` | Discovered `projects/<id>/` workspaces. `id` is the project slug (for example `2026-12-25-launch`). |
| `sharedLibraryDir` | `string` | Configured shared Brand & Shared library directory; shown informationally in Team config. |
| `brandSummary.hasProfile` | `boolean` | Whether `brand/profile.md` exists. |
| `brandSummary.profilePath` | `string` | Path of the brand profile, defaulting to `brand/profile.md` when `hasProfile` is true and no path is supplied. |

All four fields are optional and additive: servers that omit them keep the existing `getState` behavior.

## Additive `listAssets` input and output

- Input accepts optional `project?: string`: omit for `"all"`, pass a project slug such as `"2026-12-25-launch"`, or pass `"__brand__"` for Brand & Shared.
- Each returned asset item may include optional `project?: string`; when omitted, the GUI classifies `projects/<id>/...` paths and resolves `brand/...` and workspace `assets/...` paths to `__brand__`.

## Additive GUI state and behavior

- Initial Studio state adds `projects: []`, `activeProject: "all"`, and `sharedLibraryDir: ""`.
- Project rows normalize `id`, `path`, `hasBrief`, `assetCount`, and `modifiedAt`; asset rows normalize `project`; `brandSummary` normalizes `hasProfile` and `profilePath`.
- On `getState` refresh, `activeProject` is kept when it is `"all"`, `"__brand__"`, or still present in `projects`; otherwise it resets to `"all"`. Session changes reset `activeProject` to `"all"`.
- `host.setActiveProject(projectId, sessionId, directory)` updates `activeProject`, clears Preview/Compare selections that fall outside the selected scope, refreshes assets with `{ project }` (omitted for `"all"`), and redraws Studio.
- The Studio panel renders a project selector strip directly below the header when `projects` is non-empty: All (`"all"`), Brand & Shared (`"__brand__"`), and each discovered project with its `assetCount` badge. The panel memo version includes `activeProject` and `projects.length`.
- Assets supports a `sources` folder filter alongside `deliverables`, `exports`, `assets`, `brand`, and `masters` across `projects/<id>/{sources,exports,deliverables,assets}/...` paths, shows row project badges in `"all"` scope, and exposes "Open brand profile" when `brandSummary.hasProfile` is true.
- Preview scopes candidate/recent hints to the active project and offers quick-open for its latest deliverable/asset when no preview or an out-of-scope preview is selected. Compare filters Quick Pairs to the active project. Team shows `brand/profile.md` status in the Brand Kit summary and displays `sharedLibraryDir` in config when non-empty.
