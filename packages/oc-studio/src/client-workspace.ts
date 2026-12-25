import { lstatSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { CommandEditorLike } from "./commands.js";
import { canonicalizeWithExistingParents, isCanonicalPathInside, isLexicallyInside, realpathOrUndefined } from "./path-containment.js";
import { resolveSessionWorkspaceRoot } from "./session-workspace.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";
import { SKIP_DIRS, classifyAssetPath } from "./workspace-assets.js";

/** Summary of one campaign project folder under `projects/<id>/`. */
export interface WorkspaceProjectSummary {
  id: string;
  /** Workspace-relative path using forward slashes, e.g. `projects/2026-01-01-launch`. */
  path: string;
  hasBrief: boolean;
  assetCount: number;
  modifiedAt?: string;
}

export interface InitClientWorkspaceOptions { clientName?: string; language?: string; }
export interface InitClientWorkspaceResult { workspaceRoot: string; created: string[]; skipped: string[]; }

const DATED_PROJECT_ID = /^\d{4}-\d{2}-\d{2}/;

function statOrUndefined(path: string): Stats | undefined {
  try { return lstatSync(path); } catch { return undefined; }
}

function hasSymlinkComponentBelow(root: string, relativePath: string): boolean {
  let current = root;
  for (const segment of relativePath.split(/[\\/]+/)) {
    if (segment.length === 0 || segment === ".") continue;
    if (segment === "..") return true;
    current = join(current, segment);
    let stat: Stats;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return false;
      return true;
    }
    if (stat.isSymbolicLink()) return true;
  }
  return false;
}

function scanProjectAssets(projectDir: string, projectReal: string): { assetCount: number; latestMs?: number } {
  let assetCount = 0;
  let latestMs: number | undefined;
  let steps = 0;
  const visit = (dir: string, depth: number): void => {
    if (depth > 12 || steps >= 5000) return;
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (steps >= 5000) return;
      steps += 1;
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
        const real = realpathOrUndefined(absolute);
        if (real && real !== projectReal && isCanonicalPathInside(projectReal, real)) visit(real, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const real = realpathOrUndefined(absolute);
        if (!real || !isCanonicalPathInside(projectReal, real)) continue;
        const stat = statSync(absolute);
        if (!stat.isFile()) continue;
        if (latestMs === undefined || stat.mtimeMs > latestMs) latestMs = stat.mtimeMs;
        if (classifyAssetPath(entry.name) !== undefined) assetCount += 1;
      } catch { continue; }
    }
  };
  visit(projectDir, 0);
  return { assetCount, ...(latestMs !== undefined ? { latestMs } : {}) };
}

function compareProjects(a: WorkspaceProjectSummary, b: WorkspaceProjectSummary): number {
  if (DATED_PROJECT_ID.test(a.id) && DATED_PROJECT_ID.test(b.id) && a.id !== b.id) return a.id < b.id ? 1 : -1;
  const aTime = a.modifiedAt ?? "";
  const bTime = b.modifiedAt ?? "";
  if (aTime !== bTime) return aTime < bTime ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Lists immediate regular subdirectories of `projects/` inside the workspace,
 * counting recognized assets and detecting `brief.md`. Symlinks, dot entries,
 * and {@link SKIP_DIRS} are ignored; results are sorted newest-first.
 */
export function listWorkspaceProjects(workspaceDir: string): WorkspaceProjectSummary[] {
  if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0) return [];
  const root = resolve(workspaceDir);
  const rootReal = realpathOrUndefined(root);
  if (!rootReal) return [];
  const projectsDir = join(root, "projects");
  const projectsStat = statOrUndefined(projectsDir);
  if (!projectsStat?.isDirectory() || projectsStat.isSymbolicLink()) return [];
  const projectsReal = realpathOrUndefined(projectsDir);
  if (!projectsReal || projectsReal === rootReal || !isCanonicalPathInside(rootReal, projectsReal)) return [];
  let entries: Dirent[];
  try { entries = readdirSync(projectsDir, { withFileTypes: true }); } catch { return []; }
  const summaries: WorkspaceProjectSummary[] = [];
  for (const entry of entries) {
    const id = entry.name;
    if (!id || id.startsWith(".") || SKIP_DIRS.has(id.toLowerCase())) continue;
    if (id.toLowerCase() === "all" || id === "__brand__") continue;
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (id.includes("/") || id.includes("\\") || id.includes("\0")) continue;
    const projectPath = join(projectsDir, id);
    const projectStat = statOrUndefined(projectPath);
    if (!projectStat?.isDirectory() || projectStat.isSymbolicLink()) continue;
    const projectReal = realpathOrUndefined(projectPath);
    if (!projectReal || projectReal === projectsReal || !isCanonicalPathInside(projectsReal, projectReal)) continue;
    const briefPath = join(projectPath, "brief.md");
    const briefStat = statOrUndefined(briefPath);
    const briefReal = briefStat?.isFile() && !briefStat.isSymbolicLink() ? realpathOrUndefined(briefPath) : undefined;
    const hasBrief = briefReal !== undefined && isCanonicalPathInside(projectReal, briefReal);
    const scan = scanProjectAssets(projectReal, projectReal);
    let modifiedMs = scan.latestMs;
    if (modifiedMs === undefined) modifiedMs = statOrUndefined(projectReal)?.mtimeMs;
    summaries.push({
      id, path: `projects/${id}`, hasBrief, assetCount: scan.assetCount,
      ...(modifiedMs !== undefined ? { modifiedAt: new Date(modifiedMs).toISOString() } : {}),
    });
  }
  return summaries.sort(compareProjects);
}

/** Expands `~`, trims, and resolves a configured shared library directory. */
export function resolveSharedLibraryDir(rawDir?: string, homeDir?: string): string | undefined {
  if (typeof rawDir !== "string") return undefined;
  const trimmed = rawDir.trim();
  if (trimmed.length === 0) return undefined;
  const home = typeof homeDir === "string" && homeDir.trim().length > 0 ? homeDir.trim() : homedir();
  if (trimmed === "~") return resolve(home);
  if (/^~[\\/]/.test(trimmed)) return resolve(home, trimmed.slice(2).replace(/^[\\/]+/, ""));
  return resolve(trimmed);
}

const CLIENT_DIRS = ["brand", "assets/logos", "assets/products", "assets/images", "assets/videos", "assets/templates", "projects"] as const;

function textLabel(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : fallback;
}

function starterFiles(name: string, language: string): Array<{ path: string; content: string }> {
  const scope = "Permanent approved brand memory shared across every campaign and project.";
  const campaign = "Campaign-specific briefs, research, sources, exports, and deliverables belong under `projects/YYYY-MM-DD-slug/`; never overwrite approved brand memory for a single campaign.";
  const profile = `# ${name} - Brand Profile\n\n${scope}\n${campaign}\n\n- Client: ${name}\n- Preferred language: ${language}\n\n## Positioning\n\nDescribe the approved positioning, promise, and differentiators.\n\n## Audience\n\nRecord the approved audience segments and their needs.\n\n## Approved Brand Memory\n\nKeep only durable, approved brand facts here so every campaign starts from one source of truth.\n`;
  const safeZones = {
    still_9x16: {
      canvas: "1080x1920",
      usage: "Static 9:16 Story / Reels cover graphics (art and headlines)",
      top: 250,
      bottom: 380,
      right: 140,
      left: 54,
    },
    video_captions_9x16: {
      canvas: "1080x1920",
      usage: "Burned-in video captions (ASS/SRT on 9:16 video)",
      top: 150,
      bottom: [260, 320],
      right: [180, 240],
      leftMin: 96,
    },
  };
  const kitData = {
    client: name,
    language,
    sources: [],
    palette: {
      primary: [],
      supporting: [],
      accent: [],
      text: [],
    },
    typography: {
      display: "",
      body: "",
      caption: "",
    },
    logos: {
      primary: "",
      clearspace: "",
      minimumSize: "",
    },
    disclosures: [],
    visualConstants: {
      imageryTreatment: "",
      safeZones,
      loudness: "-14 LUFS integrated, <= -1.0 dBTP final container",
    },
  };
  const kit = `${JSON.stringify(kitData, null, 2)}\n`;
  const voice = `# ${name} - Brand Voice\n\nPermanent approved brand memory for voice shared across every campaign and project.\nCampaign-specific messaging and copy belong under \`projects/YYYY-MM-DD-slug/\`; keep this file limited to approved brand voice memory.\n\n## Voice Principles\n\nDescribe the approved tone, rhythm, and vocabulary.\n\n## Approved Terminology\n\nRecord preferred words, phrases, and claims every campaign should reuse.\n`;
  return [
    { path: "brand/profile.md", content: profile },
    { path: "brand/brand-kit.json", content: kit },
    { path: "brand/brand-voice.md", content: voice },
  ];
}

function containedTarget(root: string, rootReal: string, relativePath: string): string | undefined {
  const target = resolve(root, relativePath);
  if (!isLexicallyInside(root, target)) return undefined;
  const canonical = canonicalizeWithExistingParents(target);
  return canonical && isCanonicalPathInside(rootReal, canonical) ? target : undefined;
}

/**
 * Non-destructively initializes brand folders, asset subfolders, a projects
 * folder, and starter brand memory files inside the workspace. Existing files
 * and folders are reported in `skipped` and never overwritten.
 */
export function initClientWorkspace(workspaceDir: string, options: InitClientWorkspaceOptions = {}): InitClientWorkspaceResult {
  if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0) throw new TypeError("workspaceDir must be a non-empty path.");
  const root = resolve(workspaceDir);
  mkdirSync(root, { recursive: true });
  const rootReal = realpathOrUndefined(root);
  if (!rootReal) throw new Error("Unable to resolve workspace root.");
  const created: string[] = [];
  const skipped: string[] = [];
  for (const relativeDir of CLIENT_DIRS) {
    if (hasSymlinkComponentBelow(root, relativeDir)) { skipped.push(relativeDir); continue; }
    const target = containedTarget(root, rootReal, relativeDir);
    if (!target || statOrUndefined(target) !== undefined) { skipped.push(relativeDir); continue; }
    try {
      mkdirSync(target, { recursive: true });
      const real = realpathOrUndefined(target);
      if (!real || !isCanonicalPathInside(rootReal, real)) skipped.push(relativeDir);
      else created.push(relativeDir);
    } catch { skipped.push(relativeDir); }
  }
  const name = textLabel(options?.clientName, "Client", 80);
  const language = textLabel(options?.language, "English", 40);
  for (const file of starterFiles(name, language)) {
    if (hasSymlinkComponentBelow(root, file.path)) { skipped.push(file.path); continue; }
    const target = containedTarget(root, rootReal, file.path);
    if (!target || statOrUndefined(target) !== undefined) { skipped.push(file.path); continue; }
    const parentReal = realpathOrUndefined(dirname(target));
    if (!parentReal || !isCanonicalPathInside(rootReal, parentReal)) { skipped.push(file.path); continue; }
    try { writeFileSync(target, file.content, { encoding: "utf8", flag: "wx" }); created.push(file.path); }
    catch { skipped.push(file.path); }
  }
  return { workspaceRoot: root, created, skipped };
}

export const OC_INIT_CLIENT_COMMAND_NAME = "oc-init-client";
export const OC_INIT_CLIENT_COMMAND_DESCRIPTION = "Initialize the workspace with brand folders, starter brand memory files, and a projects folder without overwriting existing files.";

export interface InitClientCommandSessionLike {
  get?(input: { sessionID: string }): Promise<unknown> | unknown;
  synthetic?(input: { sessionID: string; text: string; description?: string; resume?: boolean }): Promise<unknown> | unknown;
  prompt?(input: { sessionID: string; text: string }): Promise<unknown> | unknown;
}
export interface InitClientCommandContextLike {
  session?: InitClientCommandSessionLike;
  location?: { directory?: string };
}
export interface RegisterInitClientCommandOptions {
  ctx: InitClientCommandContextLike;
  workspaceDir: string;
  clientName?: string;
  language?: string;
}

/** Builds the visible confirmation turn injected after `/oc-init-client`. */
export function buildInitClientCommandText(result: InitClientWorkspaceResult): string {
  const workspace = result.workspaceRoot.replace(/[\u0000-\u001F\u007F]+/g, " ");
  const list = (entries: string[]): string => entries.length > 0 ? entries.map((entry) => `- ${entry}`).join("\n") : "- (none)";
  return [
    "The user ran /oc-init-client (non-destructive client workspace setup).",
    `Workspace: ${workspace}`, "", "Created:", list(result.created),
    "Already present or preserved:", list(result.skipped), "",
    "Existing brand profiles, kits, and voice files were never overwritten.",
    "Clients and campaign projects can also be created naturally in conversation; use /oc-init-client only when missing folders or starter brand files are needed.",
  ].join("\n");
}

async function injectInitClientTurn(ctx: InitClientCommandContextLike, sessionID: string, text: string): Promise<void> {
  const session = ctx.session;
  if (typeof session?.synthetic === "function") {
    try {
      await session.synthetic({ sessionID, text, description: OC_INIT_CLIENT_COMMAND_NAME, resume: true });
      return;
    } catch (error) { if (typeof session.prompt !== "function") throw error; }
  }
  if (typeof session?.prompt === "function") { await session.prompt({ sessionID, text }); return; }
  throw new Error("Host session does not expose synthetic() or prompt().");
}

/** Registers `/oc-init-client`; execution initializes the session workspace. */
export function registerInitClientCommand(editor: CommandEditorLike, options: RegisterInitClientCommandOptions): string[] {
  editor.add({
    name: OC_INIT_CLIENT_COMMAND_NAME,
    description: OC_INIT_CLIENT_COMMAND_DESCRIPTION,
    execute: async (input: { sessionID: string }): Promise<void> => {
      const sessionID = typeof input?.sessionID === "string" ? input.sessionID : "";
      const sessionWorkspace = await resolveSessionWorkspaceRoot(options.ctx as unknown as SessionWorkspaceContextLike, sessionID, options.workspaceDir);
      const result = initClientWorkspace(sessionWorkspace, {
        ...(options.clientName !== undefined ? { clientName: options.clientName } : {}),
        ...(options.language !== undefined ? { language: options.language } : {}),
      });
      await injectInitClientTurn(options.ctx, sessionID, buildInitClientCommandText(result));
    },
  });
  return [OC_INIT_CLIENT_COMMAND_NAME];
}
