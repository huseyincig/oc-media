import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { createAfterExecuteHook, createBeforeExecuteHook } from "../src/delegation.js";
import type { BeforeExecuteEventLike, DelegationContextLike } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import { OcStudioRpc } from "../src/rpc.js";
import type { ToolSurfaceInfo, ToolSurfaceUpdatedEvent, WorkerUpdatedEvent } from "../src/rpc.js";
import { createServerHandlers } from "../src/server-handlers.js";
import { createToolSurfaceManager, isLoopbackUrl } from "../src/tool-surfaces.js";
import { binaryExtraDirs, withClipNoOpenEnv } from "../src/tool-surfaces-clip.js";
import type { ToolSurfaceChildLike, ToolSurfaceExec, ToolSurfaceExecResult } from "../src/tool-surfaces.js";
import type { ModelInfoLike } from "../src/variants.js";
import {
  MAX_ACTIVITY_ENTRIES,
  MAX_WORKER_HISTORY_ENTRIES,
} from "../src/worker-activity.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-studio-surfaces-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  killed: string[] = [];
  stdout = new EventEmitter();
  kill(signal?: NodeJS.Signals | number): boolean {
    this.killed.push(String(signal));
    this.exitCode = 0;
    this.emit("exit", 0);
    return true;
  }
}

class StubbornChild extends FakeChild {
  override kill(signal?: NodeJS.Signals | number): boolean {
    this.killed.push(String(signal));
    if (signal === "SIGKILL") {
      this.exitCode = 0;
      this.emit("exit", 0);
    }
    return true;
  }
}

const flushAsync = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function okResult(stdout: string): ToolSurfaceExecResult {
  return { ok: true, status: 0, stdout, stderr: "" };
}

function writeComposition(...segments: string[]): string {
  const dir = join(...segments);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hyperframes.json"), "{}");
  return dir;
}

function hyperframesManager(workspaceDir: string, exec: ToolSurfaceExec) {
  return createToolSurfaceManager({
    workspaceDir,
    exec,
    findOnPath: async (command) => (command === "hyperframes" ? "/usr/bin/hyperframes" : undefined),
    env: { PATH: "/usr/bin" },
  });
}

describe("managed npm binary discovery", () => {
  it("includes the managed oc-studio npm bin directory for POSIX and Windows clip discovery", () => {
    expect(binaryExtraDirs("linux")).toContain(
      join(homedir(), ".local", "share", "oc-studio", "npm", "bin"),
    );
    const previous = process.env.LOCALAPPDATA;
    try {
      process.env.LOCALAPPDATA = "";
      expect(binaryExtraDirs("win32")).toContain(
        join(homedir(), "AppData", "Local", "oc-studio", "npm"),
      );
      process.env.LOCALAPPDATA = "C:\\Users\\Alice\\AppData\\Local";
      expect(binaryExtraDirs("win32")).toContain(
        "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\npm",
      );
    } finally {
      if (previous === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = previous;
    }
  });
});

describe("HyperFrames scoping and probe safety", () => {
  it("never executes a workspace-local CLI from the passive probe", async () => {
    const workspace = makeTempDir();
    const calls: string[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async (file) => {
        calls.push(file);
        return okResult("{}");
      },
      findOnPath: async (command) => (command === "npx" ? "/usr/bin/npx" : undefined),
      existsSync: (path) => path.includes("node_modules"),
      env: { PATH: "/usr/bin" },
    });
    const surfaces = await manager.getCachedSurfaces({ sessionID: "s1", workspaceDir: workspace });
    await manager.list({ sessionID: "s1", workspaceDir: workspace });
    expect(surfaces.find((surface) => surface.id === "hyperframes")?.status).toBe("unavailable");
    expect(calls).toEqual([]);
  });

  it("ignores a workspace-local CLI on launch, stop and context reads", async () => {
    const workspace = makeTempDir();
    const local = join(workspace, "node_modules", ".bin", "hyperframes");
    mkdirSync(join(workspace, "node_modules", ".bin"), { recursive: true });
    writeFileSync(local, "#!/bin/sh\n");
    for (const onPath of [undefined, local, "node_modules/.bin/hyperframes"]) {
      const calls: string[] = [];
      const manager = createToolSurfaceManager({
        workspaceDir: workspace,
        exec: async (file) => {
          calls.push(file);
          return okResult("{}");
        },
        findOnPath: async (command) => {
          if (command === "npx") return "/usr/bin/npx";
          return command === "hyperframes" ? onPath : undefined;
        },
        env: { PATH: "/usr/bin" },
      });
      const call = { sessionID: "s1", toolId: "hyperframes", workspaceDir: workspace } as const;
      const missing = { ok: false, error: "HyperFrames CLI is not installed." };
      expect(await manager.launch(call)).toMatchObject(missing);
      expect(await manager.stop(call)).toMatchObject(missing);
      expect(await manager.readContext(call)).toMatchObject(missing);
      await manager.dispose();
      expect(calls).toEqual([]);
    }
  });

  it("caches idle available/unavailable snapshots across consecutive getCachedSurfaces calls", async () => {
    const workspace = writeComposition(makeTempDir());
    let hyperframesProbes = 0;
    let clipProbes = 0;
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      platform: "win32",
      exec: async (file, args) => {
        if (file.includes("hyperframes") && args.includes("--list")) {
          hyperframesProbes += 1;
          return okResult("[]");
        }
        if (file.includes("clip") && args.includes("--help")) {
          clipProbes += 1;
          return okResult("MakeMyClip Editor CLI");
        }
        return okResult("");
      },
      findOnPath: async (command) => {
        if (command === "hyperframes") return "C:\\tools\\hyperframes.cmd";
        if (command === "clip.cmd") return "C:\\tools\\clip.cmd";
        return undefined;
      },
      env: { PATH: "C:\\tools" },
    });
    const first = await manager.getCachedSurfaces({ sessionID: "s1", workspaceDir: workspace });
    const second = await manager.getCachedSurfaces({ sessionID: "s1", workspaceDir: workspace });
    expect(first.find((s) => s.id === "hyperframes")?.status).toBe("available");
    expect(first.find((s) => s.id === "makemyclip")?.status).toBe("available");
    expect(second).toEqual(first);
    expect(hyperframesProbes).toBe(1);
    expect(clipProbes).toBe(1);
  });

  it("stops only the requested project and stops managed previews on dispose", async () => {
    const workspace = makeTempDir();
    const stopped: string[] = [];
    const manager = hyperframesManager(workspace, async (_file, args) => {
      if (args.includes("--stop")) stopped.push(String(args.at(-1)));
      return okResult(JSON.stringify({ url: "http://127.0.0.1:4173/" }));
    });
    const call = { sessionID: "s1", toolId: "hyperframes", workspaceDir: workspace } as const;
    writeComposition(workspace, "projects", "a");
    await manager.launch({ ...call, project: "a" });
    await manager.stop({ ...call, project: "b" });
    expect(stopped).toEqual([join(workspace, "projects", "b")]);
    await manager.dispose();
    expect(stopped).toEqual([join(workspace, "projects", "b"), join(workspace, "projects", "a")]);
  });
});

describe("MakeMyClip discovery scoping", () => {
  it("never returns a sibling project's live URL", async () => {
    const workspace = makeTempDir();
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async () => okResult("MakeMyClip Editor CLI"),
      findOnPath: async (command) => (command === "clip" ? "/usr/bin/clip" : undefined),
      existsSync: () => false,
      spawn: () => {
        const child = new FakeChild();
        setImmediate(() => child.stdout.emit("data", Buffer.from("http://127.0.0.1:4321\n")));
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    await manager.launch({ sessionID: "s1", toolId: "makemyclip", workspaceDir: workspace, project: "a" });
    const other = { sessionID: "s1", workspaceDir: workspace, project: "b" };
    for (const surfaces of [await manager.getCachedSurfaces(other), await manager.list(other)]) {
      const clip = surfaces.find((surface) => surface.id === "makemyclip");
      expect(clip?.status).toBe("available");
      expect(clip?.url).toBeUndefined();
    }
    await manager.dispose();
  });
});

describe("HyperFrames tool surface", () => {
  it("launches preview with --background --no-open --json and only accepts loopback URLs", async () => {
    const workspace = makeTempDir();
    const calls: Array<{ file: string; args: readonly string[]; env?: NodeJS.ProcessEnv }> = [];
    const manager = hyperframesManager(workspace, async (file, args, options) => {
      calls.push({ file, args, env: options?.env });
      return okResult(JSON.stringify({ url: "http://127.0.0.1:4173/" }));
    });
    writeComposition(workspace, "projects", "2026-12-25-alpha");
    const result = await manager.launch({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
      project: "2026-12-25-alpha",
    });
    expect(result.ok).toBe(true);
    expect(result.surface).toMatchObject({
      id: "hyperframes",
      title: "HyperFrames Studio",
      status: "running",
      url: "http://127.0.0.1:4173/",
      capabilities: ["embed", "browser", "selection"],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe("/usr/bin/hyperframes");
    expect(calls[0]?.args.slice(0, 5)).toEqual([
      "preview",
      "--background",
      "--no-open",
      "--json",
      join(workspace, "projects", "2026-12-25-alpha"),
    ]);
    expect(isLoopbackUrl("http://localhost:5123")).toBe(true);
    expect(isLoopbackUrl("https://localhost:5123")).toBe(false);
    expect(isLoopbackUrl("http://127.0.0.1.evil.test:5123")).toBe(false);
  });

  it("rejects non-loopback launch URLs and path traversal without calling the CLI", async () => {
    const workspace = writeComposition(makeTempDir());
    let calls = 0;
    const exec: ToolSurfaceExec = async () => {
      calls += 1;
      return okResult(JSON.stringify({ url: "http://evil.example.com:4173" }));
    };
    const manager = hyperframesManager(workspace, exec);
    const badUrl = await manager.launch({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
    });
    expect(badUrl.ok).toBe(false);
    expect(badUrl.error).toMatch(/loopback/i);
    calls = 0;
    const traversal = await manager.launch({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
      path: "../outside",
    });
    expect(traversal.ok).toBe(false);
    expect(traversal.error).toMatch(/outside/i);
    const projectTraversal = await manager.launch({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
      project: "../outside",
    });
    expect(projectTraversal.ok).toBe(false);
    expect(calls).toBe(0);
  });

  it("reads selection and context JSON with a concise summary", async () => {
    const workspace = makeTempDir();
    const calls: string[][] = [];
    const manager = hyperframesManager(workspace, async (_file, args) => {
      calls.push([...args]);
      if (args.includes("--selection")) {
        return okResult(JSON.stringify({ label: "Headline", text: "Summer Sale", id: "h1" }));
      }
      return okResult(JSON.stringify({ project: "launch", fps: 30, width: 1920, height: 1080 }));
    });
    const result = await manager.readContext({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
    });
    expect(result.ok).toBe(true);
    expect(result.selection).toEqual({ label: "Headline", text: "Summer Sale", id: "h1" });
    expect(result.context).toEqual({ project: "launch", fps: 30, width: 1920, height: 1080 });
    expect(result.summary).toContain("Selection:");
    expect(result.summary).toContain("Headline");
    expect(result.summary).toContain("Context:");
    expect(calls).toEqual([
      ["preview", "--selection", "--json", workspace],
      ["preview", "--context", "--json", workspace],
    ]);
  });

  it("lists previews with a short timeout and never throws on malformed output", async () => {
    const workspace = writeComposition(makeTempDir());
    const manager = hyperframesManager(workspace, async (_file, args) => {
      if (args.includes("--list")) return { ok: true, status: 0, stdout: "not json", stderr: "" };
      return { ok: false, status: 1, error: "stop failed" };
    });
    const listed = await manager.list({ sessionID: "s1", workspaceDir: workspace });
    expect(listed.find((surface) => surface.id === "hyperframes")?.status).toBe("available");
    expect(listed.find((surface) => surface.id === "makemyclip")?.status).toBe("unavailable");
    const stopped = await manager.stop({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
    });
    expect(stopped).toMatchObject({ ok: false, stopped: false });
  });

  it("deduplicates concurrent HyperFrames launches for the same target directory", async () => {
    const workspace = makeTempDir();
    const calls: string[][] = [];
    let release: ((result: ToolSurfaceExecResult) => void) | undefined;
    const manager = hyperframesManager(workspace, async (_file, args) => {
      calls.push([...args]);
      return await new Promise<ToolSurfaceExecResult>((resolve) => { release = resolve; });
    });
    writeComposition(workspace, "projects", "p1");
    const first = manager.launch({ sessionID: "s1", toolId: "hyperframes", workspaceDir: workspace, project: "p1" });
    const second = manager.launch({ sessionID: "s2", toolId: "hyperframes", workspaceDir: workspace, project: "p1" });
    await flushAsync();
    expect(calls).toHaveLength(1);
    release?.(okResult(JSON.stringify({ url: "http://127.0.0.1:4173/" })));
    const [left, right] = await Promise.all([first, second]);
    expect(left.ok).toBe(true);
    expect(right.ok).toBe(true);
    expect(right.surface?.url).toBe("http://127.0.0.1:4173/");
    expect(calls).toHaveLength(1);
  });

  it("resolves an existing file path target to its parent directory", async () => {
    const workspace = makeTempDir();
    const dir = join(workspace, "projects", "file-target");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "notes.txt"), "notes");
    const calls: string[][] = [];
    const manager = hyperframesManager(workspace, async (_file, args) => {
      calls.push([...args]);
      return okResult(JSON.stringify({ url: "http://127.0.0.1:4173/" }));
    });
    const result = await manager.launch({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
      path: "projects/file-target/notes.txt",
    });
    expect(result.ok).toBe(true);
    expect(result.surface?.projectDir).toBe(dir);
    expect(calls[0]?.at(-1)).toBe(dir);
  });

  it("does not let a stale list overwrite a newer launch snapshot", async () => {
    const workspace = makeTempDir();
    let releaseList: ((result: ToolSurfaceExecResult) => void) | undefined;
    const manager = hyperframesManager(workspace, async (_file, args) => {
      if (args.includes("--list")) {
        return await new Promise<ToolSurfaceExecResult>((resolve) => { releaseList = resolve; });
      }
      return okResult(JSON.stringify({ url: "http://127.0.0.1:4173/" }));
    });
    writeComposition(workspace, "projects", "p1");
    const listing = manager.list({ sessionID: "s1", workspaceDir: workspace });
    await flushAsync();
    expect(releaseList).toBeTypeOf("function");
    const launched = await manager.launch({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
      project: "p1",
    });
    expect(launched.ok).toBe(true);
    releaseList?.(okResult("[]"));
    const stale = await listing;
    expect(stale.find((surface) => surface.id === "hyperframes")?.status).toBe("available");
    const cached = await manager.getCachedSurfaces({ sessionID: "s1", workspaceDir: workspace });
    expect(cached.find((surface) => surface.id === "hyperframes")?.status).toBe("running");
  });
});

describe("HyperFrames composition readiness", () => {
  function idleManager(runningUrl?: string) {
    const workspace = makeTempDir();
    const calls: string[][] = [];
    const manager = hyperframesManager(workspace, async (_file, args) => {
      calls.push([...args]);
      return okResult(JSON.stringify(runningUrl ? [{ url: runningUrl }] : []));
    });
    const call = { sessionID: "s1", workspaceDir: workspace };
    const read = async (method: "list" | "getCachedSurfaces") =>
      (await manager[method](call)).find((surface) => surface.id === "hyperframes");
    return { workspace, calls, manager, call, read };
  }
  const notReady = {
    status: "stopped",
    launchable: false,
    detail: expect.stringContaining("No HyperFrames composition"),
  };

  it("does not advertise an empty workspace as available", async () => {
    const { workspace, read } = idleManager();
    for (const method of ["list", "getCachedSurfaces"] as const) {
      expect(await read(method)).toMatchObject({ ...notReady, projectDir: workspace });
    }
  });

  it.each([
    ["hyperframes.json", "{}"],
    ["index.html", '<div data-composition-id="main"></div>'],
  ])("follows %s being added and removed without re-probing the CLI", async (name, content) => {
    const { workspace, calls, read } = idleManager();
    expect(await read("getCachedSurfaces")).toMatchObject(notReady);
    const file = join(workspace, name);
    writeFileSync(file, content);
    const ready = await read("getCachedSurfaces");
    expect(ready).toMatchObject({ status: "available", launchable: true, projectDir: workspace });
    expect(ready?.detail).toBeUndefined();
    rmSync(file);
    expect(await read("getCachedSurfaces")).toMatchObject(notReady);
    expect(calls).toHaveLength(1);
    writeFileSync(file, content);
    expect(await read("list")).toMatchObject({ status: "available", launchable: true });
  });

  it("refuses to start a preview when there is no composition", async () => {
    const { calls, manager, call } = idleManager();
    const result = await manager.launch({ ...call, toolId: "hyperframes" });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("No HyperFrames composition") });
    expect(calls).toEqual([["preview", "--list", "--json"]]);
  });

  it("adopts a running preview even without a composition", async () => {
    const { calls, manager, call } = idleManager("http://127.0.0.1:4173/");
    const result = await manager.launch({ ...call, toolId: "hyperframes" });
    expect(result.surface).toMatchObject({ status: "running", url: "http://127.0.0.1:4173/" });
    expect(calls).toEqual([["preview", "--list", "--json"]]);
  });
});

describe("HyperFrames session ownership and composition walks", () => {
  const url = "http://127.0.0.1:4173/";
  const foreignUrl = "http://127.0.0.1:4999/";
  const hyperframesOf = (surfaces: ToolSurfaceInfo[]) => surfaces.find((surface) => surface.id === "hyperframes");

  it("never adopts another project's running preview", async () => {
    const workspace = makeTempDir();
    const foreign = writeComposition(makeTempDir());
    const manager = hyperframesManager(workspace, async (_file, args) => (
      okResult(JSON.stringify(args.includes("--list") ? [{ url: foreignUrl, dir: foreign }] : []))
    ));
    const call = { sessionID: "s1", workspaceDir: workspace };
    for (const surfaces of [await manager.getCachedSurfaces(call), await manager.list(call)]) {
      expect(hyperframesOf(surfaces)?.status).toBe("stopped");
      expect(hyperframesOf(surfaces)?.url).toBeUndefined();
    }
    const launched = await manager.launch({ ...call, toolId: "hyperframes" });
    expect(launched.ok).toBe(false);
  });

  it("matches a session reported through a symlinked directory", async () => {
    const workspace = makeTempDir();
    const foreign = writeComposition(makeTempDir());
    const alias = join(makeTempDir(), "alias");
    symlinkSync(workspace, alias, "junction");
    const manager = hyperframesManager(workspace, async () => (
      okResult(JSON.stringify([{ url: foreignUrl, dir: foreign }, { url, dir: alias }]))
    ));
    const listed = await manager.list({ sessionID: "s1", workspaceDir: workspace });
    expect(hyperframesOf(listed)).toMatchObject({ status: "running", url });
  });

  it("does not report a cached running preview to a sibling project", async () => {
    const workspace = makeTempDir();
    writeComposition(workspace, "projects", "a");
    const manager = hyperframesManager(workspace, async () => okResult(JSON.stringify({ url })));
    const call = { sessionID: "s1", workspaceDir: workspace };
    await manager.launch({ ...call, toolId: "hyperframes", project: "a" });
    const sibling = hyperframesOf(await manager.getCachedSurfaces({ ...call, project: "b" }));
    expect(sibling?.status).toBe("stopped");
    expect(sibling?.url).toBeUndefined();
    expect(hyperframesOf(await manager.getCachedSurfaces(call))).toMatchObject({ status: "running", url });
  });

  it("walks the workspace at most once within 3s of cached reads", async () => {
    const workspace = makeTempDir();
    const nested = join(workspace, "projects", "empty");
    mkdirSync(nested, { recursive: true });
    let walks = 0;
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async () => okResult("[]"),
      findOnPath: async (command) => (command === "hyperframes" ? "/usr/bin/hyperframes" : undefined),
      existsSync: (path) => {
        if (path === join(nested, "hyperframes.json")) walks += 1;
        return existsSync(path);
      },
      env: { PATH: "/usr/bin" },
    });
    const call = { sessionID: "s1", workspaceDir: workspace };
    for (let index = 0; index < 4; index += 1) await manager.getCachedSurfaces(call);
    expect(walks).toBe(1);
  });
});

describe("MakeMyClip managed surface", () => {
  it("spawns clip ui with workspace env, reuses same target, and disposes children", async () => {
    const workspace = makeTempDir();
    const spawns: Array<{ file: string; args: readonly string[]; env?: NodeJS.ProcessEnv; shell?: false }> = [];
    const children: FakeChild[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async (_file, args) => (
        args.includes("--help")
          ? okResult("MakeMyClip Editor CLI")
          : { ok: false, status: 1, stdout: "", stderr: "unexpected clip args" }
      ),
      findOnPath: async (command) => (command === "clip" || command === "clip.cmd" ? "/usr/bin/clip" : undefined),
      existsSync: () => false,
      spawn: (file, args, options) => {
        spawns.push({ file, args, env: options.env, shell: options.shell });
        const child = new FakeChild();
        children.push(child);
        setImmediate(() => child.stdout.emit("data", Buffer.from("listening http://127.0.0.1:4321\n")));
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    const first = await manager.launch({
      sessionID: "s1",
      toolId: "makemyclip",
      workspaceDir: workspace,
      project: "2026-12-25-launch",
    });
    const targetDir = join(workspace, "projects", "2026-12-25-launch");
    expect(first.ok).toBe(true);
    expect(first.surface).toMatchObject({
      id: "makemyclip",
      title: "MakeMyClip Timeline",
      status: "running",
      url: "http://127.0.0.1:4321",
      capabilities: ["embed", "browser"],
    });
    expect(spawns).toHaveLength(1);
    expect(spawns[0]?.file).toBe("/usr/bin/clip");
    expect(spawns[0]?.args).toEqual(["ui"]);
    expect(spawns[0]?.env?.MAKEMYCLIP_WORKSPACE).toBe(targetDir);
    expect(spawns[0]?.shell).toBe(false);

    const second = await manager.launch({
      sessionID: "s2",
      toolId: "makemyclip",
      workspaceDir: workspace,
      project: "2026-12-25-launch",
    });
    expect(second.ok).toBe(true);
    expect(second.surface?.url).toBe("http://127.0.0.1:4321");
    expect(spawns).toHaveLength(1);

    const listed = await manager.list({ sessionID: "s1", workspaceDir: workspace, project: "2026-12-25-launch" });
    expect(listed.find((surface) => surface.id === "makemyclip")?.status).toBe("running");

    await manager.dispose();
    expect(children[0]?.killed).toContain("SIGTERM");
  });

  it("rejects a non-loopback MakeMyClip stdout URL and kills the child", async () => {
    const workspace = makeTempDir();
    const children: FakeChild[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async (_file, args) => (
        args.includes("--help")
          ? okResult("MakeMyClip Editor CLI")
          : { ok: false, status: 1, stdout: "", stderr: "unexpected clip args" }
      ),
      findOnPath: async (command) => (command === "clip" || command === "clip.cmd" ? "/usr/bin/clip" : undefined),
      existsSync: () => false,
      spawn: () => {
        const child = new FakeChild();
        children.push(child);
        setImmediate(() => child.stdout.emit("data", Buffer.from("http://0.0.0.0:4321\n")));
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    const result = await manager.launch({
      sessionID: "s1",
      toolId: "makemyclip",
      workspaceDir: workspace,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/loopback/i);
    expect(children[0]?.killed).toContain("SIGTERM");
  });

  it("scrubs secret env, bounds stdout buffering, and drains after URL capture", async () => {
    const workspace = makeTempDir();
    const spawns: Array<{ env?: NodeJS.ProcessEnv; stdio?: readonly unknown[] }> = [];
    const children: FakeChild[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      env: { PATH: "/usr/bin", OPENAI_API_KEY: "sk-secret", SESSION_TOKEN: "secret", SAFE_FLAG: "ok" },
      exec: async (_file, args) => (
        args.includes("--help")
          ? okResult("MakeMyClip Editor CLI")
          : { ok: false, status: 1, stdout: "", stderr: "unexpected clip args" }
      ),
      findOnPath: async (command) => (command === "clip" || command === "clip.cmd" ? "/usr/bin/clip" : undefined),
      existsSync: () => false,
      spawn: (_file, _args, options) => {
        spawns.push({ env: options.env, stdio: options.stdio });
        const child = new FakeChild();
        children.push(child);
        setImmediate(() => {
          child.stdout.emit("data", Buffer.from("x".repeat(80 * 1024)));
          child.stdout.emit("data", Buffer.from("\nlistening http://127.0.0.1:4321\n"));
        });
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    const result = await manager.launch({ sessionID: "s1", toolId: "makemyclip", workspaceDir: workspace });
    expect(result.ok).toBe(true);
    expect(result.surface?.url).toBe("http://127.0.0.1:4321");
    expect(spawns[0]?.env).toMatchObject({
      MAKEMYCLIP_WORKSPACE: workspace,
      SAFE_FLAG: "ok",
      PATH: "/usr/bin",
    });
    expect(spawns[0]?.env?.OPENAI_API_KEY).toBeUndefined();
    expect(spawns[0]?.env?.SESSION_TOKEN).toBeUndefined();
    expect(spawns[0]?.stdio).toEqual(["ignore", "pipe", "ignore"]);
    expect(children[0]!.stdout.listenerCount("data")).toBeGreaterThanOrEqual(1);
    await manager.dispose();
  });

  it("cancels and terminates a pending MakeMyClip launch on stop", async () => {
    const workspace = makeTempDir();
    const children: FakeChild[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async (_file, args) => (
        args.includes("--help")
          ? okResult("MakeMyClip Editor CLI")
          : { ok: false, status: 1, stdout: "", stderr: "unexpected clip args" }
      ),
      findOnPath: async (command) => (command === "clip" || command === "clip.cmd" ? "/usr/bin/clip" : undefined),
      existsSync: () => false,
      spawn: () => {
        const child = new FakeChild();
        children.push(child);
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    const launch = manager.launch({ sessionID: "s1", toolId: "makemyclip", workspaceDir: workspace });
    await flushAsync();
    expect(children).toHaveLength(1);
    const stopped = await manager.stop({ sessionID: "s1", toolId: "makemyclip", workspaceDir: workspace });
    expect(stopped).toMatchObject({ ok: true, stopped: true });
    expect(children[0]?.killed).toContain("SIGTERM");
    const result = await launch;
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/cancel/i);
  });

  it("dispose cancels and awaits SIGKILL termination of a stubborn pending launch", async () => {
    const workspace = makeTempDir();
    const children: StubbornChild[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      killGraceMs: 15,
      exec: async (_file, args) => (
        args.includes("--help")
          ? okResult("MakeMyClip Editor CLI")
          : { ok: false, status: 1, stdout: "", stderr: "unexpected clip args" }
      ),
      findOnPath: async (command) => (command === "clip" || command === "clip.cmd" ? "/usr/bin/clip" : undefined),
      existsSync: () => false,
      spawn: () => {
        const child = new StubbornChild();
        children.push(child);
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    const launch = manager.launch({ sessionID: "s1", toolId: "makemyclip", workspaceDir: workspace });
    await flushAsync();
    expect(children).toHaveLength(1);
    await manager.dispose();
    expect(children[0]?.killed).toEqual(["SIGTERM", "SIGKILL"]);
    const result = await launch;
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/cancel/i);
  });

  it("broadcasts workspace-scoped exit notification and keeps complete cached surfaces", async () => {
    const workspace = makeTempDir();
    const changes: ToolSurfaceUpdatedEvent[] = [];
    const children: FakeChild[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async (_file, args) => (
        args.includes("--help")
          ? okResult("MakeMyClip Editor CLI")
          : okResult(JSON.stringify({ url: "http://127.0.0.1:4173/" }))
      ),
      findOnPath: async (command) => {
        if (command === "hyperframes") return "/usr/bin/hyperframes";
        if (command === "clip" || command === "clip.cmd") return "/usr/bin/clip";
        return undefined;
      },
      onSurfaceChange: (event) => { changes.push(event); },
      spawn: () => {
        const child = new FakeChild();
        children.push(child);
        setImmediate(() => child.stdout.emit("data", Buffer.from("http://127.0.0.1:4321\n")));
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    writeComposition(workspace, "projects", "p1");
    const hyperframes = await manager.launch({
      sessionID: "s1",
      toolId: "hyperframes",
      workspaceDir: workspace,
      project: "p1",
    });
    expect(hyperframes.ok).toBe(true);
    const partial = await manager.getCachedSurfaces({ sessionID: "s1", workspaceDir: workspace });
    expect(partial.map((surface) => surface.id).sort()).toEqual(["hyperframes", "makemyclip"]);
    expect(partial.find((surface) => surface.id === "hyperframes")?.status).toBe("running");
    const clip = await manager.launch({
      sessionID: "s1",
      toolId: "makemyclip",
      workspaceDir: workspace,
      project: "p2",
    });
    expect(clip.ok).toBe(true);
    const withClip = await manager.getCachedSurfaces({ sessionID: "s2", workspaceDir: workspace });
    expect(withClip.map((surface) => surface.id).sort()).toEqual(["hyperframes", "makemyclip"]);
    expect(withClip.find((surface) => surface.id === "makemyclip")).toMatchObject({
      status: "running",
      url: "http://127.0.0.1:4321",
    });
    children[0]!.exitCode = 1;
    children[0]!.emit("exit", 1);
    expect(changes).toContainEqual({ sessionID: "", toolId: "makemyclip", status: "stopped" });
    await manager.dispose();
  });
});

describe("stop and dispose of in-flight or nested surfaces", () => {
  function gatedPreview() {
    const workspace = writeComposition(makeTempDir());
    const calls: string[] = [];
    const changes: ToolSurfaceUpdatedEvent[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async (_file, args) => {
        if (args.includes("--stop")) calls.push("stop");
        if (args.includes("--background")) {
          calls.push("launch");
          await gate;
          calls.push("launched");
        }
        return okResult(JSON.stringify({ url: "http://127.0.0.1:4173/" }));
      },
      findOnPath: async (command) => (command === "hyperframes" ? "/usr/bin/hyperframes" : undefined),
      env: { PATH: "/usr/bin" },
      onSurfaceChange: (event) => { changes.push(event); },
    });
    const call = { sessionID: "s1", toolId: "hyperframes", workspaceDir: workspace } as const;
    return { manager, call, calls, changes, release };
  }

  it("stop() waits for a pending HyperFrames launch and never publishes running", async () => {
    const { manager, call, calls, changes, release } = gatedPreview();
    const launch = manager.launch(call);
    await flushAsync();
    const stopping = manager.stop(call);
    await flushAsync();
    expect(calls).toEqual(["launch"]);
    release();
    expect(await stopping).toMatchObject({ ok: true, stopped: true });
    expect((await launch).ok).toBe(false);
    expect(calls).toEqual(["launch", "launched", "stop"]);
    expect(changes.map((event) => event.status)).toEqual(["stopped"]);
  });

  it("dispose() awaits a pending HyperFrames launch and stops its server", async () => {
    const { manager, call, calls, changes, release } = gatedPreview();
    const launch = manager.launch(call);
    await flushAsync();
    const disposing = manager.dispose();
    release();
    await disposing;
    expect(calls).toEqual(["launch", "launched", "stop"]);
    expect((await launch).ok).toBe(false);
    expect(changes).toEqual([]);
  });

  it("stop() resolves a nested MakeMyClip process and reports it once", async () => {
    const workspace = makeTempDir();
    const changes: ToolSurfaceUpdatedEvent[] = [];
    const children: FakeChild[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      exec: async () => okResult("MakeMyClip Editor CLI"),
      findOnPath: async (command) => (command === "clip" || command === "clip.cmd" ? "/usr/bin/clip" : undefined),
      existsSync: () => false,
      onSurfaceChange: (event) => { changes.push(event); },
      spawn: () => {
        const child = new FakeChild();
        children.push(child);
        setImmediate(() => child.stdout.emit("data", Buffer.from("http://127.0.0.1:4321\n")));
        return child as unknown as ToolSurfaceChildLike;
      },
    });
    const call = { sessionID: "s1", toolId: "makemyclip", workspaceDir: workspace } as const;
    await manager.launch({ ...call, project: "p1" });
    expect(await manager.stop(call)).toMatchObject({ ok: true, stopped: true });
    expect(children[0]?.killed).toContain("SIGTERM");
    expect(changes.map((event) => event.status)).toEqual(["running", "stopped"]);
  });
});

describe("worker history and RPC telemetry", () => {
  function modelWith(variants: string[]): ModelInfoLike {
    return {
      providerID: "openai",
      id: "gpt-test",
      modelID: "gpt-test",
      variants: variants.map((id) => ({ id })),
    };
  }
  function makeConfig(): OcStudioConfig {
    const config = createDefaultConfig();
    config.roles.copywriter!.model = "openai/gpt-test";
    return config;
  }
  function makeCtx(): DelegationContextLike {
    return {
      agent: { get: async () => ({ data: { model: { providerID: "openai", id: "gpt-test" } } }) },
      session: { get: async () => ({ model: { providerID: "openai", id: "gpt-test" } }) },
    };
  }

  it("records model, variant, effort, timing and emits worker.updated on start/release", async () => {
    const effortState = new EffortStateManager();
    const changes: WorkerUpdatedEvent[] = [];
    const options = {
      ctx: makeCtx(),
      config: makeConfig(),
      effortState,
      getModelCatalog: async () => [modelWith(["low", "medium", "high", "xhigh"])],
      onWorkerChange: (event: WorkerUpdatedEvent) => {
        changes.push(event);
      },
    };
    const before = createBeforeExecuteHook(options);
    const after = createAfterExecuteHook(options);
    const event: BeforeExecuteEventLike = {
      tool: "oc_delegate",
      sessionID: "s1",
      agent: "creative-director",
      id: "call-1",
      input: { agent: "copywriter", description: "Write", prompt: "Write copy", effort: "low" },
    };
    await before(event);
    expect(changes).toContainEqual({
      sessionID: "s1",
      workerId: "copywriter:call-1",
      roleId: "copywriter",
      status: "running",
    });
    expect(effortState.getWorkerHistory("s1")[0]).toMatchObject({
      id: "copywriter:call-1",
      status: "running",
      model: "openai/gpt-test",
      variant: "low",
      effort: "low",
      startedAt: expect.any(String),
    });
    await after({ tool: "subagent", sessionID: "s1", id: "call-1", status: "completed" });
    const history = effortState.getWorkerHistory("s1");
    expect(history[0]).toMatchObject({
      id: "copywriter:call-1",
      status: "completed",
      endedAt: expect.any(String),
      durationMs: expect.any(Number),
      model: "openai/gpt-test",
      variant: "low",
      effort: "low",
    });
    expect(history[0]?.durationMs).toBeGreaterThanOrEqual(0);
    expect(effortState.getWorkerDetails("s1")).toEqual([]);
    expect(changes).toContainEqual({
      sessionID: "s1",
      workerId: "copywriter:call-1",
      roleId: "copywriter",
      status: "completed",
    });
  });

  it("bounds worker history to 30 and activity to 100 including tool/qa kinds", () => {
    const manager = new EffortStateManager();
    for (let index = 0; index < MAX_WORKER_HISTORY_ENTRIES + 5; index += 1) {
      manager.upsertWorkerDetail("s1", {
        id: `w-${index}`,
        roleId: "copywriter",
        status: "running",
        startedAt: new Date(2026, 0, 1, 0, 0, index).toISOString(),
      });
    }
    const history = manager.getWorkerHistory("s1");
    expect(history).toHaveLength(MAX_WORKER_HISTORY_ENTRIES);
    expect(history[0]?.id).toBe(`w-${MAX_WORKER_HISTORY_ENTRIES + 4}`);
    manager.recordActivity("s1", { kind: "tool", label: "Launched HyperFrames" });
    manager.recordActivity("s1", { kind: "qa", label: "Checked render" });
    expect(manager.getActivity("s1").slice(0, 2).map((entry) => entry.kind)).toEqual(["qa", "tool"]);
    for (let index = 0; index < MAX_ACTIVITY_ENTRIES + 5; index += 1) {
      manager.recordActivity("s1", { kind: "tool", label: `Tool ${index}` });
    }
    expect(manager.getActivity("s1")).toHaveLength(MAX_ACTIVITY_ENTRIES);
    expect(MAX_ACTIVITY_ENTRIES).toBe(100);
  });

  it("exposes additive RPC schemas and handlers for tool surfaces and history", async () => {
    expect(Object.keys(OcStudioRpc.methods)).toEqual(
      expect.arrayContaining([
        "getState", "setEffort", "listAssets", "requestPreview",
        "listToolSurfaces", "launchToolSurface", "stopToolSurface", "readToolContext",
      ]),
    );
    expect(Object.keys(OcStudioRpc.events)).toEqual(
      expect.arrayContaining(["worker.updated", "assets.changed", "toolSurface.updated"]),
    );
    const method = (name: string) => OcStudioRpc.methods[name as keyof typeof OcStudioRpc.methods] as unknown as {
      input: { required?: readonly string[]; properties?: Record<string, { enum?: unknown }> };
      output: { required?: readonly string[] };
    };
    expect(method("listToolSurfaces").input.required).toEqual(["sessionID"]);
    expect(method("listToolSurfaces").output.required).toEqual(["surfaces"]);
    expect(method("launchToolSurface").input.required).toEqual(["sessionID", "toolId"]);
    expect(method("launchToolSurface").input.properties?.toolId?.enum).toEqual(["hyperframes", "makemyclip"]);
    expect(method("stopToolSurface").output.required).toEqual(["ok", "stopped"]);
    expect(method("readToolContext").input.properties?.toolId?.enum).toEqual(["hyperframes"]);
    const getState = OcStudioRpc.methods.getState.output as unknown as {
      properties?: Record<string, unknown>;
    };
    expect(getState.properties).toHaveProperty("workerHistory");
    expect(getState.properties).toHaveProperty("toolSurfaces");

    const workspace = makeTempDir();
    const manager = hyperframesManager(workspace, async (_file, args) => {
      if (args.includes("--selection")) return okResult(JSON.stringify({ label: "Title" }));
      if (args.includes("--context")) return okResult(JSON.stringify({ project: "alpha" }));
      return okResult(JSON.stringify({ url: "http://localhost:4567" }));
    });
    const config = createDefaultConfig();
    const path = "/global/oc-studio.json";
    const emitted: Array<Record<string, unknown>> = [];
    const handlers = createServerHandlers({
      ctx: { session: { get: async () => ({}) } } as never,
      config,
      loaded: {
        config,
        warnings: [],
        configPaths: { global: path, loaded: [path] },
        globalPath: path,
        loadedPaths: [path],
      },
      effortState: new EffortStateManager(),
      getModelCatalog: async () => [],
      workspaceDir: workspace,
      emitState: async () => undefined,
      emitPreview: async () => undefined,
      toolSurfaces: manager,
      emitToolSurfaceUpdated: async (event) => {
        emitted.push({ ...event });
      },
    });
    const launched = await handlers.launchToolSurface({
      sessionID: "s1",
      toolId: "hyperframes",
      path: ".",
    });
    expect(launched.ok).toBe(true);
    expect((launched.surface as ToolSurfaceInfo).url).toBe("http://localhost:4567");
    expect(emitted).toContainEqual({
      sessionID: "s1",
      toolId: "hyperframes",
      status: "running",
      url: "http://localhost:4567",
    });
    const context = await handlers.readToolContext({ sessionID: "s1", toolId: "hyperframes" });
    expect(context).toMatchObject({
      ok: true,
      selection: { label: "Title" },
      context: { project: "alpha" },
    });
    const state = await handlers.getState({ sessionID: "s1" });
    expect(state.workerHistory).toEqual([]);
    expect(Array.isArray(state.toolSurfaces)).toBe(true);
  });

  it("injects the clip-no-open preload via NODE_OPTIONS and suppresses MakeMyClip auto-browser open", () => {
    const injected = withClipNoOpenEnv({ PATH: "/usr/bin", NODE_OPTIONS: "--max-old-space-size=2048" });
    expect(injected.NODE_OPTIONS).toContain("--max-old-space-size=2048 --import file://");
    expect(injected.NODE_OPTIONS).toContain("clip-no-open.js");
    // Does not duplicate when called twice.
    expect(withClipNoOpenEnv(injected).NODE_OPTIONS).toBe(injected.NODE_OPTIONS);

    // Real Node subprocess proves importing `open` is cleanly neutralized without launching a browser.
    const probe = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        'import open from "open"; const r = await open("http://127.0.0.1:5573"); console.log("NOOP_OPEN:" + String(r));',
      ],
      { env: { ...process.env, NODE_OPTIONS: injected.NODE_OPTIONS }, encoding: "utf8" },
    );
    expect(probe.status).toBe(0);
    expect(probe.stdout).toContain("NOOP_OPEN:undefined");
  });
});
