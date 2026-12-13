import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Agent, HarnessError } from "@response-harness/core";
import { ScriptedProvider } from "@response-harness/provider";
import { createWorkspaceTools } from "@response-harness/tools";
import { makeTempDir, removeDir } from "./helpers.js";

let root: string;

beforeEach(async () => {
  root = await makeTempDir("harness-mock-");
});

afterEach(async () => {
  await removeDir(root);
});

describe("ScriptedProvider", () => {
  it("identifies itself as a mock provider", () => {
    const provider = new ScriptedProvider();

    expect(provider.kind).toBe("mock");
    expect(provider.model).toBe("mock-coder");
  });

  it("replays a list → read → write → answer run against a real workspace", async () => {
    await fs.writeFile(path.join(root, "hello.ts"), 'export const hello = () => "hello";\n');

    const result = await new Agent({
      provider: new ScriptedProvider(),
      tools: createWorkspaceTools(root)
    }).run("Inspect the workspace");

    expect(result.status).toBe("completed");
    expect(result.toolCallRecords.map((record) => record.name)).toEqual([
      "list_files",
      "read_file",
      "write_file"
    ]);
    expect(result.toolCallRecords.every((record) => record.status === "success")).toBe(true);
    expect(result.changes.map((change) => change.path)).toEqual(["harness-notes.md"]);
    expect(result.answer).toContain("mock provider");
    await expect(fs.readFile(path.join(root, "harness-notes.md"), "utf8")).resolves.toContain(
      "- hello.ts"
    );
  });

  it("stops after listing when the workspace has no files", async () => {
    const result = await new Agent({
      provider: new ScriptedProvider(),
      tools: createWorkspaceTools(root)
    }).run("Inspect the workspace");

    expect(result.status).toBe("completed");
    expect(result.toolCallRecords.map((record) => record.name)).toEqual(["list_files"]);
    expect(result.changes).toEqual([]);
  });

  it("refuses to answer an already aborted request", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      new ScriptedProvider().complete({
        messages: [{ role: "user", content: "hi" }],
        tools: [],
        signal: controller.signal
      })
    ).rejects.toBeInstanceOf(HarnessError);
  });

  it("aborts while waiting out the configured delay", async () => {
    const controller = new AbortController();
    const provider = new ScriptedProvider({ delayMs: 5_000 });

    const pending = provider.complete({
      messages: [{ role: "user", content: "hi" }],
      tools: [],
      signal: controller.signal
    });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: "provider_aborted" });
  });
});
