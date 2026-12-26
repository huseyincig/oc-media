import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { annotateQaStatus } from "../src/qa/qa-status.js";
import { OC_QA_CHECK_TOOL_NAME, registerQaTool } from "../src/qa/qa-tool.js";

const HERO = "projects/p1/exports/hero.svg";

let root: string;
let session: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-tool-"));
  session = mkdtempSync(join(tmpdir(), "qa-tool-ses-"));
  for (const dir of [root, session]) {
    mkdirSync(join(dir, "projects/p1/exports"), { recursive: true });
    writeFileSync(join(dir, HERO), "<svg/>");
  }
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(session, { recursive: true, force: true });
});

function register(config: OcStudioConfig = createDefaultConfig(), ctx: unknown = {}): any {
  const tools: any[] = [];
  registerQaTool({ add: (tool: unknown) => tools.push(tool) }, { workspaceDir: root, ctx, config });
  expect(tools).toHaveLength(1);
  return tools[0];
}

/** Checks the JSON Schema subset the tool declares. */
function conforms(schema: any, value: any, at = "$"): string[] {
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: not in enum`];
  const type = Array.isArray(value) ? "array" : Number.isInteger(value) && schema.type === "integer" ? "integer" : typeof value;
  if (schema.type && type !== schema.type) return [`${at}: ${type} is not ${schema.type}`];
  if (type === "array") return value.flatMap((item: unknown, i: number) => conforms(schema.items, item, `${at}[${i}]`));
  if (type !== "object") return [];
  return [
    ...(schema.required ?? []).filter((key: string) => !(key in value)).map((key: string) => `${at}.${key}: required`),
    ...Object.entries(value).flatMap(([key, entry]) => (schema.properties?.[key]
      ? conforms(schema.properties[key], entry, `${at}.${key}`)
      : schema.additionalProperties === false ? [`${at}.${key}: unexpected`] : [])),
  ];
}

describe("oc_qa_check", () => {
  it("registers a direct tool with strict input and declared output", () => {
    const tool = register();
    expect(tool.name).toBe(OC_QA_CHECK_TOOL_NAME);
    expect(tool.options).toEqual({ codemode: false });
    expect(tool.input).toMatchObject({ required: ["files"], additionalProperties: false });
    expect(tool.input.properties.files).toMatchObject({ minItems: 1, maxItems: 16 });
    expect(tool.input.properties.expect.additionalProperties).toBe(false);
    expect(tool.output.required).toEqual(["status", "reportPath", "files", "findings", "demotedVerdict"]);
  });

  it("writes the report and returns output matching its schema", async () => {
    const tool = register();
    const { content, output } = await tool.execute({ files: [HERO, "projects/p1/gone.png"] });
    expect(conforms(tool.output, output)).toEqual([]);
    expect(output).toMatchObject({ status: "fail", reportPath: "projects/p1/qa/qa-report.json", demotedVerdict: false });
    expect(content).toContain("projects/p1/qa/qa-report.json");
    const saved = JSON.parse(readFileSync(join(root, output.reportPath), "utf8"));
    expect(saved.checked).toEqual([HERO]);
    expect(saved).not.toHaveProperty("pass");
  });

  it("resolves the session workspace", async () => {
    const ctx = { session: { get: async () => ({ location: { directory: session } }) } };
    const { output } = await register(createDefaultConfig(), ctx).execute({ files: [HERO] }, { sessionID: "s1" });
    expect(readFileSync(join(session, output.reportPath), "utf8")).toContain(HERO);
  });

  it.each([undefined, "", "creative-director", "brand-guardian"])("allows %s", async (agent) => {
    const result = await register().execute({ files: [HERO] }, { agent });
    expect(result.output.status).toBe("incomplete");
  });

  it.each(["build", "plan", "brand-strategist", "copywriter", "art-director", "motion-designer"])("rejects %s", async (agent) => {
    await expect(register().execute({ files: [HERO] }, { agent })).rejects.toThrow(/restricted/);
  });

  it.each(["art-director", "lead"])("follows the configured director %s", async (directorId) => {
    const config = createDefaultConfig();
    config.global.directorId = directorId;
    await expect(register(config).execute({ files: [HERO] }, { agent: directorId })).resolves.toBeTruthy();
    await expect(register(config).execute({ files: [HERO] }, { agent: "creative-director" })).rejects.toThrow(/restricted/);
  });

  it("seeds the listing cache with the proofs it took", async () => {
    const { output } = await register().execute({ files: [HERO] });
    const [row] = await annotateQaStatus(root, [{ path: output.reportPath }], undefined, { maxBytes: 0 });
    expect(row!.qa).toMatchObject({ hashStatus: "verified" });
  });

  it.each([
    null, {}, { files: [] }, { files: Array(17).fill(HERO) }, { files: [""] }, { files: [HERO], extra: 1 },
    { files: [HERO], reportPath: 3 }, { files: [HERO], expect: { fps: 30 } }, { files: [HERO], expect: { width: -1 } },
    { files: [HERO], expect: { audio: "yes" } },
  ])("rejects invalid input %j", async (input) => {
    await expect(register().execute(input)).rejects.toThrow(/oc_qa_check/);
  });

  it("forwards the abort signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(register().execute({ files: [HERO] }, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});
