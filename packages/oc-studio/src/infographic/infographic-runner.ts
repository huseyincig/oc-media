/** Spawns the offline AntV worker and turns its SVG into a workspace-confined HyperFrames composition. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCommandOnPathSync, scrubSecretEnv } from "../doctor/doctor-proc.js";
import { inspectFontBuffer } from "../fonts/fonts-cmap.js";
import { isCanonicalPathInside, resolveWorkspacePath } from "../path-containment.js";

export const MAX_INFOGRAPHIC_REQUEST_BYTES = 256 * 1024;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const WORKER_TIMEOUT_MS = 20_000;
const MAX_FONT_FACES = 24;
const GSAP_CANDIDATES = [
  "assets/vendor/gsap.min.js", "assets/js/gsap.min.js", "assets/gsap.min.js", "node_modules/gsap/dist/gsap.min.js",
];

export interface InfographicWorkerRequest {
  op: "templates" | "render";
  moduleDir: string;
  query?: string;
  category?: string;
  dsl?: string;
  width?: number;
  height?: number;
  fontFamily?: string;
  iconDirs?: string[];
}

export interface InfographicWorkerResponse {
  ok: boolean;
  error?: string;
  templates?: string[];
  svg?: string;
  template?: string;
  missingIcons?: string[];
  blockedRequests?: string[];
}

export interface InfographicWorkerOptions {
  signal?: AbortSignal;
  workerPath?: string;
  timeoutMs?: number;
}

function defaultWorkerPath(): string {
  const built = fileURLToPath(new URL("./infographic-worker.js", import.meta.url));
  return existsSync(built) ? built : built.replace(/\.js$/, ".ts");
}

/** OpenCode runs on Bun, where `process.execPath` is not a Node binary. */
function nodeRuntime(env: NodeJS.ProcessEnv): { file: string; env: NodeJS.ProcessEnv } {
  if (!process.versions.bun) return { file: process.execPath, env };
  const node = resolveCommandOnPathSync("node", { env });
  return node ? { file: node, env } : { file: process.execPath, env: { ...env, BUN_BE_BUN: "1" } };
}

export async function runInfographicWorker(
  request: InfographicWorkerRequest,
  options: InfographicWorkerOptions = {},
): Promise<InfographicWorkerResponse> {
  const input = JSON.stringify(request);
  if (Buffer.byteLength(input) > MAX_INFOGRAPHIC_REQUEST_BYTES) throw new Error("Infographic request exceeds 256 KB.");
  const env = scrubSecretEnv(process.env);
  delete env.NODE_OPTIONS;
  const runtime = nodeRuntime(env);
  const response = await new Promise<InfographicWorkerResponse>((resolve, reject) => {
    const child = spawn(runtime.file, [options.workerPath ?? defaultWorkerPath()], {
      cwd: tmpdir(),
      env: runtime.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      timeout: options.timeoutMs ?? WORKER_TIMEOUT_MS,
      killSignal: "SIGKILL",
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const stdout: Buffer[] = [];
    let size = 0;
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) child.kill("SIGKILL");
      else stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-2_000); });
    child.stdin.on("error", () => { /* the close handler reports an early exit */ });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      try {
        resolve(JSON.parse(Buffer.concat(stdout).toString("utf8")) as InfographicWorkerResponse);
      } catch {
        const reason = size > MAX_RESPONSE_BYTES ? "output limit exceeded" : signal ? `killed by ${signal} (timeout?)` : `exit ${code}`;
        reject(new Error(`Infographic worker failed: ${reason}. ${stderr.trim()}`.trim()));
      }
    });
    child.stdin.end(input);
  });
  if (!response.ok) throw new Error(response.error ?? "Infographic worker failed.");
  if (response.svg !== undefined) response.svg = sanitizeSvg(response.svg);
  return response;
}

const decodeEntities = (value: string): string => value.replace(
  /&(?:#x([0-9a-f]+)|#(\d+)|(quot|apos|amp|colon|sol));/gi,
  (match, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name) return { quot: '"', apos: "'", amp: "&", colon: ":", sol: "/" }[name.toLowerCase()] ?? match;
    const code = Number.parseInt(hex ?? dec ?? "", hex ? 16 : 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  },
);

const isLocalReference = (value: string): boolean => /^\s*(?:#|data:|$)/i.test(value);

const stripComments = (svg: string): string => svg.replace(/<!--[\s\S]*?-->/g, "");

/**
 * Lists active content and non-local references in markup; text nodes are ignored.
 * Markup that XML and HTML parsers could read differently is reported too.
 */
export function findExternalReferences(svg: string): string[] {
  const found: string[] = [];
  const css = (text: string): void => {
    for (const [, target = ""] of text.matchAll(/url\(\s*["']?([^"')]*)/gi)) {
      if (!isLocalReference(target)) found.push(`url(${target})`);
    }
    if (/@import|\\/.test(text)) found.push("CSS @import or escape");
    // Base64 payloads may contain "//", so local data: URLs are removed first.
    const rest = text.replace(/url\(\s*(?:"data:[^"]*"|'data:[^']*'|data:[^"')\s]*)\s*\)/gi, "");
    const remote = /image-set\(|image\(|src\(|https?:|\/\//i.exec(rest)?.[0];
    if (remote) found.push(`CSS ${remote}`);
  };
  if (svg.includes("<![CDATA[")) found.push("CDATA section");
  // HTML ends these comments earlier than the pattern above does.
  if (/<!---?>|--!>/.test(svg)) found.push("malformed comment");
  const markup = stripComments(svg);
  // "<" is refused inside attribute values, so HTML raw-text elements cannot end inside one.
  const strictTag = /<\/?[A-Za-z][\w:.-]*(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"<]*"|'[^'<]*'))?)*\s*\/?>/y;
  for (const { index } of markup.matchAll(/<(?=[A-Za-z!?/])/g)) {
    strictTag.lastIndex = index;
    const tag = strictTag.exec(markup)?.[0];
    if (!tag) {
      found.push(`malformed markup "${markup.slice(index, index + 40)}"`);
      continue;
    }
    const element = /^<\/?([^\s/>]+)/.exec(tag)?.[1]?.toLowerCase() ?? "";
    if (element === "style" && !tag.startsWith("</")) {
      const end = markup.indexOf("</style", strictTag.lastIndex);
      css(decodeEntities(markup.slice(strictTag.lastIndex, end < 0 ? undefined : end)));
    }
    if (/(?:^|:)(?:script|iframe|object|embed|link|meta|base)$/.test(element)) found.push(`<${element}>`);
    for (const [, name = "", double, single, bare] of tag.matchAll(/([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const attribute = name.toLowerCase();
      const value = decodeEntities(double ?? single ?? bare ?? "");
      if (attribute.startsWith("on")) found.push(`${attribute}= handler`);
      else if (/(?:^|:)(?:href|src|srcset|poster|action|data|background)$/.test(attribute)) {
        if (!isLocalReference(value)) found.push(`${attribute}="${value.slice(0, 80)}"`);
      } else if (attribute === "style" || /url\(|image-set\(|image\(|src\(/i.test(value)) css(value);
    }
  }
  return found;
}

export function assertSafeSvg(svg: string): void {
  const found = findExternalReferences(svg);
  if (found.length > 0) {
    throw new Error(`Refusing SVG with external or unsafe content: ${found.slice(0, 3).join(", ")}.`);
  }
}

/** Returns the comment-free SVG, so that exactly what was scanned is what gets written. */
export function sanitizeSvg(svg: string): string {
  if (svg.includes("<![CDATA[")) throw new Error("Refusing SVG with unsafe content: CDATA section.");
  const stripped = stripComments(svg);
  assertSafeSvg(stripped);
  return stripped;
}

const relativeUrl = (fromDir: string, target: string): string =>
  relative(fromDir, target).split(sep).map((part) => encodeURIComponent(part).replace(/'/g, "%27")).join("/");

/** `@font-face` rules for real font files under assets/fonts/; symlinks are never followed. */
function fontFaces(workspaceDir: string, htmlDir: string): { rules: string[]; families: Set<string> } {
  const rules: string[] = [];
  const families = new Set<string>();
  const visit = (dir: string, depth: number): void => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (rules.length >= MAX_FONT_FACES) return;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 3) visit(path, depth + 1);
        continue;
      }
      if (!entry.isFile() || !/\.(?:ttf|otf|woff2?)$/i.test(entry.name)) continue;
      const font = /\.(?:ttf|otf)$/i.test(entry.name) ? inspectFontBuffer(readFileSync(path)) : undefined;
      if (font && !font.valid) continue;
      const family = (font?.family ?? entry.name.replace(/\.[^.]+$/, "")).replace(/[^\p{L}\p{N} _-]/gu, "");
      const range = font?.weightRange;
      const weight = range ? `${range.min} ${range.max}` : String(font?.weight ?? 400);
      families.add(family.toLowerCase());
      rules.push(`@font-face{font-family:'${family}';src:url('${relativeUrl(htmlDir, path)}');font-weight:${weight};font-style:${font?.italic ? "italic" : "normal"}}`);
    }
  };
  const assets = join(workspaceDir, "assets");
  const fonts = join(assets, "fonts");
  try {
    if (lstatSync(assets).isDirectory() && lstatSync(fonts).isDirectory()) visit(fonts, 0);
  } catch {
    // No workspace fonts.
  }
  return { rules, families };
}

function localGsap(workspaceDir: string): string | undefined {
  for (const candidate of GSAP_CANDIDATES) {
    const path = resolveWorkspacePath(workspaceDir, candidate);
    if (path && existsSync(path)) return path;
  }
  return undefined;
}

/** Makes the root `<svg>` scale to the composition while keeping its aspect ratio. */
function fitSvg(svg: string): string {
  return svg.replace(/^<svg\b(?:[^<>"']|"[^"]*"|'[^']*')*>/, (tag) => {
    const size = (name: string): string | undefined => new RegExp(`\\s${name}="(\\d+(?:\\.\\d+)?)(?:px)?"`).exec(tag)?.[1];
    const width = size("width");
    const height = size("height");
    const viewBox = !/\sviewBox=/.test(tag) && width && height ? ` viewBox="0 0 ${width} ${height}"` : "";
    const bare = tag.replace(/\s(?:width|height)="[^"]*"/g, "");
    return bare.replace(/^<svg/, `<svg width="100%" height="100%"${viewBox}`);
  });
}

export interface InfographicHtmlOptions {
  svg: string;
  workspaceDir: string;
  htmlPath: string;
  width: number;
  height: number;
  mode: "static" | "hyperframes";
  duration: number;
  background: string;
  fontFamily: string;
  compositionId: string;
}

const BUILT_IN_FAMILIES = /^(?:arial|serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|math|emoji)$/i;

export function buildInfographicHtml(options: InfographicHtmlOptions): { html: string; warnings: string[] } {
  const { width, height, duration, fontFamily, compositionId } = options;
  const htmlDir = dirname(options.htmlPath);
  const warnings: string[] = [];
  const animated = options.mode === "hyperframes";
  const gsap = animated ? localGsap(options.workspaceDir) : undefined;
  if (animated && !gsap) {
    warnings.push("No local GSAP found, so the composition holds a static frame; add assets/vendor/gsap.min.js and render again for the reveal.");
  }
  const fonts = fontFaces(options.workspaceDir, htmlDir);
  if (!BUILT_IN_FAMILIES.test(fontFamily) && !fonts.families.has(fontFamily.toLowerCase())) {
    warnings.push(`No workspace font matches "${fontFamily}", so system font lookup will be used; copy its font files into assets/fonts/ for reproducible renders.`);
  }
  const timing = animated ? ` data-start="0" data-duration="${duration}"` : "";
  const reveal = gsap
    ? `<script src="${relativeUrl(htmlDir, gsap)}"></script>
<script>
window.__timelines = window.__timelines || {};
const timeline = gsap.timeline({ paused: true });
timeline.from('[data-composition-id="${compositionId}"] > #infographic', { opacity: 0, y: 40, scale: 0.96, duration: ${Math.min(1, duration / 2)}, ease: "power2.out" }, 0);
timeline.to({}, { duration: ${duration} }, 0);
window.__timelines["${compositionId}"] = timeline;
</script>
`
    : "";
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data:; img-src 'self' data:; font-src 'self' data:; connect-src 'none';">
<meta name="viewport" content="width=${width}, height=${height}">
<style>
${fonts.rules.join("\n")}
html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden}
#root,#infographic{position:relative;width:${width}px;height:${height}px}
#root{background:${options.background}}
</style>
</head>
<body>
<div id="root" data-composition-id="${compositionId}" data-width="${width}" data-height="${height}"${timing}${gsap ? "" : " data-no-timeline"}>
<div id="infographic">${fitSvg(options.svg)}</div>
</div>
${reveal}</body>
</html>
`;
  return { html, warnings };
}

/** Resolves an output file inside the workspace with one of the given extensions. */
export function resolveOutputPath(workspaceDir: string, outputPath: string): string {
  if (!/\.html?$/i.test(outputPath)) throw new Error("outputPath must end in .html.");
  const target = resolveWorkspacePath(workspaceDir, outputPath);
  if (!target) throw new Error("outputPath must stay inside the workspace.");
  return target;
}

/** Atomic write that re-checks containment after creating parent directories. */
export function writeWorkspaceFile(workspaceDir: string, target: string, data: string): void {
  if (!resolveWorkspacePath(workspaceDir, target)) throw new Error("Output must stay inside the workspace.");
  mkdirSync(dirname(target), { recursive: true });
  if (!isCanonicalPathInside(realpathSync(workspaceDir), realpathSync(dirname(target)))) {
    throw new Error("Output must stay inside the workspace.");
  }
  const tmpPath = `${target}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  writeFileSync(tmpPath, data, { flag: "wx" });
  try {
    renameSync(tmpPath, target);
  } catch (error) {
    try { unlinkSync(tmpPath); } catch { /* ignore */ }
    throw error;
  }
}
