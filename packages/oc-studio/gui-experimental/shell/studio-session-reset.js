"use strict";

// Pure per-session state reset helper shared with studio-host.js so the host
// file stays within its module budget.

var teamUi = require("./team-ui-state.js");

/**
 * Clear Preview/Compare selections that fall outside the selected project.
 * @param {any} state
 * @param {any} editors
 * @param {(path: string) => boolean} inScope
 * @param {(path: string) => void} setPreviewPath
 */
function dropOutOfScopeSelections(state, editors, inScope, setPreviewPath) {
  /** @param {any} editor */
  function clear(editor) {
    if (editor && typeof editor.SetText === "function") {
      try { editor.SetText(""); } catch (ignored) { /* editor gone */ }
    }
  }
  ["compareA", "compareB"].forEach(function (/** @type {string} */ slot) {
    var path = state[slot] ? String(state[slot]) : "";
    if (!path || inScope(path)) return;
    state[slot] = "";
    clear(editors[slot]);
  });
  var previewPath = state.previewPath ? String(state.previewPath) : "";
  if (previewPath && !inScope(previewPath)) {
    setPreviewPath("");
    clear(editors.path);
  }
  var selected = state.selectedAssetPath ? String(state.selectedAssetPath) : "";
  if (selected && !inScope(selected)) state.selectedAssetPath = "";
}

/**
 * Reset every per-session field so stale data never leaks between sessions.
 * @param {any} state
 * @param {any} editors
 */
function resetSessionFields(state, editors) {
  state.sessionId = "";
  state.sessionDirectory = "";
  state.sessionServer = "";
  state.effortMode = "auto";
  state.appliedModel = "";
  state.directorId = "";
  state.resolvedDirectorVariant = "";
  state.configPaths = null;
  state.roles = [];
  state.customRoles = [];
  state.activeWorkers = [];
  state.workerDetails = [];
  state.workerHistory = [];
  state.activity = [];
  state.toolSurfaces = [];
  state.activeToolSurface = "";
  state.toolEmbeds = {};
  state.toolEmbedMeta = {};
  state.toolSurfaceBusy = {};
  state.stale = false;
  state.brandSummary = null;
  state.projects = [];
  state.activeProject = "all";
  state.sharedLibraryDir = "";
  state.toolHealth = [];
  state.recentPreviews = [];
  state.assets = [];
  state.assetsTotalCount = 0;
  state.assetsTotalScope = { kind: "all", project: "all" };
  state.assetsProjectTotals = {};
  state.assetsTruncated = false;
  state.workspaceRoot = "";
  state.previewPath = "";
  state.selectedAssetPath = "";
  state.selectedWorkerId = "";
  state.compareA = "";
  state.compareB = "";
  state.compareSplit = 0;
  state.compareRatio = 0.5;
  state.compareMode = "split";
  state.compareCurtainRatio = 0.5;
  state.compareCurtain = 0.5;
  state.compareZoom = "fit";
  state.compareSafeZone = "off";
  state.textPreviews = {};
  state.inspectTabs = {};
  state.inspectTarget = null;
  state.inspectOpen = false;
  state.assetFolder = "all";
  state.assetKind = "all";
  state.assetPage = 0;
  state.assetPageKey = "";
  state.audioPlaying = false;
  state.audioPath = "";
  state.audioTimer = null;
  state.audioPaused = false;
  state.loading = false;
  state.assetsLoading = false;
  state.error = "";
  state.refreshedAt = 0;
  teamUi.resetTeamUiState(state);
  if (editors && editors.search && typeof editors.search.SetText === "function") editors.search.SetText("");
  if (editors && editors.path && typeof editors.path.SetText === "function") editors.path.SetText("");
  if (editors && editors.compareA && typeof editors.compareA.SetText === "function") editors.compareA.SetText("");
  if (editors && editors.compareB && typeof editors.compareB.SetText === "function") editors.compareB.SetText("");
}

module.exports = { resetSessionFields: resetSessionFields, dropOutOfScopeSelections: dropOutOfScopeSelections };
