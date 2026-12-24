/** Platform-specific GIMP 3.x install guidance and missing-app capability split. */
import process from "node:process";
const CAPABILITIES_WITHOUT_GIMP = ["gimp_status", "doc_history", "doc_save"];
const CAPABILITIES_REQUIRING_GIMP = ["doc_create", "doc_open", "doc_inspect", "doc_edit_batch", "doc_mask_ops", "doc_selection_ops", "doc_color_grade", "doc_filter_ops", "doc_render_preview", "doc_export", "doc_open_in_gimp"];
/** Build actionable, approval-gated GIMP 3.x install guidance for the current platform. */
export function buildGimpInstallGuidance(platform = process.platform, foundLegacyVersion) {
    const recommendedCommand = platform === "win32" ? "winget install --id GIMP.GIMP.3 -e" : platform === "darwin" ? "brew install --cask gimp" : "flatpak install flathub org.gimp.GIMP";
    const alternativeCommands = platform === "win32"
        ? ["choco install gimp", "Download and run the official GIMP 3.x installer from https://www.gimp.org/downloads/"]
        : platform === "darwin" ? ["Download the GIMP 3.x DMG from https://www.gimp.org/downloads/"]
            : ["sudo apt install -y gimp", "sudo dnf install -y gimp", "Download the official GIMP 3.x AppImage from https://www.gimp.org/downloads/"];
    const legacy = typeof foundLegacyVersion === "string" && foundLegacyVersion.trim() ? foundLegacyVersion.trim() : undefined;
    const nextStep = legacy
        ? `A legacy GIMP ${legacy} installation was detected, but GIMP 3.x is required for Python-Fu automation. Inform the user and offer to install GIMP 3.x with "${recommendedCommand}" only after explicit user approval (never install silently), or share https://www.gimp.org/downloads/. After installation, re-run gimp_status { refresh: true }.`
        : `Inform the user that GIMP 3.x is not installed on this machine and offer to install it with "${recommendedCommand}" only after explicit user approval (never install silently), or share https://www.gimp.org/downloads/. After installation, re-run gimp_status { refresh: true }.`;
    return { required: true, requiresUserApproval: true, platform, recommendedCommand, alternativeCommands, downloadUrl: "https://www.gimp.org/downloads/",
        availableWithoutGimp: [...CAPABILITIES_WITHOUT_GIMP], requiresGimp: [...CAPABILITIES_REQUIRING_GIMP],
        ...(legacy ? { detectedLegacyVersion: legacy } : {}), nextStep };
}
//# sourceMappingURL=gimp-install-guidance.js.map