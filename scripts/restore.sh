#!/usr/bin/env bash
# Restore database ONT Manager dari file dump.
# Pemakaian: ./scripts/restore.sh <file.dump>
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Pemakaian: $0 <file.dump>" >&2
  exit 1
fi

STACK_DIR="${STACK_DIR:-/opt/stacks/ont-manager}"
FILE="$1"
[[ -f "$FILE" ]] || { echo "File tidak ditemukan: $FILE" >&2; exit 1; }

cd "$STACK_DIR"
# shellcheck disable=SC1091
set -a; . ./.env; set +a

echo "PERINGATAN: restore akan menimpa database ${POSTGRES_DB:-ontmanager}."
echo "Pastikan stack sudah dihentikan: docker compose stop web worker"
read -r -p "Ketik 'restore' untuk melanjutkan: " CONFIRM
[[ "$CONFIRM" == "restore" ]] || { echo "Dibatalkan."; exit 1; }

docker compose exec -T db pg_restore -U "${POSTGRES_USER:-ont}" -d "${POSTGRES_DB:-ontmanager}" \
  --clean --if-exists --no-owner --no-privileges < "$FILE"

docker compose start web worker
echo "Restore selesai. Periksa http://127.0.0.1:${APP_PORT:-3005}/healthz"
