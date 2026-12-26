import { registerDelegationTool } from "./delegation.js";
import { registerDoctorTools } from "./doctor/doctor-tools.js";
import { registerFontsTool } from "./fonts/fonts-tool.js";
import { registerIconsTool } from "./icons/icons-tool.js";
import { registerInfographicTool } from "./infographic/infographic-tool.js";
import { registerQaTool } from "./qa/qa-tool.js";
/** Adds every studio tool to the host editor. Synchronous: it runs inside `tool.transform`. */
export function registerStudioTools(editor, deps) {
    const { workspaceDir, packageRoot, ctx, config, listModels, seatSummary } = deps;
    registerDelegationTool(editor, config, { seatSummary });
    registerDoctorTools(editor, {
        workspaceDir,
        packageRoot,
        ctx: ctx,
        deps: { listModels, hardwareConfig: () => (deps.getConfig?.() ?? config).global.hardware },
    });
    registerFontsTool(editor, {
        workspaceDir,
        config,
        ctx: ctx,
    });
    registerIconsTool(editor, {
        workspaceDir,
        config,
        ctx: ctx,
    });
    registerInfographicTool(editor, {
        workspaceDir,
        config,
        ctx: ctx,
    });
    registerQaTool(editor, { workspaceDir, ctx, config, ...(deps.getConfig ? { getConfig: deps.getConfig } : {}) });
}
//# sourceMappingURL=tool-registration.js.map