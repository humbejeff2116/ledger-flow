// src/workers/run-settlement-worker.ts
import { loadEnvFile } from 'node:process';
import { startSettlementWorker } from './settlement.worker';
import { closeDbPools } from '../shared/db/client';

loadEnvFile();

const stopWorker = startSettlementWorker(1500);
console.log('[settlement] LedgerFlow settlement worker started');

async function shutdown(signal: string) {
  console.info(`[settlement] Received ${signal}, stopping...`);
  stopWorker();
  await closeDbPools();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
