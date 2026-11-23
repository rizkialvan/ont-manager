#!/usr/bin/env bash
# Verifikasi cepat stack berjalan.
set -euo pipefail
STACK_DIR="${STACK_DIR:-/opt/stacks/ont-manager}"
cd "$STACK_DIR"
# shellcheck disable=SC1091
set -a; . ./.env; set +a
PORT="${APP_PORT:-3005}"

echo "== container =="
docker compose ps --format 'table {{.Name}}\t{{.Status}}'
echo "== healthz =="
curl -fsS "http://127.0.0.1:${PORT}/healthz"; echo
echo "== readyz (db + ACS) =="
curl -sS "http://127.0.0.1:${PORT}/readyz"; echo
