# MCP Module Template

Copy this directory to `mcps/<module-name>/` to start a new, self-contained OC-Studio tool module.
The template contains no application-specific code or installers; adapt it to the local tool you
want to expose.

Placeholder names are unified as `<module-name>` for the directory, package, bin and `SERVER_NAME`,
and `example-tool` only for the starter skill directory until you rename it.

## Layout

```text
mcps/_template/
|-- README.md                      # this guide
|-- package.json                   # placeholder package/bin metadata (rename to <module-name>)
|-- tsconfig.json                  # TypeScript config extending ../../tsconfig.base.json
|-- src/
|   `-- index.ts                   # minimal stdio MCP server with isMainModule guard
`-- skills/
    `-- example-tool/
        `-- SKILL.md               # starter skill with valid YAML frontmatter
```

`src/index.ts` exposes `ping` and `describe_environment`, supports AbortSignal cancellation via
`notifications/cancelled` bypassing the serial queue, enforces a 16 MiB NDJSON line cap, and
confines `describe_environment` path resolution to the working directory. The stdio transport starts
only through the `isMainModule()` guard, so importing the module has no side effects.

## Checklist

1. Choose a lowercase, hyphenated `<module-name>` and copy the folder to `mcps/<module-name>/`.
2. Update `package.json` (`name`, `description`, `bin`, scripts) and set `SERVER_NAME` /
   `SERVER_VERSION` in `src/index.ts` to the same `<module-name>` identity, replacing the
   `@oc-studio/mcp-template` / `oc-studio-mcp-template` placeholder package and bin names.
3. Build the server (`npm run build --workspace=<module-name>`) and implement or configure the MCP
   tools for the local tool's operations.
4. Replace `skills/example-tool/` with a directory named for your tool and write a focused
   `SKILL.md` with `name` and `description` frontmatter, prerequisites, workflow, and error guidance.
5. Describe the tool's capabilities, limits, and security considerations in the module `README.md`.
6. Register the server in Windows `opencode.json` under `mcp.servers` using the OpenCode V2
   snippet below (see `../README.md` for additional V2 examples and the `--global` CLI flag).
7. Reload OpenCode Desktop, confirm the `<server>_<tool>` entries are available, and run a small
   end-to-end check against a non-destructive operation.

## OpenCode V2 registration example

In `~/.config/opencode/opencode.json` (or `.opencode/opencode.json` inside the workspace), register
the built module under `mcp.servers`. Replace the placeholder path with the real installed entry:

```json
{
  "mcp": {
    "servers": {
      "<module-name>": {
        "type": "local",
        "command": ["node", "C:/path/to/oc-studio/mcps/<module-name>/dist/index.js"],
        "protocol": "legacy",
        "codemode": false
      }
    }
  },
  "skills": ["C:/path/to/oc-studio/mcps/<module-name>/skills"]
}
```

- `"type": "local"` starts the stdio server from `command`; OpenCode prefixes tools as
  `<module-name>_<tool>`.
- `"protocol": "legacy"` skips OpenCode V2's default `"auto"` discovery probe for classic MCP
  servers.
- `"codemode": false` is optional: include it when you want the server's tools exposed directly
  instead of through Code Mode's `execute`/`search()`.
- Register only modules you trust and actually use; see `../README.md` for permissions and safe
  operation notes.

## Conventions

- All documentation in English.
- Maximum 500 lines per file (split helpers when a file approaches 475 lines).
- Zero runtime npm dependencies for local MCP servers; use Node built-ins.
- No hardcoded role names in skills; keep role-specific instructions in `packages/oc-studio/prompts/`.
- Keep bundled methodology skills in `packages/oc-studio/skills/` untouched by module work.
- Never assume the external tool is installed; state prerequisites clearly and fail with an
  actionable message when it is missing.
