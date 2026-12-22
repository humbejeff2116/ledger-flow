import { Router, type Request, type Response, type NextFunction } from 'express';
import { sql } from 'drizzle-orm';
import { executeQuery, switchPrimaryTarget } from '@shared/db/client';
import { getReplicaLagSnapshot, probeReplicaDirect, ReplicationLagSnapshot } from '@shared/db/replication-lag';

export const healthRouter = Router();

function requireFailoverKey(req: Request, res: Response, next: NextFunction): void {
  const expectedKey = process.env.FAILOVER_ADMIN_KEY;
  if (!expectedKey) {
    res.status(503).json({ error: 'Failover endpoint disabled (FAILOVER_ADMIN_KEY not set)' });
    return;
  }

  const providedKey = req.header('x-failover-key');
  if (!providedKey || providedKey !== expectedKey) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  next();
}

// GET /health — checks primary reachability and replica recovery status
healthRouter.get('/health', async (_req: Request, res: Response) => {
  let primaryHealthy = false;
  let replicaHealthy = false;
  let replicaInRecovery: boolean | null = null;
  let lagExceeds = false;
  let replayLagMs: number | null = null;

  try {
    await executeQuery((client) => client.execute(sql`SELECT 1`), false);
    primaryHealthy = true;
  } catch {
    primaryHealthy = false;
  }

  try {
    const probe = await probeReplicaDirect();
    replicaInRecovery = probe.inRecovery;
    // A replica must be reachable AND in recovery mode
    replicaHealthy = probe.reachable && probe.inRecovery;
    replayLagMs = probe.snapshot?.replayLagMs ?? null;
    lagExceeds = Boolean(probe.snapshot?.isLagging);
  } catch {
    replicaHealthy = false;
    replicaInRecovery = false;
    lagExceeds = false;
  }

  const status: 'ok' | 'degraded' | 'down' = !primaryHealthy
    ? 'down'
    : !replicaHealthy || lagExceeds
      ? 'degraded'
      : 'ok';

  const statusCode = status === 'down' ? 503 : 200;

  res.status(statusCode).json({
    status,
    primaryHealthy,
    replicaHealthy,
    lagExceeds,
    replicaInRecovery,
    replayLagMs,
  });
});

// POST /health/failover — switches write pool to a new endpoint (e.g., promoted replica)
healthRouter.post('/health/failover', requireFailoverKey, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { url, host, port, database, user, password } = req.body ?? {};

    if (!url && !host && !port && !database) {
      res.status(400).json({
        error: 'Provide url or at least one of host, port, database',
      });
      return;
    }

    await switchPrimaryTarget({
      ...(url ? { url } : {}),
      ...(host ? { host } : {}),
      ...(port !== undefined ? { port: Number(port) } : {}),
      ...(database ? { database } : {}),
      ...(user ? { user } : {}),
      ...(password ? { password } : {}),
    });

    // Verify writes work against the newly configured primary target
    await executeQuery((client) => client.execute(sql`SELECT 1`), false);

    res.status(200).json({
      message: 'Primary write target updated and verified',
    });
  } catch (err) {
    next(err);
  }
});