# oc-pixabay

`oc-pixabay` is an optional module that connects OpenCode V2 to stock photo, illustration,
vector, and B-roll video sourcing through 8 MCP tools and one role-agnostic skill,
[`oc-pixabay-stock`](./skills/oc-pixabay-stock/SKILL.md). It is intended for any agent that
needs licensed visual assets inside a workspace, with attribution recorded alongside the files.

The module caches search results on disk for **24 hours**, returns **token-lean slim hits**, makes
pagination and detail inspection free from cache, and downloads selected assets into `assets/stock/`
or `projects/YYYY-MM-DD-slug/assets/stock/` with a project-scoped
`projects/YYYY-MM-DD-slug/assets/stock/ATTRIBUTION.md` ledger (or top-level
`assets/stock/ATTRIBUTION.md`). It does not hotlink remote URLs.

This server is **bundled inside the single `oc-studio` npm package** — it is not published as a
separate npm package. For npm users the primary setup is installing `oc-studio` and running
`/oc-doctor`, which wires `node_modules/oc-studio/mcps/oc-pixabay/dist/index.js` and its skill
directory automatically. The manual registration snippet below uses a checkout path
(`mcps/oc-pixabay/dist/index.js`) for contributor/development setups.

## Prerequisites

- **OpenCode V2 2.6.x** (the workspace targets host 2.6.7).
- **Node.js >= 20 on `PATH`** — runtime prerequisite: the bundled server is invoked via `node`
  (`node_modules/oc-studio/mcps/oc-pixabay/dist/index.js` for npm installs); npm is additionally
  needed only if you build the local MCP server or run tests.
- A **free Pixabay API key** for reliable quota and production use: request one at
  `https://pixabay.com/api/docs/` and review the API terms at
  `https://pixabay.com/service/about/api/`. A built-in demo key allows limited checks but is shared
  and rate-limited; never present demo-key results as cleared production assets.
- No external creative application is installed by this module; `skills/` contains guidance only.

## Configuration

Provide the API key in either of these ways:

1. Environment variable `PIXABAY_API_KEY` in the environment that starts OpenCode.
2. User config file `~/.config/opencode/oc-pixabay.json`:
   ```json
   { "apiKey": "YOUR_PIXABAY_API_KEY" }
   ```

Optional `PIXABAY_DATA_DIR` overrides the cache and library directory; the default is
`~/.oc-pixabay`. Keep the key out of workspace files and version control.

If the key is missing or the rate limit is reached, `pixabay_status` reports the state and search
calls back off. Report that limitation honestly; never fabricate stock assets or substitute
unlicensed remote URLs.

## Registration (OpenCode V2)

Register the server under OpenCode V2's `mcp.servers` map (V2 servers are enabled by default
unless `"disabled": true`; V1 top-level server entries and the V1 enable flag do not apply) and
add the skill directory in `.opencode/opencode.json` inside the workspace or in
`~/.config/opencode/opencode.json` at user level. Replace `C:/path/to/oc-studio` with your real
checkout path:

```json
{
  "mcp": {
    "servers": {
      "oc-pixabay": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/oc-pixabay/dist/index.js"],
        "protocol": "legacy"
      }
    }
  },
  "skills": ["C:/path/to/oc-studio/mcps/oc-pixabay/skills"]
}
```

- `"type": "local"` starts the stdio MCP server from `command`; tools appear prefixed with
  `oc-pixabay_` (for example `oc-pixabay_pixabay_search_images`). On Linux/macOS use absolute
  POSIX paths in `command` and `skills`.
- `"protocol": "legacy"` skips OpenCode V2's default `"auto"` discovery probe for classic MCP
  servers.
- Optionally add `"codemode": false` if you want the 8 tools listed directly instead of through
  Code Mode `execute`/`search()`.
- Reload OpenCode Desktop and confirm the tools with a non-destructive `pixabay_status` call.

## 8-tool reference

| Tool | What it does |
| --- | --- |
| `pixabay_status` | Reports API-key mode (demo vs user key), data/cache location, and rate-limit readiness |
| `pixabay_search_images` | Token-lean slim image hits (`query` max 100 chars); filter by `orientation` (`vertical`/`horizontal`), `image_type` (`photo`/`illustration`/`vector`), `category`, `colors`, `editors_choice`, `order` (`popular`/`latest`), `min_width`/`min_height`, `safesearch`, `lang` (`de`/`tr`/`en`), `full_tags` |
| `pixabay_search_videos` | Token-lean slim B-roll video hits (`query` max 100 chars); filter by `video_type` (`film`/`animation`), `category`, `editors_choice`, `order` (`popular`/`latest`), `min_width`/`min_height`, `safesearch`, `lang` (`de`/`tr`/`en`), `full_tags`, and inspect returned `renditions` dimensions for 9:16 vs 16:9 selection |
| `pixabay_paginate` | Returns the next 12 hits free from the cached 50-hit window (`result_id`, optional `full_tags`); fetches the next API page only when that window is exhausted |
| `pixabay_get_detail` | Expands one cached hit to full metadata, including `attribution` / `attribution_notice`, before download |
| `pixabay_download_asset` | Downloads a chosen size locally; `save_to_workspace: true` writes into `assets/stock/` or the `workspace_path` destination under `projects/YYYY-MM-DD-slug/assets/` (or `assets/`), and updates that assets root's `stock/ATTRIBUTION.md` |
| `pixabay_library_list` | Lists locally stored assets in the persistent download library for review and reuse |
| `pixabay_library_remove` | Removes an unused asset and its manifest record from the persistent local library (leaves the 24h search cache and workspace copies untouched) |

### Download sizes

| Asset type | Sizes |
| --- | --- |
| Images | `preview`, `web`, `large` (standard API keys); `fullhd`, `original`, `vector` when granted by Pixabay full API access (check `available_sizes` per hit) |
| Videos | `large`, `medium`, `small`, `tiny` |

Pick the smallest size that satisfies the delivery canvas: for images use `orientation: "vertical"` / `min_width`/`min_height` for 9:16 Reels and Stories and `orientation: "horizontal"` for 16:9 banners; for videos inspect the returned `renditions` width and height to choose 9:16 vs 16:9 clips.

### Optional search parameters and workspace destinations

Both `pixabay_search_images` and `pixabay_search_videos` accept `category` (Pixabay category filter),
`editors_choice` (boolean), `order` (`"popular"` or `"latest"`), `safesearch` (boolean), and
`full_tags` (boolean; returns all tags instead of the first 8, default `false`; also accepted by
`pixabay_paginate`). `pixabay_paginate` serves 12 hits at a time free from the cached 50-hit window
and calls the API for the next page only once that window is exhausted.

`pixabay_download_asset` accepts `workspace_path` as the destination file path confined to
`assets/...` or `projects/YYYY-MM-DD-slug/assets/...` (date-prefixed ASCII slug; `ATTRIBUTION.md`
itself may not be the download target). A project-scoped path such as
`projects/YYYY-MM-DD-slug/assets/stock/hero.jpg` updates the project ledger at
`projects/YYYY-MM-DD-slug/assets/stock/ATTRIBUTION.md`, keeping campaign attribution separate from
reusable top-level `assets/stock/ATTRIBUTION.md`.

## Token economy, caching, and rate limits

- **Slim hits first:** search returns compact candidates for shortlisting; avoid wide queries and
  repeated full-text searches.
- **24h disk cache (API requirement):** Pixabay requires caching API responses for at least 24
  hours. Repeat searches, `pixabay_paginate`, and `pixabay_get_detail` read from `PIXABAY_DATA_DIR`
  (default `~/.oc-pixabay`) for 24 hours; reuse cached results instead of re-querying.
- **Rate limit & backoff:** standard API keys allow up to 100 requests per 60 seconds; on HTTP 429
  or quota exhaustion, stop searching, report the limit, and resume later. Cached hits and
  already-downloaded `assets/stock/` files remain usable offline.

## Attribution and safe operation

- Preserve `attribution` and `attribution_notice` in the target `stock/ATTRIBUTION.md` (for example
  `projects/YYYY-MM-DD-slug/assets/stock/ATTRIBUTION.md`) and in campaign notes or credits wherever
  an asset is used. Review current Pixabay terms before commercial use, especially for identifiable
  people, logos, or trademarks.
- **No hotlinking:** every layout, SVG, HTML, or video edit references local files under
  `assets/stock/` or `projects/YYYY-MM-DD-slug/assets/stock/`, never remote image/video URLs.
- Use `pixabay_library_list` / `pixabay_library_remove` for housekeeping; do not remove assets
  referenced by a deliverable.
- Grant file-write permissions explicitly in `opencode.json` or via session approval prompts;
  only download assets you intend to use.

## Build and test commands

From the workspace root:

```bash
npm run build --workspace=oc-pixabay
npm run typecheck --workspace=oc-pixabay
npm run test --workspace=oc-pixabay
```

The root `npm run build`, `npm run typecheck`, and `npm run test` scripts run the same commands
across all workspaces when present.

## Conventions and related documentation

Documentation is in English, strictly role-agnostic, and each file stays under 500 lines.

- [Stock sourcing methodology skill](./skills/oc-pixabay-stock/SKILL.md)
- [Modular MCPs and registration](../README.md)
- [Repository overview](../../README.md)
