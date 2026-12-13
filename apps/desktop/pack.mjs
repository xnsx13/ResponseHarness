import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Builds a self-contained portable Windows app without electron-builder:
 * Electron's own distribution + resources/app (the bundled main process) and
 * resources/web (the built frontend). Works offline once Electron is installed.
 */

const OUT_DIR = path.resolve("release-portable");
const APP_DIR = path.join(OUT_DIR, "win-unpacked");
const EXE_NAME = "Response Harness.exe";

await fs.rm(OUT_DIR, { recursive: true, force: true });
await fs.mkdir(OUT_DIR, { recursive: true });

await fs.cp(path.resolve("node_modules/electron/dist"), APP_DIR, { recursive: true });

const electronExe = path.join(APP_DIR, "electron.exe");
await fs.rename(electronExe, path.join(APP_DIR, EXE_NAME));

const resources = path.join(APP_DIR, "resources");
await fs.rm(path.join(resources, "default_app.asar"), { force: true });
await fs.rm(path.join(resources, "app"), { recursive: true, force: true });

const appDir = path.join(resources, "app");
await fs.mkdir(appDir, { recursive: true });
await fs.writeFile(
  path.join(appDir, "package.json"),
  `${JSON.stringify(
    {
      name: "response-harness-desktop",
      productName: "Response Harness",
      version: "0.2.0",
      main: "dist/main.cjs"
    },
    null,
    2
  )}\n`,
  "utf8"
);
await fs.cp(path.resolve("dist"), path.join(appDir, "dist"), { recursive: true });
await fs.cp(path.resolve("../web/dist"), path.join(resources, "web"), { recursive: true });

const zip = path.join(OUT_DIR, "ResponseHarness-0.2.0-portable-win32-x64.zip");
const tarPath =
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";
execFileSync(tarPath, ["-a", "-c", "-f", zip, "-C", APP_DIR, "."], { stdio: "inherit" });

console.log(`Portable app: ${APP_DIR}`);
console.log(`Portable zip: ${zip}`);
