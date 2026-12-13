import { loadEnvFile } from "node:process";
import express from "express";
import morganLogger from "morgan"
import { errorHandler } from "./middleware/error.handler";
import { notFoundHandler } from "./middleware/notfound.handler";
import { closeDbPools } from "./db/client";
import { healthRouter } from "./routes/health.route";
import { userRouter } from "./user/routes/user.route";
loadEnvFile();

const app = express();
const PORT = process.env.PORT ?? '8080';
const APIVERSION = '/api/v1';

app.disable("x-powered-by");
app.use(morganLogger("dev"))
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));


app.use(`${APIVERSION}`, healthRouter);
app.use(`${APIVERSION}/`, userRouter);

app.use(notFoundHandler);
app.use(errorHandler);


const server = app.listen(PORT, () => {
  console.log(`app listening on port::${PORT}`);
})


async function shutdown(signal: string) {
  console.info(`Received ${signal}, closing server and DB pools...`);
  server.close(async () => {
    await closeDbPools();
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));