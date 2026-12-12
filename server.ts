import { loadEnvFile } from "node:process";
import express from "express";
import { userRouter } from "./routes/user.route"; 
import { errorHandler } from "./middleware/error.handler";
import { notFoundHandler } from "./middleware/notfound.handler";
loadEnvFile();

const app = express();
const PORT = process.env.PORT ?? '8080';
const APIVERSION = '/api/v1';

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

app.use(`${APIVERSION}/`, userRouter);

app.use(notFoundHandler);
app.use(errorHandler);


app.listen(PORT, () => {
  console.log(`app listening on port::${PORT}`);
})