import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionStore, WorkspacePathError, resolveSafeOutputPath, resolveWorkspacePath } from "../src/session-store";

const roots: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-store-reg-"));
  roots.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("session-store security and compatibility regressions", () => {
  it("rejects symlink escapes that cancel .. lexically, including dangling targets", () => {
    const base = makeTempDir(), root = path.join(base, "ws"), outside = path.join(base, "outside");
    mkdirSync(path.join(root, "dir"), { recursive: true });
    mkdirSync(path.join(outside, "deep"), { recursive: true });
    writeFileSync(path.join(outside, "secret.svg"), "<svg>outside</svg>");
    let supported = true;
    try {
      symlinkSync(path.join(outside, "deep"), path.join(root, "dir", "link1"), "dir");
      symlinkSync("link1/../secret.svg", path.join(root, "dir", "link2"));
      symlinkSync("link1/../missing.svg", path.join(root, "dir", "dangling"));
      symlinkSync("safe", path.join(root, "alias"), "dir");
    } catch { supported = false; }
    if (!supported) return;
    mkdirSync(path.join(root, "safe"), { recursive: true });
    writeFileSync(path.join(root, "safe", "ok.svg"), "<svg>ok</svg>");
    expect(() => resolveWorkspacePath(root, "dir/link2")).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, "dir/link2/secret.svg")).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, "dir/dangling")).toThrow(WorkspacePathError);
    expect(() => resolveWorkspacePath(root, "dir/dangling/file.svg")).toThrow(WorkspacePathError);
    expect(resolveWorkspacePath(root, "alias/ok.svg").absolutePath).toBe(path.join(realpathSync(root), "alias", "ok.svg"));
  });

  it("rejects Windows ADS, 8.3 short names, trailing dots/spaces and normalized .git on output paths", () => {
    const root = makeTempDir(), sessions = ".oc-inkscape/sessions";
    expect(() => resolveSafeOutputPath(root, sessions, "exports/file.svg:stream", { platform: "win32" })).toThrow(/alternate data stream/);
    expect(() => resolveSafeOutputPath(root, sessions, "exports/PROGRA~1.svg", { platform: "win32" })).toThrow(/8\.3/);
    expect(() => resolveSafeOutputPath(root, sessions, "exports/trailing.svg.", { platform: "win32" })).toThrow(/trailing dot or space/);
    expect(() => resolveSafeOutputPath(root, sessions, "exports/trailing.svg ", { platform: "win32" })).toThrow(/trailing dot or space/);
    expect(() => resolveSafeOutputPath(root, sessions, "exports/.git./config", { platform: "linux" })).toThrow(/\.git/);
    expect(() => resolveSafeOutputPath(root, sessions, "exports/.git./normal.svg", { platform: "linux" })).toThrow(/\.git/);
    expect(resolveSafeOutputPath(root, sessions, "exports/.github/normal.svg").relativePath).toContain("normal.svg");
  });

  it("sweeps stale temp files on construction and keeps immutable files owner-readable only", () => {
    const root = makeTempDir(), sessionsDir = path.join(root, ".oc-inkscape", "sessions");
    mkdirSync(path.join(sessionsDir, "nested"), { recursive: true });
    const staleFiles = [path.join(sessionsDir, ".stale.123.abcdef.tmp"), path.join(sessionsDir, "nested", ".other.456.tmp")];
    for (const file of staleFiles) writeFileSync(file, "partial");
    const old = new Date(Date.now() - 10 * 60_000);
    for (const file of staleFiles) utimesSync(file, old, old);
    const fresh = path.join(sessionsDir, ".live.789.tmp");
    writeFileSync(fresh, "live");
    writeFileSync(path.join(sessionsDir, "keep.txt"), "keep");
    const store = new SessionStore(root);
    expect(existsSync(staleFiles[0])).toBe(false);
    expect(existsSync(staleFiles[1])).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(path.join(sessionsDir, "keep.txt"))).toBe(true);
    const session = store.createSession({ id: "perm-1", svg: "<svg>v1</svg>" });
    store.writeWorkingCopy("perm-1", "<svg>v2</svg>");
    const snapshot = store.listSnapshots("perm-1")[0];
    if (process.platform !== "win32") {
      expect(statSync(session.originalPath).mode & 0o777).toBe(0o400);
      expect(statSync(snapshot.path).mode & 0o777).toBe(0o400);
    }
  });

  it("normalizes loaded savedPath to posix-relative form", () => {
    const root = makeTempDir(), store = new SessionStore(root);
    store.createSession({ id: "norm-1", svg: "<svg>v1</svg>" });
    const metaPath = path.join(root, ".oc-inkscape", "sessions", "norm-1", "session.json");
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    meta.savedPath = path.join("exports", "nested", "final.svg").split(path.sep).join("\\");
    writeFileSync(metaPath, JSON.stringify(meta));
    expect(store.getSession("norm-1").savedPath).toBe("exports/nested/final.svg");
  });

  it("does not mutate the active session from getSession or listSessions", () => {
    const root = makeTempDir(), store = new SessionStore(root);
    store.createSession({ id: "a", svg: "a-v1" });
    store.writeWorkingCopy("a", "a-v2");
    store.createSession({ id: "b", svg: "b-v1" });
    store.writeWorkingCopy("b", "b-v2");
    store.getSession("a");
    expect(readFileSync(store.listSnapshots()[0].path, "utf8")).toBe("b-v1");
    store.undo(1);
    expect(store.readWorkingCopy("b")).toBe("b-v1");
    expect(store.readWorkingCopy("a")).toBe("a-v2");

    const root2 = makeTempDir(), store2 = new SessionStore(root2);
    store2.createSession({ id: "z", svg: "z-v1" });
    store2.writeWorkingCopy("z", "z-v2");
    store2.createSession({ id: "a", svg: "a-v1" });
    store2.writeWorkingCopy("a", "a-v2");
    expect(store2.listSessions().map((session) => session.id)).toEqual(["a", "z"]);
    expect(readFileSync(store2.listSnapshots()[0].path, "utf8")).toBe("a-v1");
  });
});
