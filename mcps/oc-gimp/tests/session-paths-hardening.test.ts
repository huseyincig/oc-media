import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SessionStore, WorkspacePathError, resolveSafeOutputPath, resolveWorkspacePath,
} from "../src/session-store";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-gimp-path-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("session store hardening", () => {
  it("rejects symlink targets that traverse with .. and escape the workspace", () => {
    const base = makeTempDir("oc-gimp-link-");
    const root = path.join(base, "workspace");
    const outside = path.join(base, "outside");
    mkdirSync(root, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(path.join(outside, "secret.txt"), "secret");
    try {
      symlinkSync(path.join("..", "outside"), path.join(root, "escape"), "dir");
    } catch {
      return; // Windows without symlink privilege
    }
    expect(() => resolveWorkspacePath(root, "escape/secret.txt")).toThrow(WorkspacePathError);
    expect(() => resolveSafeOutputPath(root, path.join(root, ".oc-gimp", "sessions"), "escape/output.xcf", { overwrite: true }))
      .toThrow(WorkspacePathError);
  });

  it("canonicalizes symlinked workspace roots consistently across path helpers and sessions", () => {
    const base = makeTempDir("oc-gimp-symlink-root-");
    const realRoot = path.join(base, "real-workspace");
    const linkRoot = path.join(base, "workspace-link");
    mkdirSync(realRoot, { recursive: true });
    try {
      symlinkSync(realRoot, linkRoot, "dir");
    } catch {
      return; // Windows without symlink privilege
    }
    const canonicalRoot = realpathSync(realRoot);
    expect(realpathSync(linkRoot)).toBe(canonicalRoot);
    const resolved = resolveWorkspacePath(linkRoot, "previews/story.png");
    expect(resolved.absolutePath).toBe(path.join(canonicalRoot, "previews", "story.png"));
    expect(resolved.relativePath).toBe(path.join("previews", "story.png"));
    const safe = resolveSafeOutputPath(linkRoot, path.join(linkRoot, ".oc-gimp", "sessions"), "previews/story.png");
    expect(safe.absolutePath).toBe(path.join(canonicalRoot, "previews", "story.png"));
    expect(safe.relativePath).toBe(path.join("previews", "story.png"));
    expect(path.relative(canonicalRoot, safe.absolutePath)).toBe(path.join("previews", "story.png"));
    const store = new SessionStore(linkRoot);
    expect(store.workspaceRoot).toBe(canonicalRoot);
    expect(store.sessionsDir).toBe(path.join(canonicalRoot, ".oc-gimp", "sessions"));
    store.createSession({ id: "linked-1", title: "Linked", initialBuffer: Buffer.from("XCF") });
    const saved = store.save("linked-1", "previews/story.xcf");
    expect(saved.path).toBe(path.join(canonicalRoot, "previews", "story.xcf"));
    expect(path.relative(store.workspaceRoot, saved.path)).toBe(path.join("previews", "story.xcf"));
  });

  it("rejects Windows ADS colons and 8.3 short-name segments in output paths", () => {
    const root = makeTempDir("oc-gimp-ads-");
    const sessionsDir = path.join(root, ".oc-gimp", "sessions");
    expect(() => resolveSafeOutputPath(root, sessionsDir, "exports/report.xcf:ads", { overwrite: true }))
      .toThrow(/alternate data stream|colon/i);
    expect(() => resolveSafeOutputPath(root, sessionsDir, "PROGRA~1/report.xcf", { overwrite: true }))
      .toThrow(/8\.3|short-name/i);
    expect(resolveSafeOutputPath(root, sessionsDir, "exports/normal-report.xcf").relativePath)
      .toBe(path.join("exports", "normal-report.xcf"));
  });

  it("sweeps stale .tmp files on store init and keeps immutable originals/snapshots read-only 0400", () => {
    const root = makeTempDir("oc-gimp-temp-");
    const original = Buffer.from("XCF-original");
    const firstStore = new SessionStore(root);
    const session = firstStore.createSession({ id: "stale-1", title: "Stale", initialBuffer: original });
    const sessionDir = path.join(root, ".oc-gimp", "sessions", "stale-1");
    const stale = path.join(sessionDir, ".working.xcf.123.deadbeef.tmp");
    writeFileSync(stale, "stale");
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(stale, old, old);
    const fresh = path.join(sessionDir, ".working.xcf.456.fresh.tmp");
    writeFileSync(fresh, "live");
    const store = new SessionStore(root);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);

    const temp = path.join(sessionDir, "next.xcf");
    writeFileSync(temp, Buffer.from("XCF-v2"));
    store.commitWorkingFile("stale-1", temp, { label: "second" });
    const snapshot = store.listSnapshots("stale-1")[0];
    if (process.platform !== "win32") {
      expect(statSync(session.originalPath).mode & 0o777).toBe(0o400);
      expect(statSync(snapshot.path).mode & 0o777).toBe(0o400);
    }
    expect(readFileSync(session.originalPath)).toEqual(original);
  });

  it("removes activeSessionId side effects from getSession and listSessions", () => {
    const root = makeTempDir("oc-gimp-active-");
    const store = new SessionStore(root);
    const first = store.createSession({ id: "one", title: "One", initialBuffer: Buffer.from("XCF-1") });
    const second = store.createSession({ id: "two", title: "Two", initialBuffer: Buffer.from("XCF-2") });
    store.getSession(first.id);
    store.listSessions();
    // createSession("two") remains the active convenience session; reads must not switch it.
    expect(store.listSnapshots().map((snapshot) => snapshot.id)).toEqual([]);
    expect(store.listSnapshots(second.id)).toEqual([]);
  });
});
