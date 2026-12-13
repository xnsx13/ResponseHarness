import "dotenv/config";
import { buildApp } from "./app.js";
import { loadSettings } from "./settings.js";

const settings = loadSettings();
const app = await buildApp({ settings, logger: true });

try {
  await app.listen({ host: settings.host, port: settings.port });
  app.log.info(`Response Harness API listening on http://${settings.host}:${settings.port}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
