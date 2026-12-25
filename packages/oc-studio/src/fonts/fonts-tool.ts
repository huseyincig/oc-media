/** Native OpenCode V2 `oc_fonts` tool for keyless Google Fonts search, bounded install, and universal glyph verification. */
import { resolveSharedLibraryDir } from "../client-workspace.js";
import type { OcStudioConfig } from "../config.js";
import { resolveSessionWorkspaceRoot } from "../session-workspace.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import { MAX_WEIGHTS_PER_INSTALL, searchFontCatalog } from "./fonts-catalog.js";
import { installGoogleFont, listLocalFonts } from "./fonts-install.js";
import type { FontEnvOptions } from "./fonts-install.js";

export const OC_FONTS_TOOL_NAME = "oc_fonts";

export interface FontsToolEditorLike {
  add(tool: {
    name: string;
    description: string;
    input: Record<string, unknown>;
    output?: Record<string, unknown>;
    options?: Record<string, unknown>;
    execute: (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => Promise<unknown>;
  }): void;
}

export interface RegisterFontsToolOptions {
  workspaceDir: string;
  config: OcStudioConfig;
  ctx?: SessionWorkspaceContextLike;
  envOptions?: FontEnvOptions;
}

export const OC_FONTS_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["action"],
  properties: {
    action: {
      type: "string",
      enum: ["list", "search", "install"],
      description: "list: inspect locally installed/shared/workspace fonts; search: search free keyless Google Fonts / Fontsource catalog (downloads nothing); install: install one family with up to 4 weights into user fonts dir and optional shared library.",
    },
    query: { type: "string", description: "Font family search term (for list or search)." },
    family: { type: "string", description: "Exact font family name to install (required for action='install', e.g. 'Montserrat', 'Plus Jakarta Sans', 'Noto Sans Arabic')." },
    category: {
      type: "string",
      enum: ["sans-serif", "serif", "display", "handwriting", "monospace"],
      description: "Optional typography category filter for search.",
    },
    subsets: {
      type: "array",
      items: { type: "string" },
      description: "Optional Unicode script subsets for search (e.g. ['latin-ext'], ['cyrillic'], ['arabic'], ['greek'], ['japanese']).",
    },
    weights: {
      type: "array",
      items: { type: "number" },
      description: `Weights to install (defaults to [400, 700]; max ${MAX_WEIGHTS_PER_INSTALL} weights per call to avoid font bloat).`,
    },
    italic: { type: "boolean", description: "Also install italic styles for the requested weights." },
    checkText: {
      type: "string",
      description: "Actual text in any language/script to verify Unicode glyph coverage (auto-infers required subsets on search and validates cmap glyphs on list/install).",
    },
    limit: { type: "number", description: "Maximum number of results to return (search: max 25, list: max 200)." },
    force: { type: "boolean", description: "Re-download even if a matching family already exists locally." },
  },
};

export const OC_FONTS_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["action"],
  additionalProperties: true,
  properties: {
    action: { type: "string", enum: ["list", "search", "install"] },
    count: { type: "number" },
    totalMatches: { type: "number" },
    inferredSubsets: { type: "array", items: { type: "string" } },
    fonts: { type: "array", items: { type: "object" } },
    status: { type: "string", enum: ["installed", "already_installed"] },
    family: { type: "string" },
    files: { type: "array", items: { type: "object" } },
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumberArray(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const nums = value.filter((item): item is number => typeof item === "number" && Number.isFinite(item));
  return nums.length > 0 ? nums : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const strs = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  return strs.length > 0 ? strs : undefined;
}

function formatListContent(fonts: ReturnType<typeof listLocalFonts>, query?: string): string {
  if (fonts.length === 0) return query ? `No local fonts matched "${query}".` : "No local fonts found.";
  const lines = [`Found ${fonts.length} local font file(s):`];
  for (const f of fonts.slice(0, 30)) {
    const cov = f.glyphCoverage
      ? (f.glyphCoverage.complete ? " [glyphs: OK]" : ` [missing: ${f.glyphCoverage.missing.join("")}]`)
      : "";
    lines.push(`- ${f.family} (${f.subfamily}, ${f.source}) — ${f.path}${cov}`);
  }
  return lines.join("\n");
}

function formatSearchContent(
  entries: Array<{ family: string; category: string; weights: number[]; subsets: string[]; variable: boolean; installedLocally: boolean }>,
  totalMatches: number,
  inferredSubsets: string[],
): string {
  if (entries.length === 0) return "No catalog fonts matched the query and script filters.";
  const header = `Showing ${entries.length} of ${totalMatches} open-source font matches` +
    (inferredSubsets.length > 0 ? ` (auto-detected scripts: ${inferredSubsets.join(", ")})` : "") + ":";
  const lines = [header];
  for (const e of entries) {
    const badge = e.installedLocally ? " [installed locally]" : "";
    lines.push(`- ${e.family} (${e.category}${e.variable ? ", variable" : ""})${badge} — weights: ${e.weights.join(", ")} | subsets: ${e.subsets.join(", ")}`);
  }
  return lines.join("\n");
}

function formatInstallContent(result: Awaited<ReturnType<typeof installGoogleFont>>): string {
  const lines = [
    result.status === "already_installed"
      ? `Font "${result.family}" is already installed locally (skipped download).`
      : `Installed "${result.family}" (${result.files.length} file(s)) to ${result.installDir}.`,
  ];
  for (const f of result.files) {
    lines.push(`- ${f.family} ${f.weight}${f.style === "italic" ? " italic" : ""}: ${f.userPath}${f.sharedPath ? ` (shared: ${f.sharedPath})` : ""}`);
  }
  if (result.glyphCoverage) {
    lines.push(result.glyphCoverage.complete
      ? `Glyph check: OK (${result.glyphCoverage.checkedCount} unique characters verified).`
      : `Glyph check: MISSING characters [${result.glyphCoverage.missing.join(" ")}] (${result.glyphCoverage.missingCodePoints.join(", ")}).`);
  }
  if (result.cacheRefreshNote) lines.push(result.cacheRefreshNote);
  return lines.join("\n");
}

/** Registers the `oc_fonts` tool with the OpenCode V2 tool editor. */
export function registerFontsTool(editor: FontsToolEditorLike, options: RegisterFontsToolOptions): string {
  editor.add({
    name: OC_FONTS_TOOL_NAME,
    description:
      "Search, verify, and install free open-source Google Fonts / Fontsource families (zero API keys, zero admin privileges) or inspect local/shared/workspace fonts. Automatically checks Unicode glyph coverage for any language/script using real checkText, checks local fonts before downloading, and caps installs to 1 family and up to 4 weights so Inkscape, GIMP, Krita, FFmpeg, and HyperFrames can use the font immediately.",
    input: OC_FONTS_INPUT_SCHEMA,
    output: OC_FONTS_OUTPUT_SCHEMA,
    options: { codemode: { idempotent: false } },
    execute: async (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => {
      if (!isRecord(input)) throw new Error("oc_fonts input must be an object.");
      const action = asString(input.action);
      if (action !== "list" && action !== "search" && action !== "install") {
        throw new Error('oc_fonts requires action: "list", "search", or "install".');
      }
      const workspaceDir = options.ctx && context?.sessionID
        ? await resolveSessionWorkspaceRoot(options.ctx, context.sessionID, options.workspaceDir)
        : options.workspaceDir;
      const sharedLibraryDir = resolveSharedLibraryDir(options.config.global.sharedLibraryDir);
      const baseEnv: FontEnvOptions = {
        ...options.envOptions,
        workspaceDir,
        ...(sharedLibraryDir ? { sharedLibraryDir } : {}),
        ...(context?.signal ? { signal: context.signal } : {}),
      };
      const checkText = asString(input.checkText);
      const limit = typeof input.limit === "number" && Number.isFinite(input.limit) ? input.limit : undefined;

      if (action === "list") {
        const query = asString(input.query);
        const fonts = listLocalFonts({
          ...baseEnv,
          ...(query ? { query } : {}),
          ...(checkText ? { checkText } : {}),
          ...(limit !== undefined ? { limit } : {}),
        });
        return { content: formatListContent(fonts, query), output: { action, count: fonts.length, fonts } };
      }

      if (action === "search") {
        const query = asString(input.query);
        const category = asString(input.category);
        const subsets = asStringArray(input.subsets);
        const search = await searchFontCatalog({
          ...(query ? { query } : {}),
          ...(category ? { category } : {}),
          ...(subsets ? { subsets } : {}),
          ...(checkText ? { checkText } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(baseEnv.fetchImpl ? { fetchImpl: baseEnv.fetchImpl } : {}),
          ...(baseEnv.signal ? { signal: baseEnv.signal } : {}),
        });
        const localFamilies = new Set(listLocalFonts({ ...baseEnv, limit: 200 }).map((f) => f.family.toLowerCase()));
        const enriched = search.entries.map((entry) => ({
          ...entry,
          installedLocally: localFamilies.has(entry.family.toLowerCase()),
        }));
        return {
          content: formatSearchContent(enriched, search.totalMatches, search.inferredSubsets),
          output: { action, totalMatches: search.totalMatches, inferredSubsets: search.inferredSubsets, fonts: enriched },
        };
      }

      const family = asString(input.family) ?? asString(input.query);
      if (!family) throw new Error('oc_fonts action "install" requires a "family" name.');
      const weights = asNumberArray(input.weights);
      const result = await installGoogleFont(family, {
        ...baseEnv,
        ...(weights ? { weights } : {}),
        ...(input.italic === true ? { italic: true } : {}),
        ...(checkText ? { checkText } : {}),
        ...(input.force === true ? { force: true } : {}),
      });
      return { content: formatInstallContent(result), output: { action, ...result } };
    },
  });
  return OC_FONTS_TOOL_NAME;
}
