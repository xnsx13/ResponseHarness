import { app, BrowserWindow, Menu, dialog, safeStorage, shell } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { buildApp, loadSettings, type KeyCodec } from "@response-harness/api";

app.setName("Response Harness");

interface DesktopConfig {
  workspaceRoot?: string;
}

type HarnessServer = Awaited<ReturnType<typeof buildApp>>;

let server: HarnessServer | null = null;
let window: BrowserWindow | null = null;
let quitting = false;

function configFile(): string {
  return path.join(app.getPath("userData"), "desktop.json");
}

function serverInfoFile(): string {
  return path.join(app.getPath("userData"), "server.json");
}

async function readConfig(): Promise<DesktopConfig> {
  let raw: string;
  try {
    raw = await fs.readFile(configFile(), "utf8");
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as DesktopConfig;
    return {
      ...(typeof parsed?.workspaceRoot === "string" ? { workspaceRoot: parsed.workspaceRoot } : {})
    };
  } catch {
    // Preserve a damaged file for inspection instead of silently overwriting it.
    const backup = `${configFile()}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await fs.rename(configFile(), backup).catch(() => undefined);
    console.warn(`[harness] desktop.json 无法解析，已备份为 ${path.basename(backup)}。`);
    return {};
  }
}

async function writeConfig(config: DesktopConfig): Promise<void> {
  await fs.mkdir(path.dirname(configFile()), { recursive: true });
  const temporary = `${configFile()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(config, null, 2), {
    encoding: "utf8",
    mode: 0o600
  });
  await fs.rename(temporary, configFile());
}

async function webDist(): Promise<string> {
  const candidates = [
    path.join(process.resourcesPath, "web"),
    path.join(app.getAppPath(), "..", "web", "dist")
  ];
  for (const candidate of candidates) {
    const index = await fs.stat(path.join(candidate, "index.html")).catch(() => null);
    if (index) return candidate;
  }
  return candidates[0] as string;
}

/** OS-level encryption for model API keys; falls back to a user-only file. */
function keyCodec(): KeyCodec | undefined {
  if (!safeStorage.isEncryptionAvailable()) return undefined;
  return {
    encrypt: (plainText) => safeStorage.encryptString(plainText).toString("base64"),
    decrypt: (cipherText) => safeStorage.decryptString(Buffer.from(cipherText, "base64"))
  };
}

async function startServer(): Promise<string> {
  const config = await readConfig();
  const userData = app.getPath("userData");
  const settings = loadSettings({
    ...process.env,
    HOST: "127.0.0.1",
    PORT: "0",
    HARNESS_DATA_DIR: path.join(userData, "data"),
    WORKSPACE_ROOT: config.workspaceRoot ?? path.join(userData, "workspaces"),
    WEB_DIST: await webDist()
  });

  server = await buildApp({ settings, keyCodec: keyCodec() });
  await server.listen({ host: "127.0.0.1", port: 0 });
  const address = server.server.address();
  const port = typeof address === "object" && address !== null ? address.port : settings.port;
  const url = `http://127.0.0.1:${port}`;
  // Lets the PowerShell module (and other local tools) discover the random port.
  await fs
    .writeFile(
      serverInfoFile(),
      `${JSON.stringify({ url, port, pid: process.pid, startedAt: Date.now() }, null, 2)}\n`,
      "utf8"
    )
    .catch(() => undefined);
  return url;
}

async function restartServer(): Promise<void> {
  await server?.close();
  server = null;
  const url = await startServer();
  await window?.loadURL(url);
}

/** Closes the embedded API and removes its discovery file before quitting. */
async function shutdown(): Promise<void> {
  const current = server;
  server = null;
  if (current) {
    await Promise.race([
      current.close().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 3_000))
    ]);
  }
  await fs.rm(serverInfoFile(), { force: true }).catch(() => undefined);
}

async function chooseWorkspaceRoot(): Promise<void> {
  if (!window) return;
  const result = await dialog.showOpenDialog(window, {
    title: "选择工作区根目录",
    properties: ["openDirectory", "createDirectory"]
  });
  const picked = result.filePaths[0];
  if (result.canceled || !picked) return;
  const config = await readConfig();
  await writeConfig({ ...config, workspaceRoot: picked });
  await restartServer();
}

function buildMenu(): void {
  const menu = Menu.buildFromTemplate([
    {
      label: "文件",
      submenu: [
        { label: "选择工作区根目录…", click: () => void chooseWorkspaceRoot() },
        { type: "separator" },
        { label: "退出", role: "quit" }
      ]
    },
    {
      label: "视图",
      submenu: [
        { label: "重新加载", role: "reload" },
        { label: "开发者工具", role: "toggleDevTools" },
        { type: "separator" },
        { label: "实际大小", role: "resetZoom" },
        { label: "放大", role: "zoomIn" },
        { label: "缩小", role: "zoomOut" },
        { type: "separator" },
        { label: "全屏", role: "togglefullscreen" }
      ]
    },
    {
      label: "窗口",
      submenu: [
        { label: "最小化", role: "minimize" },
        { label: "关闭", role: "close" }
      ]
    }
  ]);
  Menu.setApplicationMenu(menu);
}

function createWindow(url: string): void {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: "Response Harness",
    backgroundColor: "#0f1114",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.webContents.setWindowOpenHandler(({ url: target }) => {
    void shell.openExternal(target);
    return { action: "deny" };
  });

  void window.loadURL(url);
  window.on("closed", () => {
    window = null;
  });
}

async function bootstrap(): Promise<void> {
  app.setAppUserModelId("com.responseharness.app");
  const url = await startServer();
  buildMenu();
  createWindow(url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  void app
    .whenReady()
    .then(bootstrap)
    .catch((error: unknown) => {
      dialog.showErrorBox(
        "Response Harness 启动失败",
        error instanceof Error ? (error.stack ?? error.message) : String(error)
      );
      app.quit();
    });

  app.on("window-all-closed", () => {
    app.quit();
  });

  app.on("before-quit", (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    void shutdown().finally(() => app.quit());
  });
}
