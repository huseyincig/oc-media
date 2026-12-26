#!/usr/bin/env node
// Splits an approved voiceover script into caption text and engine-only TTS text.
// Exit codes: 0 success, 1 content/bracket/leak failure, 2 usage/I-O/containment error.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, renameSync, rmSync, statSync, lstatSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { createResolver, defaultCmudictPath, isForeignWord, loadCmudict } from "./cmudict-tr.mjs";

const MAX_BYTES = 1024 * 1024;
const TONES = "yavaş yavas hızlı hizli duraklama notr nötr neseli neşeli heyecan uyari uyarı merak ozur özür uzgun üzgün kizgin kızgın fisilti fısıltı";
const STUDIO_TAGS = new Set(TONES.split(" "));
const NUMBERED_TAG = /^(?:hız|hiz|duraklama) \d+(?:[.,]\d+)?$/;
// Control, format (including bidi) and line separator characters.
const UNSAFE_CHAR = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const LINE_SEP_IN_TEXT = /[\v\f\u0085\u2028\u2029]/g;
const UNSAFE_IN_TEXT = /(?![\n\t])[\p{Cc}\p{Cf}]/gu;
// Imports only the normalizer's pronunciation module; seslen_tts could start a model download.
const PY_SCRIPT = [
  "import json",
  "import turkce_normalize.telaffuz as t",
  'd = getattr(t, "VARSAYILAN_SOZLUK", None) or getattr(t, "VARSAYILAN", None)',
  "print(json.dumps(list(d)))",
].join("\n");

const START = String.raw`(?<![\p{L}\p{M}\p{N}_])(?<![\p{L}\p{N}]['’])`;
const END = String.raw`(?![\p{L}\p{M}\p{N}_])`;
const PROTECTED = [
  String.raw`(?:https?:\/\/|www\.)\S+`,
  // Bounded repeats keep long dotted tokens from backtracking quadratically.
  String.raw`[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}`,
  String.raw`@[\p{L}\p{N}_.]+`,
  String.raw`(?<![\p{L}\p{N}.-])(?:[\p{L}\p{N}-]{1,63}\.){1,8}(?:com|net|org|io|ai|app|dev|tr)${END}(?:\/\S*)?`,
].join("|");
const VERSION = String.raw`${START}V(?<version>[1-9]\d*)${END}(?![.,]\d)`;
const CAMEL = String.raw`${START}(?<camel>\p{Lu}\p{Ll}+(?:\p{Lu}\p{Ll}+)+)${END}`;
// Stops before Turkish suffixes ('da, 'u) but skips English contractions.
const WORD = String.raw`${START}(?<word>\p{Lu}?\p{Ll}+)${END}(?!['’](?:s|t|re|ll|ve|d|m)${END})`;

class Failure extends Error {
  constructor(message, code = 2) {
    super(message);
    this.code = code;
  }
}

const workspace = realpathSync(process.cwd());

function contained(path) {
  const real = realpathSync(resolve(path));
  const rel = relative(workspace, real);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Failure(`Path is outside the workspace: ${path}`);
  return real;
}

/** `keepUnsafe` is for inputs that are validated or compared rather than copied to an output. */
function readInput(path, { keepUnsafe = false } = {}) {
  const real = contained(path);
  const stats = statSync(real);
  if (!stats.isFile() || stats.size > MAX_BYTES) throw new Failure(`Input must be a regular file of at most 1 MB: ${path}`);
  const text = readFileSync(real, "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return { stats, text: keepUnsafe ? text : text.replace(LINE_SEP_IN_TEXT, " ").replace(UNSAFE_IN_TEXT, "") };
}

function stripStudioTags(text, changes, warnings) {
  const lines = text.split("\n").flatMap((line) => {
    // Removed tags become NUL, which readInput guarantees is not in the text.
    const marked = line.replace(/\[([^[\]]*)\]/g, (match, name) => {
      const known = [name.toLowerCase(), name.toLocaleLowerCase("tr")].some((tag) => STUDIO_TAGS.has(tag) || NUMBERED_TAG.test(tag));
      if (!known) return match;
      changes.push({ rule: "studio-tag", from: `[${name}]`, to: "" });
      warnings.push(`Stripped studio tag [${name}]`);
      return "\0";
    });
    const tidy = marked
      .replace(/[^\S\n]+/g, " ")
      .replace(/(?: ?\0)+ ?/g, (run, at, all) => (/[.,!?;:…]/.test(all.charAt(at + run.length)) ? "" : " "))
      .trim();
    return !tidy && line.trim() ? [] : [tidy];
  });
  const result = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const bracket = result.match(/\[[^\]\n]*\]?|\]/);
  if (bracket) throw new Failure(`Unknown bracket content, nothing written: ${bracket[0]}`, 1);
  return `${result}\n`;
}

function loadMaps(paths, inputs) {
  const merged = new Map();
  for (const path of paths) {
    const { stats, text } = readInput(path, { keepUnsafe: true });
    inputs.push(stats);
    let map;
    try { map = JSON.parse(text); } catch { throw new Failure(`Invalid JSON in map: ${path}`, 1); }
    if (!map || typeof map !== "object" || Array.isArray(map)) throw new Failure(`Map must be a flat object: ${path}`, 1);
    for (const [key, value] of Object.entries(map)) {
      if (!key || typeof value !== "string" || !value.trim() || /[[\]]/.test(value) || UNSAFE_CHAR.test(value)) {
        throw new Failure(`Map value for "${key}" must be a non-empty single line without brackets or invisible characters: ${path}`, 1);
      }
      merged.set(key, value);
    }
  }
  return merged;
}

function dictionaryWords(python, warnings) {
  try {
    if (!python) throw new Error("--python was not given");
    const out = execFileSync(python, ["-I", "-c", PY_SCRIPT], { encoding: "utf8", timeout: 30_000, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    return new Set(JSON.parse(out).map((word) => word.toLowerCase()));
  } catch (error) {
    warnings.push(`CamelCase splitting skipped: ${String(error.message).trim().split("\n").at(-1)}`);
    return undefined;
  }
}

/** Only an explicit --cmudict is required to work; the managed cache is optional. */
function loadDictionary(flag, inputs, warnings) {
  const path = flag ?? (process.env.OC_STUDIO_CMUDICT_PATH || defaultCmudictPath());
  try {
    const { stats, entries } = loadCmudict(path);
    inputs.push(stats);
    return { path: realpathSync(path), entries };
  } catch (error) {
    if (flag !== undefined) throw new Failure(`Unusable --cmudict ${path}: ${error.message}`);
    if (error.code !== "ENOENT") warnings.push(`CMUdict skipped: ${error.message}`);
    return undefined;
  }
}

/** One pass over the caption, so protected and already replaced spans are never revisited. */
function speak(caption, { map, python, entries, changes, warnings, unresolved }) {
  const keys = [...map.keys()].sort((a, b) => b.length - a.length).map((key) => key.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
  const mapped = keys.length ? [`${START}(?<key>${keys.join("|")})${END}`] : [];
  const pattern = new RegExp([`(?<keep>${PROTECTED})`, ...mapped, VERSION, CAMEL, WORD].join("|"), "gu");
  const needsUpstream = [...caption.matchAll(pattern)].some(({ groups }) => groups.camel || (entries && groups.word && isForeignWord(groups.word)));
  // Without the upstream list there is no telling which words the normalizer owns, so both stages are skipped.
  const words = needsUpstream ? dictionaryWords(python, warnings) : undefined;
  const resolver = words && entries && createResolver({ entries, upstreamWords: words, map });
  return caption.replace(pattern, (match, ...rest) => {
    const { key, version, camel, word } = rest.at(-1);
    let rule;
    let to = match;
    if (key) {
      [rule, to] = ["map", map.get(key)];
    } else if (version) {
      if (Number(version) <= 5) [rule, to] = ["version", `versiyon ${version}`];
      else warnings.push(`Left ${match} unchanged; add a --map entry if it is a version`);
    } else if (camel && words && !words.has(camel.toLowerCase()) && !words.has(camel.toLocaleLowerCase("tr"))) {
      const found = resolver?.camel(camel) ?? { rule: "camelcase", to: camel.match(/\p{Lu}\p{Ll}+/gu).join(" ") };
      ({ rule, to } = found);
      if (found.unresolved) unresolved.add(camel);
    } else if (word && resolver) {
      const found = resolver.word(word);
      if (found?.unresolved) unresolved.add(word);
      else if (found && found.to !== word) [rule, to] = ["cmudict", found.to];
    }
    if (rule) changes.push({ rule, from: match, to });
    return to;
  });
}

function outputPath(path, inputs) {
  const target = join(contained(dirname(resolve(path))), basename(path));
  const stats = lstatSync(target, { throwIfNoEntry: false });
  if (stats?.isSymbolicLink()) throw new Failure(`Output must not be a symlink: ${path}`);
  if (stats && inputs.some((input) => input.dev === stats.dev && input.ino === stats.ino)) {
    throw new Failure(`Output would overwrite an input: ${path}`);
  }
  return target;
}

function writeAtomic(target, content) {
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, content, { flag: "wx" });
  try {
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}

function checkSrt(srtPath, captionPath) {
  // The SRT is read as is, so an invisible character in it still fails the comparison.
  const lines = readInput(srtPath, { keepUnsafe: true }).text.split("\n").map((line) => line.trim());
  const caption = readInput(captionPath).text;
  const timing = /^\d{2,}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2,}:\d{2}:\d{2},\d{3}/;
  if (!lines.some((line) => timing.test(line))) throw new Failure(`No SRT cues found: ${srtPath}`, 1);
  const spoken = lines.filter((line, i) => !timing.test(line) && !(/^\d+$/.test(line) && timing.test(lines[i + 1] ?? "")));
  const collapse = (text) => text.replace(/\s+/g, " ").trim();
  const actual = collapse(spoken.join(" "));
  const expected = collapse(caption);
  if (actual === expected) return { ok: true };
  let at = 0;
  while (actual[at] === expected[at]) at += 1;
  const excerpt = (text) => JSON.stringify(text.slice(Math.max(0, at - 30), at + 50));
  throw new Failure(`SRT differs from the caption at character ${at}\n  caption: ${excerpt(expected)}\n  srt:     ${excerpt(actual)}`, 1);
}

function main() {
  const string = { type: "string" };
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: string, map: { ...string, multiple: true }, python: string, cmudict: string, "check-srt": string, caption: string },
  });
  const usage = "Usage: <script.txt> --out <base> [--map <json>]... [--python <path>] [--cmudict <path>] | --check-srt <srt> --caption <txt>";
  if (values["check-srt"] !== undefined) {
    if (!values.caption || positionals.length || values.out || values.map || values.python || values.cmudict) throw new Failure(usage);
    return checkSrt(values["check-srt"], values.caption);
  }
  const { out } = values;
  if (positionals.length !== 1 || !out || /[\\/]$/.test(out) || values.caption) throw new Failure(usage);
  const script = readInput(positionals[0]);
  const inputs = [script.stats];
  const changes = [];
  const warnings = [];
  const map = loadMaps(values.map ?? [], inputs);
  const dictionary = loadDictionary(values.cmudict, inputs, warnings);
  const caption = stripStudioTags(script.text, changes, warnings);
  const unresolved = new Set();
  const tts = speak(caption, { map, python: values.python, entries: dictionary?.entries, changes, warnings, unresolved });
  const captionFile = `${out}.caption.txt`;
  const ttsFile = `${out}.tts.txt`;
  const targets = [outputPath(captionFile, inputs), outputPath(ttsFile, inputs)];
  writeAtomic(targets[0], caption);
  writeAtomic(targets[1], tts);
  const unresolvedTerms = [...unresolved].sort((a, b) => a.localeCompare(b, "tr"));
  return { captionFile, ttsFile, changes, warnings, unresolvedTerms, cmudict: dictionary?.path ?? null };
}

try {
  console.log(JSON.stringify(main()));
} catch (error) {
  console.error(error.message);
  process.exitCode = error instanceof Failure ? error.code : 2;
}
