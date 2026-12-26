"use strict";
// Companion analysis / QA summary for the Preview tab. Reads only real JSON
// artifacts listed in state.assets, through the bounded text-preview cache.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var qaStatus = require("../shell/qa-status.js");
var docPreviewers = require("./previewers-docs.js");
var MAX_BYTES = require("../shell/media-actions.js").MAX_TEXT_PREVIEW_BYTES;
var MAX_TRIES = 3, MAX_LINES = 3, MAX_LINE = 120;
var CATEGORIES = ["qa", "ocr", "diff", "audio", "scene"];
var REVIEWED = ["image", "master", "video", "document", "web"];
/** @type {Record<string, string[]>} */
var PROJECT_WIDE_KINDS = { qa: REVIEWED, ocr: REVIEWED, diff: REVIEWED, audio: ["audio", "video"], scene: ["video"] };
var NOISE = /^(audio|beats?|analysis|scenes?|measure|measurements?|ocr|qa|diff|report|results?|summary|check|png|jpe?g|webp|mp3|wav|mp4|mov)$/;
/** @type {WeakMap<object, any>} */
var parsed = new WeakMap();
/** @type {WeakMap<object, Record<string, string>>} */
var stamps = new WeakMap();

var tr = projectScope.tr;
/** @param {string} path @returns {string} */
function categoryOf(path) {
  var lower = path.toLowerCase(), name = helpers.baseName(lower);
  if (!/\.json$/.test(name)) return "";
  var report = ["qa", "ocr", "diff"].filter(function (type) { return new RegExp("(^|[^a-z])" + type + "([^a-z]|$)").test(name); })[0];
  if (report) return report;
  if (/scenes|measure/.test(name)) return "scene";
  return /(^|\/)beats\//.test(lower) || /audio|beats/.test(name) ? "audio" : "";
}
/** @param {string} path @returns {string} */
function stemOf(path) {
  var name = helpers.baseName(path).toLowerCase().replace(/\.[^.]+$/, "");
  return name.split(/[-_. ]+/).filter(function (part) { return part && !NOISE.test(part); }).join("-");
}
/** File-specific reports win; otherwise only generically named ones from the same project apply. @param {any} state @param {string} path @param {string} kind @returns {any[]} */
function candidatesFor(state, path, kind) {
  var scope = projectScope.normalizeScope(state.activeProject);
  var project = path ? helpers.projectOfPath(path) : scope;
  if (!path && (scope === "all" || scope === "__brand__")) return [];
  var stem = path ? stemOf(path) : "", dir = path.slice(0, path.lastIndexOf("/") + 1);
  /** @type {any[]} */
  var found = [];
  (Array.isArray(state.assets) ? state.assets : []).forEach(function (/** @type {any} */ item) {
    var rel = projectScope.relativizePath(state, helpers.assetPathOf(item));
    var category = rel ? categoryOf(rel) : "";
    if (!category || helpers.projectOfPath(rel) !== project || !projectScope.assetInScope(state, item)) return;
    var own = stemOf(rel);
    var exact = rel === path || Boolean(path && stem && own === stem);
    var wide = !path || (!own && PROJECT_WIDE_KINDS[category].indexOf(kind) >= 0 && (Boolean(project) || rel.indexOf(dir) === 0));
    if (path && categoryOf(path) && rel !== path) return;
    if (!exact && !wide) return;
    found.push({ path: rel, category: category, wide: !exact, qa: item.qa, size: Number(item.sizeBytes) || 0, stamp: String(item.modifiedAt || "") + "|" + String(item.sizeBytes || "") });
  });
  /** Raw measurements rank below the summarized report. @param {any} entry @returns {number} */
  function raw(entry) { return Number(/measure/i.test(helpers.baseName(entry.path))); }
  return found.sort(function (a, b) { return Number(a.wide) - Number(b.wide) || raw(a) - raw(b) || b.stamp.localeCompare(a.stamp) || a.path.localeCompare(b.path); });
}
/** Report JSON is untrusted: never coerce it. @param {any} value @returns {string} */
function str(value) { return typeof value === "string" ? value : ""; }
/** @param {any} value @returns {string} */
function safeLine(value) {
  var text = str(value).slice(0, 600).replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim()
    .replace(/\bbearer\s+\S+/gi, "[redacted]")
    .replace(/\b(api[_-]?key|token|secret|password|authorization)\b\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .replace(/\b(sk|pk|ghp|gho|xox[abp])[-_][\w-]{8,}|[\w.+-]+@[\w-]+\.[\w.]+|[A-Za-z0-9+_=-]{32,}/g, "[redacted]")
    .replace(/(^|[\s("'=])(?:[A-Za-z]:)?[\\/](?:[^\\/\s"']+[\\/])+/g, "$1…/");
  return text.length > MAX_LINE ? text.slice(0, MAX_LINE - 1) + "…" : text;
}
/** @param {any} value @returns {number | null} */
function num(value) { return typeof value === "number" && Number.isFinite(value) ? value : null; }
/** @param {any} value @returns {any[] | null} */
function list(value) {
  if (Array.isArray(value)) return value;
  var nested = value && typeof value === "object" ? value.times || value.items || value.regions || value.ranges : null;
  return Array.isArray(nested) ? nested : null;
}
/** @param {number} value @param {number} digits @returns {string} */
function round(value, digits) { return String(Number(value.toFixed(digits))); }
/** @param {any} host @param {string} category @param {any} data @param {string} proof see qaStatus.proofStatus @returns {any} badges and lines, or null when the shape is unknown */
function describe(host, category, data, proof) {
  /** @type {any[]} */
  var badges = [];
  /** @type {string[]} */
  var lines = [];
  var total = 0;
  /** @param {string} text @param {string} [variant] */
  function add(text, variant) { badges.push({ text: text, variant: variant || "subtle" }); }
  /** @param {any} value @param {string} key @param {string} fallback */
  function count(value, key, fallback) {
    var size = list(value) ? /** @type {any[]} */ (list(value)).length : num(value);
    if (size !== null) add(tr(host, key, fallback.replace("{{count}}", String(size)), { count: size }));
  }
  var bpm = num(data.bpm) !== null ? num(data.bpm) : num(data.tempo);
  if ((category === "audio" || category === "scene") && bpm !== null) add(tr(host, "preview.analysis.bpm", Math.round(bpm) + " BPM", { value: Math.round(bpm) }), "accent");
  if (category === "audio") {
    count(data.beats, "preview.analysis.beats", "{{count}} beats");
    count(data.sections, "preview.analysis.sections", "{{count}} sections");
    count(data.downbeats, "preview.analysis.downbeats", "{{count}} downbeats");
    var loud = data.loudness && typeof data.loudness === "object" ? data.loudness : { integrated: data.loudness };
    var lufs = [loud.integrated, loud.integratedLufs, loud.integrated_lufs, loud.lufs].map(num).filter(function (v) { return v !== null; })[0];
    if (typeof lufs === "number") add(round(lufs, 1) + " LUFS");
    count(data.silence, "preview.analysis.silence", "{{count}} silent ranges");
  } else if (category === "scene") {
    count(data.cuts, "preview.analysis.cuts", "{{count}} cuts");
    count(data.scenes, "preview.analysis.scenes", "{{count}} scenes");
    count(data.shots, "preview.analysis.shots", "{{count}} shots");
    var duration = [data.duration, data.durationSec, data.durationSeconds, data.duration_seconds].map(num).filter(function (v) { return v !== null; })[0];
    if (typeof duration === "number") add(round(duration, 1) + " s");
    var fps = num(data.fps);
    if (fps !== null) add(round(fps, 2) + " fps");
  } else {
    var groups = [data.findings, data.issues, data.warnings];
    var word = (str(data.verdict) || str(data.status)).toLowerCase();
    var pass = typeof data.pass === "boolean" ? data.pass : typeof data.passed === "boolean" ? data.passed : /^pass(ed)?$/.test(word) ? true : /^fail(ed)?$/.test(word) ? false : null;
    // A verdict about bytes that have since changed, or were never hashed, is not shown as proven.
    var proven = proof === "stale" || proof === "unverified" ? "subtle" : "success";
    if (pass === false) add(tr(host, "preview.analysis.fail", "Fail"), "warning");
    else if (pass && proof !== "stale") add(tr(host, "preview.analysis.pass", "Pass"), proven);
    if (proof === "stale") add(tr(host, "preview.analysis.stale", "Outdated"), "warning");
    else if (proof === "unverified") add(tr(host, "preview.analysis.unverified", "Not verified"));
    else if (proof === "verified") add(tr(host, "preview.analysis.verified", "Hashes match"));
    var technical = category === "qa" && data.technical ? str(data.technical.status) : "";
    if (technical === "pass") add(tr(host, "preview.analysis.technicalPass", "Technical: pass"), proven);
    else if (technical === "fail") add(tr(host, "preview.analysis.technicalFail", "Technical: fail"), "warning");
    else if (technical === "incomplete") add(tr(host, "preview.analysis.technicalIncomplete", "Technical: incomplete"), "warning");
    var problems = (list(data.findings) || []).length + (list(data.issues) || []).length;
    if (problems) add(tr(host, "preview.analysis.findings", problems + " findings", { count: problems }), "warning");
    if ((list(data.warnings) || []).length) count(data.warnings, "preview.analysis.warnings", "{{count}} warnings");
    else if (!problems && pass === null && groups.some(Array.isArray)) add(tr(host, "preview.analysis.noFindings", "No findings"));
    var ssim = num(data.ssim && typeof data.ssim === "object" ? (data.ssim.all !== undefined ? data.ssim.all : data.ssim.mean) : data.ssim);
    if (ssim !== null) add("SSIM " + round(ssim, 3));
    groups.forEach(function (group) {
      (list(group) || []).forEach(function (/** @type {any} */ entry) {
        total += 1;
        var message = str(entry) || (entry ? str(entry.message) || str(entry.summary) || str(entry.title) || str(entry.description) || str(entry.issue) || str(entry.text) : "");
        if (!message || lines.length >= MAX_LINES) return;
        var about = entry && str(entry.asset) ? helpers.baseName(entry.asset) + ": " : "";
        lines.push(safeLine(about + message));
      });
    });
    var texts = typeof data.text === "string" ? data.text.slice(0, 4000).split(/\r?\n/) : (list(data.text) || []).map(function (/** @type {any} */ e) { return typeof e === "string" ? e : e && e.text; });
    texts = texts.filter(function (/** @type {any} */ e) { return typeof e === "string" && e.trim(); });
    if (!total && texts.length) { total = texts.length; lines = texts.slice(0, MAX_LINES).map(safeLine); }
  }
  return badges.length || lines.length ? { badges: badges, lines: lines, more: Math.max(0, total - lines.length) } : null;
}
/** Schedules at most one deferred read per artifact version; never polls. @param {any} host @param {string} sessionId @param {any} entry @returns {{ pending?: boolean, tooLarge?: boolean, data?: any }} */
function read(host, sessionId, entry) {
  if (entry.size > MAX_BYTES) return { tooLarge: true };
  var state = host.state, key = helpers.workspaceCacheKey(state, entry.path);
  var record = state.textPreviews ? state.textPreviews[key] : undefined;
  var seen = stamps.get(state) || {};
  stamps.set(state, seen);
  var changed = seen[key] !== undefined && seen[key] !== entry.stamp;
  if (!record || changed) {
    if (docPreviewers.scheduleTextLoad(host, entry.path, changed, sessionId)) seen[key] = entry.stamp;
    return { pending: true };
  }
  seen[key] = entry.stamp;
  if (typeof record === "object" && record.status === "loading") return { pending: true };
  if (typeof record === "object" && record.truncated) return { tooLarge: true };
  if (typeof record === "object" && record.status !== "loaded" && record.ok !== true) return {};
  var holder = typeof record === "object" ? record : null;
  if (holder && parsed.has(holder)) return { data: parsed.get(holder) };
  var data = null;
  try { data = JSON.parse(str(holder ? holder.text : record)); } catch (ignored) { data = null; }
  if (data && typeof data === "object" && data.analysis && typeof data.analysis === "object") data = data.analysis;
  if (!data || typeof data !== "object" || Array.isArray(data)) data = null;
  if (holder) parsed.set(holder, data);
  return { data: data };
}
/** @param {any} host @param {string} sessionId @param {any} entry @param {any} summary @returns {any} */
function section(host, sessionId, entry, summary) {
  var id = entry.category;
  var titles = {
    qa: tr(host, "preview.analysis.qa", "QA report"), ocr: tr(host, "preview.analysis.ocr", "OCR report"), diff: tr(host, "preview.analysis.diff", "Diff report"),
    audio: tr(host, "preview.analysis.audio", "Audio analysis"), scene: tr(host, "preview.analysis.scene", "Scene analysis")
  };
  /** @type {any[]} */
  var head = [ui.text(titles[/** @type {"qa"} */ (id)], { key: "preview-analysis-title-" + id, size: 11, weight: "semibold" })];
  summary.badges.forEach(function (/** @type {any} */ badge, /** @type {number} */ index) { head.push(ui.badge({ key: "preview-analysis-badge-" + id + "-" + index, text: badge.text, variant: badge.variant })); });
  if (entry.wide) head.push(ui.badge({ key: "preview-analysis-wide-" + id, text: tr(host, "preview.analysis.projectReport", "Project report"), variant: "subtle", icon: "workspace" }));
  /** @type {any[]} */
  var children = [ui.row({ key: "preview-analysis-head-" + id, gap: 4, wrap: true, align: "center" }, head)];
  if (summary.stale) children.push(ui.col({ key: "preview-analysis-stale-" + id, w: "full", minW: 0, clip: true }, [ui.text(tr(host, "preview.analysis.staleHint", "Changed since this check. Run QA again."), { size: 11, color: "text-weak", wrap: true, minW: 0 })]));
  summary.lines.forEach(function (/** @type {string} */ line, /** @type {number} */ index) { children.push(ui.text(line, { key: "preview-analysis-line-" + id + "-" + index, size: 11, selectable: true })); });
  if (summary.more) children.push(ui.text(tr(host, "preview.analysis.more", "+" + summary.more + " more", { count: summary.more }), { key: "preview-analysis-more-" + id, size: 11, color: "text-weak" }));
  var name = helpers.baseName(entry.path);
  children.push(ui.row({ key: "preview-analysis-source-" + id, gap: 4, wrap: true, minW: 0 }, [ui.button({
    key: "preview-analysis-open-" + id, text: name.length > 28 ? name.slice(0, 27) + "…" : name, help: entry.path, icon: "file-document", size: "small", variant: "ghost",
    onPress: async function () { if (typeof host.requestOpen === "function") await host.requestOpen({ sessionId: sessionId, path: entry.path, mode: "studio" }); }
  })]));
  return ui.col({ key: "preview-analysis-" + id, gap: 4, w: "full", minW: 0, clip: true }, children);
}
/** @param {any} host @param {string} sessionId @param {string} path workspace-relative preview path, or "" @returns {any} */
function renderAnalysis(host, sessionId, path) {
  if (!host || !host.state) return null;
  var candidates = candidatesFor(host.state, path, path ? helpers.classifyPath(path) : "");
  /** @type {any[]} */
  var sections = [];
  CATEGORIES.forEach(function (category) {
    var matches = candidates.filter(function (entry) { return entry.category === category; }).slice(0, MAX_TRIES);
    for (var i = 0; i < matches.length; i += 1) {
      var result = read(host, sessionId, matches[i]);
      if (result.pending) return;
      // A project-wide report that lists what it checked says nothing about other files.
      var checked = matches[i].wide && path && result.data && Array.isArray(result.data.checked) ? result.data.checked : null;
      if (checked && !qaStatus.coversPath(checked, path, matches[i].path, (host.state.assets || []).map(function (/** @type {any} */ item) { return projectScope.relativizePath(host.state, helpers.assetPathOf(item)); }))) continue;
      var proof = category === "qa" ? qaStatus.proofStatus(matches[i].qa, path, matches[i].path) : "";
      var summary = result.tooLarge ? { badges: proof === "stale" ? [{ text: tr(host, "preview.analysis.stale", "Outdated"), variant: "warning" }] : [], lines: [tr(host, "preview.analysis.tooLarge", "Report is too large to summarize here.")], more: 0 } : result.data ? describe(host, category, result.data, proof) : null;
      if (summary) { summary.stale = proof === "stale"; sections.push(section(host, sessionId, matches[i], summary)); return; }
    }
  });
  return sections.length ? ui.col({ key: "preview-analysis", gap: 8, pad: 8, border: "border-weak", radius: 8, w: "full", minW: 0, clip: true }, sections) : null;
}
module.exports = { renderAnalysis: renderAnalysis };
