import { Pool, type PoolConfig } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import CircuitBreaker from 'opossum';

type EndpointConfig = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
};

function parseEndpoint(
  connectionString: string | undefined,
  fallback: EndpointConfig
): EndpointConfig {
  if (!connectionString) return fallback;
  const url = new URL(connectionString);
  return {
    host: url.hostname || fallback.host,
    port: Number(url.port) || fallback.port,
    database: url.pathname.replace(/^\//, '') || fallback.database,
    user: decodeURIComponent(url.username) || fallback.user,
    password: decodeURIComponent(url.password) || fallback.password,
  };
}

function buildPoolConfig(endpoint: EndpointConfig, max = 20): PoolConfig {
  return {
    host: endpoint.host,
    port: endpoint.port,
    database: endpoint.database,
    user: endpoint.user,
    password: endpoint.password,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 3_000,
  };
}

let currentPrimaryEndpoint = parseEndpoint(process.env.PRIMARY_DB_URL, {
  host: 'localhost',
  port: 6432,
  database: 'my_db',
  user: 'user',
  password: 'password',
});

const replicaEndpoint = parseEndpoint(process.env.REPLICA_DB_URL, {
  host: 'localhost',
  port: 6433,
  database: 'my_db',
  user: 'user',
  password: 'password',
});

function createManagedPool(config: PoolConfig, label: string): Pool {
  const pool = new Pool(config);
  pool.on('error', (err) => {
    console.error(`[db:${label}] idle client error:`, err.message);
  });
  return pool;
}

let primaryPool = createManagedPool(buildPoolConfig(currentPrimaryEndpoint), 'primary');
const replicaPool = createManagedPool(buildPoolConfig(replicaEndpoint), 'replica');

export let db = drizzle({ client: primaryPool });
export const readDb = drizzle({ client: replicaPool });

export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbClientOrTx = typeof db | DbTransaction;

/**
 * Re-points the write pool to a new endpoint (e.g., after promoting a replica)
 * and drains the old primary pool cleanly in the background.
 */
export async function switchPrimaryTarget(next: Partial<EndpointConfig> & { url?: string }): Promise<void> {
  const oldPool = primaryPool;
  currentPrimaryEndpoint = next.url
    ? parseEndpoint(next.url, currentPrimaryEndpoint)
    : { ...currentPrimaryEndpoint, ...next };

  primaryPool = createManagedPool(buildPoolConfig(currentPrimaryEndpoint), 'primary');
  db = drizzle({ client: primaryPool });

  console.info(
    `[db] Primary write target switched to ${currentPrimaryEndpoint.host}:${currentPrimaryEndpoint.port}/${currentPrimaryEndpoint.database}`
  );

  await oldPool.end().catch((err) => {
    console.warn('[db] Error draining previous primary pool:', err.message);
  });
}

const primaryBreaker = new CircuitBreaker(
  async (queryFn: (client: typeof db) => Promise<unknown>) => {
    return await queryFn(db);
  },
  {
    timeout: 3_000,
    errorThresholdPercentage: 50,
    resetTimeout: 10_000,
  }
);

primaryBreaker.on('open', () => {
  console.warn('[db:breaker] Primary circuit breaker OPEN; writes may fail.');
});

primaryBreaker.on('halfOpen', () => {
  console.info('[db:breaker] Primary circuit breaker HALF-OPEN; probing primary.');
});

primaryBreaker.on('close', () => {
  console.info('[db:breaker] Primary circuit breaker CLOSED; writes restored.');
});

const replicaBreaker = new CircuitBreaker(
  async (queryFn: (client: typeof readDb) => Promise<unknown>) => {
    return await queryFn(readDb);
  },
  {
    timeout: 3_000,
    errorThresholdPercentage: 50,
    resetTimeout: 10_000,
  }
);

replicaBreaker.on('open', () => {
  console.warn('[db:breaker] Replica circuit breaker OPEN; routing reads to primary.');
});

replicaBreaker.on('halfOpen', () => {
  console.info('[db:breaker] Replica circuit breaker HALF-OPEN; probing replica.');
});

replicaBreaker.on('close', () => {
  console.info('[db:breaker] Replica circuit breaker CLOSED; replica reads restored.');
});

export const executeQuery = async <T>(
  queryFn: (client: typeof db) => Promise<T>,
  isRead = false
): Promise<T> => {
  if (isRead) {
    try {
      return (await replicaBreaker.fire(queryFn)) as T;
    } catch {
      return await queryFn(db);
    }
  }

  return await queryFn(db);
};

// src/shared/db/client.ts (helper alongside executeQuery)
export type ActualDbSource = 'primary' | 'replica';

export async function executeQueryWithSource<T>(
  fn: (client: typeof readDb) => Promise<T>,
  isRead: boolean
): Promise<{ data: T; source: ActualDbSource }> {
  if (!isRead) {
    const data = (await primaryBreaker.fire(fn)) as T;
    return { data, source: 'primary' };
  }

  let usedFallback = false;
  const onFallback = () => {
    usedFallback = true;
  };

  replicaBreaker.once('fallback', onFallback);
  try {
    const data = (await replicaBreaker.fire(fn)) as T;
    return {
      data,
      source: usedFallback ? 'primary' : 'replica',
    };
  } finally {
    replicaBreaker.removeListener('fallback', onFallback);
  }
}


export async function closeDbPools(): Promise<void> {
  await Promise.allSettled([primaryPool.end(), replicaPool.end()]);
}