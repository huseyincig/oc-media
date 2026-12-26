// Offline English-to-Turkish respelling from a local CMUdict file, for TTS input only.
// Deliberately conservative: a missed English word is harmless, a respelled Turkish word is not.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

const MAX_BYTES = 8 * 1024 * 1024;

/** Mirrors inDataDir() in src/doctor/doctor-optional-tools.ts, including its default home. */
export function defaultCmudictPath({ platform = process.platform, env = process.env, home } = {}) {
  const windows = platform === "win32";
  const fallback = home ?? ((windows && env.USERPROFILE?.trim()) || env.HOME?.trim() || homedir());
  const api = (base) => (/^[A-Za-z]:[\\/]/.test(base) || base.startsWith("\\\\") ? win32 : posix);
  const tail = ["oc-studio", "cache", "cmudict", "cmudict.dict"];
  if (!windows) return api(fallback).join(fallback, ".local", "share", ...tail);
  // Windows environment names are case-insensitive.
  const value = (name) => (env[name] ?? Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1])?.trim();
  const profile = value("USERPROFILE") || fallback;
  const local = value("LOCALAPPDATA") || api(profile).join(profile, "AppData", "Local");
  return api(local).join(local, ...tail);
}

export function loadCmudict(filePath) {
  const stats = statSync(filePath);
  if (!stats.isFile() || stats.size > MAX_BYTES) throw new Error("not a regular file of at most 8 MB");
  const entries = new Map();
  for (const line of readFileSync(filePath, "utf8").split("\n")) {
    if (line.startsWith(";;;")) continue;
    const [word, ...phones] = line.replace(/#.*/, "").trim().split(/\s+/);
    // "word(2)" lines are alternates; the first pronunciation wins.
    if (phones.length && !/\(\d+\)$/.test(word) && !entries.has(word)) entries.set(word, phones);
  }
  if (!entries.size) throw new Error("no pronunciations found");
  return { stats, entries };
}

const TURKISH_LETTER = /[çğıöşüâîû]/;
const LOANWORDS = new Set("holding doping miting brifing kamping reyting reel meth".split(" "));
// Always foreign; a non-empty value lists the parts to try when the compound itself is missing.
const ENGLISH_TERMS = new Map(Object.entries({
  sidebar: "side bar", timeline: "time line", plugin: "plug in", workflow: "work flow",
  dashboard: "dash board", storyboard: "story board", pipeline: "pipe line", backend: "back end",
  frontend: "front end", online: "on line", offline: "off line", deploy: "", update: "",
  upgrade: "", release: "", template: "", slide: "", cloud: "", server: "",
}));
const SIGNAL = /[qwx]|ch|ck|igh|^(?:sh|th|ph|kn)|(?:sh|th|ph|mpt|tion|sion|een|oop|ll|ss|ff|zz|tt|gg|dd)$|oo(?:[kdtmn]|st|ls?$)|ee[dkptlm]|..ing$/;

export function isForeignWord(raw) {
  // Turkish casing turns "I" into "ı", so names such as "Instagram" stay untouched.
  if (TURKISH_LETTER.test(raw.toLocaleLowerCase("tr"))) return false;
  const word = raw.toLowerCase();
  if (LOANWORDS.has(word)) return false;
  return ENGLISH_TERMS.has(word) || (word.length >= 4 && SIGNAL.test(word));
}

const PLAIN = {
  AE: "e", AY: "ay", B: "b", CH: "ç", D: "d", DH: "d", EH: "e", EY: "ey", F: "f", G: "g", HH: "h",
  IH: "i", JH: "c", K: "k", L: "l", M: "m", N: "n", OY: "oy", P: "p", R: "r", S: "s", SH: "ş",
  T: "t", TH: "t", UH: "u", UW: "u", V: "v", W: "v", Y: "y", Z: "z", ZH: "j", AO: "o",
};
const BY_CONTEXT = {
  AA: ({ spelling, next }) => (spelling.includes("o") && next !== "R" ? "o" : "a"),
  AH: ({ stress }) => (stress === "0" ? "ı" : "a"),
  AW: ({ beforeVowel }) => (beforeVowel ? "av" : "au"),
  ER: ({ stress }) => (stress === "0" ? "ır" : "ör"),
  IY: ({ beforeVowel }) => (beforeVowel ? "iy" : "i"),
  NG: ({ next }) => (next === "K" || next === "G" ? "n" : "ng"),
  OW: ({ next }) => (next ? "o" : "ov"),
};

/** ARPAbet to Turkish orthography; null for a phone outside the 39-phone set. */
export function phonesToTurkish(phones, word) {
  const spelling = word.toLowerCase();
  let out = "";
  for (const [index, phone] of phones.entries()) {
    const stress = /\d$/.exec(phone)?.[0];
    const base = stress ? phone.slice(0, -1) : phone;
    const next = phones[index + 1];
    const beforeVowel = /^[AEIOU]/.test(next ?? "");
    if (Object.hasOwn(BY_CONTEXT, base)) out += BY_CONTEXT[base]({ spelling, stress, next, beforeVowel });
    else if (Object.hasOwn(PLAIN, base)) out += PLAIN[base];
    else return null;
  }
  return out;
}

// Stems also catch inflections; "boks" (boxing) is an ordinary word.
const OBSCENE_STEM = /^(?:sik|piç|bok(?!s)|amcık|yarak)/;
// Too short to match as prefixes without catching words such as "amazon" or "götür".
const OBSCENE_EXACT = new Set(["am", "göt"]);

export function isBlockedTurkish(out) {
  return out.split(/\s+/).some((part) => OBSCENE_STEM.test(part) || OBSCENE_EXACT.has(part));
}

// CamelCase parts that could equally be Turkish words, as in a product name mixing both languages.
const HOMOGRAPHS = new Set(`var son bal kar can ben sen bir gel git kal kol sol yol yok tek ses dil bar fan
far hat kat kil kin kit kot mal mat mil mor net not pan pas pay pil pin pot ram ray rol rot sal san sap
sat say sel set sil sim sin sis soy sur tab tam tan tar tas tat tay tel ten ter tip ton top tor tur tut
van ver yan yar yas yat yay yaz yel yem yen yer yet zam zar zat zil zor`.split(/\s+/));

export function createResolver({ entries, upstreamWords, map }) {
  const upstream = (word) => upstreamWords.has(word.toLowerCase()) || upstreamWords.has(word.toLocaleLowerCase("tr"));

  function pronounce(word) {
    const lower = word.toLowerCase();
    let phones = entries.get(lower);
    if (!phones) {
      const parts = (ENGLISH_TERMS.get(lower) || "").split(" ").map((part) => entries.get(part));
      if (parts.some((part) => !part)) return null;
      phones = parts.flat();
    }
    const out = phonesToTurkish(phones, lower);
    return out && !isBlockedTurkish(out) ? out : null;
  }

  return {
    /** undefined when the word is not ours to respell. */
    word(raw) {
      if (upstream(raw) || !isForeignWord(raw)) return undefined;
      const out = pronounce(raw);
      if (!out) return { to: raw, unresolved: true };
      return { to: out === raw.toLowerCase() ? raw : out, unresolved: false };
    },
    /** All parts resolve, or the term is only split and reported. */
    camel(raw) {
      const parts = raw.match(/\p{Lu}\p{Ll}+/gu);
      const spoken = parts.map((part) => {
        if (map.has(part)) return map.get(part);
        if (upstream(part)) return part;
        return HOMOGRAPHS.has(part.toLowerCase()) ? null : pronounce(part);
      });
      const split = parts.join(" ");
      const unresolved = spoken.some((part) => !part);
      const to = unresolved ? split : spoken.join(" ");
      return { rule: to === split ? "camelcase" : "cmudict", to, unresolved };
    },
  };
}
