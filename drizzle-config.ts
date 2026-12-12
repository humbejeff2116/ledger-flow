import type { Config } from "drizzle-kit";
import { loadEnvFile } from "node:process";
loadEnvFile();


if (!process.env.PRIM_DATABASE_URL) {
  throw new Error("PRIM_DATABASE_URL environment variable is required");
}

export default {
  schema: "./db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.PRIM_DATABASE_URL,
  },
  schemaFilter: ["public"],
} satisfies Config;
