#!/bin/bash
set -e

DATA_DIR="/var/lib/postgresql/data"
BOOTSTRAP_FLAG="$DATA_DIR/.replica_bootstrapped"

# Only run initial base backup when no existing cluster is initialized
if [ ! -s "$DATA_DIR/PG_VERSION" ] && [ ! -f "$BOOTSTRAP_FLAG" ]; then
  echo "Initializing replica from primary..."
  rm -rf "${DATA_DIR:?}"/*

  # -R creates standby.signal and writes primary_conninfo automatically
  pg_basebackup -h primary -D "$DATA_DIR" -U user -vP -R
  touch "$BOOTSTRAP_FLAG"
else
  echo "Existing PostgreSQL data directory detected; skipping pg_basebackup."
fi

# Start PostgreSQL normally
exec docker-entrypoint.sh postgres