// src/workers/run-notification-worker.ts
import { loadEnvFile } from 'node:process';
import { startNotificationWorker } from './notification.worker';
import { closeDbPools } from '../shared/db/client';

loadEnvFile();

const stopWorker = startNotificationWorker(2000);
console.log('[notify] LedgerFlow notification worker started');

async function shutdown(signal: string) {
  console.info(`[notify] Received ${signal}, stopping...`);
  stopWorker();
  await closeDbPools();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
