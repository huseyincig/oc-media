import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inDataDir } from "../src/doctor/doctor-optional-tools.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
// @ts-expect-error untyped zero-dependency skill script
import * as cmu from "../skills/oc-voiceover-captions/scripts/cmudict-tr.mjs";

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), "../skills/oc-voiceover-captions/scripts");
const POSIX = process.platform !== "win32";

/** ARPAbet subset in cmudict.dict format, including words that collide with Turkish ones. */
const DICT = `;;; fixture
workflow W ER1 K F L OW2
sidebar S AY1 D B AA2 R
browser B R AW1 Z ER0
prompt P R AA1 M P T
feedback F IY1 D B AE2 K
dashboard D AE1 SH B AO2 R D
scroll S K R OW1 L
timeline T AY1 M L AY2 N
plugin P L AH1 G IH2 N
deploy D IH0 P L OY1
offline AO1 F L AY1 N
online AA1 N L AY1 N
update AH1 P D EY2 T
template T EH1 M P L AH0 T
server S ER1 V ER0
cloud K L AW1 D
slide S L AY1 D
backend B AE1 K EH2 N D
open OW1 P AH0 N
code K OW1 D
make M EY1 K
my M AY1
clip K L IH1 P
hyper HH AY1 P ER0
frames F R EY1 M Z
deep D IY1 P
seek S IY1 K
pitch P IH1 CH
peach P IY1 CH
pitching P IH1 CH IH0 NG
pitches P IH1 CH AH0 Z
pitcher P IH1 CH ER0
peaches P IY1 CH AH0 Z
front F R AH1 N T
end EH1 N D
pipe P AY1 P
line L AY1 N
auto AO1 T OW0
final F AY1 N AH0 L
model M AA1 D AH0 L
metal M EH1 T AH0 L
ideal AY0 D IY1 L
tablet T AE1 B L AH0 T
element EH1 L AH0 M AH0 N T
site S AY1 T
file F AY1 L
render R EH1 N D ER0
ali AA1 L IY0
ankara AE1 NG K ER0 AH0
can K AE1 N
van V AE1 N
var V AA1 R
son S AH1 N
kar K AA1 R
instagram IH1 N S T AH0 G R AE2 M
holding HH OW1 L D IH0 NG
doping D OW1 P IH0 NG
miting M AY1 T IH0 NG
brifing B R IH1 F IH0 NG
kamping K AE1 M P IH0 NG
reyting R EY1 T IH0 NG
reel R IY1 L
meth M EH1 TH
`;

const TURKISH = [
  "Final kurgusu yarın hazır.",
  "Bu model yeni bir tasarım sunuyor.",
  "Metal yüzeyde ideal ışık kullandık.",
  "Tablet ekranında her element net görünmeli.",
  "Yeni site yayında.",
  "Render biraz uzun sürdü.",
  "Ali'nin file çantası masada.",
  "Ankara'da çekim var.",
  "Can ile Van gezisine çıktık.",
  "Son kar görüntüsünü ekle.",
  "Instagram için dikey video hazırla.",
  "Holding yönetimi brifing istedi.",
  "Miting görüntüleri arşivde.",
  "Kamping alanında doping testi yok.",
  "Reyting raporu ve reel kurgusu tamam.",
  "Meth bağımlılığı kampanyasında dikkatli dil kullan.",
  "Cephe aydınlatması için ithal malzeme seçtik.",
  "İshal ilacı reklamında abartı olmasın.",
  "Koordinasyon toplantısı saat onda.",
  "Alkol ve sigara sahneleri çıkarıldı.",
  "Kooperatif logosunu sola hizala.",
  "Bu element ideal, o metal mat.",
];

const ENGLISH: Array<[string, string]> = [
  ["workflow'u", "vörkflov'u"],
  ["sidebar'da", "saydbar'da"],
  ["browser'dan", "brauzır'dan"],
  ["prompt'u", "prompt'u"],
  ["feedback", "fidbek"],
  ["dashboard", "deşbord"],
  ["scroll", "skrol"],
  ["timeline", "taymlayn"],
  ["plugin", "plagin"],
  ["deploy", "diploy"],
  ["offline", "oflayn"],
  ["online", "onlayn"],
  ["update", "apdeyt"],
  ["template", "templıt"],
  ["server", "sörvır"],
  ["cloud", "klaud"],
  ["slide", "slayd"],
  ["backend", "bekend"],
  ["OpenCode'da", "opın kod'da"],
  ["MakeMyClip", "meyk may klip"],
  ["HyperFrames", "haypır freymz"],
];

let root: string;
let dict: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "oc-cmudict-"));
  dict = join(root, "cmudict.dict");
  writeFileSync(dict, DICT);
  writeFileSync(join(root, "fake-python"), "#!/bin/sh\nprintf '%s' '[\"youtube\"]'\n");
  chmodSync(join(root, "fake-python"), 0o755);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

function prepare(text: string) {
  writeFileSync(join(root, "script.txt"), text);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: root, USERPROFILE: root, XDG_DATA_HOME: root, LOCALAPPDATA: root };
  delete env["OC_STUDIO_CMUDICT_PATH"];
  const args = [join(SCRIPTS, "prepare-tts-text.mjs"), "script.txt", "--out", "vo", "--cmudict", dict, "--python", join(root, "fake-python")];
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", env });
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout) as { unresolvedTerms: string[]; warnings: string[]; changes: unknown[] };
  return { report, tts: readFileSync(join(root, "vo.tts.txt"), "utf8"), caption: readFileSync(join(root, "vo.caption.txt"), "utf8") };
}

describe.runIf(POSIX)("CMUdict acceptance", () => {
  it.each(TURKISH)("leaves Turkish unchanged: %s", (sentence) => {
    const { report, tts } = prepare(sentence);
    expect(tts).toBe(`${sentence}\n`);
    expect(report.changes).toEqual([]);
    expect(report.unresolvedTerms).toEqual([]);
  });

  it.each(ENGLISH)("respells %s as %s", (input, expected) => {
    const { report, tts, caption } = prepare(input);
    expect(tts).toBe(`${expected}\n`);
    expect(caption).toBe(`${input}\n`);
    expect(report.unresolvedTerms).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  it("splits a CamelCase term with a blocked part and reports it", () => {
    const { report, tts } = prepare("DeepSeek");
    expect(tts).toBe("Deep Seek\n");
    expect(report.unresolvedTerms).toEqual(["DeepSeek"]);
  });

  it("keeps blocked and unknown words, reported once each in Turkish order", () => {
    const { report, tts } = prepare("pitch ve peach, pitch, zzyzx");
    expect(tts).toBe("pitch ve peach, pitch, zzyzx\n");
    expect(report.unresolvedTerms).toEqual(["peach", "pitch", "zzyzx"]);
  });

  it("blocks inflected forms of an obscene stem", () => {
    const text = "pitching, pitches, pitcher, peaches";
    const { report, tts } = prepare(text);
    expect(tts).toBe(`${text}\n`);
    expect(report.changes).toEqual([]);
    expect(report.unresolvedTerms).toEqual(["peaches", "pitcher", "pitches", "pitching"]);
  });

  it("leaves contractions, upstream words and protected spans alone", () => {
    const text = "don't workflow's YouTube https://x.io/sidebar @browser\n";
    expect(prepare(text).tts).toBe(text);
  });
});

describe("loadCmudict", () => {
  it("skips comments and variants, keeping the first pronunciation", () => {
    const path = join(root, "mini.dict");
    writeFileSync(path, ";;; head\r\nread R EH1 D # past\r\nread(2) R IY1 D\r\nlead(2) L EH1 D\r\n\r\n");
    const { entries, stats } = cmu.loadCmudict(path);
    expect([...entries]).toEqual([["read", ["R", "EH1", "D"]]]);
    expect(stats.isFile()).toBe(true);
  });

  it("rejects directories, oversized and empty files", () => {
    const big = join(root, "big.dict");
    writeFileSync(big, "a".repeat(8 * 1024 * 1024 + 1));
    const empty = join(root, "empty.dict");
    writeFileSync(empty, ";;; nothing\n");
    const dir = join(root, "dir.dict");
    mkdirSync(dir);
    for (const path of [big, empty, dir]) expect(() => cmu.loadCmudict(path), path).toThrow();
  });
});

describe("isForeignWord", () => {
  it.each(["workflow", "sidebar", "feedback", "scroll", "server", "Browser"])("accepts %s", (word) => {
    expect(cmu.isForeignWord(word)).toBe(true);
  });

  it.each(["final", "model", "metal", "ideal", "ithal", "cephe", "tablet", "Instagram", "reel", "meth", "doping", "çiçek", "wc", "constructor"])(
    "rejects %s",
    (word) => expect(cmu.isForeignWord(word)).toBe(false),
  );
});

describe("phonesToTurkish", () => {
  it.each([
    ["AA1 R T", "art", "art"],
    ["B AA1 K S", "box", "boks"],
    ["ER0 ER1 ER2", "x", "ırörör"],
    ["AH0 AH1 AH2", "x", "ıaa"],
    ["IY1 AH0 IY1 IH0 IY1", "x", "iyıiyii"],
    ["AW1 ER0 AW1", "x", "avırau"],
    ["OW1 T OW1", "x", "otov"],
    ["TH DH W V JH CH SH ZH", "x", "tdvvcçşj"],
    ["NG K NG G NG", "x", "nkngng"],
    ["UH1 UW1 HH Y Z OY1 EY1", "x", "uuhyzoyey"],
  ])("maps %s (%s) to %s", (phones, word, expected) => {
    expect(cmu.phonesToTurkish(phones.split(" "), word)).toBe(expected);
  });

  it("returns null for an unknown phone", () => {
    expect(cmu.phonesToTurkish(["K", "QQ"], "x")).toBeNull();
  });
});

describe("isBlockedTurkish", () => {
  it.each(["sik", "sikrıt", "dip sik", "piç", "bok", "göt", "am", "amcık", "yarak", "piçing", "piçız", "bokır", "amcıklar", "yaraklı"])(
    "blocks %s",
    (out) => expect(cmu.isBlockedTurkish(out)).toBe(true),
  );

  it.each(["amazon", "boks", "boksing", "götür", "müzik"])("allows %s", (out) => {
    expect(cmu.isBlockedTurkish(out)).toBe(false);
  });
});

describe("createResolver", () => {
  const resolver = (map = new Map<string, string>(), upstreamWords = new Set<string>()) =>
    cmu.createResolver({ entries: cmu.loadCmudict(dict).entries, upstreamWords, map });

  it("joins compound parts when the whole word is missing", () => {
    expect(resolver().word("frontend")).toEqual({ to: "frantend", unresolved: false });
    expect(resolver().word("pipeline")).toEqual({ to: "payplayn", unresolved: false });
  });

  it("falls back to a plain split when a part is a Turkish homograph", () => {
    expect(resolver().camel("AutoVan")).toEqual({ rule: "camelcase", to: "Auto Van", unresolved: true });
  });

  it("prefers map and upstream spellings for CamelCase parts", () => {
    expect(resolver(new Map([["Van", "ven"]])).camel("AutoVan")).toEqual({ rule: "cmudict", to: "otov ven", unresolved: false });
    expect(resolver(undefined, new Set(["van"])).camel("AutoVan")).toEqual({ rule: "cmudict", to: "otov Van", unresolved: false });
  });

  it("leaves upstream words to the normalizer", () => {
    expect(resolver(undefined, new Set(["workflow"])).word("workflow")).toBeUndefined();
  });
});

describe("defaultCmudictPath", () => {
  it.each<[NodeJS.Platform, NodeJS.ProcessEnv]>([
    ["linux", { HOME: "/home/u" }],
    ["linux", { HOME: "/home/u", XDG_DATA_HOME: "/elsewhere" }],
    ["darwin", { HOME: "/Users/u" }],
    ["win32", { USERPROFILE: "C:\\Users\\u", LOCALAPPDATA: "D:\\Local" }],
    ["win32", { UserProfile: "C:\\Users\\u", LocalAppData: "D:\\Local" }],
    ["win32", { USERPROFILE: "C:\\Users\\u" }],
    ["win32", { HOME: "C:\\Users\\h" }],
    ["linux", {}],
  ])("matches the doctor's inDataDir on %s with %j", (platform, env) => {
    const deps = createDoctorDeps({ platform, env });
    const expected = inDataDir(deps, "cache", "cmudict", "cmudict.dict");
    expect(cmu.defaultCmudictPath({ platform, env })).toBe(expected);
    expect(cmu.defaultCmudictPath({ platform, env, home: deps.homeDir })).toBe(expected);
    expect(expected).toContain("oc-studio");
  });
});
