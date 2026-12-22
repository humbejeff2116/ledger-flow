// src/shared/db/replication-lag.ts
import { sql } from 'drizzle-orm';
import { executeQuery, readDb } from './client';

export type ReplicationLagSnapshot = {
  replicaInRecovery: boolean;
  lastReplayAt: string | null;
  replayLagMs: number | null;
  walReceiveLsn: string | null;
  walReplayLsn: string | null;
  isLagging: boolean;
};

export async function probeReplicaDirect(): Promise<{
  reachable: boolean;
  inRecovery: boolean;
  snapshot: ReplicationLagSnapshot | null;
}> {
  const client = readDb; // direct replica pool/db, NO circuit-breaker fallback

  const result = await client.execute(sql`
    SELECT
      pg_is_in_recovery() AS in_recovery,
      pg_last_xact_replay_timestamp() AS last_replay_at,
      EXTRACT(EPOCH FROM (clock_timestamp() - pg_last_xact_replay_timestamp())) * 1000 AS replay_lag_ms,
      pg_last_wal_receive_lsn()::text AS receive_lsn,
      pg_last_wal_replay_lsn()::text AS replay_lsn
  `);

  const rows = Array.isArray(result) ? result : (result.rows ?? []);
  const row = (rows[0] ?? {}) as {
    in_recovery?: boolean;
    last_replay_at?: string | Date | null;
    replay_lag_ms?: string | number | null;
    receive_lsn?: string | null;
    replay_lsn?: string | null;
  };

  const inRecovery = Boolean(row.in_recovery);
  const rawLag =
    row.replay_lag_ms === null || row.replay_lag_ms === undefined
      ? null
      : Math.max(0, Math.round(Number(row.replay_lag_ms)));

  const replayLagMs = rawLag !== null && Number.isFinite(rawLag) ? rawLag : null;

  // Compare against primary WAL write LSN if available so idle databases don't false-alarm
  let byteLag = 0;
  try {
    const primaryRes = await executeQuery(
      (primaryClient) =>
        primaryClient.execute(sql`SELECT pg_current_wal_lsn()::text AS current_lsn`),
      false
    );
    const primaryRows = Array.isArray(primaryRes) ? primaryRes : (primaryRes.rows ?? []);
    const primaryLsn = (primaryRows[0] as { current_lsn?: string } | undefined)?.current_lsn;

    if (primaryLsn && row.replay_lsn) {
      const diffRes = await executeQuery(
        (primaryClient) =>
          primaryClient.execute(
            sql`SELECT (pg_wal_lsn_diff(${primaryLsn}::pg_lsn, ${row.replay_lsn}::pg_lsn))::bigint AS diff_bytes`
          ),
        false
      );
      const diffRows = Array.isArray(diffRes) ? diffRes : (diffRes.rows ?? []);
      byteLag = Number((diffRows[0] as { diff_bytes?: string | number } | undefined)?.diff_bytes ?? 0);
    }
  } catch {
    // If primary LSN check fails, fall back to timestamp-only check below
  }

  const maxLagMs = Number(process.env.MAX_REPLICA_LAG_MS ?? '5000');
  // Only treat timestamp lag as active lag if there are unapplied WAL bytes OR no LSN diff was available
  const isLagging =
    inRecovery && replayLagMs !== null && replayLagMs > maxLagMs && byteLag > 0;

  return {
    reachable: true,
    inRecovery,
    snapshot: {
      replicaInRecovery: inRecovery,
      lastReplayAt: row.last_replay_at ? new Date(row.last_replay_at).toISOString() : null,
      replayLagMs,
      walReceiveLsn: row.receive_lsn ?? null,
      walReplayLsn: row.replay_lsn ?? null,
      isLagging,
    },
  };
}

export async function getReplicaLagSnapshot(): Promise<ReplicationLagSnapshot> {
  const { snapshot } = await probeReplicaDirect();
  if (!snapshot) {
    throw new Error('Replica lag snapshot unavailable');
  }
  return snapshot;
}
