/** Native OpenCode V2 `oc_icons` tool: keyless Lucide search and bounded SVG install. */
import { resolveSharedLibraryDir } from "../client-workspace.js";
import type { OcStudioConfig } from "../config.js";
import { resolveSessionWorkspaceRoot } from "../session-workspace.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import { LUCIDE_STATIC_VERSION, MAX_ICON_SEARCH_RESULTS, searchIconCatalog } from "./icons-catalog.js";
import { installIcons, listLocalIcons, MAX_ICONS_PER_INSTALL } from "./icons-install.js";

export const OC_ICONS_TOOL_NAME = "oc_icons";

export interface IconsToolEditorLike {
  add(tool: {
    name: string;
    description: string;
    input: Record<string, unknown>;
    output?: Record<string, unknown>;
    options?: Record<string, unknown>;
    execute: (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => Promise<unknown>;
  }): void;
}

export interface RegisterIconsToolOptions {
  workspaceDir: string;
  config: OcStudioConfig;
  ctx?: SessionWorkspaceContextLike;
  fetchImpl?: typeof fetch;
}

export const OC_ICONS_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["action"],
  properties: {
    action: {
      type: "string",
      enum: ["list", "search", "install"],
      description: "list: icons already in the workspace/shared library; search: search Lucide names and tags (downloads no icons); install: add named SVGs to assets/icons/lucide/.",
    },
    query: { type: "string", description: "Name or tag to search (required for search; optional filter for list)." },
    names: {
      type: "array",
      items: { type: "string", pattern: "^[a-z0-9-]+$" },
      minItems: 1,
      maxItems: MAX_ICONS_PER_INSTALL,
      description: "Exact Lucide icon names to install (required for install).",
    },
    limit: { type: "number", description: `Maximum search results (max ${MAX_ICON_SEARCH_RESULTS}).` },
    force: { type: "boolean", description: "Re-download and replace existing icon files." },
  },
};

export const OC_ICONS_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["action"],
  additionalProperties: true,
  properties: { action: { type: "string", enum: ["list", "search", "install"] } },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Registers the `oc_icons` tool with the OpenCode V2 tool editor. */
export function registerIconsTool(editor: IconsToolEditorLike, options: RegisterIconsToolOptions): string {
  editor.add({
    name: OC_ICONS_TOOL_NAME,
    description:
      `Search and install free Lucide SVG icons (lucide-static ${LUCIDE_STATIC_VERSION}, ISC/MIT, no API key). Search by name or tag without downloading icons, then install up to ${MAX_ICONS_PER_INSTALL} named, sanitized SVGs into assets/icons/lucide/ for Inkscape, GIMP, Krita, and HyperFrames. Icons use stroke="currentColor".`,
    input: OC_ICONS_INPUT_SCHEMA,
    output: OC_ICONS_OUTPUT_SCHEMA,
    // Direct-only: Code Mode would bypass the context hook's role restriction.
    options: { codemode: false },
    execute: async (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => {
      if (!isRecord(input)) throw new Error("oc_icons input must be an object.");
      const action = input.action;
      if (action !== "list" && action !== "search" && action !== "install") {
        throw new Error('oc_icons requires action: "list", "search", or "install".');
      }
      const query = typeof input.query === "string" ? input.query.trim() : "";
      const fetchOptions = {
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(context?.signal ? { signal: context.signal } : {}),
      };

      if (action === "search") {
        const limit = typeof input.limit === "number" && Number.isFinite(input.limit) ? input.limit : undefined;
        const result = await searchIconCatalog({ ...fetchOptions, query, ...(limit !== undefined ? { limit } : {}) });
        const content = result.icons.length === 0
          ? `No Lucide icons matched "${query}".`
          : [
            `Showing ${result.icons.length} of ${result.totalMatches} Lucide matches:`,
            ...result.icons.map((icon) => `- ${icon.name}${icon.tags.length > 0 ? ` (${icon.tags.join(", ")})` : ""}`),
          ].join("\n");
        return { content, output: { action, ...result } };
      }

      const workspaceDir = options.ctx && context?.sessionID
        ? await resolveSessionWorkspaceRoot(options.ctx, context.sessionID, options.workspaceDir)
        : options.workspaceDir;
      const sharedLibraryDir = resolveSharedLibraryDir(options.config.global.sharedLibraryDir);
      const library = { workspaceDir, ...(sharedLibraryDir ? { sharedLibraryDir } : {}) };

      if (action === "list") {
        const icons = listLocalIcons(library).filter((icon) => icon.name.includes(query.toLowerCase()));
        const content = icons.length === 0
          ? "No local Lucide icons found."
          : [`Found ${icons.length} local icon file(s):`, ...icons.map((icon) => `- ${icon.name} (${icon.source}): ${icon.path}`)].join("\n");
        return { content, output: { action, count: icons.length, icons } };
      }

      if (!Array.isArray(input.names) || input.names.length === 0) {
        throw new Error('oc_icons action "install" requires a non-empty "names" array.');
      }
      const result = await installIcons(input.names as string[], {
        ...library,
        ...fetchOptions,
        ...(input.force === true ? { force: true } : {}),
      });
      const content = result.icons.map((icon) =>
        `- ${icon.name}: ${icon.status === "kept_existing" ? "kept the existing file (use force: true to replace)" : icon.status.replace("_", " ")} at ${icon.relativePath}`,
      ).join("\n");
      return { content, output: { action, ...result } };
    },
  });
  return OC_ICONS_TOOL_NAME;
}
