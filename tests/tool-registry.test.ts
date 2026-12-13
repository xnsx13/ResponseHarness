import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineTool, HarnessError, ToolRegistry } from "@response-harness/core";
import { ok, stubTool, testContext } from "./helpers.js";

describe("ToolRegistry", () => {
  it("registers tools and exposes model-facing definitions", () => {
    const registry = new ToolRegistry();
    registry.register(stubTool("example", async () => ok("ok")));

    expect(registry.names()).toEqual(["example"]);
    expect(registry.has("example")).toBe(true);
    expect(registry.definitions()).toEqual([
      {
        type: "function",
        function: {
          name: "example",
          description: "example test stub",
          parameters: { type: "object", properties: {} }
        }
      }
    ]);
  });

  it("rejects duplicate tool names", () => {
    const registry = new ToolRegistry();
    const tool = stubTool("same", async () => ok(""));

    registry.register(tool);
    expect(() => registry.register(tool)).toThrow("already registered");
  });

  it("returns undefined for unknown tools", () => {
    expect(new ToolRegistry().get("missing")).toBeUndefined();
  });
});

describe("defineTool", () => {
  const tool = defineTool({
    name: "greet",
    description: "Greets someone.",
    inputSchema: z.object({ name: z.string().min(1) }).strict(),
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    riskLevel: "L0",
    idempotent: true,
    execute: async (input) => ok(`hello ${input.name}`)
  });

  it("validates arguments before executing", async () => {
    await expect(tool.execute({ name: "ada" }, testContext())).resolves.toEqual({
      ok: true,
      output: "hello ada"
    });
    expect(() => tool.validate({ name: "" })).toThrow(HarnessError);
  });

  it("reports invalid arguments with the tool_invalid_input code", () => {
    try {
      tool.validate({ name: 42 });
      expect.unreachable("validate should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(HarnessError);
      expect((error as HarnessError).code).toBe("tool_invalid_input");
      expect((error as HarnessError).message).toContain("name:");
    }
  });

  it("rejects unknown properties for strict schemas", () => {
    expect(() => tool.validate({ name: "ada", extra: true })).toThrow(HarnessError);
  });

  it("refuses to execute unvalidated input", async () => {
    await expect(tool.execute({ name: 42 }, testContext())).rejects.toThrow(HarnessError);
  });
});
