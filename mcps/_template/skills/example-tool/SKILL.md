---
name: example-tool
description: Template for a tool-specific skill in an OC-Studio MCP module; replace with the real tool name, capabilities, prerequisites, and safe operating workflow.
---

# Example Tool Skill

This file is a starting template for a skill shipped by an optional MCP module. Replace every
placeholder in this document with accurate guidance for the real tool before publishing the module.

## When to use this skill

Describe the concrete situations where the tool helps, such as creating an asset, editing an
existing file, exporting a deliverable, or checking a technical property. State what the tool is
good at and what belongs to a different tool.

## Prerequisites

- The application or runtime is installed and reachable from the user's machine.
- The module's MCP server is registered in `opencode.json` and enabled for the session.
- Required files, fonts, or source assets are available in the workspace.

If a prerequisite is missing, report the exact missing piece and continue with any part of the task
that does not depend on it.

## Core workflow

1. Confirm the target format, dimensions, and intended placement before changing any file.
2. Inspect the current file or source material so edits preserve what already works.
3. Perform the smallest change that satisfies the request; keep a clear path for rollback.
4. Export to the requested format and verify dimensions, legibility, and file integrity.
5. Present the result for review using the available preview tools in the session.

## Safe operation

- Work on a copy or a clearly named new version when the original may be needed for comparison.
- Check permissions before writing outside the workspace or overwriting existing deliverables.
- Report failures with the underlying cause and a suggested next step rather than retrying blindly.
- Keep proprietary or unlicensed material out of generated assets.

## Verification checklist

- Output opens cleanly and matches the requested format and ratio.
- Essential text and focal elements stay inside safe zones.
- Changes are consistent with the approved brief and brand references.
- The final path and any open limitations are stated clearly.

## Customization notes for module authors

- Replace this heading and all placeholder text with tool-specific, verified instructions.
- Include exact tool names as exposed by your MCP server, plus realistic input and output examples.
- Keep the skill concise (well under 500 lines) and in English.
- Do not reference concrete agency role names here; role behavior lives in the core prompt files.
