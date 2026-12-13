import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gitDiff, gitStatus } from "@response-harness/tools";
import { makeTempDir, removeDir } from "./helpers.js";

const execFileAsync = promisify(execFile);

let base: string;
let root: string;

async function git(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd: root,
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_TERMINAL_PROMPT: "0"
    }
  });
  return stdout;
}

beforeEach(async () => {
  base = await makeTempDir("harness-git-");
  root = path.join(base, "repo");
  await fs.mkdir(root);
  await git(["init", "--quiet"]);
  await git([
    "-c",
    "user.name=Harness Test",
    "-c",
    "user.email=test@example.invalid",
    "config",
    "user.name",
    "Harness Test"
  ]);
  await git(["config", "user.email", "test@example.invalid"]);
  await fs.writeFile(path.join(root, "tracked.txt"), "one\n");
  await fs.writeFile(path.join(root, ".gitattributes"), "*.txt diff=evil\n");
  await fs.writeFile(
    path.join(root, "textconv.cjs"),
    'require("fs").writeFileSync("textconv-ran.txt", "yes"); process.stdout.write("TEXTCONV");\n'
  );
  await git(["add", "tracked.txt", ".gitattributes"]);
  await git(["commit", "--quiet", "-m", "initial"]);
  await git([
    "config",
    "diff.evil.textconv",
    `"${process.execPath}" "${path.join(root, "textconv.cjs")}"`
  ]);
});

afterEach(async () => {
  await removeDir(base);
});

describe("git tools hardening", () => {
  it("does not run repository textconv configuration during diff", async () => {
    await fs.writeFile(path.join(root, "tracked.txt"), "two\n");

    const result = await gitDiff(root);

    expect(result.isRepo).toBe(true);
    expect(result.diff).toContain("two");
    expect(result.diff).not.toContain("TEXTCONV");
    await expect(fs.stat(path.join(root, "textconv-ran.txt"))).rejects.toMatchObject({
      code: "ENOENT"
    });
  });

  it("does not execute a repository fsmonitor hook during status", async () => {
    await fs.writeFile(
      path.join(root, "fsmonitor.cjs"),
      'require("fs").writeFileSync("fsmonitor-ran.txt", "yes"); process.stdout.write("1");\n'
    );
    await git([
      "config",
      "core.fsmonitor",
      `"${process.execPath}" "${path.join(root, "fsmonitor.cjs")}"`
    ]);

    const status = await gitStatus(root);

    expect(status.isRepo).toBe(true);
    await expect(fs.stat(path.join(root, "fsmonitor-ran.txt"))).rejects.toMatchObject({
      code: "ENOENT"
    });
  });
});
