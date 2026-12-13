import fs from "node:fs/promises";
import path from "node:path";
import { HarnessError } from "@response-harness/core";

export interface KeyCodec {
  encrypt(plainText: string): string;
  decrypt(cipherText: string): string;
}

export interface KeyStore {
  get(modelId: string): Promise<string | null>;
  set(modelId: string, apiKey: string): Promise<void>;
  delete(modelId: string): Promise<void>;
  /** Human-readable description of how keys are stored. */
  describe(): string;
}

interface KeyFile {
  version: 1;
  keys: Record<string, string>;
}

const PLAIN_PREFIX = "plain:";
const ENCRYPTED_PREFIX = "enc:";

/**
 * Stores model API keys outside the main store file. When a codec is supplied
 * (Electron safeStorage) keys are encrypted at rest; otherwise they are kept
 * in a file readable only by the current user.
 */
export function createFileKeyStore(filePath: string, codec?: KeyCodec): KeyStore {
  let cache: KeyFile | null = null;
  let writeBlocked = false;

  const quarantine = async (reason: string): Promise<void> => {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = `${filePath}.corrupt-${stamp}`;
    try {
      await fs.rename(filePath, backup);
      console.warn(
        `[harness] keys.json ${reason}，已备份为 ${path.basename(backup)} 并重置密钥存储。`
      );
    } catch (error) {
      console.warn(`[harness] keys.json ${reason}，备份失败，本次以空密钥存储启动。`, error);
    }
  };

  const load = async (): Promise<KeyFile> => {
    if (cache) return cache;
    let raw: string;
    try {
      raw = await fs.readFile(filePath, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        // Leave an unreadable file untouched and block writes: a transient I/O
        // or permission problem must not destroy stored keys.
        writeBlocked = true;
        console.warn(
          `[harness] keys.json 无法读取（${code ?? "unknown"}），已阻止写入以保护原文件。`
        );
      }
      cache = { version: 1, keys: {} };
      return cache;
    }

    try {
      const parsed = JSON.parse(raw) as KeyFile;
      if (parsed && typeof parsed.keys === "object" && parsed.keys !== null) {
        cache = { version: 1, keys: parsed.keys };
      } else {
        await quarantine("结构无效");
        cache = { version: 1, keys: {} };
      }
    } catch {
      await quarantine("不是有效的 JSON");
      cache = { version: 1, keys: {} };
    }
    return cache;
  };

  const persist = async (data: KeyFile): Promise<void> => {
    cache = data;
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
    await fs.rename(temporary, filePath);
  };

  return {
    async get(modelId) {
      const data = await load();
      const stored = data.keys[modelId];
      if (!stored) return null;
      if (stored.startsWith(ENCRYPTED_PREFIX)) {
        if (!codec) return null;
        try {
          return codec.decrypt(stored.slice(ENCRYPTED_PREFIX.length));
        } catch {
          return null;
        }
      }
      return stored.startsWith(PLAIN_PREFIX) ? stored.slice(PLAIN_PREFIX.length) : null;
    },
    async set(modelId, apiKey) {
      if (writeBlocked) {
        throw new HarnessError(
          "internal",
          "keys.json 当前不可读，已阻止写入以保护原文件。请关闭占用程序后重试。"
        );
      }
      const data = await load();
      data.keys[modelId] = codec
        ? `${ENCRYPTED_PREFIX}${codec.encrypt(apiKey)}`
        : `${PLAIN_PREFIX}${apiKey}`;
      await persist(data);
    },
    async delete(modelId) {
      if (writeBlocked) {
        throw new HarnessError(
          "internal",
          "keys.json 当前不可读，已阻止写入以保护原文件。请关闭占用程序后重试。"
        );
      }
      const data = await load();
      if (data.keys[modelId] === undefined) return;
      delete data.keys[modelId];
      await persist(data);
    },
    describe() {
      return codec ? "已使用系统密钥链加密存储" : "保存在本机受限权限文件中（未加密）";
    }
  };
}
