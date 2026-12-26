import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

function run(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: work, encoding: "utf8" });
}

function prepare(text: string, ...extra: string[]) {
  const result = run(put("script.txt", text), "--out", "vo", ...extra);
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout) as {
    captionFile: string;
    ttsFile: string;
    changes: Array<{ rule: string; from: string; to: string }>;
    warnings: string[];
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

describe("oc-voiceover-captions/SKILL.md", () => {
  it("documents the Turkish TTS preparation, leak gate, licensing and disclosure contract", () => {
    const voiceover = readFileSync(join(dirname(SCRIPT), "..", "SKILL.md"), "utf8");
    for (const required of ["prepare-tts-text.mjs", "--check-srt", "-s nehir", "tr-TR-EmelNeural", "--denetimsiz", "CC BY-SA 4.0", "Listening check: NOT_RUN"]) {
      expect(voiceover).toContain(required);
    }
    expect(voiceover).toMatch(/ai[- ]generated|ai[- ]voice/i);
    expect(voiceover).not.toContain("vörkflov");
  });
});
