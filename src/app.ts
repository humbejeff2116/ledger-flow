import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import express from "express";
import morganLogger from "morgan"
import { healthRouter } from "@modules/health/routes/health.route";
import { errorHandler } from "@shared/middleware/error.handler";
import { notFoundHandler } from "@shared/middleware/notfound.handler";
import { logger } from "@shared/logger/winston.logger";
import { orderRouter } from "@modules/orders";
import { userRouter } from "@modules/users";
import { adminOutboxRouter } from "@modules/admin/routes/admin-outbox.route";
loadEnvFile();

const app = express();
export const PORT = process.env.PORT ?? '8080';
const APIVERSION = '/api/v1';

app.disable("x-powered-by");
app.use(morganLogger("dev"))
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));


app.use(`${APIVERSION}`, healthRouter);
app.use(`${APIVERSION}`, userRouter);
app.use(`${APIVERSION}`, orderRouter);
app.use(`${APIVERSION}/admin`, adminOutboxRouter);

app.use(notFoundHandler);
app.use(errorHandler);

// Get the current file's path using import.meta.url
const __filename = fileURLToPath(import.meta.url);

// Check if the current file is the main entry point
if (process.argv[1] === __filename) {
  app.listen(PORT, () => logger.info(`[API & Order] API running on port http://localhost:${PORT}`));
}

export default app;
