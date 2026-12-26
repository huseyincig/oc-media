/** Native OpenCode V2 `oc_infographic` tool: offline AntV templates and renders. */
import { dirname, relative, sep } from "node:path";
import { resolveSharedLibraryDir } from "../client-workspace.js";
import type { OcStudioConfig } from "../config.js";
import { ANTV_INFOGRAPHIC_VERSION, findAntvInfographic } from "../doctor/doctor-optional-tools.js";
import { createDoctorDeps } from "../doctor/doctor-types.js";
import type { DoctorDeps } from "../doctor/doctor-types.js";
import { listLocalIcons } from "../icons/icons-install.js";
import { resolveSessionWorkspaceRoot } from "../session-workspace.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import {
  buildInfographicHtml, resolveOutputPath, runInfographicWorker, writeWorkspaceFile,
} from "./infographic-runner.js";

export const OC_INFOGRAPHIC_TOOL_NAME = "oc_infographic";
const DEFAULT_TEMPLATE_LIMIT = 50;
const MAX_TEMPLATE_LIMIT = 300;

export interface InfographicToolEditorLike {
  add(tool: {
    name: string;
    description: string;
    input: Record<string, unknown>;
    output?: Record<string, unknown>;
    options?: Record<string, unknown>;
    execute: (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => Promise<unknown>;
  }): void;
}

export interface RegisterInfographicToolOptions {
  workspaceDir: string;
  config: OcStudioConfig;
  ctx?: SessionWorkspaceContextLike;
  /** Host overrides for module detection (tests). */
  deps?: Partial<DoctorDeps>;
  /** Worker script override (tests). */
  workerPath?: string;
}

export const OC_INFOGRAPHIC_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["action"],
  properties: {
    action: {
      type: "string",
      enum: ["status", "templates", "render"],
      description: "status: check the optional module; templates: list template names; render: write an offline HTML composition.",
    },
    query: { type: "string", description: "Template name substring (templates)." },
    category: { type: "string", description: "Template name prefix such as list, sequence, compare, hierarchy or chart (templates)." },
    limit: { type: "number", description: `Maximum template names (default ${DEFAULT_TEMPLATE_LIMIT}, max ${MAX_TEMPLATE_LIMIT}).` },
    dsl: { type: "string", description: "AntV Infographic syntax starting with `infographic <template>` (render). Use lucide/<name> icons." },
    outputPath: { type: "string", description: "Workspace-relative .html file to write (render)." },
    width: { type: "integer", minimum: 64, maximum: 7680, description: "Composition width (default 1920)." },
    height: { type: "integer", minimum: 64, maximum: 7680, description: "Composition height (default 1080)." },
    mode: { type: "string", enum: ["static", "hyperframes"], description: "static (default): still frame; hyperframes: timed composition holding a static frame." },
    duration: { type: "number", minimum: 0.5, maximum: 600, description: "Seconds in hyperframes mode (default 5)." },
    fontFamily: { type: "string", description: "Font family (default Arial); workspace fonts come from assets/fonts/." },
    compositionId: {
      type: "string",
      pattern: "^[a-zA-Z][a-zA-Z0-9_-]{0,63}$",
      description: "HyperFrames composition id (default main); use distinct ids for several infographics in one video.",
    },
    background: { type: "string", description: "CSS color (default #ffffff)." },
    writeSvg: { type: "boolean", description: "Also write the SVG next to the HTML." },
  },
};

export const OC_INFOGRAPHIC_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["action"],
  additionalProperties: true,
  properties: { action: { type: "string", enum: ["status", "templates", "render"] } },
};

const NOT_INSTALLED =
  '@antv/infographic is not installed; ask the director to run oc_doctor_apply with targets: ["antv-infographic"].';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function boundedNumber(value: unknown, fallback: number, min: number, max: number, name: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !(value >= min && value <= max)) {
    throw new Error(`${name} must be a number from ${min} to ${max}.`);
  }
  return value;
}

function matching(value: unknown, fallback: string, pattern: RegExp, name: string): string {
  const result = text(value) || fallback;
  if (!pattern.test(result)) throw new Error(`Invalid ${name}: ${JSON.stringify(result.slice(0, 80))}.`);
  return result;
}

/** Registers the `oc_infographic` tool with the OpenCode V2 tool editor. */
export function registerInfographicTool(editor: InfographicToolEditorLike, options: RegisterInfographicToolOptions): string {
  editor.add({
    name: OC_INFOGRAPHIC_TOOL_NAME,
    description:
      `Render data infographics offline from AntV Infographic ${ANTV_INFOGRAPHIC_VERSION} templates into HyperFrames-ready HTML inside the workspace. Requires the optional doctor target antv-infographic. Icons come only from local Lucide SVGs (install with oc_icons). The SVG uses <foreignObject> HTML text: render it with HyperFrames or a browser, not Inkscape.`,
    input: OC_INFOGRAPHIC_INPUT_SCHEMA,
    output: OC_INFOGRAPHIC_OUTPUT_SCHEMA,
    // Direct-only: Code Mode would bypass the context hook's role restriction.
    options: { codemode: false },
    execute: async (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => {
      if (!isRecord(input)) throw new Error("oc_infographic input must be an object.");
      const action = input.action;
      if (action !== "status" && action !== "templates" && action !== "render") {
        throw new Error('oc_infographic requires action: "status", "templates", or "render".');
      }
      const workspaceDir = options.ctx && context?.sessionID
        ? await resolveSessionWorkspaceRoot(options.ctx, context.sessionID, options.workspaceDir)
        : options.workspaceDir;
      const found = findAntvInfographic(createDoctorDeps(options.deps));
      const versionWarnings = found && found.version !== ANTV_INFOGRAPHIC_VERSION
        ? [`Installed AntV Infographic ${found.version} differs from the tested ${ANTV_INFOGRAPHIC_VERSION}; ask the director to run oc_doctor_apply with targets: ["antv-infographic"].`]
        : [];
      if (action === "status") {
        const content = found
          ? [`AntV Infographic ${found.version} is installed at ${found.dir}.`, ...versionWarnings].join("\n")
          : NOT_INSTALLED;
        return { content, output: { action, installed: Boolean(found), ...(found ?? {}), warnings: versionWarnings } };
      }
      if (!found) throw new Error(NOT_INSTALLED);
      const workerOptions = {
        ...(context?.signal ? { signal: context.signal } : {}),
        ...(options.workerPath ? { workerPath: options.workerPath } : {}),
      };

      if (action === "templates") {
        const response = await runInfographicWorker({
          op: "templates", moduleDir: found.dir, query: text(input.query), category: text(input.category),
        }, workerOptions);
        const all = response.templates ?? [];
        const limit = Math.floor(boundedNumber(input.limit, DEFAULT_TEMPLATE_LIMIT, 1, MAX_TEMPLATE_LIMIT, "limit"));
        const templates = all.slice(0, limit);
        const content = all.length === 0
          ? "No templates matched."
          : [`Showing ${templates.length} of ${all.length} templates:`, ...templates.map((name) => `- ${name}`)].join("\n");
        return { content, output: { action, total: all.length, templates } };
      }

      const dsl = text(input.dsl);
      if (!dsl) throw new Error('oc_infographic action "render" requires "dsl".');
      const htmlPath = resolveOutputPath(workspaceDir, text(input.outputPath));
      const width = Math.round(boundedNumber(input.width, 1920, 64, 7680, "width"));
      const height = Math.round(boundedNumber(input.height, 1080, 64, 7680, "height"));
      const duration = boundedNumber(input.duration, 5, 0.5, 600, "duration");
      const mode = input.mode === "hyperframes" ? "hyperframes" : "static";
      const fontFamily = matching(input.fontFamily, "Arial", /^[\p{L}\p{N} _-]{1,64}$/u, "fontFamily");
      const background = matching(
        input.background, "#ffffff",
        /^(?:#[0-9a-f]{3,8}|[a-z]{3,30}|(?:rgba?|hsla?|oklch)\([0-9a-z.,%\s/-]{1,80}\))$/i, "background",
      );
      const compositionId = matching(input.compositionId, "main", /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/, "compositionId");
      const sharedLibraryDir = resolveSharedLibraryDir(options.config.global.sharedLibraryDir);
      const icons = listLocalIcons({ workspaceDir, ...(sharedLibraryDir ? { sharedLibraryDir } : {}) });

      const response = await runInfographicWorker({
        op: "render", moduleDir: found.dir, dsl, width, height, fontFamily,
        iconDirs: [...new Set(icons.map((icon) => dirname(icon.path)))],
      }, workerOptions);
      const svg = response.svg ?? "";
      const { html, warnings } = buildInfographicHtml({
        svg, workspaceDir, htmlPath, width, height, mode, duration, background, fontFamily, compositionId,
      });
      warnings.push(...versionWarnings);
      const display = (path: string): string => relative(workspaceDir, path).split(sep).join("/");
      const svgPath = input.writeSvg === true ? htmlPath.replace(/\.html?$/i, ".svg") : undefined;
      if (svgPath) writeWorkspaceFile(workspaceDir, svgPath, svg);
      writeWorkspaceFile(workspaceDir, htmlPath, html);

      const missingIcons = response.missingIcons ?? [];
      const content = [
        `Wrote ${display(htmlPath)} (${width}x${height}, ${mode}, template ${response.template})${svgPath ? ` and ${display(svgPath)}` : ""}.`,
        `The SVG uses <foreignObject> HTML text: capture it with HyperFrames (${mode === "hyperframes" ? "`hyperframes snapshot` / `hyperframes render`" : "`hyperframes snapshot`"}) or the Desktop Browser, NOT Inkscape.`,
        ...(missingIcons.length > 0
          ? [`Placeholder icons used for: ${missingIcons.join(", ")}. Install them with oc_icons and render again.`]
          : []),
        ...warnings,
      ].join("\n");
      return {
        content,
        output: {
          action, outputPath: display(htmlPath), ...(svgPath ? { svgPath: display(svgPath) } : {}),
          template: response.template, width, height, mode, missingIcons,
          blockedRequests: response.blockedRequests ?? [], warnings,
        },
      };
    },
  });
  return OC_INFOGRAPHIC_TOOL_NAME;
}
