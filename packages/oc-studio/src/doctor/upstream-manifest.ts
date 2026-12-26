/** Typed, validated access to `upstream-manifest.json`, the single source of upstream versions and digests. */
import { readFileSync } from "node:fs";

export type UpstreamPolicy = "tested" | "exact" | "artifact" | "floor" | "rolling" | "host";

export type UpstreamSource =
  | { type: "npm" | "pypi"; name: string }
  | { type: "github"; repo: string; assetPattern?: string; includePrereleases?: boolean };

export interface UpstreamAsset {
  url: string;
  sha256: string;
  bytes?: number;
}

interface PinnedComponent {
  policy: "tested" | "exact";
  source: UpstreamSource;
  version: string;
  spec: string;
}
interface ArtifactComponent<Keys extends string> {
  policy: "artifact";
  source: UpstreamSource;
  version: string;
  assets: Record<Keys, UpstreamAsset>;
}
interface FloorComponent {
  policy: "floor";
  min: string;
  spec?: string;
}
interface RollingComponent {
  policy: "rolling";
  spec?: string;
}

export interface UpstreamComponents {
  hyperframes: PinnedComponent;
  makemyclip: PinnedComponent;
  "ema-lightning": PinnedComponent;
  "seslen-tts": PinnedComponent;
  "antv-infographic": PinnedComponent;
  "whisper-cpp": ArtifactComponent<"linux-x64" | "linux-arm64" | "win32-x64" | "win32-arm64"> & { releasePage: string };
  realesrgan: ArtifactComponent<"win32" | "darwin" | "linux"> & { releasePage: string };
  tessdata: ArtifactComponent<"tur" | "deu" | "eng"> & { baseUrl: string };
  "whisper-model": { policy: "artifact"; assets: { "ggml-small": Required<UpstreamAsset> } };
  cmudict: { policy: "artifact"; assets: Record<"dict" | "license", Required<UpstreamAsset>> };
  node: FloorComponent;
  "node-makemyclip": FloorComponent;
  inkscape: FloorComponent;
  gimp: FloorComponent;
  krita: FloorComponent;
  torch: FloorComponent;
  "edge-tts": FloorComponent;
  "yt-dlp": RollingComponent;
  scenedetect: RollingComponent;
  rembg: RollingComponent;
  ffmpeg: RollingComponent;
  tesseract: RollingComponent;
  opencode: { policy: "host"; source: UpstreamSource; min: string; below: string };
  "gui-contract": { policy: "host"; version: string };
}

export interface UpstreamManifest {
  schemaVersion: 1;
  components: UpstreamComponents;
}

interface Requirement {
  policy: UpstreamPolicy;
  fields?: readonly string[];
  assets?: readonly string[];
  /** Every asset must also declare its exact size. */
  bytes?: true;
}

const PINNED_FIELDS = ["version", "spec", "source"] as const;
const FLOOR: Requirement = { policy: "floor", fields: ["min"] };
const ROLLING: Requirement = { policy: "rolling" };

const REQUIRED: Record<keyof UpstreamComponents, Requirement> = {
  hyperframes: { policy: "tested", fields: PINNED_FIELDS },
  makemyclip: { policy: "tested", fields: PINNED_FIELDS },
  "ema-lightning": { policy: "tested", fields: PINNED_FIELDS },
  "seslen-tts": { policy: "tested", fields: PINNED_FIELDS },
  "antv-infographic": { policy: "exact", fields: PINNED_FIELDS },
  "whisper-cpp": {
    policy: "artifact", fields: ["version", "source", "releasePage"],
    assets: ["linux-x64", "linux-arm64", "win32-x64", "win32-arm64"],
  },
  realesrgan: { policy: "artifact", fields: ["version", "source", "releasePage"], assets: ["win32", "darwin", "linux"] },
  tessdata: { policy: "artifact", fields: ["version", "source", "baseUrl"], assets: ["tur", "deu", "eng"] },
  "whisper-model": { policy: "artifact", assets: ["ggml-small"], bytes: true },
  cmudict: { policy: "artifact", assets: ["dict", "license"], bytes: true },
  node: FLOOR,
  "node-makemyclip": FLOOR,
  inkscape: FLOOR,
  gimp: FLOOR,
  krita: FLOOR,
  torch: { policy: "floor", fields: ["min", "spec"] },
  "edge-tts": { policy: "floor", fields: ["min", "spec"] },
  "yt-dlp": ROLLING,
  scenedetect: { policy: "rolling", fields: ["spec"] },
  rembg: { policy: "rolling", fields: ["spec"] },
  ffmpeg: ROLLING,
  tesseract: ROLLING,
  opencode: { policy: "host", fields: ["source", "min", "below"] },
  "gui-contract": { policy: "host", fields: ["version"] },
};

function invalid(path: string): never {
  throw new Error(`upstream-manifest-invalid: ${path}`);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid(path);
  return value as Record<string, unknown>;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) invalid(path);
  return value;
}

/** Replaces `{version}` in every string; any other `{` marker is rejected. */
function expand(value: unknown, version: string, path: string): unknown {
  if (typeof value === "string") {
    const out = version ? value.replaceAll("{version}", version) : value;
    if (out.includes("{")) invalid(path);
    return out;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, expand(entry, version, `${path}.${key}`)]),
  );
}

// These values end up in installer argv and request URLs. The drift script mirrors the source rules.
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
const PYPI_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** `name@version` for npm, or `name[extras]` with an optional `==`/`>=` version for pip. */
const SPEC =
  /^(?:(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*@\d[A-Za-z0-9._+-]*|[A-Za-z0-9][A-Za-z0-9._-]*(?:\[[A-Za-z0-9._-]+(?:,[A-Za-z0-9._-]+)*\])?(?:(?:==|>=)[A-Za-z0-9][A-Za-z0-9._+-]*)?)$/;
/** npm and pip read these suffixes as local archives rather than registry packages. */
const ARCHIVE = /\.(?:tgz|tar|tar\.gz|zip|whl)$/i;
/** Backreferences, quantified groups, and stacked quantifiers can backtrack catastrophically. */
const RISKY_REGEX = [
  /\\[1-9]|\\k</,
  /\)[+*{]/,
  /(?:[+*?]|\{\d+,?\d*\})\s*\)[+*?{]/,
  /(?<!\\)(?:[+*]|\{\d+,?\d*\})[+*{]/,
];

function matching(value: unknown, pattern: RegExp, path: string): string {
  const out = text(value, path);
  if (!pattern.test(out)) invalid(path);
  return out;
}

function httpsUrl(value: unknown, path: string): void {
  const raw = text(value, path);
  if (/\s/.test(raw)) invalid(path);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    invalid(path);
  }
  // `URL` drops an explicit default port, so any remaining port is not 443.
  if (url.protocol !== "https:" || url.username || url.password || url.port) invalid(path);
}

function assetPattern(value: unknown, path: string): void {
  const pattern = text(value, path);
  if (pattern.length > 128 || RISKY_REGEX.some((risky) => risky.test(pattern))) invalid(path);
  try {
    new RegExp(pattern);
  } catch {
    invalid(path);
  }
}

function validateSource(value: unknown, path: string): void {
  const source = record(value, path);
  if (source.type === "npm" || source.type === "pypi") {
    const name = matching(source.name, source.type === "npm" ? NPM_NAME : PYPI_NAME, `${path}.name`);
    if (name.length > 214 || name.includes("..")) invalid(`${path}.name`);
  } else if (source.type === "github") {
    const repo = matching(source.repo, REPO, `${path}.repo`);
    if (repo.split("/").some((segment) => segment === "." || segment === "..")) invalid(`${path}.repo`);
    if (source.assetPattern !== undefined) assetPattern(source.assetPattern, `${path}.assetPattern`);
    if (source.includePrereleases !== undefined && typeof source.includePrereleases !== "boolean") {
      invalid(`${path}.includePrereleases`);
    }
  } else invalid(`${path}.type`);
}

function validateComponent(id: string, raw: unknown, required: Requirement): unknown {
  const path = `components.${id}`;
  const source = record(raw, path);
  if (source.policy !== required.policy) invalid(`${path}.policy`);
  for (const field of required.fields ?? []) {
    if (field === "source") validateSource(source.source, `${path}.source`);
    else text(source[field], `${path}.${field}`);
  }
  for (const field of ["version", "min", "below"]) {
    if (source[field] !== undefined) matching(source[field], VERSION, `${path}.${field}`);
  }
  const version = typeof source.version === "string" ? source.version : typeof source.min === "string" ? source.min : "";
  // `source.assetPattern` is a regular expression, so it is exempt from template expansion.
  const { source: origin, ...templated } = source;
  const component = expand(templated, version, path) as Record<string, unknown>;
  if (origin !== undefined) component.source = origin;
  if (component.spec !== undefined) {
    const spec = matching(component.spec, SPEC, `${path}.spec`);
    if (ARCHIVE.test(spec)) invalid(`${path}.spec`);
  }
  for (const field of ["releasePage", "baseUrl"]) {
    if (component[field] !== undefined) httpsUrl(component[field], `${path}.${field}`);
  }
  if (required.assets) {
    const assets = record(component.assets, `${path}.assets`);
    for (const key of required.assets) {
      const assetPath = `${path}.assets.${key}`;
      const asset = record(assets[key], assetPath);
      httpsUrl(asset.url, `${assetPath}.url`);
      if (!/^[0-9a-f]{64}$/i.test(text(asset.sha256, `${assetPath}.sha256`))) invalid(`${assetPath}.sha256`);
      if (required.bytes && !(Number.isSafeInteger(asset.bytes) && (asset.bytes as number) > 0)) {
        invalid(`${assetPath}.bytes`);
      }
    }
  }
  return component;
}

/** Validates a manifest (JSON text or parsed value) and expands its `{version}` templates. */
export function loadUpstreamManifest(raw: unknown): UpstreamManifest {
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      invalid("json");
    }
  }
  const manifest = record(parsed, "root");
  if (manifest.schemaVersion !== 1) invalid("schemaVersion");
  const components = record(manifest.components, "components");
  const out: Record<string, unknown> = {};
  for (const [id, required] of Object.entries(REQUIRED)) {
    out[id] = validateComponent(id, components[id], required);
  }
  return { schemaVersion: 1, components: out as unknown as UpstreamComponents };
}

export const upstream: UpstreamComponents = loadUpstreamManifest(
  readFileSync(new URL("../../upstream-manifest.json", import.meta.url), "utf8"),
).components;

/** The package spec handed to npm, pip, or uv. */
export function installSpec(id: keyof UpstreamComponents): string {
  const component = upstream[id];
  const spec = "spec" in component ? component.spec : undefined;
  return spec ?? invalid(`components.${id}.spec`);
}

/** Drops trailing `.0` segments for display, e.g. `24.0.0` becomes `24`. */
export function shortVersion(version: string): string {
  return version.replace(/(?:\.0)+$/, "");
}

interface ComparableVersion {
  prefix: string;
  numbers: number[];
  /** -1 pre-release, 0 release, 1 post-release. */
  stage: -1 | 0 | 1;
  suffix: string;
}

function comparable(version: string): ComparableVersion | undefined {
  const match = version.trim().match(/^([A-Za-z]*)(\d+(?:\.\d+)*)([^+]*)(?:\+.*)?$/);
  if (!match) return undefined;
  const suffix = match[3]!.toLowerCase();
  const stage = suffix === "" ? 0
    : /^[-.]?post\.?\d*$/.test(suffix) ? 1
      : /^(?:-[0-9a-z.-]+|\.?(?:a|b|rc|alpha|beta|dev|pre)\.?\d*)$/.test(suffix) ? -1
        : undefined;
  if (stage === undefined) return undefined;
  const prefix = match[1]!.toLowerCase();
  return { prefix: prefix === "v" ? "" : prefix, numbers: match[2]!.split(".").map(Number), stage, suffix };
}

/** Orders two versions of the same scheme; `undefined` when they cannot be compared. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | undefined {
  const left = comparable(a);
  const right = comparable(b);
  if (!left || !right || left.prefix !== right.prefix) return undefined;
  const length = Math.max(left.numbers.length, right.numbers.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left.numbers[index] ?? 0) - (right.numbers[index] ?? 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  if (left.stage !== right.stage) return left.stage < right.stage ? -1 : 1;
  const order = left.suffix.localeCompare(right.suffix, "en", { numeric: true });
  return order === 0 ? 0 : order < 0 ? -1 : 1;
}

/** True when `version` is comparable with and older than `reference`. */
export function isOlderVersion(version: string | undefined, reference: string): boolean {
  return version !== undefined && compareVersions(version, reference) === -1;
}

/** Informational note for a version above the tested pin, or `undefined`. */
export function newerThanTestedNote(version: string | undefined, tested: string): string | undefined {
  return version !== undefined && compareVersions(version, tested) === 1
    ? `newer than tested ${tested}; not verified with oc-studio`
    : undefined;
}
