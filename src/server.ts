import app, { PORT } from "./app.js";
import { loadEnvFile } from "node:process";
import { closeDbPools } from "@shared/db/client.js";
import { logger } from "@shared/logger/winston.logger.js";

loadEnvFile();

async function main() {
  logger.info("[API & Order] Initializing backend...");

  const server = app.listen(PORT, () => {
    logger.info(`[API & Order] API running on port http://localhost:${PORT}`);
  });

  async function shutdown(signal: string) {
  console.info(`Received ${signal}, closing server and DB pools...`);
  server.close(async () => {
    await closeDbPools();
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error("[API & Order] Fatal error during startup", err);
  process.exit(1);
});