import type { Config } from 'drizzle-kit';
import { loadEnvFile } from 'node:process';

loadEnvFile();

if (!process.env.PRIMARY_DB_URL) {
  throw new Error('PRIMARY_DB_URL environment variable is required');
}

export default {
  schema: './src/modules/**/db/schemas/index.ts',
  out: './drizzle/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.PRIMARY_DB_URL,
  },
  schemaFilter: ['public'],
} satisfies Config;