import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../skills/oc-voiceover-captions/scripts/prepare-tts-text.mjs",
);
const POSIX = process.platform !== "win32";

let root: string;
let work: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "oc-tts-text-"));
  work = join(root, "work");
  mkdirSync(work);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (name: string, content: string): string => {
  const path = join(work, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return name;
};
const read = (name: string): string => readFileSync(join(work, name), "utf8");
const written = (): boolean => existsSync(join(work, "vo.caption.txt")) || existsSync(join(work, "vo.tts.txt"));

/** Keeps a real managed cache on this machine out of every run. */
function run(...args: string[]) {
  return runWith({}, ...args);
}

function runWith(extra: NodeJS.ProcessEnv, ...args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: root, USERPROFILE: root, XDG_DATA_HOME: root, LOCALAPPDATA: root };
  delete env["OC_STUDIO_CMUDICT_PATH"];
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: work, encoding: "utf8", env: { ...env, ...extra } });
}

function prepare(text: string, ...extra: string[]) {
  const result = run(put("script.txt", text), "--out", "vo", ...extra);
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout) as {
    captionFile: string;
    ttsFile: string;
    changes: Array<{ rule: string; from: string; to: string }>;
    warnings: string[];
    unresolvedTerms: string[];
    cmudict: string | null;
  };
  return { report, caption: read("vo.caption.txt"), tts: read("vo.tts.txt") };
}

/** Stands in for the managed venv python; answers only the isolated `-I -c` query. */
function fakePython(words: string[]): string {
  put("fake-python", `#!/bin/sh\n[ "$1" = "-I" ] && [ "$2" = "-c" ] || exit 9\nprintf '%s' '${JSON.stringify(words)}'\n`);
  chmodSync(join(work, "fake-python"), 0o755);
  return join(work, "fake-python");
}

describe("prepare-tts-text", () => {
  it("separates the approved caption from the spoken text", () => {
    const map = put("brand/pronunciation.json", JSON.stringify({ workflow: "vörkflov" }));
    const { report, caption, tts } = prepare("Yeni workflow hazır.\r\n\r\nV2 yayında.\n", "--map", map);
    expect(caption).toBe("Yeni workflow hazır.\n\nV2 yayında.\n");
    expect(tts).toBe("Yeni vörkflov hazır.\n\nversiyon 2 yayında.\n");
    expect(report.captionFile).toBe("vo.caption.txt");
    expect(report.ttsFile).toBe("vo.tts.txt");
    expect(report.changes).toEqual([
      { rule: "map", from: "workflow", to: "vörkflov" },
      { rule: "version", from: "V2", to: "versiyon 2" },
    ]);
    expect(report.warnings).toEqual([]);
  });

  it("preserves Turkish suffixes on mapped words and versions", () => {
    const map = put("map.json", JSON.stringify({ OpenCode: "Opın Kod", un: "YANLIŞ" }));
    const { tts } = prepare("OpenCode'un V2'de, OpenCode’a da V5'ten geçtik.", "--map", map);
    expect(tts).toBe("Opın Kod'un versiyon 2'de, Opın Kod’a da versiyon 5'ten geçtik.\n");
  });

  it("strips known studio tags with one warning each and tidies spacing", () => {
    const { report, caption, tts } = prepare("[NEŞELI]  Merhaba [duraklama 1.5].\nNasılsın?");
    expect(caption).toBe("Merhaba.\nNasılsın?\n");
    expect(tts).toBe(caption);
    expect(report.warnings).toHaveLength(2);
    expect(report.warnings.join(" ")).toContain("[duraklama 1.5]");
  });

  it("accepts every known studio tag and drops tag-only lines", () => {
    const names = "yavaş yavas hızlı hizli duraklama notr nötr neseli neşeli heyecan uyari uyarı merak ozur özür uzgun üzgün kizgin kızgın fisilti fısıltı";
    const tags = [...names.split(" "), "hız 1,2", "hiz 2", "duraklama 3", "HIZLI", "YAVAŞ"].map((tag) => `[${tag}]`);
    const { report, caption } = prepare(`Bir\n${tags.join(" ")}\nİki`);
    expect(caption).toBe("Bir\nİki\n");
    expect(report.warnings).toHaveLength(tags.length);
  });

  it.each(["Alıntı [sic] burada.", "Açık [ kaldı.", "[[notr]] iç içe", "[hız] sayısız"])(
    "rejects unknown bracket content without writing files: %s",
    (text) => {
      const result = run(put("script.txt", text), "--out", "vo");
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/bracket/i);
      expect(written()).toBe(false);
    },
  );

  it("never re-normalizes what turkce_normalize already handles", () => {
    const text = "%25 indirim, 1.500 TL, 01.03.2026 14:30, 0532 123 45 67, TBMM API, v0.2.1 ve V2.1.\n";
    const { report, caption, tts } = prepare(text);
    expect(tts).toBe(text);
    expect(caption).toBe(text);
    expect(report.changes).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  it.runIf(POSIX)("splits CamelCase only for words outside the upstream dictionary", () => {
    const python = fakePython(["youtube", "github", "api"]);
    const { report, tts } = prepare("YouTube'da GitHub ve OpenCode'un.", "--python", python);
    expect(tts).toBe("YouTube'da GitHub ve Open Code'un.\n");
    expect(report.changes).toEqual([{ rule: "camelcase", from: "OpenCode", to: "Open Code" }]);
    expect(report.warnings).toEqual([]);
  });

  const python3 = spawnSync("python3", ["--version"]).status === 0;

  it.runIf(POSIX && python3).each(["VARSAYILAN_SOZLUK", "VARSAYILAN"])(
    "reads the upstream dictionary exported as %s",
    (name) => {
      const venv = join(work, "venv");
      expect(spawnSync("python3", ["-m", "venv", "--without-pip", venv]).status).toBe(0);
      const python = join(venv, "bin", "python");
      const site = spawnSync(python, ["-c", "import sysconfig; print(sysconfig.get_paths()['purelib'])"], { encoding: "utf8" });
      const pkg = join(site.stdout.trim(), "turkce_normalize");
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, "__init__.py"), "");
      writeFileSync(join(pkg, "telaffuz.py"), `${name} = {"youtube": "yutub"}\n`);
      const { report, tts } = prepare("YouTube OpenCode", "--python", python);
      expect(tts).toBe("YouTube Open Code\n");
      expect(report.warnings).toEqual([]);
    },
  );

  it.runIf(POSIX)("has no false positives on look-alike names, URLs, emails and handles", () => {
    const text = "V8 motor, Volvo V60, iPhone, ChatGPT, macOS, https://x.com/OpenCode @OpenCode info@OpenCode.com OpenCode.ai\n";
    const map = put("map.json", JSON.stringify({ OpenCode: "Opın Kod" }));
    const { report, tts } = prepare(text, "--map", map, "--python", fakePython([]));
    expect(tts).toBe(text);
    expect(report.changes).toEqual([]);
    expect(report.warnings).toHaveLength(2);
    expect(report.warnings.join(" ")).toMatch(/V8.*V60/);
  });

  it("scans a long dotted token in linear time", () => {
    const text = "a.".repeat(100_000);
    const started = performance.now();
    const { tts } = prepare(text);
    // Generous for loaded CI and Node startup; quadratic backtracking takes far longer.
    expect(performance.now() - started).toBeLessThan(2000);
    expect(tts).toBe(`${text}\n`);
  });

  it("removes bidi and other invisible characters from the script", () => {
    const { caption, tts } = prepare("Mer\u202Ehaba\u2066 dün\u200Bya\u009B.\u2028\n\tSon\u0000.\r\n");
    expect(caption).toBe("Merhaba dünya.\nSon.\n");
    expect(tts).toBe(caption);
  });

  it("turns line and page separators into spaces instead of fusing words", () => {
    const { caption, tts } = prepare("Merhaba\u2028Dünya\u2029Yeni\vSatır\fSon\u0085Kelime");
    expect(caption).toBe("Merhaba Dünya Yeni Satır Son Kelime\n");
    expect(tts).toBe(caption);
    const invisible = prepare("Mer\u202Eha\u2066ba\u200B dün\u009Bya\u0000.");
    expect(invisible.caption).toBe("Merhaba dünya.\n");
    expect(invisible.tts).toBe(invisible.caption);
  });

  it.each(["\u202E", "\\u202e", "\\u2066", "\\u0000", "\\t"])("rejects an invisible character in a map value: %j", (char) => {
    const map = put("map.json", `{"a": "x${char}y"}`);
    const result = run(put("script.txt", "a"), "--out", "vo", "--map", map);
    expect(result.status).toBe(1);
    expect(written()).toBe(false);
  });

  it("still fails an SRT that carries an invisible character", () => {
    put("vo.caption.txt", "Merhaba.\n");
    put("vo.srt", "1\n00:00:00,000 --> 00:00:01,000\nMer\u202Ehaba.\n");
    expect(run("--check-srt", "vo.srt", "--caption", "vo.caption.txt").status).toBe(1);
  });

  it("scans a long run of spaces in linear time", () => {
    const script = put("script.txt", `a${" ".repeat(200_000)}b`);
    const started = performance.now();
    const result = run(script, "--out", "vo");
    expect(performance.now() - started).toBeLessThan(2000);
    expect(result.status, result.stderr).toBe(0);
    expect(read("vo.caption.txt")).toBe("a b\n");
  });

  it("keeps punctuation spacing around adjacent and stacked tags", () => {
    const { caption } = prepare("Bir[notr]iki [notr] , üç [notr] [neseli]. Dört [notr][neseli] beş");
    expect(caption).toBe("Bir iki, üç. Dört beş\n");
  });

  it("lets later maps win, prefers longer keys and respects token boundaries", () => {
    const brand = put("brand/pronunciation.json", JSON.stringify({ OpenCode: "marka", "OpenCode Studio": "Opın Kod Stüdyo", Kod: "YANLIŞ" }));
    const project = put("projects/a/pronunciation.json", JSON.stringify({ OpenCode: "Kod" }));
    const { tts } = prepare("OpenCode Studio, OpenCode, OpenCodeX, opencode", "--map", brand, "--map", project);
    expect(tts).toBe("Opın Kod Stüdyo, Kod, OpenCodeX, opencode\n");
  });

  it.each(['["a"]', "{", '{"a": 1}', '{"a": ""}', '{"a": "x\\ny"}', '{"a": "[notr]"}'])(
    "rejects an invalid map: %s",
    (json) => {
      const result = run(put("script.txt", "a"), "--out", "vo", "--map", put("map.json", json));
      expect(result.status).toBe(1);
      expect(written()).toBe(false);
    },
  );

  it.each([[[]], [["--python", "./missing-python"]]])("warns and continues without a usable python %j", (extra) => {
    const { report, tts } = prepare("OpenCode hazır.", ...extra);
    expect(tts).toBe("OpenCode hazır.\n");
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/CamelCase/);
  });

  it("rejects paths outside the workspace", () => {
    writeFileSync(join(root, "secret.txt"), "gizli");
    put("script.txt", "Merhaba");
    for (const args of [
      ["../secret.txt", "--out", "vo"],
      ["script.txt", "--out", "../vo"],
      ["script.txt", "--out", "vo", "--map", "../secret.txt"],
      ["--check-srt", "../secret.txt", "--caption", "script.txt"],
      ["--check-srt", "script.txt", "--caption", "../secret.txt"],
    ]) {
      expect(run(...args).status, args.join(" ")).toBe(2);
    }
    expect(existsSync(join(root, "vo.tts.txt"))).toBe(false);
    expect(written()).toBe(false);
  });

  it.runIf(POSIX)("rejects symlinks that escape the workspace", () => {
    writeFileSync(join(root, "secret.txt"), "gizli");
    put("script.txt", "Merhaba");
    symlinkSync(join(root, "secret.txt"), join(work, "in.txt"));
    symlinkSync(root, join(work, "out-dir"));
    symlinkSync(join(root, "leak.txt"), join(work, "vo.tts.txt"));
    expect(run("in.txt", "--out", "safe").status).toBe(2);
    expect(run("script.txt", "--out", "out-dir/vo").status).toBe(2);
    expect(run("script.txt", "--out", "vo").status).toBe(2);
    expect(existsSync(join(root, "leak.txt"))).toBe(false);
    expect(existsSync(join(root, "vo.tts.txt"))).toBe(false);
  });

  it("refuses to overwrite an input", () => {
    put("vo.caption.txt", "Merhaba");
    expect(run("vo.caption.txt", "--out", "vo").status).toBe(2);
    put("script.txt", "Merhaba");
    linkSync(join(work, "script.txt"), join(work, "hard.tts.txt"));
    expect(run("script.txt", "--out", "hard").status).toBe(2);
    expect(read("vo.caption.txt")).toBe("Merhaba");
    expect(read("script.txt")).toBe("Merhaba");
  });

  it("rejects usage errors, missing files and oversized input", () => {
    put("script.txt", "Merhaba");
    put("big.txt", "a".repeat(1024 * 1024 + 1));
    for (const args of [
      [],
      ["script.txt"],
      ["script.txt", "--out"],
      ["script.txt", "--out", "vo", "--bogus", "x"],
      ["missing.txt", "--out", "vo"],
      ["big.txt", "--out", "vo"],
      ["--check-srt", "script.txt"],
    ]) {
      expect(run(...args).status, args.join(" ")).toBe(2);
    }
    expect(written()).toBe(false);
  });

  it("accepts an SRT whose split cues match the caption exactly", () => {
    put("vo.caption.txt", "OpenCode ile yıl\n2026 başladı.\n");
    put("vo.srt", "\uFEFF1\r\n00:00:00,000 --> 00:00:01,000\r\nOpenCode ile\r\nyıl\r\n\r\n2\r\n00:00:01,100 --> 00:00:02,000\r\n2026\r\n\r\n3\r\n00:00:02,100 --> 00:00:03,000\r\nbaşladı.\r\n");
    const result = run("--check-srt", "vo.srt", "--caption", "vo.caption.txt");
    expect(result.status, result.stderr).toBe(0);
  });

  it("fails when spoken spelling leaks into the SRT", () => {
    put("vo.caption.txt", "OpenCode hazır.\n");
    put("vo.srt", "1\n00:00:00,000 --> 00:00:01,000\nOpın Kod hazır.\n");
    const result = run("--check-srt", "vo.srt", "--caption", "vo.caption.txt");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Opın Kod");
    expect(result.stderr).toContain("OpenCode");
  });
});

describe("prepare-tts-text with CMUdict", () => {
  const DICT = "workflow W ER1 K F L OW2\nopen OW1 P AH0 N\ncode K OW1 D\n";
  const cached = (): string => join(root, ".local", "share", "oc-studio", "cache", "cmudict", "cmudict.dict");
  const putCache = (content: string): void => {
    mkdirSync(dirname(cached()), { recursive: true });
    writeFileSync(cached(), content);
  };

  it("reports no dictionary without warning when the cache is absent", () => {
    const { report, tts } = prepare("Yeni workflow hazır.");
    expect(tts).toBe("Yeni workflow hazır.\n");
    expect(report.cmudict).toBeNull();
    expect(report.unresolvedTerms).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  it.runIf(POSIX)("discovers the managed cache", () => {
    putCache(DICT);
    const { report, tts } = prepare("Yeni workflow'u aç.", "--python", fakePython([]));
    expect(tts).toBe("Yeni vörkflov'u aç.\n");
    expect(report.cmudict).toBe(realpathSync(cached()));
    expect(report.changes).toEqual([{ rule: "cmudict", from: "workflow", to: "vörkflov" }]);
  });

  it.runIf(POSIX)("prefers --cmudict over the environment variable over the cache", () => {
    putCache("workflow K OW1 D\n");
    put("env.dict", "workflow M EY1 K\n");
    put("flag.dict", DICT);
    put("script.txt", "workflow");
    const env = { OC_STUDIO_CMUDICT_PATH: join(work, "env.dict") };
    const args = ["script.txt", "--out", "vo", "--python", fakePython([])];
    expect(runWith(env, ...args).status).toBe(0);
    expect(read("vo.tts.txt")).toBe("meyk\n");
    expect(runWith(env, ...args, "--cmudict", "flag.dict").status).toBe(0);
    expect(read("vo.tts.txt")).toBe("vörkflov\n");
  });

  it.runIf(POSIX)("keeps map and version rules ahead of the dictionary", () => {
    put("d.dict", DICT);
    const map = put("map.json", JSON.stringify({ workflow: "iş akışı" }));
    const { tts } = prepare("workflow V2", "--map", map, "--cmudict", "d.dict", "--python", fakePython([]));
    expect(tts).toBe("iş akışı versiyon 2\n");
  });

  it.each([[[]], [["--python", "./missing-python"]]])("skips both stages with one warning without python %j", (extra) => {
    put("d.dict", DICT);
    const { report, tts } = prepare("OpenCode workflow", "--cmudict", "d.dict", ...extra);
    expect(tts).toBe("OpenCode workflow\n");
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/CamelCase/);
    expect(report.changes).toEqual([]);
  });

  it.each(["missing.dict", "empty.dict", "."])("exits 2 for an unusable explicit --cmudict: %s", (path) => {
    put("empty.dict", "");
    const result = run(put("script.txt", "Merhaba"), "--out", "vo", "--cmudict", path);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/cmudict/i);
    expect(written()).toBe(false);
  });

  it("warns and continues when a discovered dictionary is unusable", () => {
    putCache("");
    const { report } = prepare("Merhaba");
    expect(report.cmudict).toBeNull();
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/CMUdict/);
  });

  it("never overwrites the dictionary", () => {
    put("vo.tts.txt", DICT);
    put("script.txt", "Merhaba");
    expect(run("script.txt", "--out", "vo", "--cmudict", "vo.tts.txt").status).toBe(2);
    linkSync(join(work, "vo.tts.txt"), join(work, "hard.caption.txt"));
    expect(runWith({ OC_STUDIO_CMUDICT_PATH: join(work, "vo.tts.txt") }, "script.txt", "--out", "hard").status).toBe(2);
    expect(read("vo.tts.txt")).toBe(DICT);
  });

  it("does not accept --cmudict with --check-srt", () => {
    put("vo.caption.txt", "a");
    expect(run("--check-srt", "vo.caption.txt", "--caption", "vo.caption.txt", "--cmudict", "x").status).toBe(2);
  });
});

describe("oc-voiceover-captions/SKILL.md", () => {
  it("documents the Turkish TTS preparation, leak gate, licensing and disclosure contract", () => {
    const voiceover = readFileSync(join(dirname(SCRIPT), "..", "SKILL.md"), "utf8");
    for (const required of ["prepare-tts-text.mjs", "--check-srt", "-s nehir", "tr-TR-EmelNeural", "--denetimsiz", "CC BY-SA 4.0", "Listening check: NOT_RUN"]) {
      expect(voiceover).toContain(required);
    }
    expect(voiceover).toMatch(/ai[- ]generated|ai[- ]voice/i);
    expect(voiceover).not.toContain("vörkflov");
    expect(voiceover).toMatch(/single confidential client or brand codename[\s\S]{0,200}user approval[\s\S]{0,100}third-party/);
  });

  it("asks once to add a missing OCR language pack", () => {
    const guardian = readFileSync(join(dirname(SCRIPT), "../../oc-brand-guardian-qa/SKILL.md"), "utf8");
    expect(guardian).toMatch(/one approval[\s\S]{0,100}`productionLanguages`[\s\S]{0,150}`targets: \["tesseract"\]`[\s\S]{0,50}`oc_doctor_apply`/);
  });
});
