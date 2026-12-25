/**
 * Isolated, network-blocked AntV Infographic renderer: one JSON request on stdin, one JSON response
 * on stdout. Self-contained (node built-ins only) so Node can also run the TypeScript source.
 */
import net from "node:net";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_REQUEST_BYTES = 256 * 1024;
// Resolved at runtime so both the built .js and the .ts source find their sibling.
const sanitizerUrl = new URL(`../icons/svg-sanitizer${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`, import.meta.url);
const FALLBACK_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>';

const blockedRequests: string[] = [];

function block(url: string): never {
  blockedRequests.push(url);
  throw new Error(`Offline AntV render blocked outbound fetch: ${url}`);
}

// Must run before AntV is imported: it captures `globalThis.fetch` at module evaluation time.
globalThis.fetch = (async (input: unknown) =>
  block(String((input as { url?: unknown } | null)?.url ?? input))) as typeof fetch;
// Covers node:http, node:https, node:tls and WebSocket, which do not go through `fetch`.
net.Socket.prototype.connect = () => block("socket connection");

// Keep the protocol channel clean: anything the libraries print goes to stderr.
const writeResponse = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
console.log = console.info = console.debug = console.warn = console.error;

interface Request {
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

interface IconConfig {
  source?: unknown;
  data?: unknown;
}

interface AntvModule {
  getTemplates: () => string[];
  parseSyntax: (dsl: string) => { errors?: unknown[]; options?: unknown };
  registerResourceLoader: (loader: (config: IconConfig) => Promise<unknown>) => void;
  loadSVGResource: (data: string) => unknown;
  setDefaultFont: (font: string) => void;
}

interface AntvSsr {
  renderToString: (dsl: string, options: { width?: number; height?: number }) => Promise<string>;
}

function exportTarget(entry: unknown, condition: "import" | "require"): string | undefined {
  if (typeof entry === "string") return entry;
  if (typeof entry !== "object" || entry === null) return undefined;
  for (const [key, value] of Object.entries(entry)) {
    if (key !== "node" && key !== "default" && key !== condition) continue;
    const target = exportTarget(value, condition);
    if (target) return target;
  }
  return undefined;
}

const interop = (mod: any): any => (typeof mod?.default === "object" ? { ...mod.default, ...mod } : mod);

/** Loads the main and SSR entries in one module format so they share the resource registry. */
async function loadAntv(moduleDir: string): Promise<{ antv: AntvModule; ssr: AntvSsr }> {
  const manifest = join(moduleDir, "package.json");
  const exported = (JSON.parse(readFileSync(manifest, "utf8")) as { exports?: Record<string, unknown> }).exports ?? {};
  const entry = (subpath: string, condition: "import" | "require"): string => {
    const target = exportTarget(exported[subpath], condition);
    if (!target) throw new Error(`@antv/infographic has no "${condition}" export for "${subpath}".`);
    return join(moduleDir, target);
  };
  try {
    const antv = interop(await import(pathToFileURL(entry(".", "import")).href));
    const ssr = interop(await import(pathToFileURL(entry("./ssr", "import")).href));
    return { antv, ssr };
  } catch (error) {
    // Bundler-style ESM builds with extensionless imports only load through the CommonJS entry.
    try {
      const load = createRequire(manifest);
      return { antv: load(entry(".", "require")), ssr: load(entry("./ssr", "require")) };
    } catch {
      throw error;
    }
  }
}

const tokens = (value: string): string[] => value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

function localIcons(dirs: readonly string[]): Map<string, string> {
  const icons = new Map<string, string>();
  for (const dir of dirs) {
    let names: string[];
    try { names = readdirSync(dir).sort(); } catch { continue; }
    for (const file of names) {
      const name = file.slice(0, -4);
      if (!file.endsWith(".svg") || !/^[a-z0-9-]+$/.test(name) || icons.has(name)) continue;
      const path = join(dir, file);
      if (lstatSync(path).isFile()) icons.set(name, path);
    }
  }
  return icons;
}

/** Exact name first; free-text keywords then pick the closest installed name. */
function findIcon(icons: Map<string, string>, requested: string): string | undefined {
  const value = requested.trim().toLowerCase().slice(0, 200);
  const explicit = /^lucide[/:]/.test(value);
  const name = value.replace(/^lucide[/:]/, "");
  const exact = icons.get(name.replace(/[\s_]+/g, "-"));
  if (exact || explicit) return exact;
  const wanted = new Set(tokens(name));
  let best: { path: string; score: number; size: number } | undefined;
  for (const [candidate, path] of icons) {
    const parts = tokens(candidate);
    const score = parts.filter((part) => wanted.has(part)).length;
    if (score === 0) continue;
    if (!best || score > best.score || (score === best.score && parts.length < best.size)) {
      best = { path, score, size: parts.length };
    }
  }
  return best?.path;
}

function assertNoRemoteResources(dsl: string, parsed: unknown): void {
  const refuse = (): never => {
    throw new Error("Remote and search resources are not allowed; use local icons such as lucide/<name>.");
  };
  const reference = /ref\s*:\s*(?:search|url|remote)\s*:/i;
  if (reference.test(dsl) || /^\s*source\s*:?\s+["']?(?:search|remote|url)\b/im.test(dsl)) refuse();
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (typeof value === "string" && reference.test(value)) refuse();
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    const source = (value as { source?: unknown }).source;
    if (typeof source === "string" && /^(?:search|remote|url)$/i.test(source)) refuse();
    for (const child of Object.values(value)) visit(child);
  };
  visit(parsed);
}

async function handle(request: Request): Promise<Record<string, unknown>> {
  const { antv, ssr } = await loadAntv(request.moduleDir);
  if (request.op === "templates") {
    const query = request.query?.trim().toLowerCase() ?? "";
    const category = request.category?.trim().toLowerCase() ?? "";
    const templates = antv.getTemplates().filter((name) =>
      name.toLowerCase().includes(query) && (!category || name.toLowerCase().startsWith(`${category}-`)));
    return { templates: templates.sort() };
  }
  if (request.op !== "render" || !request.dsl) throw new Error("A render request requires a DSL string.");

  const parsed = antv.parseSyntax(request.dsl);
  assertNoRemoteResources(request.dsl, parsed.options);
  if (parsed.errors?.length) {
    const details = parsed.errors.slice(0, 5).map((error) => {
      const { line, message } = error as { line?: number; message?: string };
      return `${line ? `line ${line}: ` : ""}${message ?? String(error)}`;
    });
    throw new Error(`Invalid infographic syntax: ${details.join("; ")}`);
  }
  // Unknown templates would otherwise only fail after the SSR timeout.
  const template = (parsed.options as { template?: unknown } | undefined)?.template;
  if (typeof template !== "string" || !antv.getTemplates().includes(template)) {
    throw new Error(`Unknown template "${String(template ?? "")}"; use action "templates" to list valid names.`);
  }

  const { sanitizeLucideSvg } = (await import(sanitizerUrl.href)) as typeof import("../icons/svg-sanitizer.js");
  const icons = localIcons(request.iconDirs ?? []);
  const missing = new Set<string>();
  antv.registerResourceLoader(async (config) => {
    const requested = typeof config.data === "string" ? config.data : "";
    // Never return null or throw: AntV would then search its remote icon service.
    try {
      const path = findIcon(icons, requested);
      if (path) {
        // AntV rejects the leading license comment the sanitizer emits.
        const svg = sanitizeLucideSvg(readFileSync(path)).replace(/^<!--[\s\S]*?-->\s*/, "");
        const resource = antv.loadSVGResource(svg);
        if (resource) return resource;
      }
    } catch {
      // Fall back below.
    }
    missing.add(requested.slice(0, 80));
    return antv.loadSVGResource(FALLBACK_ICON_SVG);
  });
  // A built-in metrics font; AntV's default would add a CDN stylesheet.
  antv.setDefaultFont(request.fontFamily || "Arial");
  const rendered = await ssr.renderToString(request.dsl, {
    ...(request.width ? { width: request.width } : {}),
    ...(request.height ? { height: request.height } : {}),
  });
  const start = rendered.indexOf("<svg");
  if (start < 0) throw new Error("AntV returned no SVG.");
  return { svg: rendered.slice(start).replace(/<\?[\s\S]*?\?>/g, ""), template, missingIcons: [...missing] };
}

async function main(): Promise<void> {
  let response: Record<string, unknown>;
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += (chunk as Buffer).length;
      if (size > MAX_REQUEST_BYTES) throw new Error("Request exceeds 256 KB.");
      chunks.push(chunk as Buffer);
    }
    const request = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Request;
    response = { ok: true, ...(await handle(request)), blockedRequests };
  } catch (error) {
    response = { ok: false, error: error instanceof Error ? error.message : String(error), blockedRequests };
  }
  // AntV may leave timers running; exit as soon as the response is flushed.
  writeResponse(JSON.stringify(response), () => process.exit(0));
}

await main();
