import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HarnessError, ToolRegistry, type ToolExecutionResult } from "@response-harness/core";
import {
  createWorkspaceTools,
  isSecretFile,
  resolveInsideWorkspace,
  type WorkspaceToolLimits
} from "@response-harness/tools";
import { makeTempDir, removeDir, testContext, tryFileSymlink } from "./helpers.js";

let base: string;
let root: string;
let outside: string;
let tools: ToolRegistry;

const isWindows = process.platform === "win32";

async function run(
  registry: ToolRegistry,
  name: string,
  input: unknown,
  context = testContext()
): Promise<ToolExecutionResult> {
  const tool = registry.get(name);
  if (!tool) throw new Error(`Tool not registered: ${name}`);
  return tool.execute(tool.validate(input), context);
}

async function expectToolError(
  promise: Promise<ToolExecutionResult>,
  code: string
): Promise<HarnessError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HarnessError);
    expect((error as HarnessError).code).toBe(code);
    return error as HarnessError;
  }
  throw new Error(`Expected the tool to fail with ${code}.`);
}

async function linkDirectory(target: string, linkPath: string): Promise<void> {
  await fs.symlink(target, linkPath, isWindows ? "junction" : "dir");
}

beforeEach(async () => {
  base = await makeTempDir("harness-tools-");
  root = path.join(base, "workspace");
  outside = path.join(base, "outside");
  await fs.mkdir(root);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "secret.txt"), "TOP-SECRET-OUTSIDE\n");
  tools = createWorkspaceTools(root);
});

afterEach(async () => {
  await removeDir(base);
});

describe("list_files", () => {
  it("lists directories before files and reports an empty directory", async () => {
    await fs.mkdir(path.join(root, "src"));
    await fs.writeFile(path.join(root, "b.ts"), "b");
    await fs.writeFile(path.join(root, "a.ts"), "aa");

    const listed = await run(tools, "list_files", { path: "." });

    expect(listed.ok).toBe(true);
    expect(listed.output.split("\n")).toEqual(["DIR  src", "FILE a.ts (2 B)", "FILE b.ts (1 B)"]);

    const empty = await run(tools, "list_files", { path: "src" });
    expect(empty.output).toBe("Directory is empty.");
  });

  it("caps the number of entries and reports the remainder", async () => {
    for (let index = 0; index < 5; index += 1) {
      await fs.writeFile(path.join(root, `file-${index}.txt`), "x");
    }
    const limited = createWorkspaceTools(root, { maxListEntries: 2 });

    const listed = await run(limited, "list_files", { path: "." });

    expect(listed.output).toContain("…[3 more entries]");
  });

  it("rejects a path that is not a directory and a missing directory", async () => {
    await fs.writeFile(path.join(root, "a.ts"), "a");

    await expectToolError(run(tools, "list_files", { path: "a.ts" }), "workspace_invalid");
    await expectToolError(run(tools, "list_files", { path: "missing" }), "not_found");
  });

  it("marks symbolic links instead of following them", async () => {
    await linkDirectory(outside, path.join(root, "linkdir"));

    const listed = await run(tools, "list_files", { path: "." });

    expect(listed.output.split("\n")).toContain("LINK linkdir");
  });
});

describe("read_file", () => {
  it("reads a text file", async () => {
    await fs.writeFile(path.join(root, "notes.md"), "# Notes\nline two\n");

    const result = await run(tools, "read_file", { path: "notes.md" });

    expect(result).toMatchObject({ ok: true, output: "# Notes\nline two\n", truncated: false });
  });

  it("truncates output to the byte budget and flags it", async () => {
    await fs.writeFile(path.join(root, "big.txt"), "y".repeat(500));
    const limited = createWorkspaceTools(root, { maxOutputBytes: 100 });

    const result = await run(limited, "read_file", { path: "big.txt" });

    expect(result.truncated).toBe(true);
    expect(result.output).toContain("truncated 400 bytes");
  });

  it("rejects directories, missing files and binary files", async () => {
    await fs.mkdir(path.join(root, "src"));
    await fs.writeFile(path.join(root, "bin.dat"), Buffer.from([0x41, 0x00, 0x42]));

    await expectToolError(run(tools, "read_file", { path: "src" }), "workspace_invalid");
    await expectToolError(run(tools, "read_file", { path: "missing.txt" }), "not_found");
    await expectToolError(run(tools, "read_file", { path: "bin.dat" }), "unsupported_file");
  });

  it("rejects files above the size limit", async () => {
    await fs.writeFile(path.join(root, "big.txt"), "z".repeat(200));
    const limited = createWorkspaceTools(root, { maxFileBytes: 100 });

    await expectToolError(run(limited, "read_file", { path: "big.txt" }), "file_too_large");
  });

  it.each([".env", ".env.local", "server.key", "cert.pem", "id_rsa", ".npmrc"])(
    "blocks the credential file %s",
    async (name) => {
      await fs.writeFile(path.join(root, name), "SECRET=1");

      await expectToolError(run(tools, "read_file", { path: name }), "secret_file_blocked");
    }
  );

  it.each([
    ".ssh/id_ecdsa",
    ".ssh/config",
    ".aws/credentials",
    ".git-credentials",
    ".kube/config",
    ".docker/config.json",
    ".config/gh/hosts.yml",
    "secrets.yaml",
    "backup.kdbx",
    "server.ppk"
  ])("blocks credential paths without relying on file existence: %s", async (relativePath) => {
    await expectToolError(run(tools, "read_file", { path: relativePath }), "secret_file_blocked");
  });

  it("blocks writes and edits to credential paths", async () => {
    await expectToolError(
      run(tools, "write_file", { path: ".ssh/authorized_keys", content: "ssh-rsa x" }),
      "secret_file_blocked"
    );

    await fs.mkdir(path.join(root, ".aws"), { recursive: true });
    await fs.writeFile(path.join(root, ".aws", "credentials"), "aws_secret_access_key = x\n");
    await expectToolError(
      run(tools, "edit_file", {
        path: ".aws/credentials",
        oldString: "x",
        newString: "y"
      }),
      "secret_file_blocked"
    );
  });
});

describe("search_files", () => {
  beforeEach(async () => {
    await fs.mkdir(path.join(root, "src"), { recursive: true });
    await fs.writeFile(path.join(root, "src", "app.ts"), "const needle = 1;\nconst other = 2;\n");
    await fs.writeFile(path.join(root, "readme.md"), "no match here\n");
  });

  it("returns workspace-relative path, line number and snippet", async () => {
    const result = await run(tools, "search_files", { query: "needle" });

    expect(result.output).toBe("src/app.ts:1: const needle = 1;");
  });

  it("reports when nothing matches", async () => {
    const result = await run(tools, "search_files", { query: "absent-token" });

    expect(result.output).toBe("No matches found.");
  });

  it("skips ignored directories, hidden entries and credential files", async () => {
    await fs.mkdir(path.join(root, "node_modules", "pkg"), { recursive: true });
    await fs.writeFile(path.join(root, "node_modules", "pkg", "index.js"), "needle\n");
    await fs.mkdir(path.join(root, ".git"), { recursive: true });
    await fs.writeFile(path.join(root, ".git", "config"), "needle\n");
    await fs.writeFile(path.join(root, ".hidden"), "needle\n");
    await fs.writeFile(path.join(root, ".env"), "needle\n");
    await fs.writeFile(path.join(root, "secrets.yaml"), "needle\n");
    await fs.writeFile(path.join(root, "credentials.json"), "needle\n");
    await fs.writeFile(path.join(root, ".git-credentials"), "needle\n");
    await fs.mkdir(path.join(root, "keys"), { recursive: true });
    await fs.writeFile(path.join(root, "keys", "backup.kdbx"), "needle\n");

    const result = await run(tools, "search_files", { query: "needle" });

    expect(result.output).toBe("src/app.ts:1: const needle = 1;");
  });

  it("skips binary files and files above the size limit", async () => {
    await fs.writeFile(
      path.join(root, "binary.dat"),
      Buffer.from([0x00, 0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65])
    );
    await fs.writeFile(path.join(root, "huge.txt"), `needle\n${"x".repeat(300)}`);
    const limited = createWorkspaceTools(root, { maxFileBytes: 100 });

    const result = await run(limited, "search_files", { query: "needle" });

    expect(result.output).toBe("src/app.ts:1: const needle = 1;");
  });

  it("never follows a directory link that points outside the workspace", async () => {
    await linkDirectory(outside, path.join(root, "linkdir"));

    const result = await run(tools, "search_files", { query: "TOP-SECRET" });

    expect(result.output).toBe("No matches found.");
  });

  it("never follows a file link that points outside the workspace", async (ctx) => {
    const created = await tryFileSymlink(
      path.join(outside, "secret.txt"),
      path.join(root, "leak.txt")
    );
    if (!created) {
      ctx.skip();
      return;
    }

    const result = await run(tools, "search_files", { query: "TOP-SECRET" });

    expect(result.output).toBe("No matches found.");
    await expectToolError(run(tools, "read_file", { path: "leak.txt" }), "workspace_escape");
  });

  it("honours the result limit and the scanned-file cap", async () => {
    await fs.writeFile(path.join(root, "src", "other.ts"), "needle again\n");

    const limitedResults = await run(tools, "search_files", { query: "needle", maxResults: 1 });
    expect(limitedResults.output.split("\n")).toHaveLength(1);

    const capped = createWorkspaceTools(root, { maxSearchFiles: 1 });
    const result = await run(capped, "search_files", { query: "needle" });
    expect(result.output).toContain("search stopped after scanning 1 files");
  });

  it("stops when the caller aborts", async () => {
    const controller = new AbortController();
    controller.abort();

    await expectToolError(
      run(tools, "search_files", { query: "needle" }, testContext({ signal: controller.signal })),
      "tool_cancelled"
    );
  });
});

describe("write_file", () => {
  it("creates a file with a change record", async () => {
    const result = await run(tools, "write_file", {
      path: "src/new.ts",
      content: "export const a = 1;\n"
    });

    expect(result.ok).toBe(true);
    expect(result.output).toBe("Created src/new.ts (20 bytes).");
    expect(result.changes).toEqual([
      {
        path: "src/new.ts",
        changeType: "created",
        bytesBefore: 0,
        bytesAfter: 20,
        before: null,
        after: "export const a = 1;\n",
        truncated: false
      }
    ]);
    await expect(fs.readFile(path.join(root, "src", "new.ts"), "utf8")).resolves.toBe(
      "export const a = 1;\n"
    );
  });

  it("modifies an existing file and captures the previous content", async () => {
    await fs.writeFile(path.join(root, "app.ts"), "old\n");

    const result = await run(tools, "write_file", { path: "app.ts", content: "new\n" });

    expect(result.changes?.[0]).toMatchObject({
      path: "app.ts",
      changeType: "modified",
      bytesBefore: 4,
      bytesAfter: 4,
      before: "old\n",
      after: "new\n"
    });
  });

  it("caps captured diff content and flags truncation", async () => {
    await fs.writeFile(path.join(root, "app.ts"), "a".repeat(100));
    const limited = createWorkspaceTools(root, { maxDiffBytes: 10 });

    const result = await run(limited, "write_file", { path: "app.ts", content: "b".repeat(100) });

    expect(result.changes?.[0]?.truncated).toBe(true);
    expect(result.changes?.[0]?.after).toContain("truncated");
  });

  it("does nothing when the content is identical", async () => {
    await fs.writeFile(path.join(root, "app.ts"), "same\n");
    const tracked: string[] = [];

    const result = await run(
      tools,
      "write_file",
      { path: "app.ts", content: "same\n" },
      testContext({ trackChange: (changed) => tracked.push(changed) })
    );

    expect(result.output).toBe("No changes: app.ts already has identical content.");
    expect(result.changes).toBeUndefined();
    expect(tracked).toEqual([]);
  });

  it("reserves the change budget before touching the filesystem", async () => {
    const context = testContext({
      trackChange: () => {
        throw new HarnessError("budget_exceeded", "Stopped: maximum changed-file budget reached.");
      }
    });

    await expectToolError(
      run(tools, "write_file", { path: "blocked.ts", content: "x" }, context),
      "budget_exceeded"
    );
    await expect(fs.stat(path.join(root, "blocked.ts"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("records the reserved path for every write", async () => {
    const tracked: string[] = [];

    await run(
      tools,
      "write_file",
      { path: "nested/dir/file.ts", content: "x" },
      testContext({ trackChange: (changed) => tracked.push(changed) })
    );

    expect(tracked).toEqual(["nested/dir/file.ts"]);
  });

  it("rejects content above the size limit", async () => {
    const limited = createWorkspaceTools(root, { maxFileBytes: 10 });

    await expectToolError(
      run(limited, "write_file", { path: "big.ts", content: "x".repeat(50) }),
      "file_too_large"
    );
  });

  it("blocks credential files and directories", async () => {
    await fs.mkdir(path.join(root, "src"));

    await expectToolError(
      run(tools, "write_file", { path: ".env", content: "TOKEN=1" }),
      "secret_file_blocked"
    );
    await expectToolError(
      run(tools, "write_file", { path: "src", content: "x" }),
      "workspace_invalid"
    );
  });

  it.skipIf(!isWindows)("blocks reserved Windows device names", async () => {
    await expectToolError(
      run(tools, "write_file", { path: "NUL", content: "x" }),
      "workspace_invalid"
    );
  });
});

describe("workspace path confinement", () => {
  const escapeAttempts = [
    "../outside/secret.txt",
    "sub/../../outside/secret.txt",
    "./../outside/secret.txt"
  ];

  it.each(escapeAttempts)("rejects %s", async (attempt) => {
    await expectToolError(run(tools, "read_file", { path: attempt }), "workspace_escape");
    await expectToolError(
      run(tools, "write_file", { path: attempt, content: "pwned" }),
      "workspace_escape"
    );
    await expectToolError(run(tools, "list_files", { path: attempt }), "workspace_escape");
  });

  it("rejects absolute paths", async () => {
    const absolute = path.join(outside, "secret.txt");

    await expectToolError(run(tools, "read_file", { path: absolute }), "workspace_escape");
    await expectToolError(
      run(tools, "write_file", { path: absolute, content: "pwned" }),
      "workspace_escape"
    );
  });

  it.skipIf(!isWindows)("rejects drive-relative and UNC paths", async () => {
    await expectToolError(run(tools, "read_file", { path: "C:secret.txt" }), "workspace_escape");
    await expectToolError(
      run(tools, "read_file", { path: "\\\\server\\share\\secret.txt" }),
      "workspace_escape"
    );
    await expectToolError(
      run(tools, "read_file", { path: "//server/share/secret.txt" }),
      "workspace_escape"
    );
  });

  it("leaves the outside directory untouched", async () => {
    for (const attempt of escapeAttempts) {
      await run(tools, "write_file", { path: attempt, content: "pwned" }).catch(() => undefined);
    }

    await expect(fs.readdir(outside)).resolves.toEqual(["secret.txt"]);
    await expect(fs.readFile(path.join(outside, "secret.txt"), "utf8")).resolves.toBe(
      "TOP-SECRET-OUTSIDE\n"
    );
  });

  it("rejects paths that traverse a linked directory", async () => {
    await linkDirectory(outside, path.join(root, "linkdir"));

    await expectToolError(
      run(tools, "read_file", { path: "linkdir/secret.txt" }),
      "workspace_escape"
    );
    await expectToolError(run(tools, "list_files", { path: "linkdir" }), "workspace_escape");
    await expectToolError(
      run(tools, "write_file", { path: "linkdir/pwned.txt", content: "x" }),
      "workspace_escape"
    );
    await expect(fs.readdir(outside)).resolves.toEqual(["secret.txt"]);
  });

  it("rejects empty paths and null bytes", async () => {
    await expectToolError(run(tools, "read_file", { path: "   " }), "workspace_invalid");
    await expectToolError(run(tools, "read_file", { path: "a\0b" }), "workspace_invalid");
  });

  it("reports a missing workspace root", async () => {
    const missing = createWorkspaceTools(path.join(base, "does-not-exist"));

    await expectToolError(run(missing, "list_files", { path: "." }), "workspace_not_found");
  });
});

describe("resolveInsideWorkspace", () => {
  it("resolves the root and nested paths", async () => {
    const rootResult = await resolveInsideWorkspace(root, ".");
    expect(rootResult.relative).toBe("");
    expect(rootResult.absolute).toBe(await fs.realpath(root));

    const nested = await resolveInsideWorkspace(root, "src/app.ts");
    expect(nested.relative).toBe("src/app.ts");
  });

  it("normalizes separators to forward slashes", async () => {
    const nested = await resolveInsideWorkspace(root, "src\\deep\\app.ts");
    expect(nested.relative).toBe("src/deep/app.ts");
  });

  it("rejects a linked target", async () => {
    await linkDirectory(outside, path.join(root, "linkdir"));

    await expect(resolveInsideWorkspace(root, "linkdir")).rejects.toMatchObject({
      code: "workspace_escape"
    });
  });
});

describe("isSecretFile", () => {
  it.each([
    [".env", true],
    [".env.production", true],
    ["private.pem", true],
    ["server.KEY", true],
    ["id_ed25519", true],
    ["environment.ts", false],
    ["README.md", false]
  ])("classifies %s as %s", (name, expected) => {
    expect(isSecretFile(name)).toBe(expected);
  });
});

describe("tool limits", () => {
  it("applies overrides on top of the defaults", async () => {
    const overrides: Partial<WorkspaceToolLimits> = { maxListEntries: 1 };
    const limited = createWorkspaceTools(root, overrides);
    await fs.writeFile(path.join(root, "a.txt"), "a");
    await fs.writeFile(path.join(root, "b.txt"), "b");

    const listed = await run(limited, "list_files", { path: "." });

    expect(listed.output).toContain("more entries");
  });
});
