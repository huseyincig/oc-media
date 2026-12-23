# MCP Module Template

Copy this directory to `mcps/<module-name>/` to start a new, self-contained OC-Media tool module.
The template contains no application-specific code or installers; adapt it to the local tool you
want to expose.

## Layout

```text
mcps/_template/
|-- README.md                      # this guide
`-- skills/
    `-- example-tool/
        `-- SKILL.md               # starter skill with valid YAML frontmatter
```

A real module typically adds `package.json` and a `src/` MCP server entry.

## Checklist

1. Choose a lowercase, hyphenated `<module-name>` and copy the folder to `mcps/<module-name>/`.
2. Add `package.json` with the module name, description, and any build or test scripts.
3. Implement or configure the MCP server that exposes the local tool's operations.
4. Replace `skills/example-tool/` with a directory named for your tool and write a focused
   `SKILL.md` with `name` and `description` frontmatter, prerequisites, workflow, and error guidance.
5. Describe the tool's capabilities, limits, and security considerations in the module `README.md`.
6. Register the server in Windows `opencode.json` under `mcp.servers` (see `../README.md` for V2 examples).
7. Reload OpenCode Desktop, confirm the `<server>_<tool>` entries are available, and run a small
   end-to-end check against a non-destructive operation.

## Conventions

- All documentation in English.
- Maximum 500 lines per file.
- No hardcoded role names in skills; keep role-specific instructions in `packages/oc-media/prompts/`.
- Keep bundled methodology skills in `packages/oc-media/skills/` untouched by module work.
- Never assume the external tool is installed; state prerequisites clearly and fail with an
  actionable message when it is missing.
