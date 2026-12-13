import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileKeyStore, Store } from "@response-harness/api";
import { makeTempDir, removeDir } from "./helpers.js";

let dataDir: string;

beforeEach(async () => {
  dataDir = await makeTempDir("harness-recovery-");
});

afterEach(async () => {
  await removeDir(dataDir);
});

async function corruptBackups(name: string): Promise<string[]> {
  return (await fs.readdir(dataDir)).filter((entry) => entry.startsWith(`${name}.corrupt-`));
}

describe("Store recovery", () => {
  it("quarantines invalid JSON and starts from an empty store", async () => {
    const storeFile = path.join(dataDir, "store.json");
    await fs.writeFile(storeFile, "{ not json", "utf8");

    const store = new Store(dataDir);
    await store.init();

    expect(store.isNew).toBe(true);
    expect(store.notice).toContain("JSON");
    expect(await corruptBackups("store.json")).toHaveLength(1);

    await store.updateSettings({ toolPolicy: "allow" });
    const saved = JSON.parse(await fs.readFile(storeFile, "utf8")) as {
      version: number;
      settings: { toolPolicy: string };
    };
    expect(saved.version).toBe(1);
    expect(saved.settings.toolPolicy).toBe("allow");
  });

  it("quarantines an unsupported store version", async () => {
    await fs.writeFile(
      path.join(dataDir, "store.json"),
      JSON.stringify({ version: 99, sessions: [], tasks: [], modelConfigs: [] }),
      "utf8"
    );

    const store = new Store(dataDir);
    await store.init();

    expect(store.isNew).toBe(true);
    expect(store.notice).toContain("版本");
    expect(await corruptBackups("store.json")).toHaveLength(1);
  });

  it("loads a valid store without a recovery notice", async () => {
    await fs.writeFile(
      path.join(dataDir, "store.json"),
      JSON.stringify({
        version: 1,
        sessions: [],
        tasks: [],
        modelConfigs: [],
        settings: { toolPolicy: "deny", autoApproved: {} }
      }),
      "utf8"
    );

    const store = new Store(dataDir);
    await store.init();

    expect(store.isNew).toBe(false);
    expect(store.notice).toBeNull();
    expect(store.settings.toolPolicy).toBe("deny");
  });
});

describe("Key store recovery", () => {
  it("quarantines a damaged keys file instead of overwriting it silently", async () => {
    const keysFile = path.join(dataDir, "keys.json");
    await fs.writeFile(keysFile, "{ broken", "utf8");

    const keys = createFileKeyStore(keysFile);
    await keys.set("model-1", "sk-new-value");

    expect(await keys.get("model-1")).toBe("sk-new-value");
    expect(await corruptBackups("keys.json")).toHaveLength(1);

    const saved = JSON.parse(await fs.readFile(keysFile, "utf8")) as {
      version: number;
      keys: Record<string, string>;
    };
    expect(saved.version).toBe(1);
    expect(saved.keys["model-1"]).toBe("plain:sk-new-value");
  });

  it("reads an intact key file and keeps existing entries", async () => {
    const keysFile = path.join(dataDir, "keys.json");
    await fs.writeFile(
      keysFile,
      JSON.stringify({ version: 1, keys: { existing: "plain:sk-existing" } }),
      "utf8"
    );

    const keys = createFileKeyStore(keysFile);

    expect(await keys.get("existing")).toBe("sk-existing");
    expect(await corruptBackups("keys.json")).toHaveLength(0);
  });
});
