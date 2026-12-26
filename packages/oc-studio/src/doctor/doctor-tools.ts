import { normalizeProductionLanguages } from "../language-config.js";
import { applyDoctor } from "./doctor-installers.js";
import { readProductionLanguages, saveProductionLanguages } from "./doctor-languages.js";
import { runDoctor } from "./doctor-probes-env.js";
import { DOCTOR_OPTIONAL_TARGETS, DOCTOR_SCOPES, DOCTOR_TARGET_IDS, createDoctorDeps } from "./doctor-types.js";
import type {
  DoctorApplyResult,
  DoctorDeps,
  DoctorReport,
  DoctorScope,
} from "./doctor-types.js";

export const OC_DOCTOR_TOOL_NAME = "oc_doctor";
export const OC_DOCTOR_APPLY_TOOL_NAME = "oc_doctor_apply";

const MAX_PRODUCTION_LANGUAGES = 12;
const EXPLICIT_ONLY = ["repo-update", "oc-studio-models", ...DOCTOR_OPTIONAL_TARGETS];
const EXPLICIT_ONLY_TEXT = `${EXPLICIT_ONLY.slice(0, -1).join(", ")}, and ${EXPLICIT_ONLY.at(-1)}`;
const STRINGS = { type: "array", items: { type: "string" } } as const;
const OBJECTS = { type: "array", items: { type: "object" } } as const;
const LANGUAGE_PLAN_SCHEMA = {
  type: "object",
  properties: {
    configured: { type: "boolean" }, languages: STRINGS, recommendedTargets: STRINGS, deferredTargets: STRINGS,
    alreadyInstalled: STRINGS, ocrLanguages: STRINGS, notes: STRINGS, upfrontDownloads: OBJECTS, firstUseDownloads: OBJECTS,
  },
  required: ["configured", "languages", "recommendedTargets"],
} as const;
const SAVED_LANGUAGES_SCHEMA = {
  type: "object",
  properties: { status: { type: "string", enum: ["saved", "unchanged"] }, path: { type: "string" }, languages: STRINGS, effective: STRINGS },
  required: ["status", "path", "languages", "effective"],
} as const;

const REPORT_ITEM_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" },
    target: { type: "string" },
    title: { type: "string" },
    status: { type: "string", enum: ["ok", "missing", "outdated", "unsupported", "warning", "error", "skipped"] },
    summary: { type: "string" },
    fixable: { type: "boolean" },
    version: { type: "string" },
    path: { type: "string" },
    detail: { type: "string" },
    hint: { type: "string" },
    errorCode: { type: "string" },
    installCommand: { type: "string" },
  },
  required: ["id", "title", "status", "summary", "fixable"],
} as const;

const REPORT_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    platform: { type: "string" },
    scope: { type: "string", enum: [...DOCTOR_SCOPES] },
    workspaceDir: { type: "string" },
    items: { type: "array", items: REPORT_ITEM_SCHEMA },
    missing: { type: "array", items: { type: "string" } },
    outdated: { type: "array", items: { type: "string" } },
    warnings: { type: "array", items: { type: "string" } },
    section: { type: "string", enum: ["hardware"] },
    hardware: {
      type: "object",
      properties: {
        platform: { type: "string" },
        tier: { type: "string", enum: ["compact", "standard", "workstation"] },
        tierSource: { type: "string", enum: ["auto", "config"] },
        unifiedMemory: { type: "boolean" },
        cpuModel: { type: "string" },
        threads: { type: "number" },
        totalMemMiB: { type: "number" },
        gpus: { type: "array", items: { type: "object" } },
        encoders: { type: "array", items: { type: "object" } },
        recommendations: {
          type: "object",
          properties: {
            videoEncoder: {
              type: "object",
              properties: {
                name: { type: "string" },
                hardware: { type: "boolean" },
                verified: { type: "boolean" },
                ffmpegInputArgs: { type: "array", items: { type: "string" } },
                ffmpegVideoArgs: { type: "array", items: { type: "string" } },
              },
              required: ["name", "hardware", "verified", "ffmpegInputArgs", "ffmpegVideoArgs"],
            },
            realesrganTileSize: { type: "number" },
            maxHeavyConcurrentJobs: { type: "number" },
            whisperThreads: { type: "number" },
            hyperframesConcurrency: { type: "number" },
          },
          required: ["videoEncoder", "realesrganTileSize", "maxHeavyConcurrentJobs", "whisperThreads", "hyperframesConcurrency"],
        },
        notes: { type: "array", items: { type: "string" } },
        warnings: { type: "array", items: { type: "string" } },
      },
      required: ["tier", "tierSource", "recommendations"],
    },
    languagePlan: LANGUAGE_PLAN_SCHEMA,
  },
  required: ["ok", "platform", "scope", "workspaceDir", "items", "missing", "outdated", "warnings"],
} as const;

const APPLY_ACTION_SCHEMA = {
  type: "object",
  properties: {
    target: { type: "string" },
    status: { type: "string", enum: ["installed", "fixed", "already_ok", "failed", "skipped"] },
    message: { type: "string" },
    command: { type: "array", items: { type: "string" } },
    errorCode: { type: "string" },
    exitCode: { type: "number" },
    restartRequired: { type: "boolean" },
  },
  required: ["target", "status", "message"],
} as const;

export const OC_DOCTOR_INPUT_SCHEMA = {
  type: "object",
  properties: {
    scope: {
      type: "string",
      enum: [...DOCTOR_SCOPES],
      description: "Which OpenCode config scope to inspect: all, project, or global.",
    },
    section: {
      type: "string",
      enum: ["all", "hardware"],
      description: "all (default) runs every check; hardware returns only the local hardware profile.",
    },
  },
  additionalProperties: false,
} as const;

export const OC_DOCTOR_OUTPUT_SCHEMA = REPORT_SCHEMA;

export const OC_DOCTOR_APPLY_INPUT_SCHEMA = {
  type: "object",
  properties: {
    confirm: {
      type: "boolean",
      description: "Must be true after the user explicitly approved installing or fixing the selected targets.",
    },
    targets: {
      type: "array",
      minItems: 1,
      items: { type: "string", enum: ["all", ...DOCTOR_TARGET_IDS] },
      description: `One or more target ids, or "all" for every missing/outdated target except explicit-only ${EXPLICIT_ONLY_TEXT}.`,
    },
    productionLanguages: {
      type: "array",
      minItems: 1,
      maxItems: MAX_PRODUCTION_LANGUAGES,
      items: { type: "string" },
      description: "Full list of production languages to save (ISO 639 codes such as tr, en, de; or other, undecided). Replaces the saved list.",
    },
    scope: {
      type: "string",
      enum: [...DOCTOR_SCOPES],
      description: "Which OpenCode config scope opencode-config may patch: all, project, or global.",
    },
  },
  required: ["confirm"],
  additionalProperties: false,
} as const;

export const OC_DOCTOR_APPLY_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    scope: { type: "string", enum: [...DOCTOR_SCOPES] },
    requested: { type: "array", items: { type: "string" } },
    actions: { type: "array", items: APPLY_ACTION_SCHEMA },
    before: REPORT_SCHEMA,
    after: REPORT_SCHEMA,
    diff: {
      type: "object",
      properties: {
        fixed: { type: "array", items: { type: "string" } },
        remaining: { type: "array", items: { type: "string" } },
        regressed: { type: "array", items: { type: "string" } },
      },
      required: ["fixed", "remaining", "regressed"],
    },
    productionLanguages: SAVED_LANGUAGES_SCHEMA,
  },
  required: ["ok", "scope", "requested", "actions", "before", "after", "diff"],
} as const;

export interface DoctorToolContextLike {
  signal?: AbortSignal;
  sessionID?: string;
  codemode?: boolean;
  progress?: (update: Record<string, unknown>) => unknown;
}
export interface DoctorToolResultLike {
  content: string;
  output?: unknown;
  metadata?: Record<string, unknown>;
}
export interface DoctorToolDefinitionLike {
  name: string;
  description: string;
  input: unknown;
  output?: unknown;
  options?: { codemode?: boolean | { idempotent?: boolean; pinned?: boolean } };
  execute: (input: unknown, context?: DoctorToolContextLike) => Promise<DoctorToolResultLike>;
}
export interface DoctorToolEditorLike {
  add(tool: DoctorToolDefinitionLike): void;
  get?(id: string): unknown;
}
export interface DoctorToolHostContextLike {
  options?: unknown;
  mcp?: {
    list?: () => Promise<unknown> | unknown;
    reload?: () => Promise<void> | void;
  };
  model?: {
    list?: () => Promise<unknown> | unknown;
  };
  skill?: {
    reload?: () => Promise<void> | void;
  };
  agent?: {
    reload?: () => Promise<void>;
  };
}
export interface RegisterDoctorToolsOptions {
  workspaceDir: string;
  packageRoot: string;
  ctx?: DoctorToolHostContextLike;
  deps?: Partial<DoctorDeps>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateScope(value: unknown): DoctorScope {
  if (value === undefined) return "all";
  if (typeof value !== "string" || !(DOCTOR_SCOPES as readonly string[]).includes(value)) {
    throw new TypeError(`invalid-scope: ${String(value)}`);
  }
  return value as DoctorScope;
}

function validateDoctorInput(input: unknown): { scope: DoctorScope; section: "all" | "hardware" } {
  if (input === undefined || input === null) return { scope: "all", section: "all" };
  if (!isRecord(input)) throw new TypeError("invalid-scope: input must be an object.");
  const section = input.section ?? "all";
  if (section !== "all" && section !== "hardware") throw new TypeError(`invalid-section: ${String(section)}`);
  return { scope: validateScope(input.scope), section };
}

/** Rejects any unrecognized entry: the list replaces the saved one, so dropping entries would lose data. */
function validateLanguages(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const warnings: string[] = [];
  const languages = Array.isArray(value) && value.length <= MAX_PRODUCTION_LANGUAGES
    ? normalizeProductionLanguages(value, warnings, "the requested languages")
    : undefined;
  if (languages === undefined || warnings.length > 0) {
    throw new TypeError(`invalid-languages: productionLanguages must be 1 to ${MAX_PRODUCTION_LANGUAGES} ISO 639 codes, "other" or "undecided".`);
  }
  return languages;
}

function validateApplyInput(input: unknown): { targets: string[]; scope: DoctorScope; productionLanguages?: string[] } {
  if (!isRecord(input) || input.confirm !== true) {
    throw new TypeError("confirmation-required: oc_doctor_apply requires confirm: true.");
  }
  const allowed = new Set<string>(["all", ...DOCTOR_TARGET_IDS]);
  const productionLanguages = validateLanguages(input.productionLanguages);
  const targets = input.targets === undefined && productionLanguages ? [] : input.targets;
  if (!Array.isArray(targets) || (targets.length === 0 && !productionLanguages)) {
    throw new TypeError("invalid-targets: targets must be a non-empty array of target ids or \"all\".");
  }
  for (const target of targets) {
    if (typeof target !== "string" || !allowed.has(target)) {
      throw new TypeError(`invalid-targets: unknown target ${String(target)}`);
    }
  }
  return { targets: [...new Set(targets as string[])], scope: validateScope(input.scope), ...(productionLanguages ? { productionLanguages } : {}) };
}

/** A save with no targets installs nothing, so one probe serves as both `before` and `after`. */
function saveOnlyResult(scope: DoctorScope, report: DoctorReport): DoctorApplyResult {
  const diff = { fixed: [], remaining: [], regressed: [] };
  return { ok: true, scope, requested: [], actions: [], before: report, after: report, diff };
}

/** Formats a doctor report for tool content and synthetic command turns. */
export function formatDoctorReport(report: DoctorReport): string {
  const headline =
    report.section === "hardware"
      ? `oc_doctor (${report.platform}): hardware profile only; other environment checks were not run`
      : `oc_doctor (${report.platform}, scope=${report.scope}): ${report.ok ? "environment OK" : "issues found"}`;
  const lines = [headline, `workspace: ${report.workspaceDir}`];
  for (const item of report.items) {
    const version = item.version ? ` ${item.version}` : "";
    lines.push(`- [${item.status}] ${item.title}${version}: ${item.summary}`);
    if (item.path) lines.push(`  path: ${item.path}`);
    if (item.hint) lines.push(`  hint: ${item.hint}`);
  }
  for (const note of [...(report.hardware?.notes ?? []), ...(report.hardware?.warnings ?? [])]) {
    lines.push(`hardware note: ${note}`);
  }
  const plan = report.languagePlan;
  if (plan) lines.push(`production languages: ${plan.configured ? plan.languages.join(", ") : "not set"}`);
  if (plan?.configured) {
    lines.push(`languagePlan.recommendedTargets: ${plan.recommendedTargets.join(", ") || "(none)"}`);
    for (const [phase, downloads] of [["install", plan.upfrontDownloads], ["first-use", plan.firstUseDownloads]] as const) {
      const sizes = downloads.map((entry) => `${entry.label} (${entry.approxMB === null ? "size not measured" : `~${entry.approxMB} MB`})`);
      if (sizes.length > 0) lines.push(`${phase} downloads: ${sizes.join("; ")}`);
    }
    for (const note of plan.notes) lines.push(`language note: ${note}`);
  }
  if (report.missing.length > 0) lines.push(`missing targets: ${report.missing.join(", ")}`);
  if (report.outdated.length > 0) lines.push(`outdated/unsupported targets: ${report.outdated.join(", ")}`);
  if (report.warnings.length > 0) lines.push(`warnings: ${report.warnings.join(" | ")}`);
  return lines.join("\n");
}

/** Formats an apply result for tool content. */
export function formatDoctorApplyResult(result: DoctorApplyResult): string {
  const lines = [
    `oc_doctor_apply (scope=${result.scope}): ${result.ok ? "ok" : "completed with issues"}`,
    `requested: ${result.requested.join(", ") || "(none)"}`,
  ];
  const saved = result.productionLanguages;
  if (saved) {
    lines.push(`production languages ${saved.status}: ${saved.languages.join(", ")} (${saved.path})`);
    if (saved.effective.join() !== saved.languages.join()) {
      lines.push(`effective production languages: ${saved.effective.join(", ")} (overridden by another config layer)`);
    }
  }
  for (const action of result.actions) {
    lines.push(`- [${action.status}] ${action.target}: ${action.message}`);
  }
  lines.push(`fixed: ${result.diff.fixed.join(", ") || "(none)"}`);
  lines.push(`remaining: ${result.diff.remaining.join(", ") || "(none)"}`);
  lines.push(`regressed: ${result.diff.regressed.join(", ") || "(none)"}`);
  const restart = result.actions.filter((action) => action.restartRequired === true);
  if (restart.length > 0) lines.push(`restart required: ${restart.map((action) => `${action.target} (${action.message})`).join("; ")}`);
  lines.push(`after: ${result.after.ok ? "environment OK" : "issues remain"}`);
  return lines.join("\n");
}

function registerOne(
  editor: DoctorToolEditorLike,
  tool: DoctorToolDefinitionLike,
  registered: string[],
): void {
  if (typeof editor.get === "function") {
    try {
      const existing = editor.get(tool.name);
      if (existing !== undefined && existing !== null) return;
    } catch {
      // A failing lookup must not prevent registration.
    }
  }
  editor.add(tool);
  registered.push(tool.name);
}

/** Registers `oc_doctor` (read-only) and `oc_doctor_apply` (explicit confirmed batch apply). */
export function registerDoctorTools(
  editor: DoctorToolEditorLike,
  options: RegisterDoctorToolsOptions,
): string[] {
  const host = options.ctx;
  const baseOverrides: Partial<DoctorDeps> = {
    workspaceDir: options.workspaceDir,
    packageRoot: options.packageRoot,
    ...(isRecord(host?.options) ? { pluginOptions: host.options } : {}),
    ...(host?.mcp && typeof host.mcp.list === "function"
      ? { mcpList: () => host.mcp!.list!() }
      : {}),
    ...(host?.mcp && typeof host.mcp.reload === "function"
      ? { reloadMcp: () => host.mcp!.reload!() }
      : {}),
    ...(host?.model && typeof host.model.list === "function"
      ? { listModels: () => host.model!.list!() }
      : {}),
    ...(host?.skill && typeof host.skill.reload === "function"
      ? { reloadSkill: () => host.skill!.reload!() }
      : {}),
    ...(host?.agent && typeof host.agent.reload === "function"
      ? { reloadAgent: () => host.agent!.reload!() }
      : {}),
    ...(options.deps ?? {}),
  };
  const baseDeps = createDoctorDeps(baseOverrides);
  const depsFor = (context?: DoctorToolContextLike): DoctorDeps =>
    context?.signal ? { ...baseDeps, signal: context.signal } : baseDeps;
  const registered: string[] = [];

  registerOne(
    editor,
    {
      name: OC_DOCTOR_TOOL_NAME,
      description:
        "Read-only environment doctor for oc-studio. Checks Inkscape, GIMP 3, Krita 5+, the Krita bridge, FFmpeg/ffprobe, Node.js, HyperFrames CLI and skills, PySceneDetect (scenedetect-headless), MakeMyClip Editor CLI/MCP and upstream skill, the CMUdict pronunciation dictionary, Whisper.cpp (whisper-cli) and its multilingual model (ggml-small.bin), Edge TTS (multilingual voiceover & captions), yt-dlp, Real-ESRGAN NCNN Vulkan, rembg, OpenCode MCP/config, optional role model presets, optional Tesseract OCR, EMA Lightning and Seslen Turkish TTS, AntV Infographic, and checkout freshness (local git checkouts only). Reports missing or outdated items with target ids; never installs or edits files. Before the first video encode or upscale, call once with section: \"hardware\" for verified FFmpeg encoder arguments and tile size/concurrency limits.",
      input: OC_DOCTOR_INPUT_SCHEMA,
      output: OC_DOCTOR_OUTPUT_SCHEMA,
      options: { codemode: { idempotent: true } },
      execute: async (input: unknown, context?: DoctorToolContextLike) => {
        const parsed = validateDoctorInput(input);
        const report = await runDoctor(depsFor(context), parsed);
        return { content: formatDoctorReport(report), output: report };
      },
    },
    registered,
  );

  registerOne(
    editor,
    {
      name: OC_DOCTOR_APPLY_TOOL_NAME,
      description:
        `Install or fix selected oc-studio environment targets silently after explicit user approval, and/or save the production languages. Requires confirm: true plus targets (target ids or "all"; "all" excludes explicit-only ${EXPLICIT_ONLY_TEXT}) and/or productionLanguages (saved before any install). Runs targets sequentially, then re-probes and returns before/after diff.`,
      input: OC_DOCTOR_APPLY_INPUT_SCHEMA,
      output: OC_DOCTOR_APPLY_OUTPUT_SCHEMA,
      options: { codemode: false },
      execute: async (input: unknown, context?: DoctorToolContextLike) => {
        const parsed = validateApplyInput(input);
        const deps = depsFor(context);
        // Saved first so language-dependent installs see the new list.
        const saved = parsed.productionLanguages
          ? saveProductionLanguages(deps, parsed.scope, parsed.productionLanguages)
          : undefined;
        const applied = parsed.targets.length === 0
          ? saveOnlyResult(parsed.scope, await runDoctor(deps, { scope: parsed.scope }))
          : await applyDoctor(deps, {
              confirm: true, targets: parsed.targets, scope: parsed.scope,
              ...(context?.signal ? { signal: context.signal } : {}),
            });
        // Re-read: an install such as oc-studio-models can change what the loader resolves.
        const result = saved
          ? { ...applied, productionLanguages: { ...saved, effective: readProductionLanguages(deps) ?? saved.languages } }
          : applied;
        return { content: formatDoctorApplyResult(result), output: result };
      },
    },
    registered,
  );

  return registered;
}
