import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROTOCOL_VERSION, SERVER_NAME, SERVER_VERSION, SUPPORTED_PROTOCOL_VERSIONS,
  handleInitialize, handleToolsList, isFastMethodLine, type ToolResult,
} from "../src/index";

describe("oc-template MCP server smoke test", () => {
  it("uses the unscoped placeholder identity and exposes the starter tools", () => {
    expect(SERVER_NAME).toBe("oc-template");
    expect(SERVER_VERSION).toBe("0.1.0");
    const listed = handleToolsList() as { tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> };
    expect(listed.tools.map((tool) => tool.name)).toEqual(["ping", "describe_environment"]);
    expect(listed.tools[0].inputSchema).toMatchObject({ type: "object" });
  });

  it("negotiates only supported protocol versions and never echoes unknown versions", () => {
    expect(SUPPORTED_PROTOCOL_VERSIONS).toEqual(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
    for (const version of SUPPORTED_PROTOCOL_VERSIONS) {
      expect(handleInitialize({ protocolVersion: version })).toMatchObject({ protocolVersion: version });
    }
    expect(handleInitialize({ protocolVersion: "2026-07-28" })).toMatchObject({ protocolVersion: DEFAULT_PROTOCOL_VERSION });
    expect(handleInitialize({ protocolVersion: "1999-01-01" })).toMatchObject({ protocolVersion: DEFAULT_PROTOCOL_VERSION });
    expect(handleInitialize({})).toMatchObject({ protocolVersion: DEFAULT_PROTOCOL_VERSION });
    expect(handleInitialize({ protocolVersion: 42 })).toMatchObject({ protocolVersion: DEFAULT_PROTOCOL_VERSION });
  });

  it("classifies ping and tools/list as fast methods without bypassing tools/call", () => {
    expect(isFastMethodLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }))).toBe(true);
    expect(isFastMethodLine(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }))).toBe(true);
    expect(isFastMethodLine(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ping" } }))).toBe(false);
    expect(isFastMethodLine("not json")).toBe(false);
  });

  it("supports ImageContent in ToolResult content", () => {
    const result: ToolResult = {
      content: [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }],
    };
    expect(result.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(JSON.stringify(handleInitialize({ protocolVersion: "2025-06-18" }))).toContain('"name":"oc-template"');
  });
});
