import type { OcStudioConfig } from "./config.js";
import { registerDelegationTool } from "./delegation.js";
import type { ToolEditorLike } from "./delegation.js";
import { registerDoctorTools } from "./doctor/doctor-tools.js";
import type { DoctorToolEditorLike, DoctorToolHostContextLike } from "./doctor/doctor-tools.js";
import { registerFontsTool } from "./fonts/fonts-tool.js";
import type { FontsToolEditorLike } from "./fonts/fonts-tool.js";
import { registerIconsTool } from "./icons/icons-tool.js";
import type { IconsToolEditorLike } from "./icons/icons-tool.js";
import { registerInfographicTool } from "./infographic/infographic-tool.js";
import type { InfographicToolEditorLike } from "./infographic/infographic-tool.js";
import { registerQaTool } from "./qa/qa-tool.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";

export interface StudioToolDeps {
  workspaceDir: string;
  packageRoot: string;
  ctx: unknown;
  config: OcStudioConfig;
  /** Current config, for settings that are applied per call rather than at registration. */
  getConfig?: () => OcStudioConfig;
  listModels: () => Promise<unknown> | unknown;
  seatSummary: string;
}

/** Adds every studio tool to the host editor. Synchronous: it runs inside `tool.transform`. */
export function registerStudioTools(editor: unknown, deps: StudioToolDeps): void {
  const { workspaceDir, packageRoot, ctx, config, listModels, seatSummary } = deps;
  registerDelegationTool(editor as ToolEditorLike, config, { seatSummary });
  registerDoctorTools(editor as DoctorToolEditorLike, {
    workspaceDir,
    packageRoot,
    ctx: ctx as DoctorToolHostContextLike,
    deps: { listModels, hardwareConfig: () => (deps.getConfig?.() ?? config).global.hardware },
  });
  registerFontsTool(editor as FontsToolEditorLike, {
    workspaceDir,
    config,
    ctx: ctx as SessionWorkspaceContextLike,
  });
  registerIconsTool(editor as IconsToolEditorLike, {
    workspaceDir,
    config,
    ctx: ctx as SessionWorkspaceContextLike,
  });
  registerInfographicTool(editor as InfographicToolEditorLike, {
    workspaceDir,
    config,
    ctx: ctx as SessionWorkspaceContextLike,
  });
  registerQaTool(editor, { workspaceDir, ctx, config, ...(deps.getConfig ? { getConfig: deps.getConfig } : {}) });
}
