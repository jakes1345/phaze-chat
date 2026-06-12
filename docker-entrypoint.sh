#!/bin/bash
set -e

echo "=== PHAZE Chat starting ==="
echo "DB: ${DB_HOST}:${DB_PORT}"

MYSQL_CMD="mysql -h${DB_HOST} -P${DB_PORT} -u${DB_USER} -p${DB_PASS} --skip-ssl-verify-server-cert --connect-timeout=5"

# Wait up to 60s for DB, then start anyway — a dead DB must not keep the
# whole site dark; services retry their own connections once it returns
DB_OK=0
for i in $(seq 1 20); do
  if $MYSQL_CMD -e "SELECT 1" "${DB_NAME}" >/dev/null 2>&1; then DB_OK=1; break; fi
  echo "  DB not ready, retrying in 3s... ($i/20)"
  sleep 3
done

if [ "$DB_OK" = "1" ]; then
  echo "DB: connected"
  echo "Running migrations..."
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_powers.sql 2>/dev/null || true
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_editchat.sql 2>/dev/null || true
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_featured.sql 2>/dev/null || true
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_admin.sql 2>/dev/null || true
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_daily.sql 2>/dev/null || true
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_power_nums.sql 2>/dev/null || true
  # Migration errors must be visible — silent failures hid broken schema for days
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_schema_fix.sql || echo "WARNING: schema_fix migration failed"
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_market.sql || echo "WARNING: market migration failed"
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_sessions.sql || echo "WARNING: sessions migration failed"
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_5050.sql || echo "WARNING: 5050 migration failed"
  $MYSQL_CMD "${DB_NAME}" < /app/_migration_promote.sql || echo "WARNING: promote migration failed"
  echo "Migrations done"
else
  echo "WARNING: DB unreachable after 60s — starting services anyway (degraded mode)"
fi

# Supervise: restart any service that dies instead of leaving the site 502ing
supervise() {
  local name="$1"; shift
  # set +e: the entrypoint's set -e is inherited by subshells and would kill
  # this loop on the supervised command's first crash — the exact thing
  # supervision exists to survive
  ( set +e
    while true; do
      "$@"
      echo "[$name] exited (code $?) — restarting in 3s"
      sleep 3
    done ) &
}

# NOTE: the realtime chat protocol server (TCP) is not part of this repo.
# ws-bridge expects one listening on CHAT_HOST:CHAT_PORT (default 127.0.0.1:1337).
# Bring your own, or run the web/API layer standalone.

# WebSocket → TCP bridge (connects browsers to the chat protocol server)
supervise ws-bridge node /app/server/ws-bridge.js

# Flash policy server (legacy socket policy; harmless if unused)
supervise policy-server node /app/server/policy-server.js

echo "Starting Node web server :8181..."
supervise web-server node /app/server/web-server.js

echo "Starting nginx :8080..."
cp /app/nginx.conf /etc/nginx/nginx.conf
exec nginx
